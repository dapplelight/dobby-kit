/**
 * This oracle owns `@dobbykit/db`'s web-to-app funnels (`funnels.ts`) and durable
 * workflows (`workflows.ts`):
 * - `FUNNEL_TAIL_STEPS`, `funnelEventName`, `funnelSteps`, `periodEnd`: deterministic
 *   event naming, ordered step sequences, and UTC interval arithmetic.
 * - `createFunnels`: server-side discount quoting & atomic `maxRedemptions` reservation,
 *   abandoned-checkout hold expiry sweeps, checkout failure release, verified webhook
 *   capture/amount-mismatch/idempotency/late-revival, refunds, and single-winner redemption.
 * - `defineWorkflow`, `createWorkflows`: durable step replay memoization, retries with
 *   backoff & max-attempt failure, sleep/wakeup, event delivery & timeout, approval
 *   inbox & decision authorization, cancellation, and retention pruning.
 * Owns: packages/db/src/funnels.ts#FUNNEL_TAIL_STEPS, packages/db/src/funnels.ts#funnelEventName, packages/db/src/funnels.ts#funnelSteps, packages/db/src/funnels.ts#periodEnd, packages/db/src/funnels.ts#createFunnels, packages/db/src/workflows.ts#defineWorkflow, packages/db/src/workflows.ts#createWorkflows
 *
 * ```ts
 * funnelSteps({ key: "spring", placement: "web", questions: [{ id: "goal", ... }] })
 * // ["funnel:spring:goal", "funnel:spring:plans", "funnel:spring:checkout", "funnel:spring:purchased", "funnel:spring:redeemed"]
 * await funnels.applyEvent({ type: "payment.captured", amount: 800, ... }) // grants once; mismatch rejected
 * await wf.tick() // claims due runs, replays finished steps without re-running them, suspends on sleep/event/approval
 * ```
 *
 * The obvious mistakes: letting checkout failures leak discount redemptions, letting
 * mismatched webhook amounts grant entitlements, allowing a second user to steal a
 * redeemed session, re-executing completed workflow steps on replay, or letting
 * unauthorized users decide an approval step.
 *
 * Laws.
 * 1. `funnel pure helpers`: `FUNNEL_TAIL_STEPS` is the fixed 4-step tail; `funnelEventName`
 *    formats `funnel:<key>:<step>`; `funnelSteps` emits question ids in order followed by
 *    the tail; `periodEnd` returns `undefined` for `"once"` and a non-mutated UTC date
 *    1 month or 1 year after `from` otherwise.
 * 2. `funnel checkout, discounts, webhooks, and redemption`: discount quotes enforce
 *    existence, expiry, plan scope, currency, `maxRedemptions`, and non-free price; failed
 *    checkouts release reserved uses; stale open sessions expire and return uses on sweep;
 *    `payment.captured` checks amount/currency, grants once, and revives expired sessions;
 *    `refund.processed` cancels entitlements for paid/redeemed sessions; `redeem` is single-winner
 *    and idempotent for the winning user.
 * 3. `durable workflow execution and lifecycle`: completed `step.run` bodies execute at most
 *    once across replays; failing steps retry up to `attempts` then fail; `sleep`,
 *    `waitForEvent`, and `approval` suspend and resume deterministically; unauthorized
 *    approvers get `FORBIDDEN`; duplicate decisions return `null`; `cancel` stops only active
 *    runs; `prune` deletes only finished runs older than the cutoff.
 *
 * Authority: `packages/db/src/funnels.ts` and `packages/db/src/workflows.ts` JSDoc.
 *
 * Limits: DB-backed properties run sequentially against in-process PGlite with a virtual clock.
 */

import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import * as pgc from "../packages/db/src/columns/pg.ts"
import { DobbyKitDbError } from "../packages/db/src/errors.ts"
import {
  createFunnels,
  FUNNEL_TAIL_STEPS,
  type FunnelDefinition,
  type FunnelProduct,
  funnelEventName,
  funnelSteps,
  periodEnd,
} from "../packages/db/src/funnels.ts"
import { createWorkflows, defineWorkflow } from "../packages/db/src/workflows.ts"
import { createPgliteHarness } from "../packages/db/test/pglite-harness.ts"

// ---------------------------------------------------------------------------
// Shared PGlite harnesses
// ---------------------------------------------------------------------------

const pgFunnelTables = pgc.funnelTables("oracle_fn_")
const pgFunnelMon = pgc.monetisationTables("oracle_fn_")
const funnelHarness = createPgliteHarness([
  ...Object.values(pgFunnelTables),
  pgFunnelMon.customerEvents,
])

const pgWorkflowTables = pgc.workflowTables("oracle_wf_")
const workflowHarness = createPgliteHarness([...Object.values(pgWorkflowTables)])

// ---------------------------------------------------------------------------
// Property 1: Funnel pure helpers
// ---------------------------------------------------------------------------

type PureFunnelHistory = {
  key: string
  questionIds: string[]
  year: number
  month: number
  day: number
  interval: "month" | "year" | "once"
}

type PureFunnelObs = {
  tailMatches: boolean
  eventNameMatches: boolean
  stepsLengthMatches: boolean
  stepsExactMatch: boolean
  periodEndMatches: boolean
  fromUnmutated: boolean
}

