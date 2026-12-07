/**
 * This oracle owns `@dobbykit/payments`'s gateway adapter contract across minor/major currency
 * conversion (`toMajor`, `toMinor`, `paypalValue`), webhook signature verification & payload
 * normalization (`stripe`, `razorpay`, `paypal`), and `defineGateway` pre-network capability &
 * idempotency guards.
 * Owns: packages/payments/src/http.ts#toMajor, packages/payments/src/http.ts#toMinor, packages/payments/src/http.ts#defineGateway, packages/payments/src/gateways/stripe.ts#stripe, packages/payments/src/gateways/razorpay.ts#razorpay, packages/payments/src/gateways/paypal.ts#paypal, packages/payments/src/gateways/paypal.ts#paypalValue
 *
 * ```ts
 * toMinor(toMajor(1015, "INR"), "INR") // → 1015 (exact, no float drift)
 * paypalValue(150, "HUF")              // → throws BAD_INPUT (HUF must be whole at PayPal)
 * stripeGw.verifyWebhook(tamperedReq)  // → throws BAD_SIGNATURE
 * gw.createCheckout({ ...noKey })      // → throws IDEMPOTENCY_KEY_REQUIRED before fetch
 * ```
 *
 * The obvious gateway adapter multiplies floats for minor units, parses webhook JSON before
 * verifying HMACs, or lets unsupported methods / missing idempotency keys hit the network.
 *
 * Laws. `minor-major currency conversion`: `toMajor` and `toMinor` round-trip every safe integer
 * amount across 0-, 2-, and 3-decimal ISO 4217 currencies; `toMinor` rejects excess non-zero
 * decimals with `BAD_INPUT`; `paypalValue` rejects non-whole HUF/TWD with `BAD_INPUT` and formats
 * whole values as integer strings. `webhook verification and normalization`: valid signed webhooks
 * for Stripe, Razorpay, and PayPal normalize to canonical `Event` shapes; tampered bodies, wrong
 * signatures, or stale timestamps always reject with `BAD_SIGNATURE`. `capability and idempotency
 * guards`: `defineGateway` rejects missing idempotency keys (`IDEMPOTENCY_KEY_REQUIRED`), invalid
 * amounts (`BAD_INPUT`), and unsupported features/methods/currencies/partial refunds
 * (`UNSUPPORTED`) with zero network calls.
 *
 * Authority: `packages/payments/src/http.ts`, `packages/payments/src/gateways/{stripe,razorpay,paypal}.ts` JSDoc.
 *
 * Limits: tests Stripe, Razorpay, and PayPal offline with deterministic Web Crypto HMACs and
 * stubbed `fetch`.
 */

import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { PaymentsError } from "../packages/payments/src/errors.ts"
import { paypal, paypalValue } from "../packages/payments/src/gateways/paypal.ts"
import { razorpay } from "../packages/payments/src/gateways/razorpay.ts"
import { stripe } from "../packages/payments/src/gateways/stripe.ts"
import {
  defineGateway,
  hmac,
  minorDigits,
  toMajor,
  toMinor,
} from "../packages/payments/src/http.ts"

// ---------------------------------------------------------------- Property 1: currency conversion

const ZERO_CUR = ["JPY", "KRW", "VND"] as const
const TWO_CUR = ["INR", "USD", "EUR", "GBP"] as const
const THREE_CUR = ["BHD", "KWD", "OMR"] as const
const WHOLE_PP_CUR = ["HUF", "TWD"] as const
const ALL_CUR = [...ZERO_CUR, ...TWO_CUR, ...THREE_CUR, ...WHOLE_PP_CUR] as const

type CurrencyMode = "roundtrip" | "excess-decimals" | "paypal-value"

type CurrencyHistory = {
  mode: CurrencyMode
  currency: (typeof ALL_CUR)[number]
  amount: number
  extraDigit: number
}

