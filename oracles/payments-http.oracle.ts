/**
 * This oracle owns `@dobbykit/payments`'s shared HTTP/crypto/money/gateway helpers and the
 * `createPayments` orchestrator (checkout routing, outage-only failover, idempotency, webhook
 * verification, deduplication, monotonic status transitions, and ledger postings).
 * Owns: packages/payments/src/http.ts#request,
 *   packages/payments/src/http.ts#withQuery,
 *   packages/payments/src/http.ts#formEncode,
 *   packages/payments/src/http.ts#hmac,
 *   packages/payments/src/http.ts#safeEqual,
 *   packages/payments/src/http.ts#checkTimestamp,
 *   packages/payments/src/http.ts#toMajor,
 *   packages/payments/src/http.ts#toMinor,
 *   packages/payments/src/http.ts#defineGateway,
 *   packages/payments/src/http.ts#jsonRaw,
 *   packages/payments/src/payments.ts#createPayments
 *
 * Laws:
 * 1. `request retry and error mapping`: `request` retries only network errors, 429, and 5xx when
 *    `retryable: true`; never retries 402/404/4xx or when `retryable: false`; maps HTTP status
 *    codes to canonical `PaymentsErrorCode` values; parses JSON, plain text, or empty 2xx bodies.
 * 2. `hmac, safeEqual, and timestamp verification`: `hmac` + `safeEqual` accept matching signatures
 *    and reject mutated payloads or secrets; `checkTimestamp` accepts within tolerance and rejects
 *    stale, future, or non-finite timestamps with `BAD_SIGNATURE`.
 * 3. `minor-major round-trip and malformed amounts`: `toMinor(toMajor(n, c), c) === n` (no `-0`)
 *    across 0-, 2-, and 3-decimal ISO 4217 currencies; excess decimals and non-numeric / empty
 *    strings throw `BAD_INPUT`.
 * 4. `defineGateway capability and input guards`: unsupported features, missing idempotency keys,
 *    non-positive or fractional amounts, unsupported methods/currencies, and partial refunds
 *    without `partialRefunds` reject before calling the adapter implementation.
 * 5. `checkout routing, failover, and idempotency`: `createPayments().checkout` fails over only on
 *    `GATEWAY_UNAVAILABLE` (never on `DECLINED` or `GATEWAY_ERROR`), respects `idempotency` on
 *    retries, and persists `"created"` payment records in the store.
 * 6. `webhook verification, deduplication, and monotonic state machine`: `handleWebhook` returns
 *    400 on bad signature and 404 on unknown gateway, deduplicates repeated `(gateway, id)`
 *    deliveries, enforces monotonic `RANK` status transitions, applies partial/full refunds, and
 *    keeps double-entry ledger postings balanced and replay-idempotent.
 * 7. `withQuery, formEncode, and jsonRaw request assembly`: `withQuery` appends only defined
 *    query entries using `?` or `&`, `formEncode` flattens nested objects/arrays while skipping
 *    nullish values, and `jsonRaw` uppercases methods, sets `content-type: application/json` only
 *    when `body !== undefined`, retries only `GET` or keyed writes, and preserves `gateway` on
 *    mapped HTTP errors.
 *
 * Authority: `packages/payments/src/http.ts` and `packages/payments/src/payments.ts`.
 */

import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { isPaymentsError, PaymentsError } from "../packages/payments/src/errors.ts"
import {
  badSignature,
  checkTimestamp,
  defineGateway,
  formEncode,
  hmac,
  jsonRaw,
  request,
  safeEqual,
  toMajor,
  toMinor,
  withQuery,
} from "../packages/payments/src/http.ts"
import { balance } from "../packages/payments/src/ledger.ts"
import { createPayments, type IdempotencyRunner } from "../packages/payments/src/payments.ts"
import { memoryStore } from "../packages/payments/src/store.ts"
import type { Event, PaymentGateway, PaymentStatus } from "../packages/payments/src/types.ts"

// ── Law 1: request retry and error mapping ───────────────────────────────────

type ResponseOutcome =
  | "ok-json"
  | "ok-text"
  | "ok-empty"
  | "400"
  | "402"
  | "404"
  | "429"
  | "500"
  | "503"
  | "network"

type RequestHistory = {
  outcomes: ResponseOutcome[]
  retryable: boolean
  retries: number
}

type RequestSnap = {
  calls: number
  ok: boolean
  body: unknown
  errorCode: string | null
  errorRetryable: boolean | null
}

function modelRequest(h: RequestHistory): RequestSnap {
  const maxAttempts = h.retryable ? h.retries + 1 : 1
  let calls = 0
  let lastCode = "GATEWAY_UNAVAILABLE"

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    calls++
    const outcome = h.outcomes[attempt] ?? h.outcomes[h.outcomes.length - 1] ?? "500"
    if (outcome === "ok-json") {
      return { calls, ok: true, body: { ok: true, attempt }, errorCode: null, errorRetryable: null }
    }
    if (outcome === "ok-text") {
      return { calls, ok: true, body: "plain-text-ok", errorCode: null, errorRetryable: null }
    }
    if (outcome === "ok-empty") {
      return { calls, ok: true, body: null, errorCode: null, errorRetryable: null }
    }
    if (outcome === "network" || outcome === "429" || outcome === "500" || outcome === "503") {
      lastCode = "GATEWAY_UNAVAILABLE"
      continue
    }
    if (outcome === "402") {
      return { calls, ok: false, body: null, errorCode: "DECLINED", errorRetryable: false }
    }
    if (outcome === "404") {
      return { calls, ok: false, body: null, errorCode: "NOT_FOUND", errorRetryable: false }
    }
    return { calls, ok: false, body: null, errorCode: "GATEWAY_ERROR", errorRetryable: false }
  }
  return {
    calls,
    ok: false,
    body: null,
    errorCode: lastCode,
    errorRetryable: lastCode === "GATEWAY_UNAVAILABLE",
  }
}

const OUTCOMES: readonly ResponseOutcome[] = [
  "ok-json",
  "ok-text",
  "ok-empty",
  "400",
  "402",
  "404",
  "429",
  "500",
  "503",
  "network",
]

