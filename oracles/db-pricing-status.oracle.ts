/**
 * This oracle owns `@dobbykit/db`'s pricing experiments (`pricing.ts`) and status page /
 * maintenance switch (`status.ts`):
 * - `pricingReadout`: order-independent pure attribution of exposures and timeline events,
 *   ignoring pre-exposure events, computing conversion rate, lift, two-proportion z-test
 *   p-value & significance, trial conversion, net revenue per currency, revenue per exposed,
 *   approximate flag, and capped LTV estimate.
 * - `createPricing`: DB-backed readout following `customerIdentities` merges (deduplicating
 *   multiple exposures per account to the earliest exposure) and atomic-safe `rollout`
 *   that updates linked placements and unlinks the experiment.
 * - `COMPONENT_STATUSES`, `INCIDENT_STATUSES`, `INCIDENT_IMPACTS`, `worst`: ordered
 *   severity constants and total-order join-semilattice laws for `worst`.
 * - `createStatus`: component CRUD & ordering (`position ASC, key ASC`), incident lifecycle
 *   with `CONFLICT` on resolved updates, maintenance singleton, time-windowed incident
 *   listing, and `summary` overall severity aggregation.
 * Owns: packages/db/src/pricing.ts#pricingReadout, packages/db/src/pricing.ts#createPricing, packages/db/src/status.ts#COMPONENT_STATUSES, packages/db/src/status.ts#INCIDENT_STATUSES, packages/db/src/status.ts#INCIDENT_IMPACTS, packages/db/src/status.ts#worst, packages/db/src/status.ts#createStatus
 *
 * ```ts
 * pricingReadout(variants, exposures, events) // permutation-invariant over events; pre-exposure ignored
 * await pricing.rollout("annual-first", "annual", { actor }) // experiment rolled_out; placement unlinked & serving winner
 * worst("maintenance", "degraded") // "degraded" (commutative, associative, idempotent join)
 * await status.summary({ days: 7 }) // worst of maintenance, components, and open incidents
 * ```
 *
 * The obvious mistakes: counting pre-exposure purchases in pricing readouts, double-counting
 * a user exposed under two merged anonymous IDs, leaving an experiment linked on a placement
 * after rollout, letting a resolved incident degrade overall status, or allowing updates to
 * an already-resolved incident.
 *
 * Laws.
 * 1. `pricingReadout pure invariants`: event-order invariant; pre-exposure events ignored;
 *    control always has `lift: null, pValue: null, significant: false`; `0 <= converted <= exposed`;
 *    `0 <= trialConverted <= trials <= exposed`; revenue is charges minus `|refunds|`; LTV is
 *    null iff no positive charges, else capped at `maxPayments`.
 * 2. `createPricing readout and rollout`: merged anonymous exposures resolve to the target
 *    account keeping the earliest exposure & variant; `rollout` rejects unknown variants and
 *    unlinked experiments with `BAD_VALUE`, rolls out the experiment, updates every linked
 *    placement to the variant's offering (or keeps the placement's own), and unlinks it.
 * 3. `status worst lattice and constants`: `worst` is commutative, associative, idempotent,
 *    with identity `"operational"` and absorbing element `"major_outage"`.
 * 4. `createStatus lifecycle and summary`: components sort by `(position, key)`; unknown
 *    component keys are rejected on `openIncident`; `updateIncident` appends updates, sets
 *    `resolvedAt` on `"resolved"`, and throws `CONFLICT` once resolved; `incidents({ days })`
 *    includes all open incidents plus resolved ones within `days`; `summary().status` is the
 *    `worst` of maintenance, components, and open incidents' impact statuses.
 *
 * Authority: `packages/db/src/pricing.ts` and `packages/db/src/status.ts` JSDoc.
 *
 * Limits: DB-backed properties run sequentially against in-process PGlite with virtual clocks.
 */

import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import * as pgc from "../packages/db/src/columns/pg.ts"
import { DobbyKitDbError } from "../packages/db/src/errors.ts"
import {
  createExperiments,
  twoProportionTest,
  type Variant,
} from "../packages/db/src/experiments.ts"
import { createOfferings } from "../packages/db/src/offerings.ts"
import {
  createPricing,
  type PricingEvent,
  type PricingExposure,
  pricingReadout,
} from "../packages/db/src/pricing.ts"
import {
  COMPONENT_STATUSES,
  type ComponentStatus,
  createStatus,
  INCIDENT_IMPACTS,
  INCIDENT_STATUSES,
  type IncidentImpact,
  type IncidentStatus,
  worst,
} from "../packages/db/src/status.ts"
import { createPgliteHarness } from "../packages/db/test/pglite-harness.ts"

const ACTOR = { type: "user" as const, id: "oracle-ps-admin" }
const DAY = 86_400_000

// ---------------------------------------------------------------------------
// Shared PGlite harnesses
// ---------------------------------------------------------------------------

const pgPricingExp = pgc.experimentTables("oracle_pr_")
const pgPricingMon = pgc.monetisationTables("oracle_pr_")
const pgPricingEvents = pgc.analyticsEvents("oracle_pr_an")
const pgPricingAudit = pgc.auditLog("oracle_pr_audit")
const pricingHarness = createPgliteHarness(
  [
    ...Object.values(pgPricingExp),
    pgPricingMon.offerings,
    pgPricingMon.placements,
    pgPricingMon.customerEvents,
    pgPricingMon.customerIdentities,
    pgPricingEvents,
  ],
  { audit: pgPricingAudit },
)