oracleProperty({
  id: "db-funnels-workflows/funnel pure helpers",
  owns: [
    "packages/db/src/funnels.ts#FUNNEL_TAIL_STEPS",
    "packages/db/src/funnels.ts#funnelEventName",
    "packages/db/src/funnels.ts#funnelSteps",
    "packages/db/src/funnels.ts#periodEnd",
  ],
  law: {
    statement:
      "FUNNEL_TAIL_STEPS is ['plans','checkout','purchased','redeemed']; funnelEventName formats funnel:<key>:<step>; funnelSteps returns question steps then tail steps; periodEnd returns undefined for 'once' and a non-mutated UTC +1 month/year Date otherwise.",
    authority:
      "packages/db/src/funnels.ts JSDoc for FUNNEL_TAIL_STEPS, funnelEventName, funnelSteps, periodEnd.",
    limits: "Tests 0..4 questions and dates from 2024 to 2028.",
  },
  histories: {
    arbitrary: fc.record({
      key: fc.constantFrom("spring", "autumn_26", "web-pro"),
      questionIds: fc.array(fc.constantFrom("goal", "team_size", "role", "budget"), {
        minLength: 0,
        maxLength: 4,
      }),
      year: fc.integer({ min: 2024, max: 2028 }),
      month: fc.integer({ min: 0, max: 11 }),
      day: fc.integer({ min: 1, max: 28 }),
      interval: fc.constantFrom("month", "year", "once"),
    }),
    states: ["no-questions", "with-questions", "interval-once", "interval-month", "interval-year"],
    measured: [],
    runs: 300,
    fixedSeeds: [20261220],
    constructed: [
      {
        name: "no questions once",
        enters: ["no-questions", "interval-once"],
        build: (): PureFunnelHistory => ({
          key: "spring",
          questionIds: [],
          year: 2026,
          month: 0,
          day: 15,
          interval: "once",
        }),
      },
      {
        name: "with questions month",
        enters: ["with-questions", "interval-month"],
        build: (): PureFunnelHistory => ({
          key: "web-pro",
          questionIds: ["goal", "role"],
          year: 2026,
          month: 11,
          day: 20,
          interval: "month",
        }),
      },
      {
        name: "with questions year",
        enters: ["with-questions", "interval-year"],
        build: (): PureFunnelHistory => ({
          key: "autumn_26",
          questionIds: ["goal"],
          year: 2026,
          month: 5,
          day: 10,
          interval: "year",
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: (): PureFunnelObs => ({
    tailMatches: true,
    eventNameMatches: true,
    stepsLengthMatches: true,
    stepsExactMatch: true,
    periodEndMatches: true,
    fromUnmutated: true,
  }),
  reached: (h) => {
    const out: string[] = []
    out.push(h.questionIds.length === 0 ? "no-questions" : "with-questions")
    out.push(`interval-${h.interval}`)
    return out
  },
  driver: (h, observe) => {
    const uniqueQids = [...new Set(h.questionIds)]
    const def: FunnelDefinition = {
      key: h.key,
      placement: "web",
      questions: uniqueQids.map((id) => ({
        id,
        title: `Q ${id}`,
        options: [{ value: "a", label: "A" }],
      })),
    }
    const tailMatches = FUNNEL_TAIL_STEPS.join(",") === "plans,checkout,purchased,redeemed"
    const eventNameMatches = funnelEventName(h.key, "plans") === `funnel:${h.key}:plans`
    const steps = funnelSteps(def)
    const expectedSteps = [...uniqueQids, ...FUNNEL_TAIL_STEPS].map((s) => `funnel:${h.key}:${s}`)
    const stepsLengthMatches = steps.length === uniqueQids.length + FUNNEL_TAIL_STEPS.length
    const stepsExactMatch =
      steps.length === expectedSteps.length && steps.every((s, i) => s === expectedSteps[i])

    const from = new Date(Date.UTC(h.year, h.month, h.day, 12, 0, 0))
    const origMs = from.getTime()
    const end = periodEnd(from, h.interval)
    const fromUnmutated = from.getTime() === origMs

    let periodEndMatches = false
    if (h.interval === "once") {
      periodEndMatches = end === undefined
    } else if (end instanceof Date) {
      const ref = new Date(origMs)
      if (h.interval === "year") ref.setUTCFullYear(ref.getUTCFullYear() + 1)
      else ref.setUTCMonth(ref.getUTCMonth() + 1)
      periodEndMatches = end.getTime() === ref.getTime() && end.getTime() > origMs
    }

    observe("pure-funnel", {
      tailMatches,
      eventNameMatches,
      stepsLengthMatches,
      stepsExactMatch,
      periodEndMatches,
      fromUnmutated,
    })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "pure-funnel")?.value as
      | PureFunnelObs
      | undefined
    if (!actual) return violation("pure-funnel", "missing observation", "funnel pure helpers")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation("pure-funnel", "funnel pure helper mismatch", "funnel pure helpers", {
        actual,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "breaks funnelSteps ordering",
      law: "funnel pure helpers",
      history: { constructed: "with questions month" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "pure-funnel"
            ? { ...o, value: { ...(o.value as PureFunnelObs), stepsExactMatch: false } }
            : o,
        ),
    },
  ],
})

// ---------------------------------------------------------------------------
// Property 2: createFunnels stateful checkout, discounts, webhooks, redemption
// ---------------------------------------------------------------------------

type FunnelOp =
  | {
      kind: "quote"
      code: "SAVE20" | "FLAT500" | "EXPIRED" | "INR_ONLY" | "FREE100" | "PRO_ONLY" | "NOPE"
      productId: "pro_m" | "basic_m"
    }
  | {
      kind: "start"
      productId: "pro_m" | "basic_m"
      code: "SAVE20" | "FLAT500" | "NOPE" | "NONE"
      failCheckout: boolean
      badAnswer: boolean
    }
  | { kind: "advance"; ms: number }
  | { kind: "capture"; slot: number; mismatch: boolean }
  | { kind: "refund"; slot: number }
  | { kind: "redeem"; slot: number; user: "u1" | "u2" }

type FunnelSeqHistory = { ops: FunnelOp[] }

const FUNNEL_BASE_MS = Date.UTC(2026, 6, 1, 0, 0, 0)
const DISCOUNT_HOLD_MS = 3_600_000

const FUNNEL_PRODUCTS: readonly FunnelProduct[] = [
  {
    id: "pro_m",
    store: "web",
    plan: "pro",
    interval: "month",
    price: { amount: 1000, currency: "USD" },
  },
  {
    id: "basic_m",
    store: "web",
    plan: "basic",
    interval: "month",
    price: { amount: 500, currency: "USD" },
  },
  {
    id: "ios_pro",
    store: "appstore",
    plan: "pro",
    interval: "month",
    price: { amount: 1000, currency: "USD" },
  },
]

const FUNNEL_DEF: FunnelDefinition = {
  key: "spring",
  placement: "web",
  title: "Spring Offer",
  questions: [
    {
      id: "goal",
      title: "Goal",
      options: [
        { value: "speed", label: "Speed" },
        { value: "scale", label: "Scale" },
      ],
    },
  ],
}

type ModelFunnelSession = {
  id: string
  subject: string
  productId: string
  plan: string
  amount: number
  currency: string
  discountCode: string | null
  status: "open" | "paid" | "redeemed" | "failed" | "refunded" | "expired"
  redeemedBy: string | null
  createdAtMs: number
  checkoutId: string | null
  paymentId: string | null
}

function modelFunnelTrace(h: FunnelSeqHistory): string[] {
  let nowMs = FUNNEL_BASE_MS
  let seq = 0
  const used = new Map<string, number>()
  const sessions: ModelFunnelSession[] = []
  const out: string[] = []

  const maxOf = (code: string): number | undefined => (code === "SAVE20" ? 1 : undefined)

  const sweep = (code: string) => {
    let released = 0
    for (const s of sessions) {
      if (
        s.discountCode === code &&
        s.status === "open" &&
        s.createdAtMs < nowMs - DISCOUNT_HOLD_MS
      ) {
        s.status = "expired"
        released++
      }
    }
    if (released > 0) {
      const cur = used.get(code) ?? 0
      used.set(code, cur > released ? cur - released : 0)
    }
  }

  const quoteModel = (code: string, productId: "pro_m" | "basic_m"): string => {
    const product = FUNNEL_PRODUCTS.find((p) => p.id === productId)
    const price = product?.price?.amount ?? 0
    if (code === "NOPE") return "quote:invalid:unknown"
    if (code === "EXPIRED") return "quote:invalid:expired"
    if (code === "PRO_ONLY" && product?.plan !== "pro") return "quote:invalid:not_for_plan"
    if (code === "INR_ONLY") return "quote:invalid:currency"
    const max = maxOf(code)
    if (max !== undefined) {
      const cur = used.get(code) ?? 0
      if (cur >= max) {
        sweep(code)
      }
      if ((used.get(code) ?? 0) >= max) return "quote:invalid:used_up"
    }
    let off = 0
    if (code === "SAVE20" || code === "PRO_ONLY") off = Math.round((price * 20) / 100)
    else if (code === "FLAT500") off = 500
    else if (code === "FREE100") off = price
    if (off >= price) return "quote:invalid:free"
    return `quote:valid:${price - off}`
  }

  for (const op of h.ops) {
    if (op.kind === "advance") {
      nowMs += op.ms
      out.push("advance:ok")
      continue
    }
    if (op.kind === "quote") {
      out.push(quoteModel(op.code, op.productId))
      continue
    }
    if (op.kind === "start") {
      if (op.badAnswer) {
        out.push("start:bad_value")
        continue
      }
      const product = FUNNEL_PRODUCTS.find((p) => p.id === op.productId)
      let amount = product?.price?.amount ?? 0
      let discountCode: string | null = null
      if (op.code !== "NONE") {
        const q = quoteModel(op.code, op.productId)
        if (!q.startsWith("quote:valid:")) {
          out.push(`start:bad_discount:${q.split(":")[2]}`)
          continue
        }
        const max = maxOf(op.code)
        if (max !== undefined && (used.get(op.code) ?? 0) >= max) {
          sweep(op.code)
        }
        const cur = used.get(op.code) ?? 0
        if (max !== undefined && cur >= max) {
          out.push("start:bad_discount:used_up")
          continue
        }
        used.set(op.code, cur + 1)
        discountCode = op.code
        amount = Number(q.split(":")[2])
      }
      seq++
      const s: ModelFunnelSession = {
        id: `s${seq}`,
        subject: `anon_${seq}`,
        productId: op.productId,
        plan: product?.plan ?? "pro",
        amount,
        currency: "USD",
        discountCode,
        status: op.failCheckout ? "failed" : "open",
        redeemedBy: null,
        createdAtMs: nowMs,
        checkoutId: op.failCheckout ? null : `chk_${seq}`,
        paymentId: null,
      }
      sessions.push(s)
      if (op.failCheckout) {
        if (discountCode) {
          const cur = used.get(discountCode) ?? 0
          if (cur > 0) used.set(discountCode, cur - 1)
        }
        out.push("start:checkout_error")
      } else {
        out.push(`start:ok:${amount}`)
      }
      continue
    }
    const target = sessions.length > 0 ? sessions[op.slot % sessions.length] : undefined
    if (op.kind === "capture") {
      if (!target?.checkoutId) {
        out.push("capture:false:not_funnel")
        continue
      }
      if (target.status !== "open" && target.status !== "expired") {
        out.push("capture:false:duplicate")
        continue
      }
      if (op.mismatch) {
        out.push("capture:false:amount_mismatch")
        continue
      }
      const wasExpired = target.status === "expired"
      target.status = "paid"
      target.paymentId = `pay_${target.id}`
      if (wasExpired && target.discountCode) {
        used.set(target.discountCode, (used.get(target.discountCode) ?? 0) + 1)
      }
      out.push(`capture:true:${wasExpired ? "revived" : "open"}`)
      continue
    }
    if (op.kind === "refund") {
      if (!target?.checkoutId) {
        out.push("refund:false:not_funnel")
        continue
      }
      if (target.status !== "paid" && target.status !== "redeemed") {
        out.push("refund:false:not_paid")
        continue
      }
      target.status = "refunded"
      out.push("refund:true")
      continue
    }
    if (op.kind === "redeem") {
      if (!target) {
        out.push("redeem:false:not_found")
        continue
      }
      if (target.status === "refunded") {
        out.push("redeem:false:refunded")
        continue
      }
      if (target.status !== "paid" && target.status !== "redeemed") {
        out.push("redeem:false:not_paid")
        continue
      }
      if (target.redeemedBy === null) {
        target.status = "redeemed"
        target.redeemedBy = op.user
        out.push("redeem:true:first")
      } else if (target.redeemedBy === op.user) {
        out.push("redeem:true:already")
      } else {
        out.push("redeem:false:already_redeemed")
      }
    }
  }
  return out
}

const funnelOpArb: fc.Arbitrary<FunnelOp> = fc.oneof(
  fc.record({
    kind: fc.constant("quote" as const),
    code: fc.constantFrom(
      "SAVE20" as const,
      "FLAT500" as const,
      "EXPIRED" as const,
      "INR_ONLY" as const,
      "FREE100" as const,
      "PRO_ONLY" as const,
      "NOPE" as const,
    ),
    productId: fc.constantFrom("pro_m" as const, "basic_m" as const),
  }),
  fc.record({
    kind: fc.constant("start" as const),
    productId: fc.constantFrom("pro_m" as const, "basic_m" as const),
    code: fc.constantFrom("SAVE20" as const, "FLAT500" as const, "NOPE" as const, "NONE" as const),
    failCheckout: fc.boolean(),
    badAnswer: fc.boolean(),
  }),
  fc.record({
    kind: fc.constant("advance" as const),
    ms: fc.constantFrom(1_800_000, 3_600_001),
  }),
  fc.record({
    kind: fc.constant("capture" as const),
    slot: fc.integer({ min: 0, max: 3 }),
    mismatch: fc.boolean(),
  }),
  fc.record({
    kind: fc.constant("refund" as const),
    slot: fc.integer({ min: 0, max: 3 }),
  }),
  fc.record({
    kind: fc.constant("redeem" as const),
    slot: fc.integer({ min: 0, max: 3 }),
    user: fc.constantFrom("u1" as const, "u2" as const),
  }),
)

oracleProperty({
  id: "db-funnels-workflows/funnel checkout, discounts, webhooks, and redemption",
  owns: ["packages/db/src/funnels.ts#createFunnels"],
  law: {
    statement:
      "createFunnels enforces server-side discount quoting and maxRedemptions with hold-expiry sweep, releases reserved uses on checkout failure, validates webhook capture amount/currency and idempotency (including late capture of expired sessions), revokes entitlements on refund, and guarantees single-winner idempotent redemption.",
    authority:
      "packages/db/src/funnels.ts JSDoc for createFunnels, quote, start, applyEvent, redeem.",
    limits: "Runs sequential PGlite traces up to 10 operations with a deterministic virtual clock.",
  },
  histories: {
    arbitrary: fc.record({
      ops: fc.array(funnelOpArb, { minLength: 1, maxLength: 10 }),
    }),
    states: [
      "discount-valid",
      "discount-used-up",
      "discount-expired-sweep",
      "checkout-failed-release",
      "capture-mismatch",
      "capture-applied",
      "capture-duplicate",
      "late-capture-expired",
      "redeem-ok",
      "redeem-repeat",
      "redeem-stolen",
      "refund-applied",
    ],
    measured: [],
    runs: 50,
    fixedSeeds: [20261221],
    constructed: [
      {
        name: "discount hold sweep and late capture revival",
        enters: [
          "discount-valid",
          "discount-used-up",
          "discount-expired-sweep",
          "late-capture-expired",
        ],
        build: (): FunnelSeqHistory => ({
          ops: [
            {
              kind: "start",
              productId: "pro_m",
              code: "SAVE20",
              failCheckout: false,
              badAnswer: false,
            },
            { kind: "quote", code: "SAVE20", productId: "pro_m" },
            { kind: "advance", ms: 3_600_001 },
            { kind: "quote", code: "SAVE20", productId: "pro_m" },
            { kind: "capture", slot: 0, mismatch: false },
          ],
        }),
      },
      {
        name: "checkout failure releases discount use",
        enters: ["checkout-failed-release", "discount-valid"],
        build: (): FunnelSeqHistory => ({
          ops: [
            {
              kind: "start",
              productId: "pro_m",
              code: "SAVE20",
              failCheckout: true,
              badAnswer: false,
            },
            { kind: "quote", code: "SAVE20", productId: "pro_m" },
          ],
        }),
      },
      {
        name: "capture mismatch, capture, duplicate, redeem, repeat, stolen, refund",
        enters: [
          "capture-mismatch",
          "capture-applied",
          "capture-duplicate",
          "redeem-ok",
          "redeem-repeat",
          "redeem-stolen",
          "refund-applied",
        ],
        build: (): FunnelSeqHistory => ({
          ops: [
            {
              kind: "start",
              productId: "pro_m",
              code: "NONE",
              failCheckout: false,
              badAnswer: false,
            },
            { kind: "capture", slot: 0, mismatch: true },
            { kind: "capture", slot: 0, mismatch: false },
            { kind: "capture", slot: 0, mismatch: false },
            { kind: "redeem", slot: 0, user: "u1" },
            { kind: "redeem", slot: 0, user: "u1" },
            { kind: "redeem", slot: 0, user: "u2" },
            { kind: "refund", slot: 0 },
          ],
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => modelFunnelTrace(h),
  reached: (h) => {
    const trace = modelFunnelTrace(h)
    const out = new Set<string>()
    for (const r of trace) {
      if (r.startsWith("quote:valid:")) out.add("discount-valid")
      if (r === "quote:invalid:used_up" || r === "start:bad_discount:used_up")
        out.add("discount-used-up")
      if (r === "start:checkout_error") out.add("checkout-failed-release")
      if (r === "capture:false:amount_mismatch") out.add("capture-mismatch")
      if (r === "capture:true:open") out.add("capture-applied")
      if (r === "capture:true:revived") {
        out.add("late-capture-expired")
        out.add("discount-expired-sweep")
      }
      if (r === "capture:false:duplicate") out.add("capture-duplicate")
      if (r === "redeem:true:first") out.add("redeem-ok")
      if (r === "redeem:true:already") out.add("redeem-repeat")
      if (r === "redeem:false:already_redeemed") out.add("redeem-stolen")
      if (r === "refund:true") out.add("refund-applied")
    }
    return [...out]
  },
  driver: async (h, observe) => {
    const { db } = await funnelHarness.reset()
    let nowMs = FUNNEL_BASE_MS
    let anonSeq = 0
    let chkSeq = 0
    let failNextCheckout = false
    let lastCheckoutSessionId = "failed_slot"
    const mergedMap = new Map<string, string>()
    const entitlementsLog: Array<{ status: string; subject: string; gatewayId: string }> = []

    const funnels = createFunnels(db, {
      tables: {
        funnelSessions: pgFunnelTables.funnelSessions,
        discountUses: pgFunnelTables.discountUses,
        customerEvents: pgFunnelMon.customerEvents,
      },
      funnels: [FUNNEL_DEF],
      discounts: [
        { code: "SAVE20", percentOff: 20, maxRedemptions: 1 },
        { code: "FLAT500", amountOff: { amount: 500, currency: "USD" } },
        { code: "EXPIRED", percentOff: 10, expiresAt: new Date(FUNNEL_BASE_MS - 1000) },
        { code: "INR_ONLY", amountOff: { amount: 100, currency: "INR" } },
        { code: "FREE100", percentOff: 100 },
        { code: "PRO_ONLY", percentOff: 20, plans: ["pro"] },
      ],
      offerings: {
        async current() {
          return { key: "default", version: 1, products: FUNNEL_PRODUCTS, paywall: {} }
        },
      },
      customers: {
        async anonymousId() {
          anonSeq++
          return `anon_${anonSeq}`
        },
        async resolve(id) {
          return mergedMap.get(id) ?? id
        },
        async merge({ anonymousId, userId }) {
          const existing = mergedMap.get(anonymousId)
          if (existing && existing !== userId) return { merged: false, reason: "already_merged" }
          mergedMap.set(anonymousId, userId)
          return { merged: true, already: existing === userId }
        },
      },
      checkout: async (input) => {
        chkSeq++
        lastCheckoutSessionId = input.reference
        if (failNextCheckout) throw new Error("gateway down")
        return { gateway: "stripe", gatewayId: `chk_${chkSeq}`, url: "https://pay.test/chk" }
      },
      entitlements: {
        async applySubscription(sub, opts) {
          entitlementsLog.push({
            status: sub.status,
            subject: opts.subject,
            gatewayId: sub.gatewayId,
          })
        },
      },
      discountHoldMs: DISCOUNT_HOLD_MS,
      now: () => new Date(nowMs),
    })

    // Sanity check page() excludes non-web products
    const pgView = await funnels.page("spring")
    if (pgView.offering.products.some((p) => p.store !== "web")) {
      throw new Error("page() leaked non-web product")
    }

    const sessions: Array<{ id: string; checkoutId: string | null; amount: number }> = []
    const out: string[] = []

    for (const op of h.ops) {
      if (op.kind === "advance") {
        nowMs += op.ms
        out.push("advance:ok")
        continue
      }
      if (op.kind === "quote") {
        const product = FUNNEL_PRODUCTS.find((p) => p.id === op.productId) as FunnelProduct
        const q = await funnels.quote(op.code, product)
        out.push(q.valid ? `quote:valid:${q.amount}` : `quote:invalid:${q.reason}`)
        continue
      }
      if (op.kind === "start") {
        failNextCheckout = op.failCheckout
        try {
          const res = await funnels.start("spring", {
            productId: op.productId,
            ...(op.code !== "NONE" ? { code: op.code } : {}),
            answers: op.badAnswer ? { goal: "invalid_opt" } : { goal: "speed" },
          })
          sessions.push({
            id: res.session.id,
            checkoutId: res.session.checkoutId,
            amount: res.session.amount,
          })
          out.push(`start:ok:${res.session.amount}`)
        } catch (err) {
          if (err instanceof DobbyKitDbError && err.code === "BAD_VALUE") {
            if (op.badAnswer) {
              out.push("start:bad_value")
            } else {
              const reasonMatch = err.message.match(/cannot be used: ([^.]+)\./)
              const reason = (reasonMatch?.[1] ?? "unknown").replace(" ", "_")
              out.push(`start:bad_discount:${reason}`)
            }
          } else {
            // Gateway failed — session row exists in DB with status "failed" and no checkoutId
            sessions.push({ id: lastCheckoutSessionId, checkoutId: null, amount: 0 })
            out.push("start:checkout_error")
          }
        }
        continue
      }
      const target = sessions.length > 0 ? sessions[op.slot % sessions.length] : undefined
      if (op.kind === "capture") {
        if (!target?.checkoutId) {
          const res = await funnels.applyEvent({
            id: `evt_missing_${nowMs}`,
            gateway: "stripe",
            type: "payment.captured",
            occurredAt: new Date(nowMs),
            orderId: "chk_missing",
            amount: 1000,
            currency: "USD",
          })
          out.push(`capture:${res.applied}:${res.reason ?? ""}`)
          continue
        }
        const before = await funnels.get(target.id)
        const wasExpired = before?.status === "expired"
        const res = await funnels.applyEvent({
          id: `evt_cap_${target.id}_${nowMs}`,
          gateway: "stripe",
          type: "payment.captured",
          occurredAt: new Date(nowMs),
          orderId: target.checkoutId,
          paymentId: `pay_${target.id}`,
          amount: op.mismatch ? target.amount + 1 : target.amount,
          currency: "USD",
        })
        if (res.applied) {
          out.push(`capture:true:${wasExpired ? "revived" : "open"}`)
        } else {
          out.push(`capture:false:${res.reason ?? ""}`)
        }
        continue
      }
      if (op.kind === "refund") {
        if (!target?.checkoutId) {
          const res = await funnels.applyEvent({
            id: `evt_ref_missing_${nowMs}`,
            gateway: "stripe",
            type: "refund.processed",
            occurredAt: new Date(nowMs),
            orderId: "chk_missing",
          })
          out.push(`refund:${res.applied}:${res.reason ?? ""}`)
          continue
        }
        const res = await funnels.applyEvent({
          id: `evt_ref_${target.id}_${nowMs}`,
          gateway: "stripe",
          type: "refund.processed",
          occurredAt: new Date(nowMs),
          orderId: target.checkoutId,
        })
        out.push(res.applied ? "refund:true" : `refund:false:${res.reason ?? ""}`)
        continue
      }
      if (op.kind === "redeem") {
        if (!target) {
          const res = await funnels.redeem("fs_nonexistent", op.user)
          out.push(`redeem:${res.redeemed}:${res.redeemed ? "" : res.reason}`)
          continue
        }
        const res = await funnels.redeem(target.id, op.user)
        if (res.redeemed) {
          out.push(`redeem:true:${res.already ? "already" : "first"}`)
        } else {
          out.push(`redeem:false:${res.reason}`)
        }
      }
    }

    observe("funnel-trace", out)
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "funnel-trace")?.value as string[] | undefined
    if (!actual)
      return violation(
        "funnel-trace",
        "missing observation",
        "funnel checkout, discounts, webhooks, and redemption",
      )
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation(
        "funnel-trace",
        "funnel state machine diverged from reference model",
        "funnel checkout, discounts, webhooks, and redemption",
        { actual, expected },
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "forgets to release discount use on checkout failure",
      law: "funnel checkout, discounts, webhooks, and redemption",
      history: { constructed: "checkout failure releases discount use" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "funnel-trace"
            ? { ...o, value: ["start:checkout_error", "quote:invalid:used_up"] }
            : o,
        ),
    },
  ],
})

// ---------------------------------------------------------------------------
// Property 3: defineWorkflow & createWorkflows durable execution
// ---------------------------------------------------------------------------

type WorkflowScenario =
  | {
      kind: "retry-sleep"
      failTimes: number
      maxAttempts: number
      sleepMs: number
      cancelBeforeDone: boolean
    }
  | {
      kind: "event-approval"
      sendEvent: boolean
      eventBeforeTick: boolean
      approvalAction: "approve" | "reject" | "timeout" | "forbid-then-approve"
      cancelBeforeApproval: boolean
    }

type WorkflowObs = {
  finalStatus: string
  memoStepRuns: number
  eventStepMatched: boolean
  approvalMatched: boolean
  forbiddenCaught: boolean
  duplicateDecideNull: boolean
  pendingCountBeforeDecide: number
  cancelResult: boolean
  pruneRemovedFinished: boolean
}

const WF_BASE_MS = Date.UTC(2026, 7, 1, 0, 0, 0)

oracleProperty({
  id: "db-funnels-workflows/durable workflow execution and lifecycle",
  owns: [
    "packages/db/src/workflows.ts#defineWorkflow",
    "packages/db/src/workflows.ts#createWorkflows",
  ],
  law: {
    statement:
      "Completed workflow steps execute at most once across replays; failing steps retry with backoff up to max attempts; sleep, waitForEvent, and approval suspend and resume cleanly; unauthorized approvers throw FORBIDDEN; duplicate decisions return null; cancel only stops active runs; prune deletes only finished runs older than the cutoff.",
    authority: "packages/db/src/workflows.ts JSDoc for defineWorkflow and createWorkflows.",
    limits:
      "Tests retry/sleep and event/approval workflows sequentially in PGlite with virtual time.",
  },
  histories: {
    arbitrary: fc.oneof(
      fc.record({
        kind: fc.constant("retry-sleep" as const),
        failTimes: fc.integer({ min: 0, max: 3 }),
        maxAttempts: fc.integer({ min: 1, max: 3 }),
        sleepMs: fc.constantFrom(0, 5_000, 30_000),
        cancelBeforeDone: fc.boolean(),
      }),
      fc.record({
        kind: fc.constant("event-approval" as const),
        sendEvent: fc.boolean(),
        eventBeforeTick: fc.boolean(),
        approvalAction: fc.constantFrom(
          "approve" as const,
          "reject" as const,
          "timeout" as const,
          "forbid-then-approve" as const,
        ),
        cancelBeforeApproval: fc.boolean(),
      }),
    ),
    states: [
      "wf-completed",
      "wf-retry-succeeded",
      "wf-failed-max-attempts",
      "wf-event-delivered",
      "wf-event-timeout",
      "wf-approved",
      "wf-rejected",
      "wf-approval-timeout",
      "wf-cancelled",
      "wf-pruned",
    ],
    measured: [],
    runs: 50,
    fixedSeeds: [20261222],
    constructed: [
      {
        name: "retry succeeds then sleeps and completes",
        enters: ["wf-retry-succeeded", "wf-completed", "wf-pruned"],
        build: (): WorkflowScenario => ({
          kind: "retry-sleep",
          failTimes: 1,
          maxAttempts: 3,
          sleepMs: 5_000,
          cancelBeforeDone: false,
        }),
      },
      {
        name: "retry exhausts max attempts and fails",
        enters: ["wf-failed-max-attempts", "wf-pruned"],
        build: (): WorkflowScenario => ({
          kind: "retry-sleep",
          failTimes: 3,
          maxAttempts: 2,
          sleepMs: 5_000,
          cancelBeforeDone: false,
        }),
      },
      {
        name: "retry sleep cancelled mid-flight",
        enters: ["wf-cancelled", "wf-pruned"],
        build: (): WorkflowScenario => ({
          kind: "retry-sleep",
          failTimes: 0,
          maxAttempts: 2,
          sleepMs: 30_000,
          cancelBeforeDone: true,
        }),
      },
      {
        name: "event delivered then forbidden approver then approved",
        enters: ["wf-event-delivered", "wf-approved", "wf-completed", "wf-pruned"],
        build: (): WorkflowScenario => ({
          kind: "event-approval",
          sendEvent: true,
          eventBeforeTick: false,
          approvalAction: "forbid-then-approve",
          cancelBeforeApproval: false,
        }),
      },
      {
        name: "event timeout then rejected",
        enters: ["wf-event-timeout", "wf-rejected", "wf-completed", "wf-pruned"],
        build: (): WorkflowScenario => ({
          kind: "event-approval",
          sendEvent: false,
          eventBeforeTick: false,
          approvalAction: "reject",
          cancelBeforeApproval: false,
        }),
      },
      {
        name: "event delivered before tick then approval timeout",
        enters: ["wf-event-delivered", "wf-approval-timeout", "wf-completed", "wf-pruned"],
        build: (): WorkflowScenario => ({
          kind: "event-approval",
          sendEvent: true,
          eventBeforeTick: true,
          approvalAction: "timeout",
          cancelBeforeApproval: false,
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h): WorkflowObs => {
    if (h.kind === "retry-sleep") {
      const willFail = h.failTimes >= h.maxAttempts
      const suspendsOnFirstTick =
        (h.failTimes > 0 && h.maxAttempts > 1) || (h.failTimes === 0 && h.sleepMs > 0)
      const cancelled = h.cancelBeforeDone && suspendsOnFirstTick
      const finalStatus = cancelled ? "cancelled" : willFail ? "failed" : "completed"
      return {
        finalStatus,
        memoStepRuns: 1,
        eventStepMatched: true,
        approvalMatched: true,
        forbiddenCaught: false,
        duplicateDecideNull: true,
        pendingCountBeforeDecide: 0,
        cancelResult: cancelled,
        pruneRemovedFinished: true,
      }
    }
    const cancelled = h.cancelBeforeApproval
    const finalStatus = cancelled ? "cancelled" : "completed"
    return {
      finalStatus,
      memoStepRuns: 1,
      eventStepMatched: true,
      approvalMatched: true,
      forbiddenCaught: !cancelled && h.approvalAction === "forbid-then-approve",
      duplicateDecideNull: true,
      pendingCountBeforeDecide: cancelled ? 0 : 1,
      cancelResult: cancelled,
      pruneRemovedFinished: true,
    }
  },
  reached: (h) => {
    const out: string[] = ["wf-pruned"]
    if (h.kind === "retry-sleep") {
      const willFail = h.failTimes >= h.maxAttempts
      const suspendsOnFirstTick =
        (h.failTimes > 0 && h.maxAttempts > 1) || (h.failTimes === 0 && h.sleepMs > 0)
      const cancelled = h.cancelBeforeDone && suspendsOnFirstTick
      if (cancelled) {
        out.push("wf-cancelled")
      } else if (willFail) {
        out.push("wf-failed-max-attempts")
      } else {
        out.push("wf-completed")
        if (h.failTimes > 0) out.push("wf-retry-succeeded")
      }
      return out
    }
    out.push(h.sendEvent ? "wf-event-delivered" : "wf-event-timeout")
    if (h.cancelBeforeApproval) {
      out.push("wf-cancelled")
    } else {
      out.push("wf-completed")
      if (h.approvalAction === "approve" || h.approvalAction === "forbid-then-approve")
        out.push("wf-approved")
      else if (h.approvalAction === "reject") out.push("wf-rejected")
      else out.push("wf-approval-timeout")
    }
    return out
  },
  driver: async (h, observe) => {
    const { db } = await workflowHarness.reset()
    let nowMs = WF_BASE_MS
    let memoStepRuns = 0
    let flakyAttempts = 0

    const retrySleepWf = defineWorkflow(
      "retry-sleep",
      async (step, input: { failTimes: number; maxAttempts: number; sleepMs: number }) => {
        const init = await step.run("memo", () => {
          memoStepRuns++
          return { ok: true }
        })
        const res = await step.run(
          "flaky",
          () => {
            flakyAttempts++
            if (flakyAttempts <= input.failTimes) throw new Error(`boom ${flakyAttempts}`)
            return { tries: flakyAttempts }
          },
          { attempts: input.maxAttempts, backoff: () => 1_000 },
        )
        await step.sleep("nap", input.sleepMs)
        return { init, res }
      },
    )

    const eventApprovalWf = defineWorkflow("event-approval", async (step) => {
      await step.run("memo", () => {
        memoStepRuns++
        return 1
      })
      const ev = await step.waitForEvent<{ v: number }>("signal", { timeout: 10_000 })
      const dec = await step.approval({
        approvers: ["mgr-1", "mgr-2"],
        timeout: 20_000,
        summary: "Approve?",
      })
      return { ev, dec }
    })

    const wf = createWorkflows(db, {
      tables: pgWorkflowTables,
      workflows: [retrySleepWf, eventApprovalWf],
      now: () => new Date(nowMs),
    })

    let forbiddenCaught = false
    let duplicateDecideNull = true
    let pendingCountBeforeDecide = 0
    let cancelResult = false
    let eventStepMatched = true
    let approvalMatched = true

    if (h.kind === "retry-sleep") {
      const run = await wf.start(retrySleepWf, {
        failTimes: h.failTimes,
        maxAttempts: h.maxAttempts,
        sleepMs: h.sleepMs,
      })
      await wf.tick()
      if (h.cancelBeforeDone) {
        cancelResult = await wf.cancel(run.id, { by: "admin" })
      }
      for (let i = 0; i < 6; i++) {
        const cur = await wf.get(run.id)
        if (
          cur &&
          (cur.run.status === "completed" ||
            cur.run.status === "failed" ||
            cur.run.status === "cancelled")
        )
          break
        nowMs += 31_000
        await wf.tick()
      }
      const fin = await wf.get(run.id)
      // Cancelling an already-terminal run must return false.
      const cancelAfter = await wf.cancel(run.id)
      if (cancelAfter) throw new Error("cancel() returned true on terminal run")

      nowMs += 31 * 86_400_000
      const pruned = await wf.prune(30 * 86_400_000)
      const afterPrune = await wf.get(run.id)

      observe("wf-obs", {
        finalStatus: fin?.run.status ?? "missing",
        memoStepRuns,
        eventStepMatched,
        approvalMatched,
        forbiddenCaught,
        duplicateDecideNull,
        pendingCountBeforeDecide,
        cancelResult,
        pruneRemovedFinished: pruned === 1 && afterPrune === null,
      })
      return
    }

    // event-approval scenario
    const run = await wf.start(eventApprovalWf, {})
    if (h.sendEvent && h.eventBeforeTick) {
      await wf.sendEvent("signal", { v: 42 }, { runId: run.id })
    }
    await wf.tick()
    if (h.sendEvent && !h.eventBeforeTick) {
      await wf.sendEvent("signal", { v: 42 }, { runId: run.id })
      await wf.tick()
    } else if (!h.sendEvent) {
      nowMs += 11_000
      await wf.tick()
    }

    if (h.cancelBeforeApproval) {
      cancelResult = await wf.cancel(run.id, { by: "ops" })
    } else {
      const pending = await wf.pendingApprovals("mgr-1")
      pendingCountBeforeDecide = pending.filter((p) => p.runId === run.id).length

      if (h.approvalAction === "forbid-then-approve") {
        try {
          await wf.approve(run.id, "approval", "intruder")
        } catch (err) {
          if (err instanceof DobbyKitDbError && err.code === "FORBIDDEN") {
            forbiddenCaught = true
          }
        }
        const d1 = await wf.approve(run.id, "approval", "mgr-1", "lgtm")
        const d2 = await wf.reject(run.id, "approval", "mgr-2", "too late")
        duplicateDecideNull = d1?.approved === true && d2 === null
      } else if (h.approvalAction === "approve") {
        const d1 = await wf.approve(run.id, "approval", "mgr-1")
        const d2 = await wf.approve(run.id, "approval", "mgr-2")
        duplicateDecideNull = d1?.approved === true && d2 === null
      } else if (h.approvalAction === "reject") {
        const d1 = await wf.reject(run.id, "approval", "mgr-2", "no")
        const d2 = await wf.approve(run.id, "approval", "mgr-1")
        duplicateDecideNull = d1?.approved === false && d2 === null
      } else {
        nowMs += 21_000
      }
      await wf.tick()
    }

    const fin = await wf.get(run.id)
    if (!h.cancelBeforeApproval && fin?.run.status === "completed") {
      const out = fin.run.output as {
        ev: { v: number } | null
        dec: { approved: boolean; timedOut?: boolean }
      }
      eventStepMatched = h.sendEvent ? out.ev?.v === 42 : out.ev === null
      if (h.approvalAction === "approve" || h.approvalAction === "forbid-then-approve")
        approvalMatched = out.dec.approved === true
      else if (h.approvalAction === "reject")
        approvalMatched = out.dec.approved === false && !out.dec.timedOut
      else approvalMatched = out.dec.approved === false && out.dec.timedOut === true
    }

    nowMs += 31 * 86_400_000
    const pruned = await wf.prune(30 * 86_400_000)
    const afterPrune = await wf.get(run.id)

    observe("wf-obs", {
      finalStatus: fin?.run.status ?? "missing",
      memoStepRuns,
      eventStepMatched,
      approvalMatched,
      forbiddenCaught,
      duplicateDecideNull,
      pendingCountBeforeDecide,
      cancelResult,
      pruneRemovedFinished: pruned === 1 && afterPrune === null,
    })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "wf-obs")?.value as WorkflowObs | undefined
    if (!actual)
      return violation("wf-obs", "missing observation", "durable workflow execution and lifecycle")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation(
        "wf-obs",
        "workflow execution diverged from reference model",
        "durable workflow execution and lifecycle",
        { actual, expected },
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "re-runs memoized step on replay",
      law: "durable workflow execution and lifecycle",
      history: { constructed: "retry succeeds then sleeps and completes" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "wf-obs"
            ? { ...o, value: { ...(o.value as WorkflowObs), memoStepRuns: 2 } }
            : o,
        ),
    },
  ],
})
