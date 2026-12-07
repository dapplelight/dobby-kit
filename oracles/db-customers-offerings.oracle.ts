/**
 * This oracle owns `@dobbykit/db`'s offerings and customers subsystems:
 * - `offerEligible`, `plansFromProducts`, `variantOffering`: pure offer eligibility rules,
 *   product-to-plan key mapping, and pricing experiment variant extraction.
 * - `isTrial`, `timelineKind`: pure billing event classification across App Store, Google Play,
 *   and web gateways, distinguishing grace periods from billing issues and trials from purchases.
 * - `createOfferings`: immutable offering versioning, placement resolution with first-match-wins
 *   audience overrides (case-insensitive country, platform, attributes), and version pinning.
 * - `createCustomers`: anonymous identity merge (once-only claim, org & membership guards,
 *   idempotent replay), timeline deduplication & ordering, impression filtering, and idempotent
 *   refund requests.
 * Owns: packages/db/src/offerings.ts#offerEligible, packages/db/src/offerings.ts#plansFromProducts, packages/db/src/offerings.ts#variantOffering, packages/db/src/offerings.ts#createOfferings, packages/db/src/customers.ts#isTrial, packages/db/src/customers.ts#timelineKind, packages/db/src/customers.ts#createCustomers
 *
 * ```ts
 * offerEligible(trialOffer, { active: false, subscribed: false, lapsedAt: null, trialed: false, redeemed: new Set() }) // → true
 * timelineKind({ id: "e1", gateway: "appstore", type: "subscription.past_due", occurredAt, raw: { payload: { data: { status: 4 } } } }) // → "grace_period"
 * await offerings.publish("default", { products }, { actor }) // → version 1, then 2, immutable
 * await customers.merge({ anonymousId, userId }) // → moves events/requests once; second merge to other user → already_merged
 * ```
 *
 * The obvious mistakes: letting active subscribers see win-back or trial offers, letting a user
 * redeem a `once` offer twice or merge an anonymous identity into two accounts, or confusing
 * store grace periods with generic billing issues.
 *
 * Laws.
 * 1. `offer eligibility`: an active subscriber is never eligible; `once !== false` blocks redeemed
 *    offers and any free trial when already trialed; `lapsedDays` requires a prior subscription
 *    lapsed at least `lapsedDays * 86_400_000` ms ago; otherwise `neverSubscribed` (default true
 *    for non-win-back) requires `!subscribed`.
 * 2. `timeline classification`: `isTrial` holds iff `amount === 0` or App Store `FREE_TRIAL`;
 *    `timelineKind` maps every billing event type deterministically, distinguishing grace periods
 *    (App Store status 4, Play `SUBSCRIPTION_STATE_IN_GRACE_PERIOD`) from billing issues.
 * 3. `offerings versioning and placements`: `publish` increments version monotonically per key,
 *    past versions remain immutable, and `current` picks the first matching override or falls back
 *    to the placement's default (pinned or latest).
 * 4. `identity merge and timeline`: `merge` enforces anonymity, org, membership, and single-target
 *    exclusivity; repeats to the same user are idempotent (`already: true`); `record` deduplicates
 *    per `(gateway, eventId)` and routes through merges; `timeline` sorts newest-first and hides
 *    paywall impressions.
 *
 * Authority: `packages/db/src/offerings.ts` and `packages/db/src/customers.ts` JSDoc.
 *
 * Limits: DB-backed properties run sequentially against in-process PGlite; concurrent SQL merge
 * races are covered separately by `packages/db/test/monetisation.test.ts`.
 */

import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import * as pgc from "../packages/db/src/columns/pg.ts"
import {
  type CustomerEventLike,
  createCustomers,
  isTrial,
  timelineKind,
} from "../packages/db/src/customers.ts"
import { createEntitlements, definePlans } from "../packages/db/src/entitlements.ts"
import { DobbyKitDbError } from "../packages/db/src/errors.ts"
import {
  type Audience,
  type AudienceRule,
  createOfferings,
  type OfferHistory,
  type OfferingProduct,
  type OfferType,
  offerEligible,
  type ProductOffer,
  plansFromProducts,
  variantOffering,
} from "../packages/db/src/offerings.ts"
import { createPgliteHarness } from "../packages/db/test/pglite-harness.ts"

const DAY_MS = 86_400_000
const ACTOR = { type: "user" as const, id: "oracle-admin" }

// ---------------------------------------------------------------------------
// Shared PGlite harness (one WASM instance per file, truncated between runs)
// ---------------------------------------------------------------------------

const pgAudit = pgc.auditLog()
const pgEnt = pgc.entitlementTables()
const pgMon = pgc.monetisationTables()
const harness = createPgliteHarness([...Object.values(pgEnt), ...Object.values(pgMon)], {
  audit: pgAudit,
})

const getPg = () => harness.reset()

// ---------------------------------------------------------------------------
// Property 1: offerEligible + plansFromProducts + variantOffering (pure)
// ---------------------------------------------------------------------------

const OFFER_TYPES: readonly OfferType[] = ["free_trial", "intro", "win_back"]
const OFFER_IDS = ["off_a", "off_b", "off_c"] as const

type OfferEligHistory = {
  offerId: (typeof OFFER_IDS)[number]
  offerType: OfferType
  once: boolean | null
  neverSubscribed: boolean | null
  lapsedDays: number | null
  active: boolean
  subscribed: boolean
  trialed: boolean
  redeemedIds: readonly (typeof OFFER_IDS)[number][]
  elapsedMs: number | null
  variantKind: "valid" | "valid_version" | "bad_version" | "null" | "missing_offering"
}

type OfferEligObs = {
  eligible: boolean
  plansMapOk: boolean
  variantOk: boolean
}

function modelOfferEligible(h: OfferEligHistory): boolean {
  if (h.active) return false
  const once = h.once ?? true
  if (once && (h.redeemedIds.includes(h.offerId) || (h.offerType === "free_trial" && h.trialed))) {
    return false
  }
  if (h.lapsedDays !== null) {
    return h.subscribed && h.elapsedMs !== null && h.elapsedMs >= h.lapsedDays * DAY_MS
  }
  const needNever = h.neverSubscribed ?? h.offerType !== "win_back"
  return !needNever || !h.subscribed
}