oracleProperty<RequestHistory, RequestHistory, RequestSnap>({
  id: "payments-http/request retry and error mapping",
  owns: ["packages/payments/src/http.ts#request"],
  law: {
    statement:
      "request retries only network errors, 429, and 5xx when retryable is true, never retries 402/404/4xx or non-retryable calls, maps status codes to PaymentsErrorCode, and parses JSON/text/empty 2xx bodies.",
    authority: "packages/payments/src/http.ts#request",
    limits: "Uses retryDelayMs: 0 with mocked fetch responses.",
  },
  histories: {
    arbitrary: fc.record({
      outcomes: fc.array(fc.constantFrom(...OUTCOMES), { minLength: 1, maxLength: 4 }),
      retryable: fc.boolean(),
      retries: fc.integer({ min: 0, max: 2 }),
    }),
    states: [
      "ok-json",
      "ok-malformed-json",
      "ok-empty",
      "retried-recovery",
      "exhausted-outage",
      "non-retryable-outage",
      "declined-no-retry",
      "not-found-no-retry",
      "client-error-no-retry",
    ],
    measured: [],
    runs: 150,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "200 JSON body",
        enters: ["ok-json"],
        build: () => ({ outcomes: ["ok-json"], retryable: false, retries: 2 }),
      },
      {
        name: "200 non-JSON text body",
        enters: ["ok-malformed-json"],
        build: () => ({ outcomes: ["ok-text"], retryable: false, retries: 2 }),
      },
      {
        name: "204 empty body",
        enters: ["ok-empty"],
        build: () => ({ outcomes: ["ok-empty"], retryable: false, retries: 2 }),
      },
      {
        name: "retry recovers after 503",
        enters: ["retried-recovery"],
        build: () => ({ outcomes: ["503", "ok-json"], retryable: true, retries: 2 }),
      },
      {
        name: "retries exhausted on 429 and network",
        enters: ["exhausted-outage"],
        build: () => ({ outcomes: ["429", "network", "500"], retryable: true, retries: 2 }),
      },
      {
        name: "non-retryable stops after first outage",
        enters: ["non-retryable-outage"],
        build: () => ({ outcomes: ["500", "ok-json"], retryable: false, retries: 2 }),
      },
      {
        name: "402 decline never retried",
        enters: ["declined-no-retry"],
        build: () => ({ outcomes: ["402", "ok-json"], retryable: true, retries: 2 }),
      },
      {
        name: "404 not found never retried",
        enters: ["not-found-no-retry"],
        build: () => ({ outcomes: ["404", "ok-json"], retryable: true, retries: 2 }),
      },
      {
        name: "400 client error never retried",
        enters: ["client-error-no-retry"],
        build: () => ({ outcomes: ["400", "ok-json"], retryable: true, retries: 2 }),
      },
    ],
  },
  resolve: (h) => h,
  model: modelRequest,
  reached: (h) => {
    const exp = modelRequest(h)
    const first = h.outcomes[0]
    const out: string[] = []
    if (exp.ok && exp.calls === 1 && first === "ok-json") out.push("ok-json")
    if (exp.ok && first === "ok-text") out.push("ok-malformed-json")
    if (exp.ok && first === "ok-empty") out.push("ok-empty")
    if (exp.ok && exp.calls > 1) out.push("retried-recovery")
    if (!exp.ok && exp.errorCode === "GATEWAY_UNAVAILABLE" && h.retryable && h.retries > 0)
      out.push("exhausted-outage")
    if (!exp.ok && exp.errorCode === "GATEWAY_UNAVAILABLE" && !h.retryable)
      out.push("non-retryable-outage")
    if (!exp.ok && exp.errorCode === "DECLINED") out.push("declined-no-retry")
    if (!exp.ok && exp.errorCode === "NOT_FOUND") out.push("not-found-no-retry")
    if (!exp.ok && exp.errorCode === "GATEWAY_ERROR") out.push("client-error-no-retry")
    return out
  },
  driver: async (h, observe) => {
    let calls = 0
    const mockFetch = (async () => {
      const attempt = calls
      calls++
      const outcome = h.outcomes[attempt] ?? h.outcomes[h.outcomes.length - 1] ?? "500"
      if (outcome === "network") throw new Error("ECONNRESET")
      if (outcome === "ok-json") return Response.json({ ok: true, attempt }, { status: 200 })
      if (outcome === "ok-text") return new Response("plain-text-ok", { status: 200 })
      if (outcome === "ok-empty") return new Response(null, { status: 204 })
      const status = Number(outcome)
      return Response.json({ error: `err_${status}` }, { status })
    }) as unknown as typeof fetch

    try {
      const body = await request(
        {
          gateway: "testgw",
          method: "POST",
          url: "https://api.example.test/v1/charges",
          retryable: h.retryable,
        },
        { fetch: mockFetch, retries: h.retries, retryDelayMs: 0 },
      )
      observe("req", {
        calls,
        ok: true,
        body,
        errorCode: null,
        errorRetryable: null,
      } satisfies RequestSnap)
    } catch (err) {
      observe("req", {
        calls,
        ok: false,
        body: null,
        errorCode: isPaymentsError(err) ? err.code : String(err),
        errorRetryable: isPaymentsError(err) ? err.retryable : null,
      } satisfies RequestSnap)
    }
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "req")?.value as RequestSnap | undefined
    if (!actual) return violation("req", "missing observation", "request retry and error mapping")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation(
        "req",
        "request outcome or retry count diverged from model",
        "request retry and error mapping",
        { actual, expected },
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "retrying a 402 decline is detected",
      law: "request retry and error mapping",
      history: { constructed: "402 decline never retried" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "req"
            ? {
                ...o,
                value: {
                  calls: 2,
                  ok: true,
                  body: { ok: true, attempt: 1 },
                  errorCode: null,
                  errorRetryable: null,
                },
              }
            : o,
        ),
    },
    {
      name: "mapping 402 to GATEWAY_ERROR is detected",
      law: "request retry and error mapping",
      history: { constructed: "402 decline never retried" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "req"
            ? { ...o, value: { ...(o.value as RequestSnap), errorCode: "GATEWAY_ERROR" } }
            : o,
        ),
    },
  ],
})

// ── Law 2: HMAC, safeEqual, and timestamp verification ───────────────────────

type CryptoHistory = {
  algo: "SHA-256" | "SHA-512"
  encoding: "hex" | "base64"
  secret: string
  payload: string
  sigTamper: "none" | "body" | "secret"
  tsMode: "fresh" | "boundary" | "expired" | "future" | "nan"
}

type CryptoExpected = {
  sigMatches: boolean
  tsAccepted: boolean
}

