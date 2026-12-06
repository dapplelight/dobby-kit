/**
 * This oracle owns `@dobbykit/lib`'s request cancellation and timeout contract in `createApiClient`
 * and `createRpcClient`: combining a caller's `AbortSignal` with a client `timeoutMs` must work
 * identically even on runtimes (phones, older browsers, Hermes) where `AbortSignal.any` is absent.
 * Owns: packages/lib/src/api/client.ts#createApiClient, packages/lib/src/api/client.ts#createRpcClient
 *
 * ```ts
 * // Even when AbortSignal.any is undefined:
 * await api.get("/x", { signal: controller.signal }) // → TimeoutError(408) if timeoutMs fires first
 * await api.get("/x", { signal: controller.signal }) // → caller's abort reason if controller aborts first
 * await api.get("/x", { signal: controller.signal }) // → parsed JSON if fetch resolves before either
 * ```
 *
 * The obvious implementation calls `AbortSignal.any([init.signal, clock.signal])`, which throws
 * `TypeError: AbortSignal.any is not a function` on React Native (Hermes) and older mobile
 * browsers whenever a caller passes a `signal` alongside `timeoutMs`.
 *
 * Laws. `cancel and timeout without AbortSignal.any`: for every combination of client kind
 * (`api` or `rpc`), `hasAbortSignalAny` (`true` or `false`), and outcome (`ok`, `timeout`,
 * `caller-abort`, `pre-aborted`), both clients return the response on `ok`, throw `TimeoutError`
 * (status 408, code `TIMEOUT`) when the timeout fires, and rethrow the caller's abort error (never
 * `TimeoutError` and never `TypeError: AbortSignal.any is not a function`) when the caller aborts.
 *
 * Authority: Ticket #3124 ("Cancelling or time-limiting a request may crash on phones and older
 * browsers"); `packages/lib/src/api/client.ts` JSDoc.
 *
 * Limits: tests against a stubbed `fetch` with short timers (5–15ms).
 */

import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { createApiClient, createRpcClient } from "../packages/lib/src/api/client.ts"
import { DEFAULT_ERROR_COPY, errorCopy } from "../packages/lib/src/api/copy.ts"
import { ApiError, isTimeoutError } from "../packages/lib/src/api/errors.ts"
import { isRetryable } from "../packages/lib/src/api/query-client.ts"

type ClientHistory = {
  clientKind: "api" | "rpc"
  hasAny: boolean
  outcome: "ok" | "timeout" | "caller-abort" | "pre-aborted"
}

type ClientObs = {
  kind: "ok" | "timeout" | "caller-abort" | "other-error"
  detail?: string
}