const pgStatusTables = pgc.statusTables("oracle_st_")
const pgStatusAudit = pgc.auditLog("oracle_st_audit")
const statusHarness = createPgliteHarness([...Object.values(pgStatusTables)], {
  audit: pgStatusAudit,
})

// ---------------------------------------------------------------------------
// Property 1: pricingReadout (pure)
// ---------------------------------------------------------------------------

type SubjectSpec = {
  variantIdx: 0 | 1
  exposedAt: number
  prePurchase: boolean
  hasTrial: boolean
  postPurchaseAmount: number // 0 = no purchase
  postPurchaseApprox: boolean
  hasRefund: boolean
  hasExpiration: boolean
  currency: "USD" | "INR"
}

type PurePricingHistory = {
  subjects: SubjectSpec[]
  maxPayments: number
  alpha: number
}

type PurePricingObs = {
  permutationInvariant: boolean
  controlFieldsNull: boolean
  boundsValid: boolean
  revenueMatches: boolean
  ltvMatches: boolean
  approxMatches: boolean
  statsMatch: boolean
}

const PRICING_VARIANTS: readonly Variant[] = [
  { key: "control", weight: 50 },
  { key: "annual", weight: 50, value: { offering: "annual_off" } },
]

oracleProperty({
  id: "db-pricing-status/pricingReadout pure invariants",
  owns: ["packages/db/src/pricing.ts#pricingReadout"],
  law: {
    statement:
      "pricingReadout is invariant to event ordering, ignores pre-exposure events, keeps control lift/pValue/significant null/false, computes exact conversion/trial/revenue/LTV/approximate metrics, and caps expectedPayments at maxPayments.",
    authority: "packages/db/src/pricing.ts JSDoc for pricingReadout.",
    limits: "Tests 2-variant experiments with up to 16 subjects and USD/INR currencies.",
  },
  histories: {
    arbitrary: fc.record({
      subjects: fc.array(
        fc.record({
          variantIdx: fc.constantFrom(0 as const, 1 as const),
          exposedAt: fc.integer({ min: 1000, max: 5000 }),
          prePurchase: fc.boolean(),
          hasTrial: fc.boolean(),
          postPurchaseAmount: fc.constantFrom(0, 500, 1000),
          postPurchaseApprox: fc.boolean(),
          hasRefund: fc.boolean(),
          hasExpiration: fc.boolean(),
          currency: fc.constantFrom("USD" as const, "INR" as const),
        }),
        { minLength: 0, maxLength: 16 },
      ),
      maxPayments: fc.constantFrom(6, 12, 24),
      alpha: fc.constantFrom(0.05, 0.1),
    }),
    states: [
      "empty-exposures",
      "pre-exposure-ignored",
      "trial-converted",
      "refund-and-expiration-ltv",
      "zero-churn-capped-ltv",
      "significant-lift",
    ],
    measured: [],
    runs: 300,
    fixedSeeds: [20261226],
    constructed: [
      {
        name: "empty exposures",
        enters: ["empty-exposures"],
        build: (): PurePricingHistory => ({
          subjects: [],
          maxPayments: 24,
          alpha: 0.05,
        }),
      },
      {
        name: "pre-exposure ignored and zero churn capped ltv",
        enters: ["pre-exposure-ignored", "zero-churn-capped-ltv", "trial-converted"],
        build: (): PurePricingHistory => ({
          subjects: [
            {
              variantIdx: 0,
              exposedAt: 2000,
              prePurchase: true,
              hasTrial: false,
              postPurchaseAmount: 0,
              postPurchaseApprox: false,
              hasRefund: false,
              hasExpiration: false,
              currency: "USD",
            },
            {
              variantIdx: 1,
              exposedAt: 2000,
              prePurchase: false,
              hasTrial: true,
              postPurchaseAmount: 1000,
              postPurchaseApprox: true,
              hasRefund: false,
              hasExpiration: false,
              currency: "USD",
            },
          ],
          maxPayments: 12,
          alpha: 0.05,
        }),
      },
      {
        name: "refund and expiration ltv with significant lift",
        enters: ["refund-and-expiration-ltv", "significant-lift"],
        build: (): PurePricingHistory => ({
          subjects: [
            ...Array.from({ length: 8 }, () => ({
              variantIdx: 0 as const,
              exposedAt: 1000,
              prePurchase: false,
              hasTrial: false,
              postPurchaseAmount: 0,
              postPurchaseApprox: false,
              hasRefund: false,
              hasExpiration: false,
              currency: "USD" as const,
            })),
            ...Array.from({ length: 8 }, (_, i) => ({
              variantIdx: 1 as const,
              exposedAt: 1000,
              prePurchase: false,
              hasTrial: false,
              postPurchaseAmount: 1000,
              postPurchaseApprox: false,
              hasRefund: i === 0,
              hasExpiration: i === 1,
              currency: "USD" as const,
            })),
          ],
          maxPayments: 24,
          alpha: 0.05,
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: (): PurePricingObs => ({
    permutationInvariant: true,
    controlFieldsNull: true,
    boundsValid: true,
    revenueMatches: true,
    ltvMatches: true,
    approxMatches: true,
    statsMatch: true,
  }),
  reached: (h) => {
    const out = new Set<string>()
    if (h.subjects.length === 0) out.add("empty-exposures")
    if (h.subjects.some((s) => s.prePurchase && !s.hasTrial && s.postPurchaseAmount === 0))
      out.add("pre-exposure-ignored")
    if (h.subjects.some((s) => s.hasTrial && s.postPurchaseAmount > 0)) out.add("trial-converted")
    if (h.subjects.some((s) => s.postPurchaseAmount > 0 && (s.hasRefund || s.hasExpiration)))
      out.add("refund-and-expiration-ltv")
    if (
      h.subjects.some((s) => s.postPurchaseAmount > 0) &&
      !h.subjects.some((s) => s.hasRefund || s.hasExpiration)
    )
      out.add("zero-churn-capped-ltv")
    // Check if treatment has significant lift
    const cExp = h.subjects.filter((s) => s.variantIdx === 0)
    const tExp = h.subjects.filter((s) => s.variantIdx === 1)
    const cConv = cExp.filter((s) => s.hasTrial || s.postPurchaseAmount > 0).length
    const tConv = tExp.filter((s) => s.hasTrial || s.postPurchaseAmount > 0).length
    const p = twoProportionTest(cConv, cExp.length, tConv, tExp.length)
    if (p !== null && p < h.alpha) out.add("significant-lift")
    return [...out]
  },
  driver: (h, observe) => {
    const exposures: PricingExposure[] = []
    const events: PricingEvent[] = []
    h.subjects.forEach((s, i) => {
      const subject = `s_${i}`
      const variant = s.variantIdx === 0 ? "control" : "annual"
      exposures.push({ subject, variant, exposedAt: s.exposedAt })
      if (s.prePurchase) {
        events.push({
          subject,
          kind: "purchase",
          amount: 999,
          currency: s.currency,
          occurredAt: s.exposedAt - 10,
          subscriptionId: `pre_${i}`,
        })
      }
      if (s.hasTrial) {
        events.push({
          subject,
          kind: "trial",
          amount: null,
          currency: null,
          occurredAt: s.exposedAt + 10,
          subscriptionId: `sub_${i}`,
        })
      }
      if (s.postPurchaseAmount > 0) {
        events.push({
          subject,
          kind: "purchase",
          amount: s.postPurchaseAmount,
          currency: s.currency,
          occurredAt: s.exposedAt + 20,
          subscriptionId: `sub_${i}`,
          approximate: s.postPurchaseApprox,
        })
      }
      if (s.hasRefund) {
        events.push({
          subject,
          kind: "refund",
          amount: 200,
          currency: s.currency,
          occurredAt: s.exposedAt + 30,
          subscriptionId: `sub_${i}`,
        })
      }
      if (s.hasExpiration) {
        events.push({
          subject,
          kind: "expiration",
          amount: null,
          currency: null,
          occurredAt: s.exposedAt + 40,
          subscriptionId: `sub_${i}`,
        })
      }
    })

    const r1 = pricingReadout(PRICING_VARIANTS, exposures, events, {
      alpha: h.alpha,
      maxPayments: h.maxPayments,
    })
    const r2 = pricingReadout(PRICING_VARIANTS, exposures, [...events].reverse(), {
      alpha: h.alpha,
      maxPayments: h.maxPayments,
    })

    const permutationInvariant = JSON.stringify(r1) === JSON.stringify(r2)
    const ctrl = r1.variants[0]
    const trt = r1.variants[1]
    const controlFieldsNull =
      ctrl !== undefined && ctrl.lift === null && ctrl.pValue === null && ctrl.significant === false

    const boundsValid = r1.variants.every(
      (v) =>
        v.converted >= 0 &&
        v.converted <= v.exposed &&
        v.trials >= 0 &&
        v.trials <= v.exposed &&
        v.trialConverted >= 0 &&
        v.trialConverted <= v.trials &&
        (v.exposed === 0 ? v.rate === 0 : Math.abs(v.rate - v.converted / v.exposed) < 1e-12),
    )

    let revenueMatches = true
    let ltvMatches = true
    let approxMatches = true
    for (const vIdx of [0, 1] as const) {
      const row = r1.variants[vIdx]
      if (!row) continue
      const mine = h.subjects.filter((s) => s.variantIdx === vIdx)
      const expRev: Record<string, number> = {}
      let charges = 0
      let ended = 0
      let expApprox = false
      for (const s of mine) {
        if (s.postPurchaseAmount > 0) {
          expRev[s.currency] = (expRev[s.currency] ?? 0) + s.postPurchaseAmount
          charges++
          if (s.postPurchaseApprox) expApprox = true
        }
        if (s.hasRefund) {
          expRev[s.currency] = (expRev[s.currency] ?? 0) - 200
        }
        if (s.hasRefund || s.hasExpiration) ended++
      }
      if (JSON.stringify(row.revenue) !== JSON.stringify(expRev)) revenueMatches = false
      if (row.approximate !== expApprox) approxMatches = false
      if (charges === 0) {
        if (row.ltv !== null) ltvMatches = false
      } else {
        const expChurn = Math.min(1, ended / charges)
        const expPay = expChurn > 0 ? Math.min(h.maxPayments, 1 / expChurn) : h.maxPayments
        if (
          !row.ltv ||
          Math.abs(row.ltv.churn - expChurn) > 1e-12 ||
          Math.abs(row.ltv.expectedPayments - expPay) > 1e-12
        ) {
          ltvMatches = false
        }
      }
    }

    let statsMatch = true
    if (ctrl && trt) {
      const expP = twoProportionTest(ctrl.converted, ctrl.exposed, trt.converted, trt.exposed)
      const expLift = ctrl.rate ? (trt.rate - ctrl.rate) / ctrl.rate : null
      const expSig = expP !== null && expP < h.alpha
      const pOk =
        expP === null
          ? trt.pValue === null
          : trt.pValue !== null && Math.abs(trt.pValue - expP) < 1e-12
      const lOk =
        expLift === null
          ? trt.lift === null
          : trt.lift !== null && Math.abs(trt.lift - expLift) < 1e-12
      statsMatch = pOk && lOk && trt.significant === expSig
    }

    observe("pricing-pure", {
      permutationInvariant,
      controlFieldsNull,
      boundsValid,
      revenueMatches,
      ltvMatches,
      approxMatches,
      statsMatch,
    })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "pricing-pure")?.value as
      | PurePricingObs
      | undefined
    if (!actual)
      return violation("pricing-pure", "missing observation", "pricingReadout pure invariants")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation(
        "pricing-pure",
        "pricingReadout invariant violated",
        "pricingReadout pure invariants",
        { actual, expected },
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "breaks event permutation invariance",
      law: "pricingReadout pure invariants",
      history: { constructed: "refund and expiration ltv with significant lift" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "pricing-pure"
            ? { ...o, value: { ...(o.value as PurePricingObs), permutationInvariant: false } }
            : o,
        ),
    },
  ],
})

// ---------------------------------------------------------------------------
// Property 2: createPricing DB readout (identity merge) and rollout
// ---------------------------------------------------------------------------

type PricingDbScenario = {
  rolloutVariant: "control" | "annual" | "missing"
  linkPlacement: boolean
  mergeAnonToUser: boolean
  earliestVariant: "control" | "annual"
}

type PricingDbObs = {
  dedupExposedCount: number
  attributedToVariant: string
  attributedRevenueUsd: number
  rolloutOutcome: "ok_named" | "ok_default" | "bad_variant" | "no_placement"
  placementUnlinkedAfterRollout: boolean
  placementOfferingAfterRollout: string | null
  experimentRolledOut: boolean
}

oracleProperty({
  id: "db-pricing-status/createPricing readout and rollout",
  owns: ["packages/db/src/pricing.ts#createPricing"],
  law: {
    statement:
      "createPricing.readout resolves merged anonymous identities via customerIdentities and deduplicates multiple exposures per account to the earliest exposure; createPricing.rollout rejects unknown variants or unlinked experiments with BAD_VALUE, rolls out the experiment, updates linked placements to the winner's offering, and unlinks the experiment.",
    authority: "packages/db/src/pricing.ts JSDoc for createPricing, readout, rollout.",
    limits: "Runs sequentially in PGlite with real createExperiments and createOfferings.",
  },
  histories: {
    arbitrary: fc.record({
      rolloutVariant: fc.constantFrom("control" as const, "annual" as const, "missing" as const),
      linkPlacement: fc.boolean(),
      mergeAnonToUser: fc.boolean(),
      earliestVariant: fc.constantFrom("control" as const, "annual" as const),
    }),
    states: [
      "merged-identity-dedup",
      "rollout-named-offering",
      "rollout-default-offering",
      "rollout-no-placement-rejected",
      "rollout-bad-variant-rejected",
    ],
    measured: [],
    runs: 35,
    fixedSeeds: [20261227],
    constructed: [
      {
        name: "merged identity dedup and rollout named offering",
        enters: ["merged-identity-dedup", "rollout-named-offering"],
        build: (): PricingDbScenario => ({
          rolloutVariant: "annual",
          linkPlacement: true,
          mergeAnonToUser: true,
          earliestVariant: "annual",
        }),
      },
      {
        name: "rollout control keeps placement default offering",
        enters: ["rollout-default-offering"],
        build: (): PricingDbScenario => ({
          rolloutVariant: "control",
          linkPlacement: true,
          mergeAnonToUser: false,
          earliestVariant: "control",
        }),
      },
      {
        name: "rollout rejected when no placement linked",
        enters: ["rollout-no-placement-rejected"],
        build: (): PricingDbScenario => ({
          rolloutVariant: "annual",
          linkPlacement: false,
          mergeAnonToUser: false,
          earliestVariant: "control",
        }),
      },
      {
        name: "rollout rejected for unknown variant",
        enters: ["rollout-bad-variant-rejected"],
        build: (): PricingDbScenario => ({
          rolloutVariant: "missing",
          linkPlacement: true,
          mergeAnonToUser: false,
          earliestVariant: "control",
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h): PricingDbObs => {
    const dedupExposedCount = h.mergeAnonToUser ? 1 : 2
    const attributedToVariant = h.mergeAnonToUser
      ? h.earliestVariant
      : h.earliestVariant === "control"
        ? "annual"
        : "control"
    const rolloutOutcome =
      h.rolloutVariant === "missing"
        ? "bad_variant"
        : !h.linkPlacement
          ? "no_placement"
          : h.rolloutVariant === "annual"
            ? "ok_named"
            : "ok_default"
    const rolled = rolloutOutcome === "ok_named" || rolloutOutcome === "ok_default"
    return {
      dedupExposedCount,
      attributedToVariant,
      attributedRevenueUsd: 1000,
      rolloutOutcome,
      placementUnlinkedAfterRollout: rolled,
      placementOfferingAfterRollout: !h.linkPlacement
        ? null
        : rolled && h.rolloutVariant === "annual"
          ? "annual_off"
          : "default_off",
      experimentRolledOut: rolled,
    }
  },
  reached: (h) => {
    const out: string[] = []
    if (h.mergeAnonToUser) out.push("merged-identity-dedup")
    if (h.rolloutVariant === "missing") out.push("rollout-bad-variant-rejected")
    else if (!h.linkPlacement) out.push("rollout-no-placement-rejected")
    else if (h.rolloutVariant === "annual") out.push("rollout-named-offering")
    else out.push("rollout-default-offering")
    return out
  },
  driver: async (h, observe) => {
    const { db } = await pricingHarness.reset()
    const ex = createExperiments(db, {
      tables: pgPricingExp,
      events: pgPricingEvents,
    })
    const offerings = createOfferings(db, {
      tables: { offerings: pgPricingMon.offerings, placements: pgPricingMon.placements },
      experiments: ex,
    })
    const pricing = createPricing(db, {
      tables: {
        experimentExposures: pgPricingExp.experimentExposures,
        customerEvents: pgPricingMon.customerEvents,
        customerIdentities: pgPricingMon.customerIdentities,
      },
      offerings,
      experiments: ex,
    })

    const prod = {
      id: "pro_m",
      store: "web" as const,
      plan: "pro",
      interval: "month" as const,
      price: { amount: 1000, currency: "USD" },
    }
    await offerings.publish("default_off", { products: [prod], paywall: {} }, { actor: ACTOR })
    await offerings.publish("annual_off", { products: [prod], paywall: {} }, { actor: ACTOR })
    await ex.create(
      "exp_price",
      {
        variants: [
          { key: "control", weight: 50 },
          { key: "annual", weight: 50, value: { offering: "annual_off" } },
        ],
        goal: "subscribed",
      },
      { actor: ACTOR },
    )
    await ex.start("exp_price", { actor: ACTOR })

    if (h.linkPlacement) {
      await offerings.setPlacement(
        "onboarding",
        { offering: "default_off", experiment: "exp_price" },
        { actor: ACTOR },
      )
    }

    const otherVariant = h.earliestVariant === "control" ? "annual" : "control"
    // Insert two exposures: anon_1 at t=1000 (earliestVariant), user_1 at t=2000 (otherVariant).
    // If merged, anon_1 -> user_1 so user_1 deduplicates to earliestVariant (t=1000).
    // Purchase occurs on user_1 at t=3000.
    // biome-ignore lint/suspicious/noExplicitAny: Drizzle insert on dynamic harness table
    const orm = db.orm as any
    await orm.insert(pgPricingExp.experimentExposures).values([
      {
        id: "exp_price|anon_1",
        experiment: "exp_price",
        subject: "anon_1",
        variant: h.earliestVariant,
        exposedAt: 1000,
      },
      {
        id: "exp_price|user_1",
        experiment: "exp_price",
        subject: "user_1",
        variant: otherVariant,
        exposedAt: 2000,
      },
    ])
    if (h.mergeAnonToUser) {
      await orm.insert(pgPricingMon.customerIdentities).values({
        id: "anon_1",
        subject: "user_1",
      })
    }
    await orm.insert(pgPricingMon.customerEvents).values({
      id: "ce_pr_1",
      subject: "user_1",
      kind: "purchase",
      gateway: "stripe",
      eventType: "payment.captured",
      subscriptionId: "sub_pr_1",
      productId: "pro_m",
      amount: 1000,
      currency: "USD",
      approximate: false,
      occurredAt: new Date(3000),
    })

    const ro = await pricing.readout("exp_price")
    const dedupExposedCount = ro.variants.reduce((acc, v) => acc + v.exposed, 0)
    const revVariant = ro.variants.find((v) => (v.revenue.USD ?? 0) > 0)

    let rolloutOutcome: PricingDbObs["rolloutOutcome"] = "ok_default"
    try {
      await pricing.rollout("exp_price", h.rolloutVariant, { actor: ACTOR })
      rolloutOutcome = h.rolloutVariant === "annual" ? "ok_named" : "ok_default"
    } catch (err) {
      if (err instanceof DobbyKitDbError && err.code === "BAD_VALUE") {
        rolloutOutcome = err.message.includes("not a variant") ? "bad_variant" : "no_placement"
      } else {
        throw err
      }
    }

    const places = await offerings.placements()
    const onboarding = places.find((p) => p.placement === "onboarding")
    const expAfter = await ex.get("exp_price")

    observe("pricing-db", {
      dedupExposedCount,
      attributedToVariant: revVariant?.key ?? "none",
      attributedRevenueUsd: revVariant?.revenue.USD ?? 0,
      rolloutOutcome,
      placementUnlinkedAfterRollout: onboarding !== undefined && onboarding.experiment === null,
      placementOfferingAfterRollout: onboarding?.offering ?? null,
      experimentRolledOut: expAfter?.status === "rolled_out",
    })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "pricing-db")?.value as PricingDbObs | undefined
    if (!actual)
      return violation("pricing-db", "missing observation", "createPricing readout and rollout")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation(
        "pricing-db",
        "createPricing diverged from reference model",
        "createPricing readout and rollout",
        { actual, expected },
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "fails to deduplicate merged anonymous exposure",
      law: "createPricing readout and rollout",
      history: { constructed: "merged identity dedup and rollout named offering" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "pricing-db"
            ? { ...o, value: { ...(o.value as PricingDbObs), dedupExposedCount: 2 } }
            : o,
        ),
    },
  ],
})

// ---------------------------------------------------------------------------
// Property 3: status worst lattice and constants (pure)
// ---------------------------------------------------------------------------

type WorstHistory = {
  a: ComponentStatus
  b: ComponentStatus
  c: ComponentStatus
}

type WorstObs = {
  commutative: boolean
  associative: boolean
  idempotent: boolean
  identityOperational: boolean
  absorbingMajorOutage: boolean
  constantsValid: boolean
}

oracleProperty({
  id: "db-pricing-status/status worst lattice and constants",
  owns: [
    "packages/db/src/status.ts#COMPONENT_STATUSES",
    "packages/db/src/status.ts#INCIDENT_STATUSES",
    "packages/db/src/status.ts#INCIDENT_IMPACTS",
    "packages/db/src/status.ts#worst",
  ],
  law: {
    statement:
      "worst forms a commutative, associative, idempotent join-semilattice over COMPONENT_STATUSES with identity 'operational' and absorbing element 'major_outage'; status/incident constants match their documented ordered lists.",
    authority:
      "packages/db/src/status.ts JSDoc for COMPONENT_STATUSES, INCIDENT_STATUSES, INCIDENT_IMPACTS, worst.",
    limits: "Exhaustively samples triples from the 5-element COMPONENT_STATUSES domain.",
  },
  histories: {
    arbitrary: fc.record({
      a: fc.constantFrom(...COMPONENT_STATUSES),
      b: fc.constantFrom(...COMPONENT_STATUSES),
      c: fc.constantFrom(...COMPONENT_STATUSES),
    }),
    states: ["equal-statuses", "identity-operational", "absorbing-major-outage", "mixed-order"],
    measured: [],
    runs: 200,
    fixedSeeds: [20261228],
    constructed: [
      {
        name: "equal degraded",
        enters: ["equal-statuses"],
        build: (): WorstHistory => ({ a: "degraded", b: "degraded", c: "degraded" }),
      },
      {
        name: "identity operational",
        enters: ["identity-operational", "mixed-order"],
        build: (): WorstHistory => ({ a: "operational", b: "maintenance", c: "partial_outage" }),
      },
      {
        name: "absorbing major outage",
        enters: ["absorbing-major-outage", "mixed-order"],
        build: (): WorstHistory => ({ a: "maintenance", b: "major_outage", c: "degraded" }),
      },
    ],
  },
  resolve: (h) => h,
  model: (): WorstObs => ({
    commutative: true,
    associative: true,
    idempotent: true,
    identityOperational: true,
    absorbingMajorOutage: true,
    constantsValid: true,
  }),
  reached: (h) => {
    const out: string[] = []
    if (h.a === h.b && h.b === h.c) out.push("equal-statuses")
    if (h.a === "operational" || h.b === "operational") out.push("identity-operational")
    if (h.a === "major_outage" || h.b === "major_outage") out.push("absorbing-major-outage")
    if (h.a !== h.b) out.push("mixed-order")
    return out
  },
  driver: (h, observe) => {
    const constantsValid =
      COMPONENT_STATUSES.join(",") ===
        "operational,maintenance,degraded,partial_outage,major_outage" &&
      INCIDENT_STATUSES.join(",") === "investigating,identified,monitoring,resolved" &&
      INCIDENT_IMPACTS.join(",") === "minor,major,critical"

    observe("worst-obs", {
      commutative: worst(h.a, h.b) === worst(h.b, h.a),
      associative: worst(worst(h.a, h.b), h.c) === worst(h.a, worst(h.b, h.c)),
      idempotent: worst(h.a, h.a) === h.a,
      identityOperational: worst("operational", h.a) === h.a,
      absorbingMajorOutage: worst("major_outage", h.a) === "major_outage",
      constantsValid,
    })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "worst-obs")?.value as WorstObs | undefined
    if (!actual)
      return violation("worst-obs", "missing observation", "status worst lattice and constants")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation(
        "worst-obs",
        "worst lattice law violated",
        "status worst lattice and constants",
        { actual, expected },
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "breaks commutativity of worst",
      law: "status worst lattice and constants",
      history: { constructed: "identity operational" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "worst-obs"
            ? { ...o, value: { ...(o.value as WorstObs), commutative: false } }
            : o,
        ),
    },
  ],
})

// ---------------------------------------------------------------------------
// Property 4: createStatus stateful components, incidents, maintenance, summary
// ---------------------------------------------------------------------------

type StatusOp =
  | { kind: "setComp"; key: "api" | "web" | "db"; status: ComponentStatus; position: number }
  | { kind: "removeComp"; key: "api" | "web" | "db" }
  | { kind: "openInc"; impact: IncidentImpact; useKnown: boolean }
  | { kind: "updateInc"; slot: number; status: IncidentStatus }
  | { kind: "setMaint"; on: boolean }
  | { kind: "advanceDays"; days: number }
  | { kind: "summary"; days: number }

type StatusSeqHistory = { ops: StatusOp[] }

const STATUS_BASE_MS = Date.UTC(2026, 9, 1, 0, 0, 0)
const IMPACT_TO_STATUS: Record<IncidentImpact, ComponentStatus> = {
  minor: "degraded",
  major: "partial_outage",
  critical: "major_outage",
}

function modelStatusTrace(h: StatusSeqHistory): string[] {
  let nowMs = STATUS_BASE_MS
  const comps = new Map<string, { status: ComponentStatus; position: number }>()
  const incs: Array<{
    impact: IncidentImpact
    status: IncidentStatus
    updates: number
    startedAt: number
    resolvedAt: number | null
  }> = []
  let maintOn = false
  const out: string[] = []

  for (const op of h.ops) {
    if (op.kind === "setComp") {
      comps.set(op.key, { status: op.status, position: op.position })
      out.push(`setComp:${op.key}:${op.status}`)
      continue
    }
    if (op.kind === "removeComp") {
      const existed = comps.delete(op.key)
      out.push(`removeComp:${existed}`)
      continue
    }
    if (op.kind === "openInc") {
      if (!op.useKnown) {
        out.push("openInc:bad_value")
        continue
      }
      const knownKeys = [...comps.keys()]
      incs.push({
        impact: op.impact,
        status: "investigating",
        updates: 1,
        startedAt: nowMs,
        resolvedAt: null,
      })
      out.push(`openInc:ok:${knownKeys.length > 0 ? 1 : 0}`)
      continue
    }
    if (op.kind === "updateInc") {
      const target = incs.length > 0 ? incs[op.slot % incs.length] : undefined
      if (!target) {
        out.push("updateInc:not_found")
        continue
      }
      if (target.resolvedAt !== null) {
        out.push("updateInc:conflict")
        continue
      }
      target.status = op.status
      target.updates++
      if (op.status === "resolved") target.resolvedAt = nowMs
      out.push(`updateInc:ok:${op.status}:${target.updates}`)
      continue
    }
    if (op.kind === "setMaint") {
      maintOn = op.on
      out.push(`setMaint:${op.on}`)
      continue
    }
    if (op.kind === "advanceDays") {
      nowMs += op.days * DAY
      out.push("advance:ok")
      continue
    }
    if (op.kind === "summary") {
      const since = nowMs - op.days * DAY
      const visible = incs.filter((i) => i.resolvedAt === null || i.resolvedAt >= since)
      let st: ComponentStatus = maintOn ? "maintenance" : "operational"
      for (const c of comps.values()) st = worst(st, c.status)
      for (const i of visible) if (i.resolvedAt === null) st = worst(st, IMPACT_TO_STATUS[i.impact])
      const orderedKeys = [...comps.entries()]
        .sort((a, b) => a[1].position - b[1].position || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
        .map(([k]) => k)
        .join(",")
      out.push(`summary:${st}:c[${orderedKeys}]:i${visible.length}:m${maintOn ? 1 : 0}`)
    }
  }
  return out
}

const statusOpArb: fc.Arbitrary<StatusOp> = fc.oneof(
  fc.record({
    kind: fc.constant("setComp" as const),
    key: fc.constantFrom("api" as const, "web" as const, "db" as const),
    status: fc.constantFrom(...COMPONENT_STATUSES),
    position: fc.integer({ min: 0, max: 3 }),
  }),
  fc.record({
    kind: fc.constant("removeComp" as const),
    key: fc.constantFrom("api" as const, "web" as const, "db" as const),
  }),
  fc.record({
    kind: fc.constant("openInc" as const),
    impact: fc.constantFrom(...INCIDENT_IMPACTS),
    useKnown: fc.boolean(),
  }),
  fc.record({
    kind: fc.constant("updateInc" as const),
    slot: fc.integer({ min: 0, max: 3 }),
    status: fc.constantFrom(...INCIDENT_STATUSES),
  }),
  fc.record({
    kind: fc.constant("setMaint" as const),
    on: fc.boolean(),
  }),
  fc.record({
    kind: fc.constant("advanceDays" as const),
    days: fc.constantFrom(1, 10),
  }),
  fc.record({
    kind: fc.constant("summary" as const),
    days: fc.constantFrom(3, 7),
  }),
)

oracleProperty({
  id: "db-pricing-status/createStatus lifecycle and summary",
  owns: ["packages/db/src/status.ts#createStatus"],
  law: {
    statement:
      "createStatus orders components by (position, key), rejects unknown component keys on openIncident, enforces CONFLICT on resolved incident updates, filters resolved incidents by days window, and computes summary().status as the worst of maintenance, components, and open incidents.",
    authority: "packages/db/src/status.ts JSDoc for createStatus.",
    limits: "Runs sequential PGlite traces up to 10 operations with a deterministic virtual clock.",
  },
  histories: {
    arbitrary: fc.record({
      ops: fc.array(statusOpArb, { minLength: 1, maxLength: 10 }),
    }),
    states: [
      "all-operational",
      "maintenance-on",
      "component-degraded",
      "open-incident-worsens",
      "resolved-incident-excluded",
      "resolved-incident-conflict",
      "old-resolved-filtered",
      "component-removed",
    ],
    measured: [],
    runs: 50,
    fixedSeeds: [20261229],
    constructed: [
      {
        name: "operational, maintenance, degraded component, remove component",
        enters: ["all-operational", "maintenance-on", "component-degraded", "component-removed"],
        build: (): StatusSeqHistory => ({
          ops: [
            { kind: "summary", days: 7 },
            { kind: "setMaint", on: true },
            { kind: "summary", days: 7 },
            { kind: "setComp", key: "api", status: "degraded", position: 1 },
            { kind: "summary", days: 7 },
            { kind: "removeComp", key: "api" },
          ],
        }),
      },
      {
        name: "open incident worsens, resolve, conflict, age out",
        enters: [
          "open-incident-worsens",
          "resolved-incident-excluded",
          "resolved-incident-conflict",
          "old-resolved-filtered",
        ],
        build: (): StatusSeqHistory => ({
          ops: [
            { kind: "setComp", key: "api", status: "operational", position: 0 },
            { kind: "openInc", impact: "critical", useKnown: true },
            { kind: "summary", days: 7 },
            { kind: "updateInc", slot: 0, status: "resolved" },
            { kind: "summary", days: 7 },
            { kind: "updateInc", slot: 0, status: "monitoring" },
            { kind: "advanceDays", days: 10 },
            { kind: "summary", days: 7 },
          ],
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => modelStatusTrace(h),
  reached: (h) => {
    const trace = modelStatusTrace(h)
    const out = new Set<string>()
    let sawResolved = false
    for (let i = 0; i < trace.length; i++) {
      const r = trace[i] ?? ""
      if (r.startsWith("summary:operational:")) out.add("all-operational")
      if (r.startsWith("summary:maintenance:")) out.add("maintenance-on")
      if (r.startsWith("setComp:") && r.endsWith(":degraded")) out.add("component-degraded")
      if (r === "removeComp:true") out.add("component-removed")
      if (r.startsWith("summary:major_outage:") || r.startsWith("summary:partial_outage:"))
        out.add("open-incident-worsens")
      if (r.startsWith("updateInc:ok:resolved:")) sawResolved = true
      if (r === "updateInc:conflict") out.add("resolved-incident-conflict")
      if (sawResolved && r.startsWith("summary:operational:") && !r.includes(":i0:"))
        out.add("resolved-incident-excluded")
      if (sawResolved && r.startsWith("summary:") && r.includes(":i0:"))
        out.add("old-resolved-filtered")
    }
    return [...out]
  },
  driver: async (h, observe) => {
    const { db } = await statusHarness.reset()
    let nowMs = STATUS_BASE_MS
    const st = createStatus(db, {
      tables: pgStatusTables,
      now: () => new Date(nowMs),
    })

    const incidentIds: string[] = []
    const out: string[] = []

    for (const op of h.ops) {
      if (op.kind === "setComp") {
        const c = await st.setComponent(
          op.key,
          { name: op.key.toUpperCase(), status: op.status, position: op.position },
          { actor: ACTOR },
        )
        out.push(`setComp:${c.key}:${c.status}`)
        continue
      }
      if (op.kind === "removeComp") {
        const removed = await st.removeComponent(op.key, { actor: ACTOR })
        out.push(`removeComp:${removed}`)
        continue
      }
      if (op.kind === "openInc") {
        try {
          const existing = await st.components()
          const compKeys = op.useKnown
            ? existing[0]
              ? [existing[0].key, existing[0].key]
              : []
            : ["unknown_comp"]
          const inc = await st.openIncident(
            {
              title: "Outage",
              impact: op.impact,
              components: compKeys,
              message: "Investigating",
            },
            { actor: ACTOR },
          )
          incidentIds.push(inc.id)
          out.push(`openInc:ok:${inc.components.length}`)
        } catch (err) {
          if (err instanceof DobbyKitDbError && err.code === "BAD_VALUE") {
            out.push("openInc:bad_value")
          } else {
            throw err
          }
        }
        continue
      }
      if (op.kind === "updateInc") {
        const targetId =
          incidentIds.length > 0 ? incidentIds[op.slot % incidentIds.length] : "inc_missing"
        try {
          const updated = await st.updateIncident(
            targetId ?? "inc_missing",
            { status: op.status, message: `Update ${op.status}` },
            { actor: ACTOR },
          )
          out.push(`updateInc:ok:${updated.status}:${updated.updates.length}`)
        } catch (err) {
          if (err instanceof DobbyKitDbError && err.code === "NOT_FOUND") {
            out.push("updateInc:not_found")
          } else if (err instanceof DobbyKitDbError && err.code === "CONFLICT") {
            out.push("updateInc:conflict")
          } else {
            throw err
          }
        }
        continue
      }
      if (op.kind === "setMaint") {
        const m = await st.setMaintenance(
          { on: op.on, message: op.on ? "Upgrading" : null },
          { actor: ACTOR },
        )
        out.push(`setMaint:${m.on}`)
        continue
      }
      if (op.kind === "advanceDays") {
        nowMs += op.days * DAY
        out.push("advance:ok")
        continue
      }
      if (op.kind === "summary") {
        const sum = await st.summary({ days: op.days })
        const keys = sum.components.map((c) => c.key).join(",")
        out.push(
          `summary:${sum.status}:c[${keys}]:i${sum.incidents.length}:m${sum.maintenance.on ? 1 : 0}`,
        )
      }
    }

    observe("status-trace", out)
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "status-trace")?.value as string[] | undefined
    if (!actual)
      return violation("status-trace", "missing observation", "createStatus lifecycle and summary")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation(
        "status-trace",
        "createStatus diverged from reference model",
        "createStatus lifecycle and summary",
        { actual, expected },
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "lets resolved incident keep degrading overall status",
      law: "createStatus lifecycle and summary",
      history: { constructed: "open incident worsens, resolve, conflict, age out" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "status-trace"
            ? {
                ...o,
                value: (o.value as string[]).map((s, idx) =>
                  idx === 4 ? s.replace("summary:operational:", "summary:major_outage:") : s,
                ),
              }
            : o,
        ),
    },
  ],
})