oracleProperty<CryptoHistory, CryptoHistory, CryptoExpected>({
  id: "payments-http/hmac, safeEqual, and timestamp verification",
  owns: [
    "packages/payments/src/http.ts#hmac",
    "packages/payments/src/http.ts#safeEqual",
    "packages/payments/src/http.ts#checkTimestamp",
  ],
  law: {
    statement:
      "hmac + safeEqual accept identical signatures and reject tampered bodies or secrets; checkTimestamp accepts timestamps within tolerance and throws BAD_SIGNATURE outside tolerance or on non-finite values.",
    authority: "packages/payments/src/http.ts#hmac, #safeEqual, #checkTimestamp",
    limits: "Uses fixed clock base 1_700_000_000s with 300s tolerance.",
  },
  histories: {
    arbitrary: fc.record({
      algo: fc.constantFrom("SHA-256" as const, "SHA-512" as const),
      encoding: fc.constantFrom("hex" as const, "base64" as const),
      secret: fc.string({ minLength: 4, maxLength: 32 }),
      payload: fc.string({ minLength: 1, maxLength: 80 }),
      sigTamper: fc.constantFrom("none" as const, "body" as const, "secret" as const),
      tsMode: fc.constantFrom(
        "fresh" as const,
        "boundary" as const,
        "expired" as const,
        "future" as const,
        "nan" as const,
      ),
    }),
    states: [
      "valid-sig-and-ts",
      "tampered-body",
      "wrong-secret",
      "expired-ts",
      "future-ts",
      "non-finite-ts",
    ],
    measured: [],
    runs: 100,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "valid signature and fresh timestamp",
        enters: ["valid-sig-and-ts"],
        build: () => ({
          algo: "SHA-256",
          encoding: "hex",
          secret: "whsec_test_1234",
          payload: '{"id":"evt_1"}',
          sigTamper: "none",
          tsMode: "fresh",
        }),
      },
      {
        name: "tampered body rejected",
        enters: ["tampered-body"],
        build: () => ({
          algo: "SHA-256",
          encoding: "hex",
          secret: "whsec_test_1234",
          payload: '{"id":"evt_1"}',
          sigTamper: "body",
          tsMode: "fresh",
        }),
      },
      {
        name: "wrong secret rejected",
        enters: ["wrong-secret"],
        build: () => ({
          algo: "SHA-512",
          encoding: "base64",
          secret: "whsec_test_1234",
          payload: '{"id":"evt_1"}',
          sigTamper: "secret",
          tsMode: "boundary",
        }),
      },
      {
        name: "expired timestamp rejected",
        enters: ["expired-ts"],
        build: () => ({
          algo: "SHA-256",
          encoding: "hex",
          secret: "whsec_test_1234",
          payload: '{"id":"evt_1"}',
          sigTamper: "none",
          tsMode: "expired",
        }),
      },
      {
        name: "future timestamp rejected",
        enters: ["future-ts"],
        build: () => ({
          algo: "SHA-256",
          encoding: "hex",
          secret: "whsec_test_1234",
          payload: '{"id":"evt_1"}',
          sigTamper: "none",
          tsMode: "future",
        }),
      },
      {
        name: "non-finite timestamp rejected",
        enters: ["non-finite-ts"],
        build: () => ({
          algo: "SHA-256",
          encoding: "hex",
          secret: "whsec_test_1234",
          payload: '{"id":"evt_1"}',
          sigTamper: "none",
          tsMode: "nan",
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => ({
    sigMatches: h.sigTamper === "none",
    tsAccepted: h.tsMode === "fresh" || h.tsMode === "boundary",
  }),
  reached: (h) => [
    ...(h.sigTamper === "none" && (h.tsMode === "fresh" || h.tsMode === "boundary")
      ? ["valid-sig-and-ts"]
      : []),
    ...(h.sigTamper === "body" ? ["tampered-body"] : []),
    ...(h.sigTamper === "secret" ? ["wrong-secret"] : []),
    ...(h.tsMode === "expired" ? ["expired-ts"] : []),
    ...(h.tsMode === "future" ? ["future-ts"] : []),
    ...(h.tsMode === "nan" ? ["non-finite-ts"] : []),
  ],
  driver: async (h, observe) => {
    const expectedSig = await hmac(h.algo, h.secret, h.payload, h.encoding)
    const candidateSig =
      h.sigTamper === "none"
        ? await hmac(h.algo, h.secret, h.payload, h.encoding)
        : h.sigTamper === "body"
          ? await hmac(h.algo, h.secret, `${h.payload}!`, h.encoding)
          : await hmac(h.algo, `${h.secret}_other`, h.payload, h.encoding)
    const sigMatches = safeEqual(expectedSig, candidateSig)

    const nowSec = 1_700_000_000
    const ts =
      h.tsMode === "fresh"
        ? nowSec - 10
        : h.tsMode === "boundary"
          ? nowSec - 300
          : h.tsMode === "expired"
            ? nowSec - 301
            : h.tsMode === "future"
              ? nowSec + 301
              : Number.NaN
    let tsAccepted = true
    let tsErrCode: string | null = null
    try {
      checkTimestamp("testgw", ts, { toleranceSeconds: 300, now: () => nowSec * 1000 })
    } catch (err) {
      tsAccepted = false
      tsErrCode = isPaymentsError(err) ? err.code : String(err)
    }
    observe("crypto", { sigMatches, tsAccepted, tsErrCode })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "crypto")?.value as
      | { sigMatches: boolean; tsAccepted: boolean; tsErrCode: string | null }
      | undefined
    if (!actual) return violation("crypto", "missing observation", "webhook crypto")
    if (actual.sigMatches !== expected.sigMatches) {
      return violation("crypto", "hmac/safeEqual mismatch", "webhook crypto", { actual, expected })
    }
    if (actual.tsAccepted !== expected.tsAccepted) {
      return violation("crypto", "checkTimestamp decision mismatch", "webhook crypto", {
        actual,
        expected,
      })
    }
    if (!expected.tsAccepted && actual.tsErrCode !== "BAD_SIGNATURE") {
      return violation(
        "crypto",
        "rejected timestamp did not throw BAD_SIGNATURE",
        "webhook crypto",
        {
          actual,
        },
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "accepting tampered body detected",
      law: "webhook crypto",
      history: { constructed: "tampered body rejected" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "crypto"
            ? { ...o, value: { sigMatches: true, tsAccepted: true, tsErrCode: null } }
            : o,
        ),
    },
    {
      name: "accepting expired timestamp detected",
      law: "webhook crypto",
      history: { constructed: "expired timestamp rejected" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "crypto"
            ? { ...o, value: { sigMatches: true, tsAccepted: true, tsErrCode: null } }
            : o,
        ),
    },
  ],
})

// ── Law 3: minor-major round-trip and malformed amounts ──────────────────────

type MoneyHistory =
  | { kind: "roundtrip"; amount: number; currency: "JPY" | "KRW" | "INR" | "USD" | "BHD" | "KWD" }
  | { kind: "excess-decimals"; currency: "JPY" | "INR" | "BHD" }
  | { kind: "malformed"; raw: string; currency: "INR" | "USD" | "JPY" }

oracleProperty<MoneyHistory, MoneyHistory, { expectValid: boolean; expectedMinor: number | null }>({
  id: "payments-http/minor-major round-trip and malformed amounts",
  owns: ["packages/payments/src/http.ts#toMajor", "packages/payments/src/http.ts#toMinor"],
  law: {
    statement:
      "toMinor(toMajor(n, currency), currency) === n (never -0) for all safe integers across 0/2/3-decimal currencies, while excess decimals and non-numeric/empty strings throw BAD_INPUT.",
    authority: "packages/payments/src/http.ts#toMajor, #toMinor",
    limits: "Tests representative 0-, 2-, and 3-decimal ISO 4217 currencies.",
  },
  histories: {
    arbitrary: fc.oneof<MoneyHistory>(
      fc.record({
        kind: fc.constant("roundtrip" as const),
        amount: fc.integer({ min: -10_000_000, max: 10_000_000 }),
        currency: fc.constantFrom(
          "JPY" as const,
          "KRW" as const,
          "INR" as const,
          "USD" as const,
          "BHD" as const,
          "KWD" as const,
        ),
      }),
      fc.record({
        kind: fc.constant("excess-decimals" as const),
        currency: fc.constantFrom("JPY" as const, "INR" as const, "BHD" as const),
      }),
      fc.record({
        kind: fc.constant("malformed" as const),
        raw: fc.constantFrom("", "   ", ".", "-", "-.", "abc", "12.3.4", "NaN"),
        currency: fc.constantFrom("INR" as const, "USD" as const, "JPY" as const),
      }),
    ),
    states: [
      "zero-decimal",
      "two-decimal",
      "three-decimal",
      "negative",
      "zero",
      "excess-decimals",
      "malformed-string",
    ],
    measured: [],
    runs: 150,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "zero-decimal JPY round-trip",
        enters: ["zero-decimal"],
        build: () => ({ kind: "roundtrip", amount: 500, currency: "JPY" }),
      },
      {
        name: "two-decimal INR round-trip",
        enters: ["two-decimal"],
        build: () => ({ kind: "roundtrip", amount: 1015, currency: "INR" }),
      },
      {
        name: "three-decimal BHD round-trip",
        enters: ["three-decimal"],
        build: () => ({ kind: "roundtrip", amount: 1234, currency: "BHD" }),
      },
      {
        name: "negative amount round-trip",
        enters: ["negative"],
        build: () => ({ kind: "roundtrip", amount: -29, currency: "USD" }),
      },
      {
        name: "zero amount round-trip",
        enters: ["zero"],
        build: () => ({ kind: "roundtrip", amount: 0, currency: "USD" }),
      },
      {
        name: "excess decimals rejected",
        enters: ["excess-decimals"],
        build: () => ({ kind: "excess-decimals", currency: "INR" }),
      },
      {
        name: "empty string rejected",
        enters: ["malformed-string"],
        build: () => ({ kind: "malformed", raw: "", currency: "USD" }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) =>
    h.kind === "roundtrip"
      ? { expectValid: true, expectedMinor: h.amount }
      : { expectValid: false, expectedMinor: null },
  reached: (h) => {
    if (h.kind === "excess-decimals") return ["excess-decimals"]
    if (h.kind === "malformed") return ["malformed-string"]
    const out: string[] = []
    if (h.currency === "JPY" || h.currency === "KRW") out.push("zero-decimal")
    if (h.currency === "INR" || h.currency === "USD") out.push("two-decimal")
    if (h.currency === "BHD" || h.currency === "KWD") out.push("three-decimal")
    if (h.amount < 0) out.push("negative")
    if (h.amount === 0) out.push("zero")
    return out
  },
  driver: (h, observe) => {
    if (h.kind === "roundtrip") {
      const major = toMajor(h.amount, h.currency)
      const back = toMinor(major, h.currency)
      const negZeroCheck = toMinor("-0", h.currency)
      observe("money", {
        ok: true,
        minor: back,
        isNegZero: Object.is(back, -0) || Object.is(negZeroCheck, -0),
        errorCode: null,
      })
      return
    }
    const raw =
      h.kind === "excess-decimals"
        ? h.currency === "JPY"
          ? "10.5"
          : h.currency === "INR"
            ? "10.125"
            : "10.1234"
        : h.raw
    try {
      const minor = toMinor(raw, h.currency)
      observe("money", { ok: true, minor, isNegZero: Object.is(minor, -0), errorCode: null })
    } catch (err) {
      observe("money", {
        ok: false,
        minor: null,
        isNegZero: false,
        errorCode: isPaymentsError(err) ? err.code : String(err),
      })
    }
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "money")?.value as
      | { ok: boolean; minor: number | null; isNegZero: boolean; errorCode: string | null }
      | undefined
    if (!actual) return violation("money", "missing observation", "money conversion")
    if (expected.expectValid) {
      if (!actual.ok || actual.minor !== expected.expectedMinor || actual.isNegZero) {
        return violation("money", "minor/major round-trip failed", "money conversion", {
          actual,
          expected,
        })
      }
      return pass
    }
    if (actual.ok || actual.errorCode !== "BAD_INPUT") {
      return violation(
        "money",
        "invalid amount was not rejected with BAD_INPUT",
        "money conversion",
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
      name: "accepting empty string as 0 detected",
      law: "money conversion",
      history: { constructed: "empty string rejected" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "money"
            ? { ...o, value: { ok: true, minor: 0, isNegZero: false, errorCode: null } }
            : o,
        ),
    },
  ],
})

// ── Law 4: defineGateway capability and input guards ─────────────────────────

type GuardCase =
  | "allowed-checkout"
  | "missing-key"
  | "bad-amount"
  | "unsupported-method"
  | "unsupported-currency"
  | "unsupported-feature"
  | "unsupported-webhook"
  | "partial-refund-blocked"

type GuardHistory = {
  kind: GuardCase
  amount: number
}

oracleProperty<GuardHistory, GuardHistory, { expectCalls: number; errorCode: string | null }>({
  id: "payments-http/defineGateway capability and input guards",
  owns: ["packages/payments/src/http.ts#defineGateway"],
  law: {
    statement:
      "defineGateway rejects unsupported features, missing idempotency keys, non-positive/non-integer amounts, unsupported methods/currencies, and partial refunds without partialRefunds before invoking the adapter implementation.",
    authority: "packages/payments/src/http.ts#defineGateway",
    limits: "Uses a stubbed adapter implementation counting invocations.",
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom<GuardCase>(
        "allowed-checkout",
        "missing-key",
        "bad-amount",
        "unsupported-method",
        "unsupported-currency",
        "unsupported-feature",
        "unsupported-webhook",
        "partial-refund-blocked",
      ),
      amount: fc.integer({ min: 1, max: 50_000 }),
    }),
    states: [
      "allowed-checkout",
      "missing-key",
      "bad-amount",
      "unsupported-method",
      "unsupported-currency",
      "unsupported-feature",
      "unsupported-webhook",
      "partial-refund-blocked",
    ],
    measured: [],
    runs: 70,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "valid checkout reaches impl",
        enters: ["allowed-checkout"],
        build: () => ({ kind: "allowed-checkout", amount: 500 }),
      },
      {
        name: "missing idempotencyKey blocked",
        enters: ["missing-key"],
        build: () => ({ kind: "missing-key", amount: 500 }),
      },
      {
        name: "non-positive or float amount blocked",
        enters: ["bad-amount"],
        build: () => ({ kind: "bad-amount", amount: 500 }),
      },
      {
        name: "unsupported payment method blocked",
        enters: ["unsupported-method"],
        build: () => ({ kind: "unsupported-method", amount: 500 }),
      },
      {
        name: "unsupported currency blocked",
        enters: ["unsupported-currency"],
        build: () => ({ kind: "unsupported-currency", amount: 500 }),
      },
      {
        name: "unsupported feature blocked",
        enters: ["unsupported-feature"],
        build: () => ({ kind: "unsupported-feature", amount: 500 }),
      },
      {
        name: "verifyWebhook without webhooks capability blocked",
        enters: ["unsupported-webhook"],
        build: () => ({ kind: "unsupported-webhook", amount: 500 }),
      },
      {
        name: "partial refund without capability blocked",
        enters: ["partial-refund-blocked"],
        build: () => ({ kind: "partial-refund-blocked", amount: 500 }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => {
    switch (h.kind) {
      case "allowed-checkout":
        return { expectCalls: 1, errorCode: null }
      case "missing-key":
        return { expectCalls: 0, errorCode: "IDEMPOTENCY_KEY_REQUIRED" }
      case "bad-amount":
        return { expectCalls: 0, errorCode: "BAD_INPUT" }
      default:
        return { expectCalls: 0, errorCode: "UNSUPPORTED" }
    }
  },
  reached: (h) => [h.kind],
  driver: async (h, observe) => {
    let calls = 0
    const gw = defineGateway(
      "stub",
      {
        methods: ["card"],
        features: ["refunds"],
        currencies: ["USD"],
      },
      {
        raw: async () => null,
        createCheckout: async (input) => {
          calls++
          return {
            gateway: "stub",
            gatewayId: "chk_1",
            amount: input.amount,
            currency: input.currency,
            raw: {},
          }
        },
        refund: async (paymentId, input) => {
          calls++
          return {
            gateway: "stub",
            gatewayId: "rf_1",
            paymentId,
            amount: input.amount ?? 100,
            currency: "USD",
            status: "processed",
            createdAt: new Date(),
            raw: {},
          }
        },
        createPayout: async () => {
          calls++
          throw new Error("should not be called")
        },
        verifyWebhook: async () => {
          calls++
          throw new Error("should not be called")
        },
      },
    )

    let errorCode: string | null = null
    try {
      if (h.kind === "allowed-checkout") {
        await gw.createCheckout({
          amount: h.amount,
          currency: "USD",
          method: "card",
          idempotencyKey: "k1",
        })
      } else if (h.kind === "missing-key") {
        await gw.createCheckout({
          amount: h.amount,
          currency: "USD",
          method: "card",
          idempotencyKey: "",
        })
      } else if (h.kind === "bad-amount") {
        await gw.createCheckout({
          amount: h.amount % 2 === 0 ? 0 : 12.5,
          currency: "USD",
          method: "card",
          idempotencyKey: "k1",
        })
      } else if (h.kind === "unsupported-method") {
        await gw.createCheckout({
          amount: h.amount,
          currency: "USD",
          method: "upi",
          idempotencyKey: "k1",
        })
      } else if (h.kind === "unsupported-currency") {
        await gw.createCheckout({
          amount: h.amount,
          currency: "INR",
          method: "card",
          idempotencyKey: "k1",
        })
      } else if (h.kind === "unsupported-feature") {
        await gw.createPayout({
          amount: h.amount,
          currency: "USD",
          destination: "dest_1",
          idempotencyKey: "k1",
        })
      } else if (h.kind === "unsupported-webhook") {
        await gw.verifyWebhook(new Request("https://example.test/webhooks", { method: "POST" }))
      } else {
        await gw.refund("pay_1", { amount: h.amount, idempotencyKey: "k1" })
      }
    } catch (err) {
      errorCode = isPaymentsError(err) ? err.code : String(err)
    }
    observe("guard", { calls, errorCode })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "guard")?.value as
      | { calls: number; errorCode: string | null }
      | undefined
    if (!actual) return violation("guard", "missing observation", "defineGateway guards")
    if (actual.calls !== expected.expectCalls || actual.errorCode !== expected.errorCode) {
      return violation("guard", "guard behavior diverged from model", "defineGateway guards", {
        actual,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "calling impl despite missing idempotency key detected",
      law: "defineGateway guards",
      history: { constructed: "missing idempotencyKey blocked" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "guard" ? { ...o, value: { calls: 1, errorCode: null } } : o,
        ),
    },
    {
      name: "calling verifyWebhook despite missing webhooks capability detected",
      law: "defineGateway guards",
      history: { constructed: "verifyWebhook without webhooks capability blocked" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "guard" ? { ...o, value: { calls: 1, errorCode: null } } : o,
        ),
    },
  ],
})

// ── Law 5: checkout routing, failover, and idempotency ───────────────────────

type PrimaryBehavior = "ok" | "outage" | "declined" | "gateway-error"

type CheckoutHistory = {
  primary: PrimaryBehavior
  fallbackEnabled: boolean
  repeatSameKey: boolean
  amount: number
}

type CheckoutExpected = {
  ok: boolean
  gateway: string | null
  errorCode: string | null
  primaryCalls: number
  secondaryCalls: number
  storedCount: number
}

function modelCheckout(h: CheckoutHistory): CheckoutExpected {
  if (h.primary === "ok") {
    return {
      ok: true,
      gateway: "primary",
      errorCode: null,
      primaryCalls: 1,
      secondaryCalls: 0,
      storedCount: 1,
    }
  }
  if (h.primary === "outage") {
    if (h.fallbackEnabled) {
      return {
        ok: true,
        gateway: "secondary",
        errorCode: null,
        primaryCalls: 1,
        secondaryCalls: 1,
        storedCount: 1,
      }
    }
    return {
      ok: false,
      gateway: null,
      errorCode: "GATEWAY_UNAVAILABLE",
      primaryCalls: h.repeatSameKey ? 2 : 1,
      secondaryCalls: 0,
      storedCount: 0,
    }
  }
  const code = h.primary === "declined" ? "DECLINED" : "GATEWAY_ERROR"
  return {
    ok: false,
    gateway: null,
    errorCode: code,
    primaryCalls: h.repeatSameKey ? 2 : 1,
    secondaryCalls: 0,
    storedCount: 0,
  }
}

function makeFakeGateway(
  name: string,
  behavior: PrimaryBehavior,
  onCall: () => void,
): PaymentGateway {
  return defineGateway(
    name,
    { methods: ["card"], features: ["refunds", "webhooks"], currencies: ["USD"] },
    {
      raw: async () => null,
      createCheckout: async (input) => {
        onCall()
        if (behavior === "outage")
          throw new PaymentsError("GATEWAY_UNAVAILABLE", `${name} down`, { gateway: name })
        if (behavior === "declined")
          throw new PaymentsError("DECLINED", `${name} declined`, { gateway: name })
        if (behavior === "gateway-error")
          throw new PaymentsError("GATEWAY_ERROR", `${name} 400`, { gateway: name })
        return {
          gateway: name,
          gatewayId: `${name}_chk_1`,
          amount: input.amount,
          currency: input.currency,
          raw: {},
        }
      },
    },
  )
}

oracleProperty<CheckoutHistory, CheckoutHistory, CheckoutExpected>({
  id: "payments-http/checkout routing, failover, and idempotency",
  owns: ["packages/payments/src/payments.ts#createPayments"],
  law: {
    statement:
      "checkout fails over to fallback gateways only on GATEWAY_UNAVAILABLE (never on DECLINED or GATEWAY_ERROR), deduplicates successful retries by idempotencyKey, and persists a created payment record.",
    authority: "packages/payments/src/payments.ts#createPayments",
    limits: "Uses an in-memory idempotency cache that caches successful results.",
  },
  histories: {
    arbitrary: fc.record({
      primary: fc.constantFrom<PrimaryBehavior>("ok", "outage", "declined", "gateway-error"),
      fallbackEnabled: fc.boolean(),
      repeatSameKey: fc.boolean(),
      amount: fc.integer({ min: 100, max: 100_000 }),
    }),
    states: [
      "primary-ok",
      "outage-failover",
      "outage-no-fallback",
      "decline-no-failover",
      "idempotent-retry",
    ],
    measured: [],
    runs: 100,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "primary succeeds",
        enters: ["primary-ok"],
        build: () => ({ primary: "ok", fallbackEnabled: true, repeatSameKey: false, amount: 500 }),
      },
      {
        name: "outage fails over to secondary",
        enters: ["outage-failover"],
        build: () => ({
          primary: "outage",
          fallbackEnabled: true,
          repeatSameKey: false,
          amount: 500,
        }),
      },
      {
        name: "outage without fallback fails",
        enters: ["outage-no-fallback"],
        build: () => ({
          primary: "outage",
          fallbackEnabled: false,
          repeatSameKey: false,
          amount: 500,
        }),
      },
      {
        name: "decline never fails over",
        enters: ["decline-no-failover"],
        build: () => ({
          primary: "declined",
          fallbackEnabled: true,
          repeatSameKey: false,
          amount: 500,
        }),
      },
      {
        name: "idempotent retry charges once",
        enters: ["idempotent-retry"],
        build: () => ({ primary: "ok", fallbackEnabled: true, repeatSameKey: true, amount: 500 }),
      },
    ],
  },
  resolve: (h) => h,
  model: modelCheckout,
  reached: (h) => {
    const out: string[] = []
    if (h.primary === "ok" && !h.repeatSameKey) out.push("primary-ok")
    if (h.primary === "outage" && h.fallbackEnabled) out.push("outage-failover")
    if (h.primary === "outage" && !h.fallbackEnabled) out.push("outage-no-fallback")
    if (h.primary === "declined" && h.fallbackEnabled) out.push("decline-no-failover")
    if (h.primary === "ok" && h.repeatSameKey) out.push("idempotent-retry")
    return out
  },
  driver: async (h, observe) => {
    let primaryCalls = 0
    let secondaryCalls = 0
    const db = memoryStore()
    const cache = new Map<string, unknown>()
    const idempotency: IdempotencyRunner = async (key, scope, fn) => {
      const k = `${scope}:${key}`
      if (cache.has(k)) return cache.get(k) as never
      const res = await fn()
      cache.set(k, res)
      return res
    }
    const payments = createPayments({
      gateways: [
        makeFakeGateway("primary", h.primary, () => primaryCalls++),
        makeFakeGateway("secondary", "ok", () => secondaryCalls++),
      ],
      fallback: h.fallbackEnabled,
      db,
      idempotency,
    })

    const attempt = async () => {
      try {
        const res = await payments.checkout({
          amount: h.amount,
          currency: "USD",
          method: "card",
          idempotencyKey: "idem_1",
          userId: "u_1",
        })
        return { ok: true, gateway: res.gateway, errorCode: null as string | null }
      } catch (err) {
        return {
          ok: false,
          gateway: null as string | null,
          errorCode: isPaymentsError(err) ? err.code : String(err),
        }
      }
    }

    const first = await attempt()
    const final = h.repeatSameKey ? await attempt() : first
    const stored = await db.listPayments({ limit: 50 })

    observe("checkout", {
      ok: final.ok,
      gateway: final.gateway,
      errorCode: final.errorCode,
      primaryCalls,
      secondaryCalls,
      storedCount: stored.length,
    } satisfies CheckoutExpected)
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "checkout")?.value as
      | CheckoutExpected
      | undefined
    if (!actual) return violation("checkout", "missing observation", "checkout failover")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation("checkout", "checkout behavior diverged from model", "checkout failover", {
        actual,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "failing over on decline is detected",
      law: "checkout failover",
      history: { constructed: "decline never fails over" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "checkout"
            ? {
                ...o,
                value: {
                  ok: true,
                  gateway: "secondary",
                  errorCode: null,
                  primaryCalls: 1,
                  secondaryCalls: 1,
                  storedCount: 1,
                },
              }
            : o,
        ),
    },
    {
      name: "charging twice on idempotent retry is detected",
      law: "checkout failover",
      history: { constructed: "idempotent retry charges once" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "checkout"
            ? { ...o, value: { ...(o.value as CheckoutExpected), primaryCalls: 2 } }
            : o,
        ),
    },
  ],
})

// ── Law 6: webhook verification, deduplication, and monotonic state machine ──

type WebhookStep = {
  eventId: string
  type: "payment.authorized" | "payment.failed" | "payment.captured" | "refund.processed"
  occurredAtOffsetSec: number
  refundAmount: number
  badSig: boolean
  unknownGateway: boolean
}

type WebhookHistory = {
  paymentAmount: number
  steps: WebhookStep[]
  replayFirstValid: boolean
}

const STATUS_RANK: Record<PaymentStatus, number> = {
  created: 0,
  pending: 1,
  authorized: 2,
  failed: 2,
  cancelled: 2,
  captured: 3,
  partially_refunded: 4,
  refunded: 5,
}

type WebhookSnap = {
  statuses: number[]
  duplicates: (boolean | null)[]
  onEventCalls: number
  finalStatus: PaymentStatus
  amountRefunded: number
  ledgerSum: number
}

function modelWebhooks(h: WebhookHistory): WebhookSnap {
  const seen = new Set<string>()
  const refundSeen = new Set<string>()
  let status: PaymentStatus = "created"
  let lastEventAt: number | null = null
  let amountRefunded = 0
  let onEventCalls = 0
  const statuses: number[] = []
  const duplicates: (boolean | null)[] = []

  for (const s of h.steps) {
    if (s.unknownGateway) {
      statuses.push(404)
      duplicates.push(null)
      continue
    }
    if (s.badSig) {
      statuses.push(400)
      duplicates.push(null)
      continue
    }
    statuses.push(200)
    if (seen.has(s.eventId)) {
      duplicates.push(true)
      continue
    }
    seen.add(s.eventId)
    duplicates.push(false)
    onEventCalls++

    const at = 1_700_000_000_000 + s.occurredAtOffsetSec * 1000
    const tryMove = (next: PaymentStatus) => {
      if (STATUS_RANK[next] < STATUS_RANK[status]) return
      if (lastEventAt !== null && at < lastEventAt && STATUS_RANK[next] === STATUS_RANK[status])
        return
      status = next
      lastEventAt = at
    }

    if (s.type === "payment.authorized") tryMove("authorized")
    else if (s.type === "payment.failed") tryMove("failed")
    else if (s.type === "payment.captured") tryMove("captured")
    else if (s.type === "refund.processed") {
      const rfId = `rf_${s.eventId}`
      if (!refundSeen.has(rfId)) {
        refundSeen.add(rfId)
        amountRefunded += s.refundAmount
      }
      status = amountRefunded >= h.paymentAmount ? "refunded" : "partially_refunded"
    }
  }

  // Replaying an already-processed valid event calls onEvent again, but never changes ledger sum
  // or double-counts refunds because ledger postings are keyed by txId.
  const firstValid = h.steps.find((s) => !s.unknownGateway && !s.badSig)
  if (h.replayFirstValid && firstValid) {
    onEventCalls++
  }

  return {
    statuses,
    duplicates,
    onEventCalls,
    finalStatus: status,
    amountRefunded,
    ledgerSum: 0,
  }
}

const WH_SECRET = "whsec_oracle_secret_key"

const webhookStepArb: fc.Arbitrary<WebhookStep> = fc.record({
  eventId: fc.constantFrom("ev1", "ev2", "ev3", "ev4"),
  type: fc.constantFrom(
    "payment.authorized" as const,
    "payment.failed" as const,
    "payment.captured" as const,
    "refund.processed" as const,
  ),
  occurredAtOffsetSec: fc.integer({ min: 0, max: 100 }),
  refundAmount: fc.integer({ min: 100, max: 600 }),
  badSig: fc.boolean(),
  unknownGateway: fc.boolean(),
})

oracleProperty<WebhookHistory, WebhookHistory, WebhookSnap>({
  id: "payments-http/webhook verification, deduplication, and monotonic state machine",
  owns: ["packages/payments/src/payments.ts#createPayments"],
  law: {
    statement:
      "handleWebhook returns 400 on bad signature and 404 on unknown gateway, deduplicates repeated events, enforces monotonic status transitions, updates partial/full refund state, and preserves balanced double-entry ledger totals across replays.",
    authority: "packages/payments/src/payments.ts#handleWebhook, #receive, #replay",
    limits: "Uses HMAC-SHA256 signed requests against memoryStore().",
  },
  histories: {
    arbitrary: fc.record({
      paymentAmount: fc.constantFrom(500, 1000),
      steps: fc.array(webhookStepArb, { minLength: 1, maxLength: 6 }),
      replayFirstValid: fc.boolean(),
    }),
    states: [
      "bad-signature",
      "unknown-gateway",
      "duplicate-delivery",
      "out-of-order-downgrade-blocked",
      "partial-then-full-refund",
      "tied-status-replayed",
    ],
    measured: [],
    runs: 120,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "bad signature rejected with 400",
        enters: ["bad-signature"],
        build: () => ({
          paymentAmount: 1000,
          replayFirstValid: false,
          steps: [
            {
              eventId: "ev1",
              type: "payment.captured",
              occurredAtOffsetSec: 10,
              refundAmount: 200,
              badSig: true,
              unknownGateway: false,
            },
          ],
        }),
      },
      {
        name: "unknown gateway rejected with 404",
        enters: ["unknown-gateway"],
        build: () => ({
          paymentAmount: 1000,
          replayFirstValid: false,
          steps: [
            {
              eventId: "ev1",
              type: "payment.captured",
              occurredAtOffsetSec: 10,
              refundAmount: 200,
              badSig: false,
              unknownGateway: true,
            },
          ],
        }),
      },
      {
        name: "duplicate webhook delivery is idempotent",
        enters: ["duplicate-delivery"],
        build: () => ({
          paymentAmount: 1000,
          replayFirstValid: true,
          steps: [
            {
              eventId: "ev1",
              type: "payment.captured",
              occurredAtOffsetSec: 10,
              refundAmount: 200,
              badSig: false,
              unknownGateway: false,
            },
            {
              eventId: "ev1",
              type: "payment.captured",
              occurredAtOffsetSec: 10,
              refundAmount: 200,
              badSig: false,
              unknownGateway: false,
            },
          ],
        }),
      },
      {
        name: "stale authorized event cannot downgrade captured",
        enters: ["out-of-order-downgrade-blocked"],
        build: () => ({
          paymentAmount: 1000,
          replayFirstValid: false,
          steps: [
            {
              eventId: "ev1",
              type: "payment.captured",
              occurredAtOffsetSec: 20,
              refundAmount: 200,
              badSig: false,
              unknownGateway: false,
            },
            {
              eventId: "ev2",
              type: "payment.authorized",
              occurredAtOffsetSec: 5,
              refundAmount: 200,
              badSig: false,
              unknownGateway: false,
            },
          ],
        }),
      },
      {
        name: "replayed failure cannot undo an authorization at the same time",
        enters: ["tied-status-replayed"],
        build: () => ({
          paymentAmount: 1000,
          replayFirstValid: true,
          steps: [
            {
              eventId: "ev1",
              type: "payment.failed",
              occurredAtOffsetSec: 10,
              refundAmount: 200,
              badSig: false,
              unknownGateway: false,
            },
            {
              eventId: "ev2",
              type: "payment.authorized",
              occurredAtOffsetSec: 10,
              refundAmount: 200,
              badSig: false,
              unknownGateway: false,
            },
          ],
        }),
      },
      {
        name: "replayed authorization cannot undo a failure at the same time",
        enters: ["tied-status-replayed"],
        build: () => ({
          paymentAmount: 1000,
          replayFirstValid: true,
          steps: [
            {
              eventId: "ev1",
              type: "payment.authorized",
              occurredAtOffsetSec: 10,
              refundAmount: 200,
              badSig: false,
              unknownGateway: false,
            },
            {
              eventId: "ev2",
              type: "payment.failed",
              occurredAtOffsetSec: 10,
              refundAmount: 200,
              badSig: false,
              unknownGateway: false,
            },
          ],
        }),
      },
      {
        name: "partial refund then full refund",
        enters: ["partial-then-full-refund"],
        build: () => ({
          paymentAmount: 1000,
          replayFirstValid: true,
          steps: [
            {
              eventId: "ev1",
              type: "payment.captured",
              occurredAtOffsetSec: 10,
              refundAmount: 400,
              badSig: false,
              unknownGateway: false,
            },
            {
              eventId: "ev2",
              type: "refund.processed",
              occurredAtOffsetSec: 20,
              refundAmount: 400,
              badSig: false,
              unknownGateway: false,
            },
            {
              eventId: "ev3",
              type: "refund.processed",
              occurredAtOffsetSec: 30,
              refundAmount: 600,
              badSig: false,
              unknownGateway: false,
            },
          ],
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: modelWebhooks,
  reached: (h) => {
    const out: string[] = []
    const seen = new Set<string>()
    let captured = false
    let refundCount = 0
    for (const s of h.steps) {
      if (s.unknownGateway) {
        out.push("unknown-gateway")
        continue
      }
      if (s.badSig) {
        out.push("bad-signature")
        continue
      }
      if (seen.has(s.eventId)) {
        out.push("duplicate-delivery")
        continue
      }
      seen.add(s.eventId)
      if (s.type === "payment.captured") captured = true
      if (captured && (s.type === "payment.authorized" || s.type === "payment.failed")) {
        out.push("out-of-order-downgrade-blocked")
      }
      if (s.type === "refund.processed") refundCount++
    }
    if (refundCount >= 2 && modelWebhooks(h).finalStatus === "refunded") {
      out.push("partial-then-full-refund")
    }
    const applied = h.steps.filter(
      (s, i) =>
        !s.unknownGateway &&
        !s.badSig &&
        h.steps.findIndex((o) => !o.unknownGateway && !o.badSig && o.eventId === s.eventId) === i,
    )
    const [first, ...rest] = applied
    const settles = (s: WebhookStep) =>
      s.type === "payment.authorized" || s.type === "payment.failed"
    if (
      h.replayFirstValid &&
      first &&
      settles(first) &&
      rest.some(
        (s) =>
          settles(s) &&
          s.type !== first.type &&
          s.occurredAtOffsetSec === first.occurredAtOffsetSec,
      )
    ) {
      out.push("tied-status-replayed")
    }
    return out
  },
  driver: async (h, observe) => {
    const db = memoryStore()
    let onEventCalls = 0
    const gw = defineGateway(
      "whgw",
      { methods: ["card"], features: ["webhooks", "refunds"], currencies: ["USD"] },
      {
        raw: async () => null,
        createCheckout: async (input) => ({
          gateway: "whgw",
          gatewayId: "pay_1",
          amount: input.amount,
          currency: input.currency,
          raw: {},
        }),
        verifyWebhook: async (req): Promise<Event> => {
          const rawBody = await req.text()
          const sig = req.headers.get("x-sig") ?? ""
          const expected = await hmac("SHA-256", WH_SECRET, rawBody, "hex")
          if (!safeEqual(sig, expected)) throw badSignature("whgw")
          const body = JSON.parse(rawBody) as {
            id: string
            type: WebhookStep["type"]
            occurredAtMs: number
            amount: number
            refundId?: string
          }
          return {
            id: body.id,
            gateway: "whgw",
            type: body.type,
            gatewayType: body.type,
            occurredAt: new Date(body.occurredAtMs),
            paymentId: "pay_1",
            ...(body.refundId ? { refundId: body.refundId } : {}),
            amount: body.amount,
            currency: "USD",
            raw: body,
          }
        },
      },
    )

    const payments = createPayments({
      gateways: [gw],
      db,
      onEvent: () => {
        onEventCalls++
      },
    })

    await payments.checkout({
      amount: h.paymentAmount,
      currency: "USD",
      method: "card",
      idempotencyKey: "chk_wh_1",
    })

    const statuses: number[] = []
    const duplicates: (boolean | null)[] = []
    let firstValidId: string | null = null

    for (const s of h.steps) {
      const payload = JSON.stringify({
        id: s.eventId,
        type: s.type,
        occurredAtMs: 1_700_000_000_000 + s.occurredAtOffsetSec * 1000,
        amount: s.type === "refund.processed" ? s.refundAmount : h.paymentAmount,
        ...(s.type === "refund.processed" ? { refundId: `rf_${s.eventId}` } : {}),
      })
      const sig = await hmac("SHA-256", WH_SECRET, payload, "hex")
      const badSigVal = `${sig[0] === "0" ? "1" : "0"}${sig.slice(1)}`
      const req = new Request("https://example.test/webhooks", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-sig": s.badSig ? badSigVal : sig,
        },
        body: payload,
      })
      const res = await payments.handleWebhook(s.unknownGateway ? "missing_gw" : "whgw", req)
      statuses.push(res.status)
      const json = (await res.json()) as { duplicate?: boolean }
      duplicates.push(res.status === 200 ? Boolean(json.duplicate) : null)
      if (res.status === 200 && !firstValidId) firstValidId = s.eventId
    }

    if (h.replayFirstValid && firstValidId) {
      await payments.replay("whgw", firstValidId)
    }

    const rec = await db.getPayment("whgw", "pay_1")
    const accounts = ["receivable:whgw", "revenue", "refunds", "fees"]
    let ledgerSum = 0
    for (const acct of accounts) {
      ledgerSum += await balance(db, acct, "USD")
    }

    observe("wh", {
      statuses,
      duplicates,
      onEventCalls,
      finalStatus: rec?.status ?? "created",
      amountRefunded: rec?.amountRefunded ?? 0,
      ledgerSum,
    } satisfies WebhookSnap)
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "wh")?.value as WebhookSnap | undefined
    if (!actual) return violation("wh", "missing observation", "webhook state machine")
    if (actual.ledgerSum !== 0) {
      return violation(
        "wh",
        `ledger unbalanced: sum=${actual.ledgerSum}`,
        "webhook state machine",
        {
          actual,
          expected,
        },
      )
    }
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation(
        "wh",
        "webhook handling or state transition diverged from model",
        "webhook state machine",
        { actual, expected },
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "status downgrade on stale event detected",
      law: "webhook state machine",
      history: { constructed: "stale authorized event cannot downgrade captured" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "wh"
            ? { ...o, value: { ...(o.value as WebhookSnap), finalStatus: "authorized" } }
            : o,
        ),
    },
    {
      name: "duplicate webhook applied twice detected",
      law: "webhook state machine",
      history: { constructed: "duplicate webhook delivery is idempotent" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "wh"
            ? {
                ...o,
                value: { ...(o.value as WebhookSnap), duplicates: [false, false], onEventCalls: 3 },
              }
            : o,
        ),
    },
  ],
})

// ── Law 7: withQuery, formEncode, and jsonRaw request assembly ───────────────

type RawMethod = "get" | "post" | "put" | "delete" | "GET" | "POST"
type RawStatus = 200 | 400 | 402 | 404 | 500
type QueryMode = "none" | "empty" | "all-undefined" | "mixed"

type RawHistory = {
  gateway: string
  method: RawMethod
  pathHasQuery: boolean
  queryMode: QueryMode
  hasBody: boolean
  idempotencyKey: string | undefined
  status: RawStatus
  formNested: boolean
  formHasNullish: boolean
  formCount: number
}

type RawSnap = {
  sentUrl: string
  sentMethod: string
  headerSawMethod: string | null
  sentContentType: string | null
  sentBody: string | null
  customHeaderPreserved: boolean
  fetchCalls: number
  ok: boolean
  errorCode: string | null
  errorGateway: string | null
  errorStatus: number | null
  encodedForm: string
}

function modelRaw(h: RawHistory): RawSnap {
  const basePath = h.pathHasQuery ? "/v1/items?existing=1" : "/v1/items"
  const baseUrl = `https://api.example.test${basePath}`
  const sentUrl =
    h.queryMode === "mixed"
      ? `${baseUrl}${h.pathHasQuery ? "&" : "?"}limit=${h.formCount}&tag=v1`
      : baseUrl
  const sentMethod = h.method.toUpperCase()
  const isRetryable = sentMethod === "GET" || Boolean(h.idempotencyKey)
  const fetchCalls = h.status === 500 && isRetryable ? 2 : 1

  const errorCode =
    h.status === 200
      ? null
      : h.status === 402
        ? "DECLINED"
        : h.status === 404
          ? "NOT_FOUND"
          : h.status === 500
            ? "GATEWAY_UNAVAILABLE"
            : "GATEWAY_ERROR"

  const formParams = new URLSearchParams()
  formParams.append("amount", String(h.formCount))
  if (h.formNested) {
    formParams.append("meta[tag]", "v1")
    formParams.append("items[0][id]", "1")
    formParams.append("items[1][id]", "2")
  }

  return {
    sentUrl,
    sentMethod,
    headerSawMethod: sentMethod,
    sentContentType: h.hasBody ? "application/json" : null,
    sentBody: h.hasBody ? JSON.stringify({ amount: h.formCount }) : null,
    customHeaderPreserved: true,
    fetchCalls,
    ok: h.status === 200,
    errorCode,
    errorGateway: h.status === 200 ? null : h.gateway,
    errorStatus: h.status === 200 ? null : h.status,
    encodedForm: formParams.toString(),
  }
}

oracleProperty<RawHistory, RawHistory, RawSnap>({
  id: "payments-http/withQuery, formEncode, and jsonRaw request assembly",
  owns: [
    "packages/payments/src/http.ts#withQuery",
    "packages/payments/src/http.ts#formEncode",
    "packages/payments/src/http.ts#jsonRaw",
  ],
  law: {
    statement:
      "withQuery appends only defined query params using ? or &, formEncode encodes nested objects/arrays while skipping nullish entries, and jsonRaw uppercases methods, sends content-type: application/json only when body !== undefined, retries only GET or keyed writes, and attaches gateway and status on mapped HTTP errors.",
    authority: "packages/payments/src/http.ts#withQuery, #formEncode, #jsonRaw",
    limits: "Uses mocked fetch with retries: 1 and retryDelayMs: 0.",
  },
  histories: {
    arbitrary: fc.record({
      gateway: fc.constantFrom("stripe", "razorpay", "cashfree"),
      method: fc.constantFrom<RawMethod>("get", "post", "put", "delete", "GET", "POST"),
      pathHasQuery: fc.boolean(),
      queryMode: fc.constantFrom<QueryMode>("none", "empty", "all-undefined", "mixed"),
      hasBody: fc.boolean(),
      idempotencyKey: fc.option(fc.constantFrom("idem_a", "idem_b"), { nil: undefined }),
      status: fc.constantFrom<RawStatus>(200, 400, 402, 404, 500),
      formNested: fc.boolean(),
      formHasNullish: fc.boolean(),
      formCount: fc.integer({ min: 1, max: 50 }),
    }),
    states: [
      "query-appended-new",
      "query-appended-existing",
      "query-all-undefined-skipped",
      "body-with-content-type",
      "no-body-omits-content-type",
      "lowercase-method-uppercased",
      "non-ok-mapped-with-gateway",
      "nested-form-encoded",
    ],
    measured: [],
    runs: 120,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "lowercase post with body and new query params",
        enters: [
          "query-appended-new",
          "body-with-content-type",
          "lowercase-method-uppercased",
          "nested-form-encoded",
        ],
        build: () => ({
          gateway: "stripe",
          method: "post",
          pathHasQuery: false,
          queryMode: "mixed",
          hasBody: true,
          idempotencyKey: "idem_a",
          status: 200,
          formNested: true,
          formHasNullish: true,
          formCount: 10,
        }),
      },
      {
        name: "get without body appends to existing query",
        enters: ["query-appended-existing", "no-body-omits-content-type"],
        build: () => ({
          gateway: "razorpay",
          method: "get",
          pathHasQuery: true,
          queryMode: "mixed",
          hasBody: false,
          idempotencyKey: undefined,
          status: 200,
          formNested: false,
          formHasNullish: true,
          formCount: 5,
        }),
      },
      {
        name: "all-undefined query produces clean url and maps 402 error with gateway",
        enters: ["query-all-undefined-skipped", "non-ok-mapped-with-gateway"],
        build: () => ({
          gateway: "cashfree",
          method: "post",
          pathHasQuery: false,
          queryMode: "all-undefined",
          hasBody: true,
          idempotencyKey: undefined,
          status: 402,
          formNested: true,
          formHasNullish: true,
          formCount: 25,
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: modelRaw,
  reached: (h) => {
    const out: string[] = []
    if (h.queryMode === "mixed" && !h.pathHasQuery) out.push("query-appended-new")
    if (h.queryMode === "mixed" && h.pathHasQuery) out.push("query-appended-existing")
    if (h.queryMode === "all-undefined") out.push("query-all-undefined-skipped")
    if (h.hasBody) out.push("body-with-content-type")
    if (!h.hasBody) out.push("no-body-omits-content-type")
    if (h.method !== h.method.toUpperCase()) out.push("lowercase-method-uppercased")
    if (h.status !== 200) out.push("non-ok-mapped-with-gateway")
    if (h.formNested) out.push("nested-form-encoded")
    return out
  },
  driver: async (h, observe) => {
    let sentUrl = ""
    let sentMethod = ""
    let headerSawMethod: string | null = null
    let sentContentType: string | null = null
    let sentBody: string | null = null
    let customHeaderPreserved = false
    let fetchCalls = 0

    const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      fetchCalls++
      sentUrl = String(input)
      sentMethod = init?.method ?? ""
      const hdrs = new Headers(init?.headers)
      sentContentType = hdrs.get("content-type")
      sentBody = typeof init?.body === "string" ? init.body : null
      customHeaderPreserved =
        hdrs.get("x-custom") === "1" && hdrs.get("authorization") === "Bearer tok"
      if (h.status === 200) return Response.json({ ok: true }, { status: 200 })
      return Response.json({ error: `err_${h.status}` }, { status: h.status })
    }) as unknown as typeof fetch

    const raw = jsonRaw(
      h.gateway,
      () => "https://api.example.test",
      (o) => {
        headerSawMethod = o.method
        return { authorization: "Bearer tok" }
      },
      { fetch: mockFetch, retries: 1, retryDelayMs: 0 },
    )

    const path = h.pathHasQuery ? "/v1/items?existing=1" : "/v1/items"
    const query =
      h.queryMode === "none"
        ? undefined
        : h.queryMode === "empty"
          ? {}
          : h.queryMode === "all-undefined"
            ? { omit: undefined }
            : { limit: h.formCount, tag: "v1", omit: undefined }

    // Also exercise withQuery directly to confirm parity with jsonRaw URL assembly.
    const directUrl = withQuery(`https://api.example.test${path}`, query)

    const formInput: Record<string, unknown> = {
      amount: h.formCount,
      ...(h.formHasNullish ? { undef: undefined, nil: null } : {}),
      ...(h.formNested
        ? {
            meta: { tag: "v1", ...(h.formHasNullish ? { skip: undefined } : {}) },
            items: [{ id: 1 }, { id: 2 }],
          }
        : {}),
    }
    const encodedForm = formEncode(formInput)

    let ok = true
    let errorCode: string | null = null
    let errorGateway: string | null = null
    let errorStatus: number | null = null

    try {
      await raw(h.method, path, h.hasBody ? { amount: h.formCount } : undefined, {
        query,
        idempotencyKey: h.idempotencyKey,
        headers: { "x-custom": "1" },
      })
    } catch (err) {
      ok = false
      if (isPaymentsError(err)) {
        errorCode = err.code
        errorGateway = err.gateway ?? null
        errorStatus = err.status ?? null
      } else {
        errorCode = String(err)
      }
    }

    observe("raw", {
      sentUrl: sentUrl === directUrl ? sentUrl : `MISMATCH:${sentUrl}!=${directUrl}`,
      sentMethod,
      headerSawMethod,
      sentContentType,
      sentBody,
      customHeaderPreserved,
      fetchCalls,
      ok,
      errorCode,
      errorGateway,
      errorStatus,
      encodedForm,
    } satisfies RawSnap)
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "raw")?.value as RawSnap | undefined
    if (!actual) return violation("raw", "missing observation", "raw request assembly")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation(
        "raw",
        "withQuery/formEncode/jsonRaw diverged from model",
        "raw request assembly",
        { actual, expected },
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "sending content-type without body is detected",
      law: "raw request assembly",
      history: { constructed: "get without body appends to existing query" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "raw"
            ? {
                ...o,
                value: { ...(o.value as RawSnap), sentContentType: "application/json" },
              }
            : o,
        ),
    },
    {
      name: "omitting gateway name on jsonRaw error is detected",
      law: "raw request assembly",
      history: {
        constructed: "all-undefined query produces clean url and maps 402 error with gateway",
      },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "raw"
            ? { ...o, value: { ...(o.value as RawSnap), errorGateway: null } }
            : o,
        ),
    },
    {
      name: "leaking undefined query param in withQuery is detected",
      law: "raw request assembly",
      history: {
        constructed: "all-undefined query produces clean url and maps 402 error with gateway",
      },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "raw"
            ? {
                ...o,
                value: {
                  ...(o.value as RawSnap),
                  sentUrl: "https://api.example.test/v1/items?omit=undefined",
                },
              }
            : o,
        ),
    },
  ],
})