oracleProperty({
  id: "lib-api-client/cancel and timeout without AbortSignal.any",
  owns: [
    "packages/lib/src/api/client.ts#createApiClient",
    "packages/lib/src/api/client.ts#createRpcClient",
  ],
  law: {
    statement:
      "Both createApiClient and createRpcClient handle timeoutMs + caller AbortSignal identically whether or not AbortSignal.any exists, throwing TimeoutError on timeout and the caller's abort error on caller abort.",
    authority:
      "Ticket #3124: cancelling or time-limiting a request must not crash when AbortSignal.any is absent.",
    limits: "Stubbed fetch transport with 10ms timeouts.",
  },
  histories: {
    arbitrary: fc.record({
      clientKind: fc.constantFrom("api" as const, "rpc" as const),
      hasAny: fc.boolean(),
      outcome: fc.constantFrom(
        "ok" as const,
        "timeout" as const,
        "caller-abort" as const,
        "pre-aborted" as const,
      ),
    }),
    states: [
      "no-any-timeout",
      "no-any-caller-abort",
      "no-any-pre-aborted",
      "no-any-ok",
      "with-any",
    ],
    measured: [],
    runs: 80,
    fixedSeeds: [20261206],
    constructed: [
      {
        name: "api timeout without AbortSignal.any",
        enters: ["no-any-timeout"],
        build: (): ClientHistory => ({ clientKind: "api", hasAny: false, outcome: "timeout" }),
      },
      {
        name: "api caller abort without AbortSignal.any",
        enters: ["no-any-caller-abort"],
        build: (): ClientHistory => ({ clientKind: "api", hasAny: false, outcome: "caller-abort" }),
      },
      {
        name: "rpc pre-aborted without AbortSignal.any",
        enters: ["no-any-pre-aborted"],
        build: (): ClientHistory => ({ clientKind: "rpc", hasAny: false, outcome: "pre-aborted" }),
      },
      {
        name: "rpc ok without AbortSignal.any",
        enters: ["no-any-ok"],
        build: (): ClientHistory => ({ clientKind: "rpc", hasAny: false, outcome: "ok" }),
      },
      {
        name: "api timeout with AbortSignal.any",
        enters: ["with-any"],
        build: (): ClientHistory => ({ clientKind: "api", hasAny: true, outcome: "timeout" }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h): ClientObs["kind"] =>
    h.outcome === "ok" ? "ok" : h.outcome === "timeout" ? "timeout" : "caller-abort",
  reached: (h) => {
    if (h.hasAny) return ["with-any"]
    return [`no-any-${h.outcome}`]
  },
  driver: async (h, observe) => {
    const origFetch = globalThis.fetch
    const origAny = AbortSignal.any
    const caller = new AbortController()
    const callerReason = new Error("caller-cancelled")
    if (h.outcome === "pre-aborted") caller.abort(callerReason)

    const stubFetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      if (h.outcome === "ok") {
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      }
      return await new Promise<Response>((_resolve, reject) => {
        if (init?.signal?.aborted) {
          reject(init.signal.reason)
          return
        }
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true })
      })
    }) as typeof fetch

    try {
      if (!h.hasAny) {
        Object.defineProperty(AbortSignal, "any", {
          value: undefined,
          configurable: true,
          writable: true,
        })
      }
      globalThis.fetch = stubFetch

      if (h.outcome === "caller-abort") {
        setTimeout(() => caller.abort(callerReason), 2)
      }

      if (h.clientKind === "api") {
        const api = createApiClient({ baseUrl: "https://example.test", timeoutMs: 12 })
        await api.get("/ping", { signal: caller.signal })
      } else {
        const rpc = createRpcClient(
          (_base, opts) => ({
            ping: (init?: RequestInit) => opts.fetch("https://example.test/ping", init),
          }),
          { baseUrl: "https://example.test", timeoutMs: 12, fetch: stubFetch },
        )
        await rpc.ping({ signal: caller.signal })
      }
      observe("result", { kind: "ok" })
    } catch (err) {
      if (isTimeoutError(err)) {
        observe("result", { kind: "timeout" })
      } else if (err === callerReason) {
        observe("result", { kind: "caller-abort" })
      } else {
        observe("result", {
          kind: "other-error",
          detail: err instanceof Error ? err.message : String(err),
        })
      }
    } finally {
      globalThis.fetch = origFetch
      Object.defineProperty(AbortSignal, "any", {
        value: origAny,
        configurable: true,
        writable: true,
      })
    }
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "result")?.value as ClientObs | undefined
    if (!actual)
      return violation(
        "result",
        "missing result observation",
        "cancel and timeout without AbortSignal.any",
      )
    if (actual.kind !== expected) {
      return violation(
        "result",
        `got ${actual.kind}${actual.detail ? ` (${actual.detail})` : ""}, expected ${expected}`,
        "cancel and timeout without AbortSignal.any",
        { actual, expected },
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "crashes with TypeError when AbortSignal.any missing",
      law: "cancel and timeout without AbortSignal.any",
      history: { constructed: "api timeout without AbortSignal.any" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "result"
            ? { ...o, value: { kind: "other-error", detail: "AbortSignal.any is not a function" } }
            : o,
        ),
    },
  ],
})

// ---- law 2: offline / network failure classification (#3123) ----------------------------------------