oracleProperty({
  id: "payments-gateways/minor-major currency conversion and paypal whole-unit guard",
  owns: [
    "packages/payments/src/http.ts#toMajor",
    "packages/payments/src/http.ts#toMinor",
    "packages/payments/src/gateways/paypal.ts#paypalValue",
  ],
  law: {
    statement:
      "toMajor/toMinor round-trip exact integer minor units across 0/2/3-decimal currencies without float drift, toMinor rejects excess non-zero decimal places with BAD_INPUT, and paypalValue enforces whole-unit HUF/TWD.",
    authority:
      "packages/payments/src/http.ts (toMajor, toMinor) and packages/payments/src/gateways/paypal.ts (paypalValue).",
    limits:
      "Integer minor units in [-10_000_000, 10_000_000] over representative ISO 4217 currencies.",
  },
  histories: {
    arbitrary: fc.record({
      mode: fc.constantFrom<CurrencyMode>("roundtrip", "excess-decimals", "paypal-value"),
      currency: fc.constantFrom(...ALL_CUR),
      amount: fc.integer({ min: -10_000_000, max: 10_000_000 }),
      extraDigit: fc.integer({ min: 1, max: 9 }),
    }),
    states: [
      "zero-dec",
      "two-dec",
      "three-dec",
      "negative",
      "paypal-whole-ok",
      "paypal-whole-reject",
      "excess-decimals-reject",
    ],
    measured: [],
    runs: 300,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "zero-decimal JPY roundtrip",
        enters: ["zero-dec"],
        build: (): CurrencyHistory => ({
          mode: "roundtrip",
          currency: "JPY",
          amount: 500,
          extraDigit: 1,
        }),
      },
      {
        name: "two-decimal INR roundtrip",
        enters: ["two-dec"],
        build: (): CurrencyHistory => ({
          mode: "roundtrip",
          currency: "INR",
          amount: 1015,
          extraDigit: 1,
        }),
      },
      {
        name: "three-decimal BHD negative roundtrip",
        enters: ["three-dec", "negative"],
        build: (): CurrencyHistory => ({
          mode: "roundtrip",
          currency: "BHD",
          amount: -12345,
          extraDigit: 1,
        }),
      },
      {
        name: "excess decimals rejected",
        enters: ["two-dec", "excess-decimals-reject"],
        build: (): CurrencyHistory => ({
          mode: "excess-decimals",
          currency: "USD",
          amount: 100,
          extraDigit: 5,
        }),
      },
      {
        name: "paypal whole HUF accepted",
        enters: ["two-dec", "paypal-whole-ok"],
        build: (): CurrencyHistory => ({
          mode: "paypal-value",
          currency: "HUF",
          amount: 5000,
          extraDigit: 1,
        }),
      },
      {
        name: "paypal fractional HUF rejected",
        enters: ["two-dec", "paypal-whole-reject"],
        build: (): CurrencyHistory => ({
          mode: "paypal-value",
          currency: "HUF",
          amount: 5025,
          extraDigit: 1,
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => {
    const d = minorDigits(h.currency)
    const isWholeOnly = h.currency === "HUF" || h.currency === "TWD"
    return {
      ...h,
      digits: d,
      isWholeOnly,
      paypalShouldReject: isWholeOnly && h.amount % 10 ** d !== 0,
    }
  },
  reached: (h) => {
    const d = minorDigits(h.currency)
    const isWholeOnly = h.currency === "HUF" || h.currency === "TWD"
    const paypalShouldReject = isWholeOnly && h.amount % 10 ** d !== 0
    const out: string[] = []
    if (d === 0) out.push("zero-dec")
    else if (d === 3) out.push("three-dec")
    else out.push("two-dec")
    if (h.amount < 0) out.push("negative")
    if (h.mode === "excess-decimals") out.push("excess-decimals-reject")
    if (h.mode === "paypal-value" && isWholeOnly) {
      out.push(paypalShouldReject ? "paypal-whole-reject" : "paypal-whole-ok")
    }
    return out
  },
  driver: (h, observe) => {
    const d = minorDigits(h.currency)
    if (h.mode === "roundtrip") {
      const major = toMajor(h.amount, h.currency)
      const back = toMinor(major, h.currency)
      observe("result", { major, back })
      return
    }
    if (h.mode === "excess-decimals") {
      const badStr = `10.${"0".repeat(d)}${h.extraDigit}`
      try {
        const val = toMinor(badStr, h.currency)
        observe("result", { ok: true, val })
      } catch (err) {
        observe("result", {
          ok: false,
          code: err instanceof PaymentsError ? err.code : String(err),
        })
      }
      return
    }
    try {
      const val = paypalValue(h.amount, h.currency)
      observe("result", { ok: true, val })
    } catch (err) {
      observe("result", {
        ok: false,
        code: err instanceof PaymentsError ? err.code : String(err),
      })
    }
  },
  check: (_h, obs, m) => {
    const res = obs.find((o) => o.checkpoint === "result")?.value as Record<string, unknown>
    if (m.mode === "roundtrip") {
      if (res.back !== m.amount) {
        return violation(
          "result",
          `toMinor(toMajor(${m.amount}, ${m.currency})) returned ${String(res.back)}`,
          "minor-major roundtrip",
          { expected: m.amount, actual: res.back },
        )
      }
      const major = String(res.major)
      if (m.digits === 0 && major.includes(".")) {
        return violation(
          "result",
          `0-decimal ${m.currency} formatted with decimal: ${major}`,
          "minor-major roundtrip",
        )
      }
      if (m.digits > 0) {
        const dotIdx = major.indexOf(".")
        if (dotIdx === -1 || major.length - dotIdx - 1 !== m.digits) {
          return violation(
            "result",
            `${m.currency} expected ${m.digits} fractional digits, got ${major}`,
            "minor-major roundtrip",
          )
        }
      }
      return pass
    }
    if (m.mode === "excess-decimals") {
      if (res.ok !== false || res.code !== "BAD_INPUT") {
        return violation(
          "result",
          `expected BAD_INPUT for excess decimals on ${m.currency}, got ${JSON.stringify(res)}`,
          "excess decimals rejected",
        )
      }
      return pass
    }
    if (m.paypalShouldReject) {
      if (res.ok !== false || res.code !== "BAD_INPUT") {
        return violation(
          "result",
          `expected BAD_INPUT for non-whole ${m.currency} (${m.amount}), got ${JSON.stringify(res)}`,
          "paypal whole-unit guard",
        )
      }
      return pass
    }
    if (res.ok !== true) {
      return violation(
        "result",
        `expected paypalValue(${m.amount}, ${m.currency}) to succeed, got ${JSON.stringify(res)}`,
        "paypal whole-unit guard",
      )
    }
    const expected = m.isWholeOnly
      ? String(m.amount / 10 ** m.digits)
      : toMajor(m.amount, m.currency)
    if (res.val !== expected) {
      return violation(
        "result",
        `paypalValue(${m.amount}, ${m.currency}) returned ${String(res.val)}, expected ${expected}`,
        "paypal whole-unit guard",
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "float drift breaks roundtrip",
      law: "minor-major roundtrip",
      history: { constructed: "two-decimal INR roundtrip" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "result" ? { ...o, value: { major: "10.15", back: 1014 } } : o,
        ),
    },
    {
      name: "excess decimals silently truncated",
      law: "excess decimals rejected",
      history: { constructed: "excess decimals rejected" },
      corrupt: (t) =>
        t.map((o) => (o.checkpoint === "result" ? { ...o, value: { ok: true, val: 1000 } } : o)),
    },
    {
      name: "paypal accepts fractional HUF",
      law: "paypal whole-unit guard",
      history: { constructed: "paypal fractional HUF rejected" },
      corrupt: (t) =>
        t.map((o) => (o.checkpoint === "result" ? { ...o, value: { ok: true, val: "50.25" } } : o)),
    },
  ],
})

// ---------------------------------------------------------------- Property 2: webhook verification & normalization

type WebhookGateway = "stripe" | "razorpay" | "paypal"
type WebhookAttack = "valid" | "tampered-body" | "bad-sig" | "stale-ts"

type WebhookHistory = {
  gateway: WebhookGateway
  attack: WebhookAttack
  amount: number
  currency: "USD" | "INR" | "EUR"
  eventNum: number
}

const FIXED_NOW_MS = 1_750_000_000_000
const FIXED_NOW_SEC = Math.floor(FIXED_NOW_MS / 1000)
const WEBHOOK_SECRET = "whsec_oracle_test_secret_12345"

oracleProperty({
  id: "payments-gateways/webhook signature verification and payload normalization",
  owns: [
    "packages/payments/src/gateways/stripe.ts#stripe",
    "packages/payments/src/gateways/razorpay.ts#razorpay",
    "packages/payments/src/gateways/paypal.ts#paypal",
  ],
  law: {
    statement:
      "Stripe, Razorpay, and PayPal verifyWebhook accept validly signed payloads and normalize event type, paymentId, amount, and uppercased currency, while rejecting tampered bodies, bad signatures, or stale timestamps with BAD_SIGNATURE.",
    authority:
      "packages/payments/src/gateways/{stripe,razorpay,paypal}.ts verifyWebhook implementations.",
    limits:
      "Payment captured webhook payloads with deterministic timestamps and stubbed PayPal verification API.",
  },
  histories: {
    arbitrary: fc.record({
      gateway: fc.constantFrom<WebhookGateway>("stripe", "razorpay", "paypal"),
      attack: fc.constantFrom<WebhookAttack>("valid", "tampered-body", "bad-sig", "stale-ts"),
      amount: fc.integer({ min: 100, max: 500_000 }),
      currency: fc.constantFrom<"USD" | "INR" | "EUR">("USD", "INR", "EUR"),
      eventNum: fc.integer({ min: 1, max: 9999 }),
    }),
    states: [
      "stripe-valid",
      "stripe-tampered-body",
      "stripe-bad-sig",
      "stripe-stale-ts",
      "razorpay-valid",
      "razorpay-tampered-body",
      "razorpay-bad-sig",
      "paypal-valid",
      "paypal-rejected-sig",
      "paypal-stale-ts",
    ],
    measured: [],
    runs: 200,
    fixedSeeds: [20261208],
    constructed: [
      {
        name: "stripe valid capture",
        enters: ["stripe-valid"],
        build: (): WebhookHistory => ({
          gateway: "stripe",
          attack: "valid",
          amount: 2500,
          currency: "USD",
          eventNum: 1,
        }),
      },
      {
        name: "stripe tampered body",
        enters: ["stripe-tampered-body"],
        build: (): WebhookHistory => ({
          gateway: "stripe",
          attack: "tampered-body",
          amount: 2500,
          currency: "USD",
          eventNum: 2,
        }),
      },
      {
        name: "stripe bad signature",
        enters: ["stripe-bad-sig"],
        build: (): WebhookHistory => ({
          gateway: "stripe",
          attack: "bad-sig",
          amount: 2500,
          currency: "EUR",
          eventNum: 3,
        }),
      },
      {
        name: "stripe stale timestamp",
        enters: ["stripe-stale-ts"],
        build: (): WebhookHistory => ({
          gateway: "stripe",
          attack: "stale-ts",
          amount: 2500,
          currency: "USD",
          eventNum: 4,
        }),
      },
      {
        name: "razorpay valid capture",
        enters: ["razorpay-valid"],
        build: (): WebhookHistory => ({
          gateway: "razorpay",
          attack: "valid",
          amount: 50000,
          currency: "INR",
          eventNum: 5,
        }),
      },
      {
        name: "razorpay tampered body",
        enters: ["razorpay-tampered-body"],
        build: (): WebhookHistory => ({
          gateway: "razorpay",
          attack: "tampered-body",
          amount: 50000,
          currency: "INR",
          eventNum: 6,
        }),
      },
      {
        name: "razorpay bad signature",
        enters: ["razorpay-bad-sig"],
        build: (): WebhookHistory => ({
          gateway: "razorpay",
          attack: "bad-sig",
          amount: 50000,
          currency: "INR",
          eventNum: 7,
        }),
      },
      {
        name: "paypal valid capture",
        enters: ["paypal-valid"],
        build: (): WebhookHistory => ({
          gateway: "paypal",
          attack: "valid",
          amount: 1999,
          currency: "USD",
          eventNum: 8,
        }),
      },
      {
        name: "paypal rejected signature",
        enters: ["paypal-rejected-sig"],
        build: (): WebhookHistory => ({
          gateway: "paypal",
          attack: "bad-sig",
          amount: 1999,
          currency: "USD",
          eventNum: 9,
        }),
      },
      {
        name: "paypal stale timestamp",
        enters: ["paypal-stale-ts"],
        build: (): WebhookHistory => ({
          gateway: "paypal",
          attack: "stale-ts",
          amount: 1999,
          currency: "EUR",
          eventNum: 10,
        }),
      },
    ],
  },
  resolve: (h) => {
    // Razorpay webhooks have no timestamp header; treat stale-ts as valid for razorpay
    const effectiveAttack: WebhookAttack =
      h.gateway === "razorpay" && h.attack === "stale-ts" ? "valid" : h.attack
    return { ...h, effectiveAttack }
  },
  model: (p) => ({
    ...p,
    shouldAccept: p.effectiveAttack === "valid",
    expectedPaymentId: `pay_${p.eventNum}`,
    expectedEventId: `evt_${p.eventNum}`,
  }),
  reached: (p) => {
    if (p.gateway === "stripe") {
      if (p.effectiveAttack === "valid") return ["stripe-valid"]
      if (p.effectiveAttack === "tampered-body") return ["stripe-tampered-body"]
      if (p.effectiveAttack === "bad-sig") return ["stripe-bad-sig"]
      return ["stripe-stale-ts"]
    }
    if (p.gateway === "razorpay") {
      if (p.effectiveAttack === "valid") return ["razorpay-valid"]
      if (p.effectiveAttack === "tampered-body") return ["razorpay-tampered-body"]
      return ["razorpay-bad-sig"]
    }
    if (p.effectiveAttack === "valid") return ["paypal-valid"]
    if (p.effectiveAttack === "stale-ts") return ["paypal-stale-ts"]
    return ["paypal-rejected-sig"]
  },
  driver: async (p, observe) => {
    const payId = `pay_${p.eventNum}`
    const evtId = `evt_${p.eventNum}`
    const nowFn = () => FIXED_NOW_MS

    try {
      if (p.gateway === "stripe") {
        const gw = stripe({ secretKey: "sk_test_x", webhookSecret: WEBHOOK_SECRET })
        const ts = p.effectiveAttack === "stale-ts" ? FIXED_NOW_SEC - 600 : FIXED_NOW_SEC
        const payload = JSON.stringify({
          id: evtId,
          type: "payment_intent.succeeded",
          created: FIXED_NOW_SEC,
          data: {
            object: {
              object: "payment_intent",
              id: payId,
              amount: p.amount,
              amount_received: p.amount,
              currency: p.currency.toLowerCase(),
            },
          },
        })
        const validSig = await hmac("SHA-256", WEBHOOK_SECRET, `${ts}.${payload}`)
        const sig = p.effectiveAttack === "bad-sig" ? "0".repeat(validSig.length) : validSig
        const sentBody =
          p.effectiveAttack === "tampered-body"
            ? payload.replace(`"amount_received":${p.amount}`, `"amount_received":${p.amount + 1}`)
            : payload
        const req = new Request("https://example.test/webhooks/stripe", {
          method: "POST",
          headers: { "stripe-signature": `t=${ts},v1=${sig}` },
          body: sentBody,
        })
        const ev = await gw.verifyWebhook(req, { now: nowFn })
        observe("webhook", {
          ok: true,
          id: ev.id,
          gateway: ev.gateway,
          type: ev.type,
          paymentId: ev.paymentId,
          amount: ev.amount,
          currency: ev.currency,
        })
        return
      }

      if (p.gateway === "razorpay") {
        const gw = razorpay({
          keyId: "rzp_test_x",
          keySecret: "rzp_secret_x",
          webhookSecret: WEBHOOK_SECRET,
        })
        const payload = JSON.stringify({
          event: "payment.captured",
          created_at: FIXED_NOW_SEC,
          payload: {
            payment: {
              entity: {
                id: payId,
                amount: p.amount,
                currency: p.currency,
                order_id: `ord_${p.eventNum}`,
              },
            },
          },
        })
        const validSig = await hmac("SHA-256", WEBHOOK_SECRET, payload)
        const sig = p.effectiveAttack === "bad-sig" ? "f".repeat(validSig.length) : validSig
        const sentBody =
          p.effectiveAttack === "tampered-body"
            ? payload.replace(`"amount":${p.amount}`, `"amount":${p.amount + 1}`)
            : payload
        const req = new Request("https://example.test/webhooks/razorpay", {
          method: "POST",
          headers: {
            "x-razorpay-signature": sig,
            "x-razorpay-event-id": evtId,
          },
          body: sentBody,
        })
        const ev = await gw.verifyWebhook(req, { now: nowFn })
        observe("webhook", {
          ok: true,
          id: ev.id,
          gateway: ev.gateway,
          type: ev.type,
          paymentId: ev.paymentId,
          amount: ev.amount,
          currency: ev.currency,
        })
        return
      }

      // PayPal: verify-webhook-signature API returns SUCCESS only for valid
      const stubFetch: typeof fetch = async (input) => {
        const url =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url
        if (url.includes("/v1/oauth2/token")) {
          return new Response(JSON.stringify({ access_token: "tok_test", expires_in: 3600 }), {
            status: 200,
          })
        }
        if (url.includes("/v1/notifications/verify-webhook-signature")) {
          const status = p.effectiveAttack === "valid" ? "SUCCESS" : "FAILURE"
          return new Response(JSON.stringify({ verification_status: status }), { status: 200 })
        }
        return new Response("not found", { status: 404 })
      }
      const gw = paypal({
        clientId: "pp_id",
        clientSecret: "pp_sec",
        webhookId: "WH-123",
        fetch: stubFetch,
      })
      const tsIso = new Date(
        (p.effectiveAttack === "stale-ts" ? FIXED_NOW_SEC - 600 : FIXED_NOW_SEC) * 1000,
      ).toISOString()
      const payload = JSON.stringify({
        id: evtId,
        event_type: "PAYMENT.CAPTURE.COMPLETED",
        create_time: new Date(FIXED_NOW_MS).toISOString(),
        resource: {
          id: `cap_${p.eventNum}`,
          amount: { value: toMajor(p.amount, p.currency), currency_code: p.currency },
          supplementary_data: { related_ids: { order_id: payId } },
        },
      })
      const req = new Request("https://example.test/webhooks/paypal", {
        method: "POST",
        headers: {
          "paypal-auth-algo": "SHA256withRSA",
          "paypal-cert-url": "https://api.paypal.com/cert",
          "paypal-transmission-id": `tx_${p.eventNum}`,
          "paypal-transmission-sig": "sig_base64",
          "paypal-transmission-time": tsIso,
        },
        body: payload,
      })
      const ev = await gw.verifyWebhook(req, { now: nowFn })
      observe("webhook", {
        ok: true,
        id: ev.id,
        gateway: ev.gateway,
        type: ev.type,
        paymentId: ev.paymentId,
        amount: ev.amount,
        currency: ev.currency,
      })
    } catch (err) {
      observe("webhook", {
        ok: false,
        code: err instanceof PaymentsError ? err.code : String(err),
      })
    }
  },
  check: (_h, obs, m) => {
    const res = obs.find((o) => o.checkpoint === "webhook")?.value as Record<string, unknown>
    if (!m.shouldAccept) {
      if (res.ok !== false || res.code !== "BAD_SIGNATURE") {
        return violation(
          "webhook",
          `${m.gateway} (${m.effectiveAttack}) must reject with BAD_SIGNATURE, got ${JSON.stringify(res)}`,
          "webhook tamper rejection",
        )
      }
      return pass
    }
    if (res.ok !== true) {
      return violation(
        "webhook",
        `${m.gateway} valid webhook failed: ${JSON.stringify(res)}`,
        "webhook normalization",
      )
    }
    if (
      res.id !== m.expectedEventId ||
      res.gateway !== m.gateway ||
      res.type !== "payment.captured" ||
      res.paymentId !== m.expectedPaymentId ||
      res.amount !== m.amount ||
      res.currency !== m.currency
    ) {
      return violation(
        "webhook",
        `normalized event mismatch: got ${JSON.stringify(res)}`,
        "webhook normalization",
        {
          expected: {
            id: m.expectedEventId,
            gateway: m.gateway,
            type: "payment.captured",
            paymentId: m.expectedPaymentId,
            amount: m.amount,
            currency: m.currency,
          },
          actual: res,
        },
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "tampered stripe body accepted",
      law: "webhook tamper rejection",
      history: { constructed: "stripe tampered body" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "webhook"
            ? {
                ...o,
                value: { ok: true, id: "evt_2", gateway: "stripe", type: "payment.captured" },
              }
            : o,
        ),
    },
    {
      name: "stripe currency not uppercased",
      law: "webhook normalization",
      history: { constructed: "stripe valid capture" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "webhook"
            ? { ...o, value: { ...(o.value as Record<string, unknown>), currency: "usd" } }
            : o,
        ),
    },
  ],
})

// ---------------------------------------------------------------- Property 3: capability & idempotency guards

type GuardCase =
  | "missing-key"
  | "bad-amount"
  | "unsupported-feature"
  | "unsupported-method"
  | "unsupported-currency"
  | "unsupported-partial-refund"
  | "valid-call"

type GuardHistory = {
  kind: GuardCase
  amount: number
}

oracleProperty({
  id: "payments-gateways/capability and idempotency guards",
  owns: ["packages/payments/src/http.ts#defineGateway"],
  law: {
    statement:
      "defineGateway enforces capability guards (UNSUPPORTED), idempotency keys (IDEMPOTENCY_KEY_REQUIRED), and positive safe-integer minor amounts (BAD_INPUT) before invoking the adapter implementation.",
    authority: "packages/payments/src/http.ts#defineGateway JSDoc.",
    limits: "Exercises defineGateway wrapper with an instrumented mock implementation.",
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom<GuardCase>(
        "missing-key",
        "bad-amount",
        "unsupported-feature",
        "unsupported-method",
        "unsupported-currency",
        "unsupported-partial-refund",
        "valid-call",
      ),
      amount: fc.integer({ min: 1, max: 100_000 }),
    }),
    states: [
      "missing-key",
      "bad-amount",
      "unsupported-feature",
      "unsupported-method",
      "unsupported-currency",
      "unsupported-partial-refund",
      "valid-call",
    ],
    measured: [],
    runs: 140,
    fixedSeeds: [20261209],
    constructed: [
      {
        name: "missing idempotencyKey rejected",
        enters: ["missing-key"],
        build: (): GuardHistory => ({ kind: "missing-key", amount: 500 }),
      },
      {
        name: "non-positive amount rejected",
        enters: ["bad-amount"],
        build: (): GuardHistory => ({ kind: "bad-amount", amount: 500 }),
      },
      {
        name: "unsupported feature rejected",
        enters: ["unsupported-feature"],
        build: (): GuardHistory => ({ kind: "unsupported-feature", amount: 500 }),
      },
      {
        name: "unsupported method rejected",
        enters: ["unsupported-method"],
        build: (): GuardHistory => ({ kind: "unsupported-method", amount: 500 }),
      },
      {
        name: "unsupported currency rejected",
        enters: ["unsupported-currency"],
        build: (): GuardHistory => ({ kind: "unsupported-currency", amount: 500 }),
      },
      {
        name: "partial refund without partialRefunds rejected",
        enters: ["unsupported-partial-refund"],
        build: (): GuardHistory => ({ kind: "unsupported-partial-refund", amount: 500 }),
      },
      {
        name: "valid call reaches handler",
        enters: ["valid-call"],
        build: (): GuardHistory => ({ kind: "valid-call", amount: 500 }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => {
    const expectedCode =
      h.kind === "missing-key"
        ? "IDEMPOTENCY_KEY_REQUIRED"
        : h.kind === "bad-amount"
          ? "BAD_INPUT"
          : h.kind === "valid-call"
            ? null
            : "UNSUPPORTED"
    return {
      ...h,
      expectedCode,
      expectedHandlerCalls: h.kind === "valid-call" ? 1 : 0,
    }
  },
  reached: (h) => [h.kind],
  driver: async (h, observe) => {
    let handlerCalls = 0
    const gw = defineGateway(
      "mockgw",
      {
        methods: ["card"],
        features: ["refunds"], // deliberately no partialRefunds, no customers
        currencies: ["INR"],
      },
      {
        raw: async () => null,
        createCheckout: async (input) => {
          handlerCalls++
          return {
            gateway: "mockgw",
            gatewayId: "chk_1",
            amount: input.amount,
            currency: input.currency,
            raw: {},
          }
        },
        refund: async (paymentId, opts) => {
          handlerCalls++
          return {
            gateway: "mockgw",
            gatewayId: "ref_1",
            paymentId,
            amount: opts.amount ?? 1000,
            currency: "INR",
            status: "processed",
            createdAt: new Date(0),
            raw: {},
          }
        },
      },
    )

    try {
      if (h.kind === "missing-key") {
        await gw.createCheckout({ amount: h.amount, currency: "INR", idempotencyKey: "" })
      } else if (h.kind === "bad-amount") {
        await gw.createCheckout({ amount: 0, currency: "INR", idempotencyKey: "k1" })
      } else if (h.kind === "unsupported-feature") {
        await gw.createCustomer({ email: "a@b.test" })
      } else if (h.kind === "unsupported-method") {
        await gw.createCheckout({
          amount: h.amount,
          currency: "INR",
          method: "upi",
          idempotencyKey: "k1",
        })
      } else if (h.kind === "unsupported-currency") {
        await gw.createCheckout({ amount: h.amount, currency: "USD", idempotencyKey: "k1" })
      } else if (h.kind === "unsupported-partial-refund") {
        await gw.refund("pay_1", { amount: h.amount, idempotencyKey: "k1" })
      } else {
        await gw.createCheckout({
          amount: h.amount,
          currency: "INR",
          method: "card",
          idempotencyKey: "k1",
        })
      }
      observe("guard", { ok: true, handlerCalls })
    } catch (err) {
      observe("guard", {
        ok: false,
        code: err instanceof PaymentsError ? err.code : String(err),
        handlerCalls,
      })
    }
  },
  check: (_h, obs, m) => {
    const res = obs.find((o) => o.checkpoint === "guard")?.value as {
      ok: boolean
      code?: string
      handlerCalls: number
    }
    if (res.handlerCalls !== m.expectedHandlerCalls) {
      return violation(
        "guard",
        `expected ${m.expectedHandlerCalls} handler calls for ${m.kind}, got ${res.handlerCalls}`,
        "pre-network guard",
      )
    }
    if (m.expectedCode === null) {
      if (!res.ok)
        return violation("guard", `valid call failed: ${JSON.stringify(res)}`, "pre-network guard")
      return pass
    }
    if (res.ok || res.code !== m.expectedCode) {
      return violation(
        "guard",
        `expected ${m.expectedCode} for ${m.kind}, got ${JSON.stringify(res)}`,
        "pre-network guard",
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "missing key allowed through",
      law: "pre-network guard",
      history: { constructed: "missing idempotencyKey rejected" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "guard" ? { ...o, value: { ok: true, handlerCalls: 1 } } : o,
        ),
    },
    {
      name: "unsupported feature touches handler",
      law: "pre-network guard",
      history: { constructed: "unsupported feature rejected" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "guard"
            ? { ...o, value: { ok: false, code: "UNSUPPORTED", handlerCalls: 1 } }
            : o,
        ),
    },
  ],
})