oracleProperty({
  id: "db-customers-offerings/offer eligibility and helpers",
  owns: [
    "packages/db/src/offerings.ts#offerEligible",
    "packages/db/src/offerings.ts#plansFromProducts",
    "packages/db/src/offerings.ts#variantOffering",
  ],
  law: {
    statement:
      "offerEligible enforces active-subscription exclusion, once/trialed deduplication, lapsedDays threshold, and neverSubscribed defaults; plansFromProducts keys web by bare id and stores by store:id; variantOffering validates offering and safe-integer version.",
    authority: "packages/db/src/offerings.ts JSDoc and implementation.",
    limits: "Tests all combinations of OfferType, eligibility flags, and history states.",
  },
  histories: {
    arbitrary: fc.record({
      offerId: fc.constantFrom(...OFFER_IDS),
      offerType: fc.constantFrom(...OFFER_TYPES),
      once: fc.option(fc.boolean(), { nil: null }),
      neverSubscribed: fc.option(fc.boolean(), { nil: null }),
      lapsedDays: fc.option(fc.integer({ min: 0, max: 60 }), { nil: null }),
      active: fc.boolean(),
      subscribed: fc.boolean(),
      trialed: fc.boolean(),
      redeemedIds: fc.array(fc.constantFrom(...OFFER_IDS), { maxLength: 3 }),
      elapsedMs: fc.option(fc.integer({ min: -DAY_MS, max: 70 * DAY_MS }), { nil: null }),
      variantKind: fc.constantFrom(
        "valid",
        "valid_version",
        "bad_version",
        "null",
        "missing_offering",
      ),
    }),
    states: [
      "active-blocked",
      "redeemed-blocked",
      "trialed-blocked",
      "lapsed-eligible",
      "lapsed-too-soon",
      "win-back-default",
      "new-visitor-eligible",
    ],
    measured: [],
    runs: 300,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "active subscriber blocked",
        enters: ["active-blocked"],
        build: (): OfferEligHistory => ({
          offerId: "off_a",
          offerType: "free_trial",
          once: null,
          neverSubscribed: null,
          lapsedDays: null,
          active: true,
          subscribed: true,
          trialed: false,
          redeemedIds: [],
          elapsedMs: null,
          variantKind: "valid",
        }),
      },
      {
        name: "already redeemed blocked",
        enters: ["redeemed-blocked"],
        build: (): OfferEligHistory => ({
          offerId: "off_a",
          offerType: "intro",
          once: true,
          neverSubscribed: false,
          lapsedDays: null,
          active: false,
          subscribed: false,
          trialed: false,
          redeemedIds: ["off_a"],
          elapsedMs: null,
          variantKind: "valid_version",
        }),
      },
      {
        name: "prior trial blocks new free trial",
        enters: ["trialed-blocked"],
        build: (): OfferEligHistory => ({
          offerId: "off_b",
          offerType: "free_trial",
          once: null,
          neverSubscribed: null,
          lapsedDays: null,
          active: false,
          subscribed: false,
          trialed: true,
          redeemedIds: [],
          elapsedMs: null,
          variantKind: "bad_version",
        }),
      },
      {
        name: "win-back eligible after lapsedDays",
        enters: ["lapsed-eligible"],
        build: (): OfferEligHistory => ({
          offerId: "off_c",
          offerType: "win_back",
          once: true,
          neverSubscribed: null,
          lapsedDays: 30,
          active: false,
          subscribed: true,
          trialed: true,
          redeemedIds: [],
          elapsedMs: 30 * DAY_MS,
          variantKind: "null",
        }),
      },
      {
        name: "win-back blocked 1ms before lapsedDays",
        enters: ["lapsed-too-soon"],
        build: (): OfferEligHistory => ({
          offerId: "off_c",
          offerType: "win_back",
          once: true,
          neverSubscribed: null,
          lapsedDays: 30,
          active: false,
          subscribed: true,
          trialed: false,
          redeemedIds: [],
          elapsedMs: 30 * DAY_MS - 1,
          variantKind: "missing_offering",
        }),
      },
      {
        name: "win-back without lapsedDays allows subscribed",
        enters: ["win-back-default"],
        build: (): OfferEligHistory => ({
          offerId: "off_c",
          offerType: "win_back",
          once: false,
          neverSubscribed: null,
          lapsedDays: null,
          active: false,
          subscribed: true,
          trialed: false,
          redeemedIds: ["off_c"],
          elapsedMs: null,
          variantKind: "valid",
        }),
      },
      {
        name: "new visitor eligible for intro",
        enters: ["new-visitor-eligible"],
        build: (): OfferEligHistory => ({
          offerId: "off_a",
          offerType: "intro",
          once: null,
          neverSubscribed: null,
          lapsedDays: null,
          active: false,
          subscribed: false,
          trialed: false,
          redeemedIds: [],
          elapsedMs: null,
          variantKind: "valid_version",
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h): OfferEligObs => ({
    eligible: modelOfferEligible(h),
    plansMapOk: true,
    variantOk: true,
  }),
  reached: (h) => {
    const out: string[] = []
    if (h.active) out.push("active-blocked")
    if (!h.active && (h.once ?? true) && h.redeemedIds.includes(h.offerId))
      out.push("redeemed-blocked")
    if (!h.active && (h.once ?? true) && h.offerType === "free_trial" && h.trialed)
      out.push("trialed-blocked")
    if (
      !h.active &&
      h.lapsedDays !== null &&
      h.subscribed &&
      h.elapsedMs !== null &&
      h.elapsedMs >= h.lapsedDays * DAY_MS &&
      modelOfferEligible(h)
    )
      out.push("lapsed-eligible")
    if (
      !h.active &&
      h.lapsedDays !== null &&
      h.subscribed &&
      h.elapsedMs !== null &&
      h.elapsedMs < h.lapsedDays * DAY_MS
    )
      out.push("lapsed-too-soon")
    if (!h.active && h.offerType === "win_back" && h.lapsedDays === null && h.subscribed)
      out.push("win-back-default")
    if (!h.active && !h.subscribed && h.lapsedDays === null && modelOfferEligible(h))
      out.push("new-visitor-eligible")
    return out
  },
  driver: (h, observe) => {
    const baseTime = Date.UTC(2026, 5, 1)
    const now = new Date(baseTime)
    const offer: ProductOffer = {
      id: h.offerId,
      type: h.offerType,
      ...(h.offerType === "free_trial"
        ? { days: 7 }
        : { price: { amount: 9900, currency: "INR" } }),
      eligibility: {
        ...(h.once !== null ? { once: h.once } : {}),
        ...(h.neverSubscribed !== null ? { neverSubscribed: h.neverSubscribed } : {}),
        ...(h.lapsedDays !== null ? { lapsedDays: h.lapsedDays } : {}),
      },
    }
    const history: OfferHistory = {
      subscribed: h.subscribed,
      active: h.active,
      lapsedAt: h.elapsedMs !== null ? new Date(baseTime - h.elapsedMs) : null,
      trialed: h.trialed,
      redeemed: new Set(h.redeemedIds),
    }
    const eligible = offerEligible(offer, history, now)

    const products: (OfferingProduct & { plan: "pro" | "team" })[] = [
      { id: "pro.m", store: "appstore", plan: "pro" },
      { id: "pro_m", store: "googleplay", plan: "pro" },
      { id: "price_team", store: "web", plan: "team" },
    ]
    const mapped = plansFromProducts(products)
    const plansMapOk =
      mapped["appstore:pro.m"] === "pro" &&
      mapped["googleplay:pro_m"] === "pro" &&
      mapped.price_team === "team" &&
      Object.keys(mapped).length === 3

    let variantOk = false
    if (h.variantKind === "valid") {
      const v = variantOffering({ offering: "annual" })
      variantOk = v !== null && v.offering === "annual" && v.version === undefined
    } else if (h.variantKind === "valid_version") {
      const v = variantOffering({ offering: "annual", version: 2 })
      variantOk = v !== null && v.offering === "annual" && v.version === 2
    } else if (h.variantKind === "bad_version") {
      const v = variantOffering({ offering: "annual", version: 1.5 })
      variantOk = v !== null && v.offering === "annual" && v.version === undefined
    } else if (h.variantKind === "null") {
      variantOk = variantOffering(null) === null
    } else {
      variantOk = variantOffering({ version: 1 }) === null
    }

    observe("offer-elig", { eligible, plansMapOk, variantOk })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "offer-elig")?.value as OfferEligObs | undefined
    if (!actual) return violation("offer-elig", "missing observation", "offer eligibility")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation("offer-elig", "offer eligibility mismatch", "offer eligibility", {
        actual,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "allows active subscriber into free trial",
      law: "offer eligibility",
      history: { constructed: "active subscriber blocked" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "offer-elig"
            ? { ...o, value: { ...(o.value as OfferEligObs), eligible: true } }
            : o,
        ),
    },
  ],
})

// ---------------------------------------------------------------------------
// Property 2: timelineKind & isTrial classification (pure)
// ---------------------------------------------------------------------------

const EVENT_TYPES = [
  "subscription.created",
  "subscription.activated",
  "payment.captured",
  "subscription.charged",
  "refund.processed",
  "subscription.cancelled",
  "subscription.resumed",
  "subscription.paused",
  "subscription.expired",
  "payment.failed",
  "subscription.past_due",
  "dispute.opened",
  "dispute.won",
  "payout.processed",
] as const

type ClassifyHistory = {
  eventType: (typeof EVENT_TYPES)[number]
  gatewayType: "CONSUMPTION_REQUEST" | "OTHER" | null
  amount: number | null
  freeTrialRaw: boolean
  graceSource: "none" | "appstore" | "googleplay"
}

type ClassifyObs = {
  trial: boolean
  kind: string | null
}

function modelClassify(h: ClassifyHistory): ClassifyObs {
  const trial = h.amount === 0 || h.freeTrialRaw
  let kind: string | null = null
  switch (h.eventType) {
    case "subscription.created":
    case "subscription.activated":
    case "payment.captured":
      kind = trial ? "trial" : "purchase"
      break
    case "subscription.charged":
      kind = "renewal"
      break
    case "refund.processed":
      kind = "refund"
      break
    case "subscription.cancelled":
      kind = "cancellation"
      break
    case "subscription.resumed":
      kind = "uncancellation"
      break
    case "subscription.paused":
      kind = "paused"
      break
    case "subscription.expired":
      kind = "expiration"
      break
    case "payment.failed":
      kind = "billing_issue"
      break
    case "subscription.past_due":
      kind = h.graceSource !== "none" ? "grace_period" : "billing_issue"
      break
    default:
      if (h.gatewayType === "CONSUMPTION_REQUEST") kind = "refund_request"
      else if (h.eventType.startsWith("dispute.")) kind = "dispute"
      else kind = null
  }
  return { trial, kind }
}

oracleProperty({
  id: "db-customers-offerings/timeline event classification",
  owns: ["packages/db/src/customers.ts#isTrial", "packages/db/src/customers.ts#timelineKind"],
  law: {
    statement:
      "isTrial identifies zero-amount and FREE_TRIAL transactions; timelineKind maps every billing event type deterministically, separating store grace periods from billing issues and ignoring non-timeline events.",
    authority: "packages/db/src/customers.ts JSDoc for isTrial and timelineKind.",
    limits:
      "Covers all documented billing event types, grace indicators, disputes, and refund requests.",
  },
  histories: {
    arbitrary: fc.record({
      eventType: fc.constantFrom(...EVENT_TYPES),
      gatewayType: fc.constantFrom("CONSUMPTION_REQUEST", "OTHER", null),
      amount: fc.constantFrom(null, 0, 49900),
      freeTrialRaw: fc.boolean(),
      graceSource: fc.constantFrom("none", "appstore", "googleplay"),
    }),
    states: [
      "trial-zero",
      "trial-offer",
      "purchase",
      "grace-appstore",
      "grace-googleplay",
      "billing-issue",
      "refund-request",
      "dispute",
      "ignored",
    ],
    measured: [],
    runs: 300,
    fixedSeeds: [20261208],
    constructed: [
      {
        name: "zero amount trial",
        enters: ["trial-zero"],
        build: (): ClassifyHistory => ({
          eventType: "subscription.created",
          gatewayType: null,
          amount: 0,
          freeTrialRaw: false,
          graceSource: "none",
        }),
      },
      {
        name: "appstore FREE_TRIAL offer",
        enters: ["trial-offer"],
        build: (): ClassifyHistory => ({
          eventType: "subscription.activated",
          gatewayType: null,
          amount: 49900,
          freeTrialRaw: true,
          graceSource: "none",
        }),
      },
      {
        name: "paid purchase",
        enters: ["purchase"],
        build: (): ClassifyHistory => ({
          eventType: "payment.captured",
          gatewayType: null,
          amount: 49900,
          freeTrialRaw: false,
          graceSource: "none",
        }),
      },
      {
        name: "appstore grace period",
        enters: ["grace-appstore"],
        build: (): ClassifyHistory => ({
          eventType: "subscription.past_due",
          gatewayType: null,
          amount: null,
          freeTrialRaw: false,
          graceSource: "appstore",
        }),
      },
      {
        name: "googleplay grace period",
        enters: ["grace-googleplay"],
        build: (): ClassifyHistory => ({
          eventType: "subscription.past_due",
          gatewayType: null,
          amount: null,
          freeTrialRaw: false,
          graceSource: "googleplay",
        }),
      },
      {
        name: "past_due without grace is billing_issue",
        enters: ["billing-issue"],
        build: (): ClassifyHistory => ({
          eventType: "subscription.past_due",
          gatewayType: null,
          amount: null,
          freeTrialRaw: false,
          graceSource: "none",
        }),
      },
      {
        name: "consumption request",
        enters: ["refund-request"],
        build: (): ClassifyHistory => ({
          eventType: "payout.processed",
          gatewayType: "CONSUMPTION_REQUEST",
          amount: null,
          freeTrialRaw: false,
          graceSource: "none",
        }),
      },
      {
        name: "dispute event",
        enters: ["dispute"],
        build: (): ClassifyHistory => ({
          eventType: "dispute.opened",
          gatewayType: null,
          amount: 49900,
          freeTrialRaw: false,
          graceSource: "none",
        }),
      },
      {
        name: "non-timeline payout",
        enters: ["ignored"],
        build: (): ClassifyHistory => ({
          eventType: "payout.processed",
          gatewayType: "OTHER",
          amount: 49900,
          freeTrialRaw: false,
          graceSource: "none",
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: modelClassify,
  reached: (h) => {
    const m = modelClassify(h)
    const out: string[] = []
    if (m.kind === "trial" && h.amount === 0) out.push("trial-zero")
    if (m.kind === "trial" && h.freeTrialRaw) out.push("trial-offer")
    if (m.kind === "purchase") out.push("purchase")
    if (m.kind === "grace_period" && h.graceSource === "appstore") out.push("grace-appstore")
    if (m.kind === "grace_period" && h.graceSource === "googleplay") out.push("grace-googleplay")
    if (m.kind === "billing_issue") out.push("billing-issue")
    if (m.kind === "refund_request") out.push("refund-request")
    if (m.kind === "dispute") out.push("dispute")
    if (m.kind === null) out.push("ignored")
    return out
  },
  driver: (h, observe) => {
    const raw: Record<string, unknown> = {}
    if (h.freeTrialRaw) raw.transaction = { offerDiscountType: "FREE_TRIAL" }
    if (h.graceSource === "appstore") raw.payload = { data: { status: 4 } }
    if (h.graceSource === "googleplay")
      raw.subscription = { subscriptionState: "SUBSCRIPTION_STATE_IN_GRACE_PERIOD" }
    const ev: CustomerEventLike = {
      id: "ev-1",
      gateway: "appstore",
      type: h.eventType,
      ...(h.gatewayType ? { gatewayType: h.gatewayType } : {}),
      ...(h.amount !== null ? { amount: h.amount } : {}),
      occurredAt: new Date(Date.UTC(2026, 5, 1)),
      raw,
    }
    observe("classify", {
      trial: isTrial(ev),
      kind: timelineKind(ev) ?? null,
    })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "classify")?.value as ClassifyObs | undefined
    if (!actual) return violation("classify", "missing observation", "timeline classification")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation("classify", "classification mismatch", "timeline classification", {
        actual,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "treats appstore grace period as billing_issue",
      law: "timeline classification",
      history: { constructed: "appstore grace period" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "classify"
            ? { ...o, value: { ...(o.value as ClassifyObs), kind: "billing_issue" } }
            : o,
        ),
    },
  ],
})

// ---------------------------------------------------------------------------
// Property 3: createOfferings versioning & placement resolution (PGlite)
// ---------------------------------------------------------------------------

const OFF_KEYS = ["default", "india", "annual"] as const
const COUNTRIES = ["IN", "US", "GB"] as const
const PLATFORMS = ["appstore", "googleplay", "web"] as const

type OffOp =
  | { kind: "publish"; key: (typeof OFF_KEYS)[number]; price: number }
  | {
      kind: "setPlacement"
      offering: (typeof OFF_KEYS)[number]
      pinFirst: boolean
      overrideCountry: (typeof COUNTRIES)[number] | null
      overridePlatform: (typeof PLATFORMS)[number] | null
      overrideOffering: (typeof OFF_KEYS)[number]
    }
  | {
      kind: "query"
      country: (typeof COUNTRIES)[number] | null
      lowerCaseCountry: boolean
      platform: (typeof PLATFORMS)[number] | null
    }

type OffHistory = { ops: OffOp[] }

type OffStepObs =
  | { kind: "publish"; key: string; version: number }
  | { kind: "setPlacement"; ok: boolean }
  | { kind: "query"; key: string | null; version: number | null; override: number | null }

function modelOfferings(h: OffHistory): OffStepObs[] {
  const versions = new Map<string, number[]>()
  let placement: {
    offering: string
    version: number | null
    overrides: Array<{
      country: string | null
      platform: string | null
      offering: string
    }>
  } | null = null

  const out: OffStepObs[] = []
  for (const op of h.ops) {
    if (op.kind === "publish") {
      const list = versions.get(op.key) ?? []
      const v = list.length + 1
      list.push(v)
      versions.set(op.key, list)
      out.push({ kind: "publish", key: op.key, version: v })
    } else if (op.kind === "setPlacement") {
      const mainList = versions.get(op.offering) ?? []
      const hasOverride = op.overrideCountry !== null || op.overridePlatform !== null
      const ovList = versions.get(op.overrideOffering) ?? []
      const ok = mainList.length > 0 && (!hasOverride || ovList.length > 0)
      if (ok) {
        placement = {
          offering: op.offering,
          version: op.pinFirst ? 1 : null,
          overrides: hasOverride
            ? [
                {
                  country: op.overrideCountry,
                  platform: op.overridePlatform,
                  offering: op.overrideOffering,
                },
              ]
            : [],
        }
      }
      out.push({ kind: "setPlacement", ok })
    } else {
      if (!placement) {
        out.push({ kind: "query", key: null, version: null, override: null })
        continue
      }
      let matched: { key: string; version: number; override: number | null } | null = null
      for (const [idx, r] of placement.overrides.entries()) {
        const cOk = r.country === null || op.country === r.country
        const pOk = r.platform === null || op.platform === r.platform
        if (cOk && pOk) {
          const ovVers = versions.get(r.offering) ?? []
          const latest = ovVers[ovVers.length - 1]
          if (latest !== undefined) {
            matched = { key: r.offering, version: latest, override: idx }
            break
          }
        }
      }
      if (matched) {
        out.push({
          kind: "query",
          key: matched.key,
          version: matched.version,
          override: matched.override,
        })
      } else {
        const ownVers = versions.get(placement.offering) ?? []
        const ver = placement.version ?? ownVers[ownVers.length - 1] ?? null
        out.push({
          kind: "query",
          key: ver !== null ? placement.offering : null,
          version: ver,
          override: null,
        })
      }
    }
  }
  return out
}

const offOpArb: fc.Arbitrary<OffOp> = fc.oneof(
  fc.record({
    kind: fc.constant("publish" as const),
    key: fc.constantFrom(...OFF_KEYS),
    price: fc.integer({ min: 100, max: 99900 }),
  }),
  fc.record({
    kind: fc.constant("setPlacement" as const),
    offering: fc.constantFrom(...OFF_KEYS),
    pinFirst: fc.boolean(),
    overrideCountry: fc.option(fc.constantFrom(...COUNTRIES), { nil: null }),
    overridePlatform: fc.option(fc.constantFrom(...PLATFORMS), { nil: null }),
    overrideOffering: fc.constantFrom(...OFF_KEYS),
  }),
  fc.record({
    kind: fc.constant("query" as const),
    country: fc.option(fc.constantFrom(...COUNTRIES), { nil: null }),
    lowerCaseCountry: fc.boolean(),
    platform: fc.option(fc.constantFrom(...PLATFORMS), { nil: null }),
  }),
)

oracleProperty({
  id: "db-customers-offerings/offerings versioning and placement resolution",
  owns: ["packages/db/src/offerings.ts#createOfferings"],
  law: {
    statement:
      "publish monotonically increments offering versions, setPlacement rejects unpublished offerings, and current resolves the first matching audience override (case-insensitive country) or falls back to the placement's pinned or latest offering.",
    authority: "packages/db/src/offerings.ts JSDoc for publish, setPlacement, current.",
    limits:
      "Sequential PGlite execution; concurrent publish conflict retry is tested in monetisation.test.ts.",
  },
  histories: {
    arbitrary: fc.record({
      ops: fc.array(offOpArb, { minLength: 1, maxLength: 10 }),
    }),
    states: [
      "multi-version-pinned",
      "override-matched",
      "override-missed-fallback",
      "unpublished-rejected",
      "unknown-placement",
    ],
    measured: [],
    runs: 30,
    fixedSeeds: [20261209],
    constructed: [
      {
        name: "pinned version ignores newer publish",
        enters: ["multi-version-pinned", "override-missed-fallback"],
        build: (): OffHistory => ({
          ops: [
            { kind: "publish", key: "default", price: 1000 },
            {
              kind: "setPlacement",
              offering: "default",
              pinFirst: true,
              overrideCountry: "IN",
              overridePlatform: null,
              overrideOffering: "default",
            },
            { kind: "publish", key: "default", price: 2000 },
            { kind: "query", country: "US", lowerCaseCountry: false, platform: "web" },
          ],
        }),
      },
      {
        name: "lowercase country matches override",
        enters: ["override-matched"],
        build: (): OffHistory => ({
          ops: [
            { kind: "publish", key: "default", price: 1000 },
            { kind: "publish", key: "india", price: 499 },
            {
              kind: "setPlacement",
              offering: "default",
              pinFirst: false,
              overrideCountry: "IN",
              overridePlatform: "appstore",
              overrideOffering: "india",
            },
            { kind: "query", country: "IN", lowerCaseCountry: true, platform: "appstore" },
          ],
        }),
      },
      {
        name: "unpublished placement rejected and unknown placement returns null",
        enters: ["unpublished-rejected", "unknown-placement"],
        build: (): OffHistory => ({
          ops: [
            {
              kind: "setPlacement",
              offering: "annual",
              pinFirst: false,
              overrideCountry: null,
              overridePlatform: null,
              overrideOffering: "annual",
            },
            { kind: "query", country: "US", lowerCaseCountry: false, platform: "web" },
          ],
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: modelOfferings,
  reached: (h) => {
    const obs = modelOfferings(h)
    const out: string[] = []
    if (obs.some((o) => o.kind === "setPlacement" && !o.ok)) out.push("unpublished-rejected")
    if (obs.some((o) => o.kind === "query" && o.key === null)) out.push("unknown-placement")
    if (obs.some((o) => o.kind === "query" && o.override !== null)) out.push("override-matched")
    if (obs.some((o) => o.kind === "query" && o.key !== null && o.override === null))
      out.push("override-missed-fallback")
    const maxPub = new Map<string, number>()
    for (const o of obs) {
      if (o.kind === "publish") maxPub.set(o.key, o.version)
      if (
        o.kind === "query" &&
        o.key !== null &&
        o.version !== null &&
        (maxPub.get(o.key) ?? 0) > o.version
      ) {
        out.push("multi-version-pinned")
      }
    }
    return out
  },
  driver: async (h, observe) => {
    const { db } = await getPg()
    const plans = definePlans({ free: { features: [] }, pro: { features: ["sso"] } })
    const offerings = createOfferings(db, { tables: pgMon, plans })
    const results: OffStepObs[] = []
    for (const op of h.ops) {
      if (op.kind === "publish") {
        const pub = await offerings.publish(
          op.key,
          {
            products: [
              {
                id: `${op.key}_pro`,
                store: "web",
                plan: "pro",
                price: { amount: op.price, currency: "INR" },
              },
            ],
          },
          { actor: ACTOR },
        )
        results.push({ kind: "publish", key: pub.key, version: pub.version })
      } else if (op.kind === "setPlacement") {
        const overrides: AudienceRule[] =
          op.overrideCountry !== null || op.overridePlatform !== null
            ? [
                {
                  when: {
                    ...(op.overrideCountry !== null ? { country: [op.overrideCountry] } : {}),
                    ...(op.overridePlatform !== null ? { platform: [op.overridePlatform] } : {}),
                  },
                  offering: op.overrideOffering,
                },
              ]
            : []
        try {
          await offerings.setPlacement(
            "onboarding",
            {
              offering: op.offering,
              version: op.pinFirst ? 1 : null,
              overrides,
            },
            { actor: ACTOR },
          )
          results.push({ kind: "setPlacement", ok: true })
        } catch (err) {
          if (err instanceof DobbyKitDbError && err.code === "BAD_VALUE") {
            results.push({ kind: "setPlacement", ok: false })
          } else {
            throw err
          }
        }
      } else {
        const aud: Audience = {
          ...(op.country !== null
            ? { country: op.lowerCaseCountry ? op.country.toLowerCase() : op.country }
            : {}),
          ...(op.platform !== null ? { platform: op.platform } : {}),
        }
        const cur = await offerings.current("onboarding", aud)
        results.push({
          kind: "query",
          key: cur ? cur.key : null,
          version: cur ? cur.version : null,
          override: cur ? cur.override : null,
        })
      }
    }
    observe("offerings", results)
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "offerings")?.value as OffStepObs[] | undefined
    if (!actual) return violation("offerings", "missing observation", "offerings versioning")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation("offerings", "offerings state mismatch", "offerings versioning", {
        actual,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "ignores pinned version and serves latest",
      law: "offerings versioning",
      history: { constructed: "pinned version ignores newer publish" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "offerings"
            ? {
                ...o,
                value: (o.value as OffStepObs[]).map((s) =>
                  s.kind === "query" ? { ...s, version: 2 } : s,
                ),
              }
            : o,
        ),
    },
  ],
})

// ---------------------------------------------------------------------------
// Property 4: createCustomers identity merge, timeline & refunds (PGlite)
// ---------------------------------------------------------------------------

const USERS = ["user_a", "user_b"] as const
const ANON_SLOTS = [0, 1] as const
const EVENT_IDS = ["ev1", "ev2", "ev3"] as const

type CustOp =
  | { kind: "createAnon"; slot: (typeof ANON_SLOTS)[number]; orgId: "org1" | null }
  | {
      kind: "record"
      targetKind: "anon" | "user"
      slot: (typeof ANON_SLOTS)[number]
      user: (typeof USERS)[number]
      eventId: (typeof EVENT_IDS)[number]
      isTimeline: boolean
    }
  | {
      kind: "impression"
      targetKind: "anon" | "user"
      slot: (typeof ANON_SLOTS)[number]
      user: (typeof USERS)[number]
    }
  | {
      kind: "merge"
      fromKind: "anon" | "raw" | "same"
      slot: (typeof ANON_SLOTS)[number]
      toKind: "user" | "anon"
      toUser: (typeof USERS)[number]
      toSlot: (typeof ANON_SLOTS)[number]
      orgId: "org1" | "org2" | null
    }
  | {
      kind: "refund"
      user: (typeof USERS)[number]
      eventId: (typeof EVENT_IDS)[number]
    }

type CustHistory = { ops: CustOp[] }

type CustModelSnap = {
  mergeOutcomes: string[]
  recordOutcomes: string[]
  impressionOutcomes: boolean[]
  refundOutcomes: string[]
  timelines: Record<string, string[]>
}

function modelCustomers(h: CustHistory): CustModelSnap {
  const anonCreated = new Map<
    number,
    { id: string; orgId: string | null; subject: string | null }
  >()
  let seq = 0
  const events = new Map<string, { subject: string; paymentId: string; order: number }>()
  const impressions = new Set<string>()
  const refunds = new Set<string>()

  const mergeOutcomes: string[] = []
  const recordOutcomes: string[] = []
  const impressionOutcomes: boolean[] = []
  const refundOutcomes: string[] = []

  const resolveSubj = (id: string) => {
    for (const a of anonCreated.values()) {
      if (a.id === id) return a.subject ?? id
    }
    return id
  }

  // Only user_a is a member of org1
  const isMember = (u: string, org: string) => u === "user_a" && org === "org1"

  for (const op of h.ops) {
    if (op.kind === "createAnon") {
      if (!anonCreated.has(op.slot)) {
        anonCreated.set(op.slot, { id: `anon_${op.slot}`, orgId: op.orgId, subject: null })
      }
    } else if (op.kind === "record") {
      if (!op.isTimeline) {
        recordOutcomes.push("not_on_timeline")
        continue
      }
      const rawSubj =
        op.targetKind === "anon" ? (anonCreated.get(op.slot)?.id ?? `missing_${op.slot}`) : op.user
      const subj = resolveSubj(rawSubj)
      const key = `stripe|${op.eventId}`
      if (events.has(key)) {
        recordOutcomes.push("duplicate")
      } else {
        seq += 1
        events.set(key, { subject: subj, paymentId: `pay_${op.eventId}`, order: seq })
        recordOutcomes.push("recorded")
      }
    } else if (op.kind === "impression") {
      const rawSubj =
        op.targetKind === "anon" ? (anonCreated.get(op.slot)?.id ?? `missing_${op.slot}`) : op.user
      const subj = resolveSubj(rawSubj)
      const key = `${subj}|default`
      if (impressions.has(key)) {
        impressionOutcomes.push(false)
      } else {
        impressions.add(key)
        impressionOutcomes.push(true)
      }
    } else if (op.kind === "merge") {
      const from =
        op.fromKind === "anon"
          ? (anonCreated.get(op.slot)?.id ?? "unknown_id")
          : op.fromKind === "raw"
            ? "not_an_anon"
            : op.toUser
      const to = op.toKind === "user" ? op.toUser : (anonCreated.get(op.toSlot)?.id ?? op.toUser)
      if (from === to) {
        mergeOutcomes.push("same_subject")
        continue
      }
      const fromRec = [...anonCreated.values()].find((a) => a.id === from)
      if (!fromRec) {
        mergeOutcomes.push("not_anonymous")
        continue
      }
      if ((fromRec.orgId ?? null) !== (op.orgId ?? null)) {
        mergeOutcomes.push("other_org")
        continue
      }
      const toIsAnon = [...anonCreated.values()].some((a) => a.id === to)
      if (toIsAnon) {
        mergeOutcomes.push("target_is_anonymous")
        continue
      }
      if (op.orgId && !isMember(to, op.orgId)) {
        mergeOutcomes.push("not_member")
        continue
      }
      if (fromRec.subject !== null && fromRec.subject !== to) {
        mergeOutcomes.push("already_merged")
        continue
      }
      const already = fromRec.subject === to
      fromRec.subject = to
      for (const ev of events.values()) {
        if (ev.subject === from) ev.subject = to
      }
      mergeOutcomes.push(already ? "merged:already" : "merged:new")
    } else {
      const payId = `pay_${op.eventId}`
      const owned = [...events.values()].some((e) => e.subject === op.user && e.paymentId === payId)
      if (!owned) {
        refundOutcomes.push("NOT_FOUND")
      } else {
        const rk = `refund|stripe|${payId}`
        if (refunds.has(rk)) {
          refundOutcomes.push("existing")
        } else {
          refunds.add(rk)
          refundOutcomes.push("created")
        }
      }
    }
  }

  const timelines: Record<string, string[]> = {}
  for (const u of USERS) {
    timelines[u] = [...events.entries()]
      .filter(([, v]) => v.subject === u)
      .sort((a, b) => b[1].order - a[1].order || b[0].localeCompare(a[0]))
      .map(([k]) => k)
  }
  return { mergeOutcomes, recordOutcomes, impressionOutcomes, refundOutcomes, timelines }
}

const custOpArb: fc.Arbitrary<CustOp> = fc.oneof(
  fc.record({
    kind: fc.constant("createAnon" as const),
    slot: fc.constantFrom(...ANON_SLOTS),
    orgId: fc.constantFrom("org1", null),
  }),
  fc.record({
    kind: fc.constant("record" as const),
    targetKind: fc.constantFrom("anon", "user"),
    slot: fc.constantFrom(...ANON_SLOTS),
    user: fc.constantFrom(...USERS),
    eventId: fc.constantFrom(...EVENT_IDS),
    isTimeline: fc.boolean(),
  }),
  fc.record({
    kind: fc.constant("impression" as const),
    targetKind: fc.constantFrom("anon", "user"),
    slot: fc.constantFrom(...ANON_SLOTS),
    user: fc.constantFrom(...USERS),
  }),
  fc.record({
    kind: fc.constant("merge" as const),
    fromKind: fc.constantFrom("anon", "raw", "same"),
    slot: fc.constantFrom(...ANON_SLOTS),
    toKind: fc.constantFrom("user", "anon"),
    toUser: fc.constantFrom(...USERS),
    toSlot: fc.constantFrom(...ANON_SLOTS),
    orgId: fc.constantFrom("org1", "org2", null),
  }),
  fc.record({
    kind: fc.constant("refund" as const),
    user: fc.constantFrom(...USERS),
    eventId: fc.constantFrom(...EVENT_IDS),
  }),
)

oracleProperty({
  id: "db-customers-offerings/identity merge timeline and refunds",
  owns: ["packages/db/src/customers.ts#createCustomers"],
  law: {
    statement:
      "Anonymous identity merge moves events once and rejects invalid targets (same_subject, not_anonymous, target_is_anonymous, other_org, not_member, already_merged); replays to the same user return already:true; record deduplicates events; impressions deduplicate per UTC day and never appear on timeline; requestRefund requires ownership and is idempotent per payment.",
    authority:
      "packages/db/src/customers.ts JSDoc for merge, record, timeline, logImpression, requestRefund.",
    limits: "Sequential PGlite execution with fixed-day monotonic timestamps.",
  },
  histories: {
    arbitrary: fc.record({
      ops: fc.array(custOpArb, { minLength: 1, maxLength: 10 }),
    }),
    states: [
      "merge-new",
      "merge-already",
      "merge-already-other",
      "merge-other-org",
      "merge-not-member",
      "merge-target-anon",
      "record-duplicate",
      "refund-created",
      "refund-not-found",
    ],
    measured: [],
    runs: 30,
    fixedSeeds: [20261210],
    constructed: [
      {
        name: "merge moves events, replay is idempotent, second user rejected",
        enters: ["merge-new", "merge-already", "merge-already-other", "record-duplicate"],
        build: (): CustHistory => ({
          ops: [
            { kind: "createAnon", slot: 0, orgId: null },
            {
              kind: "record",
              targetKind: "anon",
              slot: 0,
              user: "user_a",
              eventId: "ev1",
              isTimeline: true,
            },
            {
              kind: "record",
              targetKind: "anon",
              slot: 0,
              user: "user_a",
              eventId: "ev1",
              isTimeline: true,
            },
            { kind: "impression", targetKind: "anon", slot: 0, user: "user_a" },
            {
              kind: "merge",
              fromKind: "anon",
              slot: 0,
              toKind: "user",
              toUser: "user_a",
              toSlot: 0,
              orgId: null,
            },
            {
              kind: "merge",
              fromKind: "anon",
              slot: 0,
              toKind: "user",
              toUser: "user_a",
              toSlot: 0,
              orgId: null,
            },
            {
              kind: "merge",
              fromKind: "anon",
              slot: 0,
              toKind: "user",
              toUser: "user_b",
              toSlot: 0,
              orgId: null,
            },
          ],
        }),
      },
      {
        name: "org, membership, and target_is_anonymous guards",
        enters: ["merge-other-org", "merge-not-member", "merge-target-anon"],
        build: (): CustHistory => ({
          ops: [
            { kind: "createAnon", slot: 0, orgId: "org1" },
            { kind: "createAnon", slot: 1, orgId: "org1" },
            {
              kind: "merge",
              fromKind: "anon",
              slot: 0,
              toKind: "user",
              toUser: "user_a",
              toSlot: 1,
              orgId: "org2",
            },
            {
              kind: "merge",
              fromKind: "anon",
              slot: 0,
              toKind: "user",
              toUser: "user_b",
              toSlot: 1,
              orgId: "org1",
            },
            {
              kind: "merge",
              fromKind: "anon",
              slot: 0,
              toKind: "anon",
              toUser: "user_a",
              toSlot: 1,
              orgId: "org1",
            },
          ],
        }),
      },
      {
        name: "refund ownership and idempotency",
        enters: ["refund-created", "refund-not-found"],
        build: (): CustHistory => ({
          ops: [
            { kind: "refund", user: "user_a", eventId: "ev1" },
            {
              kind: "record",
              targetKind: "user",
              slot: 0,
              user: "user_a",
              eventId: "ev1",
              isTimeline: true,
            },
            { kind: "refund", user: "user_a", eventId: "ev1" },
            { kind: "refund", user: "user_a", eventId: "ev1" },
          ],
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: modelCustomers,
  reached: (h) => {
    const m = modelCustomers(h)
    const out: string[] = []
    if (m.mergeOutcomes.includes("merged:new")) out.push("merge-new")
    if (m.mergeOutcomes.includes("merged:already")) out.push("merge-already")
    if (m.mergeOutcomes.includes("already_merged")) out.push("merge-already-other")
    if (m.mergeOutcomes.includes("other_org")) out.push("merge-other-org")
    if (m.mergeOutcomes.includes("not_member")) out.push("merge-not-member")
    if (m.mergeOutcomes.includes("target_is_anonymous")) out.push("merge-target-anon")
    if (m.recordOutcomes.includes("duplicate")) out.push("record-duplicate")
    if (m.refundOutcomes.includes("created")) out.push("refund-created")
    if (m.refundOutcomes.includes("NOT_FOUND")) out.push("refund-not-found")
    return out
  },
  driver: async (h, observe) => {
    const { db } = await getPg()
    const plans = definePlans({ free: { features: [] }, pro: { features: ["sso"] } })
    const entitlements = createEntitlements(db, { plans, default: "free", tables: pgEnt })
    let tick = Date.UTC(2026, 5, 1, 10, 0, 0)
    const customers = createCustomers(db, {
      tables: { ...pgEnt, ...pgMon },
      entitlements,
      isMember: (u, org) => u === "user_a" && org === "org1",
      now: () => new Date(tick),
    })

    const anonIds = new Map<number, string>()
    const mergeOutcomes: string[] = []
    const recordOutcomes: string[] = []
    const impressionOutcomes: boolean[] = []
    const refundOutcomes: string[] = []

    for (const op of h.ops) {
      if (op.kind === "createAnon") {
        if (!anonIds.has(op.slot)) {
          const id = await customers.anonymousId(op.orgId ? { orgId: op.orgId } : {})
          anonIds.set(op.slot, id)
        }
      } else if (op.kind === "record") {
        tick += 1000
        const subj =
          op.targetKind === "anon" ? (anonIds.get(op.slot) ?? `missing_${op.slot}`) : op.user
        const res = await customers.record(
          {
            id: op.eventId,
            gateway: "stripe",
            type: op.isTimeline ? "payment.captured" : "payout.processed",
            paymentId: `pay_${op.eventId}`,
            amount: 49900,
            currency: "INR",
            occurredAt: new Date(tick),
          },
          { subject: subj },
        )
        recordOutcomes.push(res.recorded ? "recorded" : (res.reason ?? "failed"))
      } else if (op.kind === "impression") {
        const subj =
          op.targetKind === "anon" ? (anonIds.get(op.slot) ?? `missing_${op.slot}`) : op.user
        const res = await customers.logImpression(subj, { offering: "default" })
        impressionOutcomes.push(res.logged)
      } else if (op.kind === "merge") {
        const from =
          op.fromKind === "anon"
            ? (anonIds.get(op.slot) ?? "unknown_id")
            : op.fromKind === "raw"
              ? "not_an_anon"
              : op.toUser
        const to = op.toKind === "user" ? op.toUser : (anonIds.get(op.toSlot) ?? op.toUser)
        const res = await customers.merge({
          anonymousId: from,
          userId: to,
          ...(op.orgId ? { orgId: op.orgId } : {}),
        })
        mergeOutcomes.push(
          res.merged ? (res.already ? "merged:already" : "merged:new") : res.reason,
        )
      } else {
        try {
          const res = await customers.requestRefund(op.user, {
            gateway: "stripe",
            paymentId: `pay_${op.eventId}`,
            reason: "changed mind",
          })
          refundOutcomes.push(res.created ? "created" : "existing")
        } catch (err) {
          if (err instanceof DobbyKitDbError) {
            refundOutcomes.push(err.code)
          } else {
            throw err
          }
        }
      }
    }

    const timelines: Record<string, string[]> = {}
    for (const u of USERS) {
      const tl = await customers.timeline(u)
      timelines[u] = tl.entries.map((e) => e.id)
    }
    observe("customers", {
      mergeOutcomes,
      recordOutcomes,
      impressionOutcomes,
      refundOutcomes,
      timelines,
    })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "customers")?.value as CustModelSnap | undefined
    if (!actual) return violation("customers", "missing observation", "identity merge and timeline")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation("customers", "customers state mismatch", "identity merge and timeline", {
        actual,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "allows second user to steal merged anonymous id",
      law: "identity merge and timeline",
      history: { constructed: "merge moves events, replay is idempotent, second user rejected" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "customers"
            ? {
                ...o,
                value: {
                  ...(o.value as CustModelSnap),
                  mergeOutcomes: (o.value as CustModelSnap).mergeOutcomes.map((m) =>
                    m === "already_merged" ? "merged:new" : m,
                  ),
                },
              }
            : o,
        ),
    },
  ],
})