type OfflineHistory = {
  clientKind: "api" | "rpc"
  message: string
}

type OfflineObs = {
  code: string | undefined
  isApiError: boolean
  retryable: boolean
  isServerBlameCopy: boolean
}

oracleProperty({
  id: "lib-api-client/offline error is not blamed on server",
  owns: [
    "packages/lib/src/api/client.ts#createApiClient",
    "packages/lib/src/api/client.ts#createRpcClient",
    "packages/lib/src/api/copy.ts#errorCopy",
  ],
  law: {
    statement:
      "When fetch rejects with a network TypeError, createApiClient and createRpcClient throw a retryable non-ApiError carrying code 'NETWORK_ERROR', and errorCopy(err.code) never returns INTERNAL_ERROR ('on our side') copy.",
    authority: "Ticket #3123: When offline, the app must not say something went wrong on our side.",
    limits:
      "Simulates browser/mobile fetch TypeError messages (Failed to fetch, Load failed, NetworkError).",
  },
  histories: {
    arbitrary: fc.record({
      clientKind: fc.constantFrom("api" as const, "rpc" as const),
      message: fc.constantFrom(
        "Failed to fetch",
        "Load failed",
        "NetworkError when attempting to fetch resource.",
        "Network request failed",
      ),
    }),
    states: ["api-offline", "rpc-offline"],
    measured: [],
    runs: 60,
    fixedSeeds: [20261206],
    constructed: [
      {
        name: "api offline fetch TypeError",
        enters: ["api-offline"],
        build: (): OfflineHistory => ({ clientKind: "api", message: "Failed to fetch" }),
      },
      {
        name: "rpc offline fetch TypeError",
        enters: ["rpc-offline"],
        build: (): OfflineHistory => ({ clientKind: "rpc", message: "Load failed" }),
      },
    ],
  },
  resolve: (h) => h,
  model: (): OfflineObs => ({
    code: "NETWORK_ERROR",
    isApiError: false,
    retryable: true,
    isServerBlameCopy: false,
  }),
  reached: (h) => [`${h.clientKind}-offline`],
  driver: async (h, observe) => {
    const origFetch = globalThis.fetch
    const stubFetch = (async () => {
      throw new TypeError(h.message)
    }) as typeof fetch
    try {
      globalThis.fetch = stubFetch
      if (h.clientKind === "api") {
        const api = createApiClient({ baseUrl: "https://example.test", timeoutMs: 50 })
        await api.get("/ping")
      } else {
        const rpc = createRpcClient(
          (_base, opts) => ({ ping: () => opts.fetch("https://example.test/ping") }),
          { baseUrl: "https://example.test", timeoutMs: 50, fetch: stubFetch },
        )
        await rpc.ping()
      }
      observe("offline", {
        code: undefined,
        isApiError: false,
        retryable: false,
        isServerBlameCopy: true,
      })
    } catch (err) {
      const code = (err as { code?: string })?.code
      const copy = errorCopy(code)
      observe("offline", {
        code,
        isApiError: err instanceof ApiError,
        retryable: isRetryable(err),
        isServerBlameCopy:
          copy.detail === DEFAULT_ERROR_COPY.INTERNAL_ERROR.detail ||
          /on our side/i.test(copy.detail),
      })
    } finally {
      globalThis.fetch = origFetch
    }
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "offline")?.value as OfflineObs | undefined
    if (!actual)
      return violation(
        "offline",
        "missing offline observation",
        "offline error is not blamed on server",
      )
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation(
        "offline",
        "offline error was misclassified or blamed on server",
        "offline error is not blamed on server",
        {
          actual,
          expected,
        },
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "falls back to INTERNAL_ERROR on our side copy",
      law: "offline error is not blamed on server",
      history: { constructed: "api offline fetch TypeError" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "offline"
            ? {
                ...o,
                value: {
                  code: undefined,
                  isApiError: false,
                  retryable: true,
                  isServerBlameCopy: true,
                },
              }
            : o,
        ),
    },
  ],
})
