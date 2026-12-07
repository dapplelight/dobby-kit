/**
 * This oracle owns `@dobbykit/lib`'s query readers (`dates`, `amount`, `amounts`, `people`,
 * `commands`) and bearer session manager (`createSession`, `fromTokenResponse`,
 * `tokenEndpointRefresh`), plus `@dobbykit/ai`'s TypeSafe System One classifier (`createJev`).
 * Owns: packages/lib/src/search/readers.ts#dates, packages/lib/src/search/readers.ts#amount, packages/lib/src/search/readers.ts#amounts, packages/lib/src/search/readers.ts#people, packages/lib/src/search/readers.ts#commands, packages/lib/src/session/index.ts#createSession, packages/lib/src/session/index.ts#fromTokenResponse, packages/lib/src/session/index.ts#tokenEndpointRefresh, packages/ai/src/jev.ts#createJev
 *
 * ```ts
 * amount("1.5", "cr")                                // -> 15_000_000
 * amounts().read(" 1000-500 ", { now }).chips[0].value // -> { min: 500, max: 1000 }
 * createSession({ storage, refresh }).refresh()       // -> single-flight deduplicated
 * createJev({ apiKey: "k" }).noul({ state: "s", question: "q", sensitive: true, fallback: false })
 *   // -> { value: false, confident: false, source: "fallback", reason: "sensitive_not_allowed" }
 * ```
 *
 * Laws.
 * `search readers`: English and Hindi date phrases produce identical `DateRange` bounds (`from <= to`),
 * `"may"` is not misread in `"may i pay"`, future months roll back one year; `amount`/`amounts`
 * scale `k`/`l`/`cr`, normalize reversed ranges so `min <= max`, and only match bare numbers when
 * they are the whole query; `people` prefers full names over first names; `commands` extracts
 * leading registered verbs and amounts.
 * `session management`: `fromTokenResponse` converts OAuth payloads accurately; `createSession`
 * round-trips storage, handles corrupt JSON safely, deduplicates concurrent `refresh()` calls,
 * discards stale in-flight refresh results after a newer `set()`/`clear()`, proactively refreshes
 * within `skewMs`, and deduplicates external `watch` echoes; `tokenEndpointRefresh` returns `null`
 * on 400/401 and throws on 5xx.
 * `jev structural guarantees`: `createJev` never throws for low confidence, missing key, blocked
 * sensitive calls, invalid requests, aborts, HTTP/network errors, timeouts, or throwing `onEvent`
 * observers; sensitive calls without `allowSensitive: true` never hit the network; emitted events
 * never contain the API key, state, or question text.
 *
 * Authority: `packages/lib/src/search/readers.ts`, `packages/lib/src/session/index.ts`, and
 * `packages/ai/src/jev.ts`.
 *
 * Limits: uses deterministic fixed `Date`, in-memory `StorageAdapter`, and stubbed `fetch`.
 */

import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { createJev, type JevEvent } from "../packages/ai/src/jev.ts"
import {
  type AmountRange,
  amount,
  amounts,
  type Command,
  commands,
  type DateRange,
  dates,
  people,
} from "../packages/lib/src/search/readers.ts"
import {
  createSession,
  fromTokenResponse,
  type SessionTokens,
  tokenEndpointRefresh,
} from "../packages/lib/src/session/index.ts"
import type { StorageAdapter } from "../packages/lib/src/storage/index.ts"

// ---------------------------------------------------------------- Property 1: search/readers.ts

type ReaderCase =
  | "dates-en-hi-parity"
  | "dates-month-disambiguation"
  | "amounts-units-and-reversed-range"
  | "amounts-bare-number-guard"
  | "people-full-over-first"
  | "commands-verb-and-amount"

type ReaderHistory = {
  kind: ReaderCase
  daysN: number
  low: number
  high: number
  unit: "k" | "l" | "lakh" | "cr" | ""
}

const FIXED_NOW = new Date(2026, 5, 15, 10, 30, 0) // 2026-06-15 local

oracleProperty({
  id: "lib-search-session-ai-jev/search readers dates, amounts, people, and commands",
  owns: [
    "packages/lib/src/search/readers.ts#dates",
    "packages/lib/src/search/readers.ts#amount",
    "packages/lib/src/search/readers.ts#amounts",
    "packages/lib/src/search/readers.ts#people",
    "packages/lib/src/search/readers.ts#commands",
  ],
  law: {
    statement:
      "dates matches English/Hindi equivalents identically with from<=to and avoids false 'may' matches; amount/amounts scale Indian/metric units, normalize reversed ranges to min<=max, and ignore bare numbers inside text; people matches full names before first names; commands extracts only registered leading verbs.",
    authority: "packages/lib/src/search/readers.ts",
    limits: "Evaluated against a fixed reference Date (2026-06-15).",
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom<ReaderCase>(
        "dates-en-hi-parity",
        "dates-month-disambiguation",
        "amounts-units-and-reversed-range",
        "amounts-bare-number-guard",
        "people-full-over-first",
        "commands-verb-and-amount",
      ),
      daysN: fc.integer({ min: 1, max: 90 }),
      low: fc.integer({ min: 1, max: 500 }),
      high: fc.integer({ min: 501, max: 2000 }),
      unit: fc.constantFrom(
        "k" as const,
        "l" as const,
        "lakh" as const,
        "cr" as const,
        "" as const,
      ),
    }),
    states: [
      "dates-parity",
      "dates-month",
      "amounts-range",
      "amounts-bare",
      "people-order",
      "commands-parse",
    ],
    measured: [],
    runs: 120,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "English and Hindi date phrases produce identical DateRange",
        enters: ["dates-parity"],
        build: (): ReaderHistory => ({
          kind: "dates-en-hi-parity",
          daysN: 14,
          low: 100,
          high: 1000,
          unit: "k",
        }),
      },
      {
        name: "month disambiguation ignores 'may i pay' and rolls future months back",
        enters: ["dates-month"],
        build: (): ReaderHistory => ({
          kind: "dates-month-disambiguation",
          daysN: 7,
          low: 100,
          high: 1000,
          unit: "",
        }),
      },
      {
        name: "amount units and reversed range normalize to min <= max",
        enters: ["amounts-range"],
        build: (): ReaderHistory => ({
          kind: "amounts-units-and-reversed-range",
          daysN: 7,
          low: 200,
          high: 900,
          unit: "lakh",
        }),
      },
      {
        name: "bare number matches alone but not inside text",
        enters: ["amounts-bare"],
        build: (): ReaderHistory => ({
          kind: "amounts-bare-number-guard",
          daysN: 7,
          low: 500,
          high: 1000,
          unit: "",
        }),
      },
      {
        name: "people matches full name before first name and supports @name",
        enters: ["people-order"],
        build: (): ReaderHistory => ({
          kind: "people-full-over-first",
          daysN: 7,
          low: 100,
          high: 1000,
          unit: "",
        }),
      },
      {
        name: "commands parses leading registered verb + amount and ignores unknown verbs",
        enters: ["commands-parse"],
        build: (): ReaderHistory => ({
          kind: "commands-verb-and-amount",
          daysN: 7,
          low: 250,
          high: 1000,
          unit: "k",
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: () => ({ ok: true }),
  reached: (h) => {
    switch (h.kind) {
      case "dates-en-hi-parity":
        return ["dates-parity"]
      case "dates-month-disambiguation":
        return ["dates-month"]
      case "amounts-units-and-reversed-range":
        return ["amounts-range"]
      case "amounts-bare-number-guard":
        return ["amounts-bare"]
      case "people-full-over-first":
        return ["people-order"]
      case "commands-verb-and-amount":
        return ["commands-parse"]
    }
  },
  driver: (h, observe) => {
    const ctx = { now: FIXED_NOW }

    if (h.kind === "dates-en-hi-parity") {
      const dr = dates()
      const pairs: [string, string][] = [
        [" today ", " aaj "],
        [" yesterday ", " kal "],
        [" this week ", " is hafte "],
        [" last week ", " pichle hafte "],
        [` last ${h.daysN} days `, ` pichle ${h.daysN} din `],
        [" this month ", " is mahine "],
        [" last month ", " pichle mahine "],
        [" this year ", " is saal "],
        [" last year ", " pichle saal "],
      ]
      const ok = pairs.every(([en, hi]) => {
        const a = dr.read(en, ctx)
        const b = dr.read(hi, ctx)
        const va = a.chips[0]?.value as DateRange | undefined
        const vb = b.chips[0]?.value as DateRange | undefined
        return (
          a.chips.length === 1 &&
          b.chips.length === 1 &&
          va !== undefined &&
          vb !== undefined &&
          va.from.getTime() === vb.from.getTime() &&
          va.to.getTime() === vb.to.getTime() &&
          va.from.getTime() <= va.to.getTime() &&
          a.s.trim() === "" &&
          b.s.trim() === ""
        )
      })
      observe("readers", { ok })
      return
    }

    if (h.kind === "dates-month-disambiguation") {
      const dr = dates()
      const maySentence = dr.read(" may i pay ", ctx)
      const mayAlone = dr.read(" may ", ctx)
      const futureMo = dr.read(" december ", ctx) // June 2026 -> Dec 2025
      const futureRange = futureMo.chips[0]?.value as DateRange | undefined
      const marathon = dr.read(" marathon march ", ctx)
      const ok =
        maySentence.chips.length === 0 &&
        mayAlone.chips.length === 1 &&
        futureRange?.from.getFullYear() === 2025 &&
        futureRange?.from.getMonth() === 11 &&
        marathon.chips.length === 1 &&
        marathon.s.trim() === "marathon"
      observe("readers", { ok })
      return
    }

    if (h.kind === "amounts-units-and-reversed-range") {
      const mult =
        h.unit === "k" ? 1e3 : h.unit === "l" || h.unit === "lakh" ? 1e5 : h.unit === "cr" ? 1e7 : 1
      const scaled = amount(String(h.low), h.unit || undefined)
      const ar = amounts()
      const reversed = ar.read(` ${h.high}-${h.low} `, ctx)
      const v = reversed.chips[0]?.value as AmountRange | undefined
      const ok = scaled === h.low * mult && v?.min === h.low && v?.max === h.high
      observe("readers", { ok })
      return
    }

    if (h.kind === "amounts-bare-number-guard") {
      const ar = amounts()
      const bare = ar.read(` ${h.low} `, ctx)
      const inText = ar.read(` goa ${h.high} `, ctx)
      const v = bare.chips[0]?.value as AmountRange | undefined
      observe("readers", { ok: v?.exact === h.low && inText.chips.length === 0 })
      return
    }

    if (h.kind === "people-full-over-first") {
      const pr = people(() => ["Rahul Sharma", "Rahul Verma", "Asha"])
      const r1 = pr.read(" paid rahul verma ", ctx)
      const r2 = pr.read(" @asha dinner ", ctx)
      observe("readers", {
        ok:
          r1.chips[0]?.value === "Rahul Verma" &&
          r1.s.trim() === "paid" &&
          r2.chips[0]?.value === "Asha" &&
          r2.s.trim() === "dinner",
      })
      return
    }

    const cr = commands(["add", "pay"])
    const r1 = cr.read(` add ₹${h.low}${h.unit} chai `, ctx)
    const cmd = r1.chips[0]?.value as Command | undefined
    const r2 = cr.read(" delete 500 chai ", ctx)
    observe("readers", {
      ok:
        cmd?.verb === "add" &&
        cmd?.amount === amount(String(h.low), h.unit || undefined) &&
        r1.s.trim() === "chai" &&
        r2.chips.length === 0 &&
        r2.s === " delete 500 chai ",
    })
  },
  check: (_h, obs) => {
    const r = obs.find((o) => o.checkpoint === "readers")?.value as { ok: boolean } | undefined
    if (!r) return violation("readers", "missing observation", "search readers contract")
    if (!r.ok)
      return violation("readers", "search reader invariant failed", "search readers contract")
    return pass
  },
  calibrations: [
    {
      name: "reversed range not normalized is caught",
      law: "search readers contract",
      history: { constructed: "amount units and reversed range normalize to min <= max" },
      corrupt: (t) =>
        t.map((o) => (o.checkpoint === "readers" ? { ...o, value: { ok: false } } : o)),
    },
    {
      name: "bare number false match is caught",
      law: "search readers contract",
      history: { constructed: "bare number matches alone but not inside text" },
      corrupt: (t) =>
        t.map((o) => (o.checkpoint === "readers" ? { ...o, value: { ok: false } } : o)),
    },
  ],
})

// ---------------------------------------------------------------- Property 2: session/index.ts

function makeMemoryStorage(): StorageAdapter & {
  emitExternal(key: string, val: string | null): void
  rawSet(key: string, val: string): void
} {
  const map = new Map<string, string>()
  const watchers = new Map<string, Set<(v: string | null) => void>>()
  return {
    async get(k) {
      return map.get(k) ?? null
    },
    async set(k, v) {
      map.set(k, v)
    },
    async remove(k) {
      map.delete(k)
    },
    watch(k, cb) {
      let s = watchers.get(k)
      if (!s) {
        s = new Set()
        watchers.set(k, s)
      }
      s.add(cb)
      return () => s?.delete(cb)
    },
    emitExternal(k, v) {
      if (v === null) map.delete(k)
      else map.set(k, v)
      for (const cb of watchers.get(k) ?? []) cb(v)
    },
    rawSet(k, v) {
      map.set(k, v)
    },
  }
}

type SessionCase =
  | "from-token-response"
  | "set-get-clear-subscribe"
  | "corrupt-storage-null"
  | "single-flight-refresh"
  | "stale-refresh-loses-to-clear"
  | "proactive-skew-refresh"
  | "external-watch-dedupe"
  | "endpoint-refresh-status"

type SessionHistory = {
  kind: SessionCase
  expiresIn: number
  httpStatus: 200 | 400 | 401 | 500 | 503
}

oracleProperty({
  id: "lib-search-session-ai-jev/session lifecycle, single-flight refresh, write races, and OAuth endpoint",
  owns: [
    "packages/lib/src/session/index.ts#createSession",
    "packages/lib/src/session/index.ts#fromTokenResponse",
    "packages/lib/src/session/index.ts#tokenEndpointRefresh",
  ],
  law: {
    statement:
      "fromTokenResponse computes expiresAt from now+expires_in*1000; createSession round-trips storage, treats corrupt JSON as null, deduplicates concurrent refresh calls, lets set()/clear() win over in-flight refreshes, refreshes proactively inside skewMs, and ignores duplicate external watch echoes; tokenEndpointRefresh returns null on 400/401 and throws on 5xx.",
    authority: "packages/lib/src/session/index.ts",
    limits: "Uses an in-memory StorageAdapter and stubbed fetch.",
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom<SessionCase>(
        "from-token-response",
        "set-get-clear-subscribe",
        "corrupt-storage-null",
        "single-flight-refresh",
        "stale-refresh-loses-to-clear",
        "proactive-skew-refresh",
        "external-watch-dedupe",
        "endpoint-refresh-status",
      ),
      expiresIn: fc.integer({ min: 60, max: 7200 }),
      httpStatus: fc.constantFrom(
        200 as const,
        400 as const,
        401 as const,
        500 as const,
        503 as const,
      ),
    }),
    states: [
      "token-response",
      "crud-sub",
      "corrupt-safe",
      "single-flight",
      "write-wins-race",
      "proactive-refresh",
      "watch-dedupe",
      "endpoint-http",
    ],
    measured: [],
    runs: 110,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "fromTokenResponse maps OAuth fields and expiresAt",
        enters: ["token-response"],
        build: (): SessionHistory => ({
          kind: "from-token-response",
          expiresIn: 3600,
          httpStatus: 200,
        }),
      },
      {
        name: "set, get, clear, and subscribe/unsubscribe work cleanly",
        enters: ["crud-sub"],
        build: (): SessionHistory => ({
          kind: "set-get-clear-subscribe",
          expiresIn: 600,
          httpStatus: 200,
        }),
      },
      {
        name: "corrupt JSON in storage returns null safely",
        enters: ["corrupt-safe"],
        build: (): SessionHistory => ({
          kind: "corrupt-storage-null",
          expiresIn: 600,
          httpStatus: 200,
        }),
      },
      {
        name: "concurrent refresh calls share one in-flight request",
        enters: ["single-flight"],
        build: (): SessionHistory => ({
          kind: "single-flight-refresh",
          expiresIn: 600,
          httpStatus: 200,
        }),
      },
      {
        name: "clear during in-flight refresh discards stale refresh result",
        enters: ["write-wins-race"],
        build: (): SessionHistory => ({
          kind: "stale-refresh-loses-to-clear",
          expiresIn: 600,
          httpStatus: 200,
        }),
      },
      {
        name: "token() proactively refreshes inside skewMs",
        enters: ["proactive-refresh"],
        build: (): SessionHistory => ({
          kind: "proactive-skew-refresh",
          expiresIn: 600,
          httpStatus: 200,
        }),
      },
      {
        name: "external watch notifies on change and ignores identical echo",
        enters: ["watch-dedupe"],
        build: (): SessionHistory => ({
          kind: "external-watch-dedupe",
          expiresIn: 600,
          httpStatus: 200,
        }),
      },
      {
        name: "tokenEndpointRefresh handles 200, 400/401, and 5xx per contract",
        enters: ["endpoint-http"],
        build: (): SessionHistory => ({
          kind: "endpoint-refresh-status",
          expiresIn: 600,
          httpStatus: 401,
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: () => ({ ok: true }),
  reached: (h) => {
    switch (h.kind) {
      case "from-token-response":
        return ["token-response"]
      case "set-get-clear-subscribe":
        return ["crud-sub"]
      case "corrupt-storage-null":
        return ["corrupt-safe"]
      case "single-flight-refresh":
        return ["single-flight"]
      case "stale-refresh-loses-to-clear":
        return ["write-wins-race"]
      case "proactive-skew-refresh":
        return ["proactive-refresh"]
      case "external-watch-dedupe":
        return ["watch-dedupe"]
      case "endpoint-refresh-status":
        return ["endpoint-http"]
    }
  },
  driver: async (h, observe) => {
    if (h.kind === "from-token-response") {
      const now = 1_700_000_000_000
      const full = fromTokenResponse(
        { access_token: "at_1", refresh_token: "rt_1", expires_in: h.expiresIn },
        now,
      )
      const minimal = fromTokenResponse({ access_token: "at_2" }, now)
      observe("session", {
        ok:
          full.accessToken === "at_1" &&
          full.refreshToken === "rt_1" &&
          full.expiresAt === now + h.expiresIn * 1000 &&
          minimal.accessToken === "at_2" &&
          minimal.refreshToken === undefined &&
          minimal.expiresAt === undefined,
      })
      return
    }

    if (h.kind === "set-get-clear-subscribe") {
      const storage = makeMemoryStorage()
      const s = createSession({ storage })
      const seen: Array<string | null> = []
      const unsub = s.subscribe((t) => seen.push(t?.accessToken ?? null))
      await s.set({ accessToken: "a1", refreshToken: "r1" })
      const got = await s.get()
      await s.clear()
      const afterClear = await s.get()
      unsub()
      await s.set({ accessToken: "a2" })
      observe("session", {
        ok:
          got?.accessToken === "a1" &&
          afterClear === null &&
          seen.length === 2 &&
          seen[0] === "a1" &&
          seen[1] === null,
      })
      return
    }

    if (h.kind === "corrupt-storage-null") {
      const storage = makeMemoryStorage()
      storage.rawSet("dobbykit-session", "{not-json")
      const s = createSession({ storage })
      const got = await s.get()
      const tok = await s.token()
      observe("session", { ok: got === null && tok === null })
      return
    }

    if (h.kind === "single-flight-refresh") {
      const storage = makeMemoryStorage()
      let calls = 0
      const s = createSession({
        storage,
        refresh: async () => {
          calls++
          await Promise.resolve()
          return { accessToken: "fresh", refreshToken: "rt2" }
        },
      })
      await s.set({ accessToken: "old", refreshToken: "rt1" })
      const results = await Promise.all([s.refresh(), s.refresh(), s.refresh()])
      observe("session", {
        ok: calls === 1 && results.every((r) => r === "fresh"),
      })
      return
    }

    if (h.kind === "stale-refresh-loses-to-clear") {
      const storage = makeMemoryStorage()
      let markStarted: (() => void) | undefined
      const started = new Promise<void>((r) => {
        markStarted = r
      })
      let release: ((v: SessionTokens | null) => void) | undefined
      const s = createSession({
        storage,
        refresh: () =>
          new Promise<SessionTokens | null>((res) => {
            release = res
            markStarted?.()
          }),
      })
      await s.set({ accessToken: "old", refreshToken: "rt1" })
      const inflight = s.refresh()
      await started
      await s.clear()
      release?.({ accessToken: "stale-new", refreshToken: "rt2" })
      const res = await inflight
      const cur = await s.get()
      observe("session", { ok: res === null && cur === null })
      return
    }

    if (h.kind === "proactive-skew-refresh") {
      const storage = makeMemoryStorage()
      let calls = 0
      const s = createSession({
        storage,
        skewMs: 30_000,
        refresh: async () => {
          calls++
          return {
            accessToken: "renewed",
            refreshToken: "rt2",
            expiresAt: Date.now() + 3_600_000,
          }
        },
      })
      await s.set({
        accessToken: "expiring-soon",
        refreshToken: "rt1",
        expiresAt: Date.now() + 5_000,
      })
      const tok = await s.token()
      observe("session", { ok: calls === 1 && tok === "renewed" })
      return
    }

    if (h.kind === "external-watch-dedupe") {
      const storage = makeMemoryStorage()
      const s = createSession({ storage })
      const seen: Array<string | null> = []
      s.subscribe((t) => seen.push(t?.accessToken ?? null))
      await s.set({ accessToken: "a1" })
      storage.emitExternal("dobbykit-session", JSON.stringify({ accessToken: "a1" })) // echo: ignored
      storage.emitExternal("dobbykit-session", JSON.stringify({ accessToken: "a2" })) // change: emitted
      observe("session", {
        ok: seen.length === 2 && seen[0] === "a1" && seen[1] === "a2",
      })
      return
    }

    const fakeFetch: typeof fetch = async () =>
      h.httpStatus === 200
        ? new Response(
            JSON.stringify({
              access_token: "new_at",
              refresh_token: "new_rt",
              expires_in: h.expiresIn,
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          )
        : new Response("err", { status: h.httpStatus })

    const ref = tokenEndpointRefresh("https://api.example.test/auth/token", "cid", fakeFetch)
    try {
      const res = await ref({ accessToken: "old", refreshToken: "rt" })
      const ok =
        h.httpStatus === 200
          ? res?.accessToken === "new_at" && res?.refreshToken === "new_rt"
          : (h.httpStatus === 400 || h.httpStatus === 401) && res === null
      observe("session", { ok })
    } catch {
      observe("session", { ok: h.httpStatus === 500 || h.httpStatus === 503 })
    }
  },
  check: (_h, obs) => {
    const r = obs.find((o) => o.checkpoint === "session")?.value as { ok: boolean } | undefined
    if (!r) return violation("session", "missing observation", "session contract")
    if (!r.ok) return violation("session", "session invariant failed", "session contract")
    return pass
  },
  calibrations: [
    {
      name: "duplicate concurrent refreshes are caught",
      law: "session contract",
      history: { constructed: "concurrent refresh calls share one in-flight request" },
      corrupt: (t) =>
        t.map((o) => (o.checkpoint === "session" ? { ...o, value: { ok: false } } : o)),
    },
    {
      name: "stale refresh overwriting clear is caught",
      law: "session contract",
      history: { constructed: "clear during in-flight refresh discards stale refresh result" },
      corrupt: (t) =>
        t.map((o) => (o.checkpoint === "session" ? { ...o, value: { ok: false } } : o)),
    },
  ],
})

// ---------------------------------------------------------------- Property 3: ai/jev.ts

type JevCase =
  | "sensitive-blocked"
  | "no-key"
  | "invalid-request"
  | "pre-aborted"
  | "choice-confident"
  | "choice-low-confidence"
  | "choice-invalid-label"
  | "score-out-of-range"
  | "noul-confident-and-low"
  | "http-error-and-redaction"
  | "network-error-and-throwing-observer"
  | "batch-mixed"

type JevHistory = {
  kind: JevCase
  minConfidencePct: number
  answerConfidencePct: number
}

oracleProperty({
  id: "lib-search-session-ai-jev/jev fallback, sensitivity gate, confidence floor, and event redaction",
  owns: ["packages/ai/src/jev.ts#createJev"],
  law: {
    statement:
      "createJev enforces the sensitive gate before network calls, falls back without throwing on missing key, invalid request, abort, HTTP/network errors, invalid responses, and low confidence, swallows throwing onEvent callbacks, and emits redacted JevEvents containing no API key, state, or question text.",
    authority: "packages/ai/src/jev.ts#createJev",
    limits: "Uses stubbed JevFetch with deterministic JSON responses and synthetic secret strings.",
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom<JevCase>(
        "sensitive-blocked",
        "no-key",
        "invalid-request",
        "pre-aborted",
        "choice-confident",
        "choice-low-confidence",
        "choice-invalid-label",
        "score-out-of-range",
        "noul-confident-and-low",
        "http-error-and-redaction",
        "network-error-and-throwing-observer",
        "batch-mixed",
      ),
      minConfidencePct: fc.integer({ min: 70, max: 95 }),
      answerConfidencePct: fc.integer({ min: 50, max: 99 }),
    }),
    states: [
      "jev-sensitive-gate",
      "jev-pre-network-fallback",
      "jev-confident-pass",
      "jev-low-conf-fallback",
      "jev-invalid-resp",
      "jev-transport-err",
      "jev-batch",
    ],
    measured: [],
    runs: 120,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "sensitive call blocked without allowSensitive makes zero fetches",
        enters: ["jev-sensitive-gate"],
        build: (): JevHistory => ({
          kind: "sensitive-blocked",
          minConfidencePct: 90,
          answerConfidencePct: 99,
        }),
      },
      {
        name: "missing apiKey sets enabled=false and returns no_key",
        enters: ["jev-pre-network-fallback"],
        build: (): JevHistory => ({
          kind: "no-key",
          minConfidencePct: 90,
          answerConfidencePct: 99,
        }),
      },
      {
        name: "invalid request returns invalid_request with zero fetches",
        enters: ["jev-pre-network-fallback"],
        build: (): JevHistory => ({
          kind: "invalid-request",
          minConfidencePct: 90,
          answerConfidencePct: 99,
        }),
      },
      {
        name: "pre-aborted signal returns aborted with zero fetches",
        enters: ["jev-pre-network-fallback"],
        build: (): JevHistory => ({
          kind: "pre-aborted",
          minConfidencePct: 90,
          answerConfidencePct: 99,
        }),
      },
      {
        name: "choice above floor returns jev decision",
        enters: ["jev-confident-pass"],
        build: (): JevHistory => ({
          kind: "choice-confident",
          minConfidencePct: 80,
          answerConfidencePct: 95,
        }),
      },
      {
        name: "choice below floor falls back with answer and confidence",
        enters: ["jev-low-conf-fallback"],
        build: (): JevHistory => ({
          kind: "choice-low-confidence",
          minConfidencePct: 95,
          answerConfidencePct: 70,
        }),
      },
      {
        name: "choice outside offered labels returns invalid_response",
        enters: ["jev-invalid-resp"],
        build: (): JevHistory => ({
          kind: "choice-invalid-label",
          minConfidencePct: 80,
          answerConfidencePct: 99,
        }),
      },
      {
        name: "score outside levels range returns invalid_response",
        enters: ["jev-invalid-resp"],
        build: (): JevHistory => ({
          kind: "score-out-of-range",
          minConfidencePct: 80,
          answerConfidencePct: 99,
        }),
      },
      {
        name: "noul derives confidence from max(p, 1-p) and preserves probability",
        enters: ["jev-confident-pass"],
        build: (): JevHistory => ({
          kind: "noul-confident-and-low",
          minConfidencePct: 90,
          answerConfidencePct: 96,
        }),
      },
      {
        name: "HTTP error records status and redacts secrets from JevEvent",
        enters: ["jev-transport-err"],
        build: (): JevHistory => ({
          kind: "http-error-and-redaction",
          minConfidencePct: 90,
          answerConfidencePct: 95,
        }),
      },
      {
        name: "network error and throwing onEvent never reject",
        enters: ["jev-transport-err"],
        build: (): JevHistory => ({
          kind: "network-error-and-throwing-observer",
          minConfidencePct: 90,
          answerConfidencePct: 95,
        }),
      },
      {
        name: "batch evaluates mixed choice/score/noul in one request",
        enters: ["jev-batch"],
        build: (): JevHistory => ({
          kind: "batch-mixed",
          minConfidencePct: 85,
          answerConfidencePct: 96,
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: () => ({ ok: true }),
  reached: (h) => {
    switch (h.kind) {
      case "sensitive-blocked":
        return ["jev-sensitive-gate"]
      case "no-key":
      case "invalid-request":
      case "pre-aborted":
        return ["jev-pre-network-fallback"]
      case "choice-confident":
      case "noul-confident-and-low":
        return ["jev-confident-pass"]
      case "choice-low-confidence":
        return ["jev-low-conf-fallback"]
      case "choice-invalid-label":
      case "score-out-of-range":
        return ["jev-invalid-resp"]
      case "http-error-and-redaction":
      case "network-error-and-throwing-observer":
        return ["jev-transport-err"]
      case "batch-mixed":
        return ["jev-batch"]
    }
  },
  driver: async (h, observe) => {
    const SECRET_KEY = "jev_secret_tok_98765"
    const SECRET_STATE = "PRIVATE_ACCOUNT_NUMBER_12345"
    const SECRET_Q = "IS_THIS_FRAUD_QUESTION_XYZ"
    const events: JevEvent[] = []
    let fetchCalls = 0

    const isRedacted = (ev: JevEvent) => {
      const s = JSON.stringify(ev)
      return !s.includes(SECRET_KEY) && !s.includes(SECRET_STATE) && !s.includes(SECRET_Q)
    }

    if (h.kind === "sensitive-blocked") {
      const jev = createJev({
        apiKey: "",
        fetch: async () => {
          fetchCalls++
          throw new Error("should not fetch")
        },
        onEvent: (e) => events.push(e),
      })
      const d = await jev.noul({
        state: SECRET_STATE,
        question: SECRET_Q,
        sensitive: true,
        fallback: false,
      })
      observe("jev", {
        ok:
          fetchCalls === 0 &&
          d.source === "fallback" &&
          d.reason === "sensitive_not_allowed" &&
          events.length === 1 &&
          isRedacted(events[0] as JevEvent),
      })
      return
    }

    if (h.kind === "no-key") {
      const jev = createJev({
        apiKey: "   ",
        fetch: async () => {
          fetchCalls++
          throw new Error("should not fetch")
        },
      })
      const d = await jev.noul({
        state: SECRET_STATE,
        question: SECRET_Q,
        sensitive: false,
        fallback: true,
      })
      observe("jev", {
        ok:
          !jev.enabled &&
          fetchCalls === 0 &&
          d.source === "fallback" &&
          d.reason === "no_key" &&
          d.value === true,
      })
      return
    }

    if (h.kind === "invalid-request") {
      const jev = createJev({
        apiKey: SECRET_KEY,
        fetch: async () => {
          fetchCalls++
          throw new Error("should not fetch")
        },
      })
      const d = await jev.score({
        state: SECRET_STATE,
        question: SECRET_Q,
        sensitive: false,
        levels: ["only-one"],
        fallback: 0,
      })
      observe("jev", {
        ok: fetchCalls === 0 && d.source === "fallback" && d.reason === "invalid_request",
      })
      return
    }

    if (h.kind === "pre-aborted") {
      const ac = new AbortController()
      ac.abort()
      const jev = createJev({
        apiKey: SECRET_KEY,
        fetch: async () => {
          fetchCalls++
          throw new Error("should not fetch")
        },
      })
      const d = await jev.noul({
        state: SECRET_STATE,
        question: SECRET_Q,
        sensitive: false,
        fallback: false,
        signal: ac.signal,
      })
      observe("jev", {
        ok: fetchCalls === 0 && d.source === "fallback" && d.reason === "aborted",
      })
      return
    }

    const minConf = h.minConfidencePct / 100
    const highConf = Math.max(minConf, 0.96)
    const lowConf = Math.min(minConf - 0.1, 0.5)

    if (
      h.kind === "choice-confident" ||
      h.kind === "choice-low-confidence" ||
      h.kind === "choice-invalid-label"
    ) {
      const conf = h.kind === "choice-low-confidence" ? lowConf : highConf
      const choiceVal = h.kind === "choice-invalid-label" ? "hallucinated" : "billing"
      const jev = createJev({
        apiKey: SECRET_KEY,
        minConfidence: minConf,
        fetch: async () => {
          fetchCalls++
          return new Response(
            JSON.stringify({ answers: { result: { choice: choiceVal, confidence: conf } } }),
            { status: 200, headers: { "content-type": "application/json" } },
          )
        },
      })
      const d = await jev.choice({
        state: SECRET_STATE,
        question: SECRET_Q,
        sensitive: false,
        options: ["billing", "support", "other"] as const,
        fallback: "other",
      })
      const ok =
        h.kind === "choice-confident"
          ? d.source === "jev" && d.confident && d.value === "billing"
          : h.kind === "choice-low-confidence"
            ? d.source === "fallback" &&
              d.reason === "low_confidence" &&
              d.value === "other" &&
              d.answer === "billing"
            : d.source === "fallback" && d.reason === "invalid_response" && d.value === "other"
      observe("jev", { ok })
      return
    }

    if (h.kind === "score-out-of-range") {
      const jev = createJev({
        apiKey: SECRET_KEY,
        fetch: async () =>
          new Response(JSON.stringify({ answers: { result: { score: 99, confidence: 0.99 } } }), {
            status: 200,
          }),
      })
      const d = await jev.score({
        state: SECRET_STATE,
        question: SECRET_Q,
        sensitive: false,
        levels: ["low", "medium", "high"],
        fallback: 1,
      })
      observe("jev", {
        ok: d.source === "fallback" && d.reason === "invalid_response" && d.value === 1,
      })
      return
    }

    if (h.kind === "noul-confident-and-low") {
      const pLow = 0.02 // confidence = 0.98, answer = false
      const jev = createJev({
        apiKey: SECRET_KEY,
        minConfidence: minConf,
        fetch: async () =>
          new Response(JSON.stringify({ answers: { result: { noul: pLow } } }), { status: 200 }),
      })
      const d = await jev.noul({
        state: SECRET_STATE,
        question: SECRET_Q,
        sensitive: false,
        fallback: true,
      })
      observe("jev", {
        ok: d.source === "jev" && d.confident && d.value === false && d.probability === pLow,
      })
      return
    }

    if (h.kind === "http-error-and-redaction") {
      const jev = createJev({
        apiKey: SECRET_KEY,
        allowSensitive: true,
        fetch: async () => new Response(`echo ${SECRET_KEY}`, { status: 502 }),
        onEvent: (e) => events.push(e),
      })
      const d = await jev.noul({
        state: SECRET_STATE,
        question: SECRET_Q,
        sensitive: true,
        fallback: false,
      })
      observe("jev", {
        ok:
          d.source === "fallback" &&
          d.reason === "http_error" &&
          events.length === 1 &&
          events[0]?.status === 502 &&
          isRedacted(events[0] as JevEvent),
      })
      return
    }

    if (h.kind === "network-error-and-throwing-observer") {
      const jev = createJev({
        apiKey: SECRET_KEY,
        fetch: async () => {
          throw new Error(`socket failed with ${SECRET_KEY}`)
        },
        onEvent: () => {
          throw new Error("observer boom")
        },
      })
      const d = await jev.noul({
        state: SECRET_STATE,
        question: SECRET_Q,
        sensitive: false,
        fallback: true,
      })
      observe("jev", {
        ok: d.source === "fallback" && d.reason === "network_error" && d.value === true,
      })
      return
    }

    const jev = createJev({
      apiKey: SECRET_KEY,
      minConfidence: 0.85,
      fetch: async () => {
        fetchCalls++
        return new Response(
          JSON.stringify({
            answers: {
              cat: { choice: "bug", confidence: 0.97 },
              sev: { score: 2, confidence: 0.96 },
              urgent: { noul: 0.92 },
            },
          }),
          { status: 200 },
        )
      },
      onEvent: (e) => events.push(e),
    })
    const res = await jev.batch({
      state: SECRET_STATE,
      sensitive: false,
      questions: {
        cat: {
          type: "choice",
          question: SECRET_Q,
          options: ["bug", "feat"] as const,
          fallback: "feat",
        },
        sev: { type: "score", question: SECRET_Q, levels: ["p2", "p1", "p0"], fallback: 0 },
        urgent: { type: "noul", question: SECRET_Q, fallback: false },
      },
    })
    observe("jev", {
      ok:
        fetchCalls === 1 &&
        res.cat.source === "jev" &&
        res.cat.value === "bug" &&
        res.sev.source === "jev" &&
        res.sev.value === 2 &&
        res.urgent.source === "jev" &&
        res.urgent.value === true &&
        events.length === 3 &&
        events.every(isRedacted),
    })
  },
  check: (_h, obs) => {
    const r = obs.find((o) => o.checkpoint === "jev")?.value as { ok: boolean } | undefined
    if (!r) return violation("jev", "missing observation", "jev contract")
    if (!r.ok) return violation("jev", "jev invariant failed", "jev contract")
    return pass
  },
  calibrations: [
    {
      name: "sensitive call leaking to network is caught",
      law: "jev contract",
      history: { constructed: "sensitive call blocked without allowSensitive makes zero fetches" },
      corrupt: (t) => t.map((o) => (o.checkpoint === "jev" ? { ...o, value: { ok: false } } : o)),
    },
    {
      name: "low confidence accepted is caught",
      law: "jev contract",
      history: { constructed: "choice below floor falls back with answer and confidence" },
      corrupt: (t) => t.map((o) => (o.checkpoint === "jev" ? { ...o, value: { ok: false } } : o)),
    },
  ],
})
