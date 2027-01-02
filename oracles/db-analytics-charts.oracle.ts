/**
 * This oracle owns `@dobbykit/db`'s analytics store (`analytics.ts`) and subscription
 * charts (`charts.ts`):
 * - `createAnalyticsStore`: event ingestion with privacy consent gating and `$identify`
 *   retroactive linking, `count`, `uniques` (person/session), `series` (hour/day/week with
 *   UTC offsets), `breakdown`, `funnel` (with `withinMs`), `retention` cohorts, `trend`,
 *   `events`, and `prune`.
 * - `createCharts`: UTC-day subscription replay (trials, conversions, renewals, refunds,
 *   expirations, one-time purchases, promotional exclusion), paywall impression attribution,
 *   App Store `approximate` flag, FX `mrrTotal` conversion, and saved audience CRUD.
 * - `chartsCsv`: deterministic CSV header, column alignment, `minorDigits`-accurate
 *   currency formatting, and nullable `mrr_total_<base>` cells.
 * Owns: packages/db/src/analytics.ts#createAnalyticsStore, packages/db/src/charts.ts#createCharts, packages/db/src/charts.ts#chartsCsv
 *
 * ```ts
 * await store.write([{ name: "signup", anonymousId: "a1", ts }, { name: "$identify", anonymousId: "a1", userId: "u1", ts }])
 * await store.series({ event: "signup", bucket: "day", utcOffsetMinutes: 330 }) // sum === count
 * const r = await charts.metrics({ from: "2026-08-01", to: "2026-08-10" })
 * chartsCsv(r) // header + 10 rows + trailing newline
 * ```
 *
 * The obvious mistakes: storing `userId` or running `$identify` without privacy consent,
 * series bucket sums disagreeing with total counts, counting out-of-window funnel steps,
 * counting `promotional` or one-time purchases as active MRR subscribers, or formatting
 * zero-decimal currencies like JPY with two decimal places in CSV.
 *
 * Laws.
 * 1. `analytics store invariants`: privacy consent gates `userId` storage and `$identify`
 *    linking; non-unique `series` sums equal `count`; `uniques` counts distinct persons or
 *    sessions; `breakdown` is sorted descending; `funnel` counts are monotone non-increasing
 *    and respect `withinMs`; `retention` cohorts are sorted ascending with `0 <= returned[k] <= size`;
 *    `trend` computes `(current - previous) / previous` (or `null` if `previous === 0`);
 *    `prune` removes strictly older events.
 * 2. `charts metrics and audiences`: `to` is clamped to today; `days` covers `[from, to]`
 *    inclusively; summary totals equal sums across days and point-in-time metrics equal the
 *    last day; `promotional` events are ignored; one-time purchases contribute only to
 *    `newRevenue` (and `conversions` if attributed); `approximate` tracks App Store revenue;
 *    FX `mrrTotal` respects `minorDigits` and returns `null` when a rate is missing; saved
 *    audiences persist and merge under query overrides.
 * 3. `chartsCsv formatting`: output ends with `\n`, has `1 + days.length` lines, every row
 *    has exact column count matching the header, money columns format with `minorDigits(cur)`
 *    decimals, and `mrr_total_<base>` is present iff `base !== null` (empty when `mrrTotal` is null).
 *
 * Authority: `packages/db/src/analytics.ts` and `packages/db/src/charts.ts` JSDoc.
 *
 * Limits: DB-backed properties run sequentially against in-process PGlite with virtual clocks.
 */

import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { createAnalyticsStore, type StoredEventInput } from "../packages/db/src/analytics.ts"
import {
  type ChartDay,
  type ChartResult,
  chartsCsv,
  createCharts,
} from "../packages/db/src/charts.ts"
import * as pgc from "../packages/db/src/columns/pg.ts"
import { minorDigits } from "../packages/db/src/money.ts"
import type { OfferingProduct } from "../packages/db/src/offerings.ts"
import { createPgliteHarness } from "../packages/db/test/pglite-harness.ts"

const ACTOR = { type: "user" as const, id: "oracle-charts-admin" }
const DAY = 86_400_000
const HOUR = 3_600_000

// ---------------------------------------------------------------------------
// Shared PGlite harnesses
// ---------------------------------------------------------------------------

const pgAnalyticsTable = pgc.analyticsEvents("oracle_an_events")
const analyticsHarness = createPgliteHarness([pgAnalyticsTable])

const pgChartsMon = pgc.monetisationTables("oracle_ch_")
const pgChartsAudit = pgc.auditLog("oracle_ch_audit")
const chartsHarness = createPgliteHarness(
  [pgChartsMon.customerEvents, pgChartsMon.chartAudiences, pgChartsMon.offerings],
  { audit: pgChartsAudit },
)

// ---------------------------------------------------------------------------
// Property 1: createAnalyticsStore
// ---------------------------------------------------------------------------

type AnalyticsEventSpec = {
  personIdx: number
  consented: boolean
  isIdentified: boolean
  name: "view" | "signup" | "buy"
  plan: "free" | "pro"
  dayOffset: number // -10..0 relative to NOW
  hourOffset: number // 0..23
  sessionIdx: number
}

type AnalyticsHistory = {
  events: AnalyticsEventSpec[]
  linkAnon0: boolean
  linkAnon0Consented: boolean
  utcOffsetMinutes: number
  withinHours: number
  retentionDays: number
}

type AnalyticsObs = {
  totalCount: number
  proCount: number
  uniquePersons: number
  uniqueSessions: number
  seriesSumMatchesCount: boolean
  breakdownSortedAndSumMatches: boolean
  funnelMonotone: boolean
  funnelCounts: number[]
  retentionValid: boolean
  trendCurrent: number
  trendPrevious: number
  trendChangeMatches: boolean
  pruneCount: number
  remainingAfterPrune: number
}

const AN_NOW_MS = Date.UTC(2026, 8, 15, 0, 0, 0)

function sameTimestampFunnelRegression(): AnalyticsHistory {
  const view: AnalyticsEventSpec = {
    personIdx: 0,
    consented: false,
    isIdentified: false,
    name: "view",
    plan: "free",
    dayOffset: 0,
    hourOffset: 0,
    sessionIdx: 0,
  }
  const tied = { ...view, personIdx: 1, dayOffset: -5, hourOffset: 9 }
  const earlier = { ...view, dayOffset: -5 }
  // Keep the full seven-row history. Other rows affect how SQL sorts ties.
  return {
    events: [view, { ...tied, name: "signup" }, tied, earlier, earlier, view, view],
    linkAnon0: false,
    linkAnon0Consented: false,
    utcOffsetMinutes: -300,
    withinHours: 2,
    retentionDays: 3,
  }
}

function modelAnalytics(h: AnalyticsHistory): AnalyticsObs {
  type Row = {
    name: string
    ts: number
    anonymousId: string | null
    sessionId: string | null
    userId: string | null
    plan: "free" | "pro"
  }
  const rows: Row[] = []
  const consent = new Map<string, boolean>()
  for (const e of h.events) {
    const uid = `u${e.personIdx}`
    if (!consent.has(uid)) consent.set(uid, e.consented)
  }
  if (!consent.has("u0")) consent.set("u0", h.linkAnon0Consented)

  for (const e of h.events) {
    const uid = `u${e.personIdx}`
    const anon = `a${e.personIdx}`
    const ts = AN_NOW_MS + e.dayOffset * DAY + e.hourOffset * HOUR
    const allow = e.isIdentified && consent.get(uid) === true
    rows.push({
      name: e.name,
      ts,
      anonymousId: anon,
      sessionId: `s${e.sessionIdx}`,
      userId: allow ? uid : null,
      plan: e.plan,
    })
  }

  if (h.linkAnon0 && consent.get("u0") === true) {
    rows.push({
      name: "$identify",
      ts: AN_NOW_MS - 1_000,
      anonymousId: "a0",
      sessionId: null,
      userId: "u0",
      plan: "free",
    })
    for (const r of rows) {
      if (r.anonymousId === "a0" && r.userId === null) {
        r.userId = "u0"
      }
    }
  }

  const from = AN_NOW_MS - 10 * DAY
  const to = AN_NOW_MS + DAY
  const inRange = rows.filter((r) => r.ts >= from && r.ts < to)
  const personOf = (r: Row) => r.userId ?? r.anonymousId ?? ""

  const totalCount = inRange.length
  const proCount = inRange.filter((r) => r.plan === "pro" && r.name !== "$identify").length
  const uniquePersons = new Set(inRange.map(personOf).filter(Boolean)).size
  const uniqueSessions = new Set(inRange.map((r) => r.sessionId).filter(Boolean)).size

  // Stable sort preserves batch order on ties, matching the store’s monotonic event IDs.
  const withinMs = h.withinHours * HOUR
  const sorted = [...inRange]
    .filter((r) => r.name === "view" || r.name === "signup" || r.name === "buy")
    .sort((a, b) => a.ts - b.ts)
  const steps = ["view", "signup", "buy"]
  const reached = new Map<string, { stage: number; start: number }>()
  for (const r of sorted) {
    const p = personOf(r)
    if (!p) continue
    const s = reached.get(p) ?? { stage: 0, start: r.ts }
    if (
      s.stage < steps.length &&
      r.name === steps[s.stage] &&
      (s.stage === 0 || r.ts - s.start <= withinMs)
    ) {
      if (s.stage === 0) s.start = r.ts
      s.stage++
    }
    reached.set(p, s)
  }
  const funnelCounts = steps.map((_, i) => [...reached.values()].filter((s) => s.stage > i).length)

  // Trend: period 3 days ending at AN_NOW_MS + DAY
  const trendEnd = AN_NOW_MS + DAY
  const periodMs = 3 * DAY
  const trendCurrent = rows.filter(
    (r) => r.name === "view" && r.ts >= trendEnd - periodMs && r.ts < trendEnd,
  ).length
  const trendPrevious = rows.filter(
    (r) => r.name === "view" && r.ts >= trendEnd - 2 * periodMs && r.ts < trendEnd - periodMs,
  ).length

  // Prune: strictly < AN_NOW_MS - retentionDays * DAY
  const cutoff = AN_NOW_MS - h.retentionDays * DAY
  const pruneCount = rows.filter((r) => r.ts < cutoff).length
  const remainingAfterPrune = rows.length - pruneCount

  return {
    totalCount,
    proCount,
    uniquePersons,
    uniqueSessions,
    seriesSumMatchesCount: true,
    breakdownSortedAndSumMatches: true,
    funnelMonotone: funnelCounts[0] >= funnelCounts[1] && funnelCounts[1] >= funnelCounts[2],
    funnelCounts,
    retentionValid: true,
    trendCurrent,
    trendPrevious,
    trendChangeMatches: true,
    pruneCount,
    remainingAfterPrune,
  }
}

const analyticsEventArb: fc.Arbitrary<AnalyticsEventSpec> = fc.record({
  personIdx: fc.integer({ min: 0, max: 3 }),
  consented: fc.boolean(),
  isIdentified: fc.boolean(),
  name: fc.constantFrom("view" as const, "signup" as const, "buy" as const),
  plan: fc.constantFrom("free" as const, "pro" as const),
  dayOffset: fc.integer({ min: -9, max: 0 }),
  hourOffset: fc.integer({ min: 0, max: 23 }),
  sessionIdx: fc.integer({ min: 0, max: 3 }),
})

oracleProperty({
  id: "db-analytics-charts/analytics store invariants",
  owns: ["packages/db/src/analytics.ts#createAnalyticsStore"],
  law: {
    statement:
      "createAnalyticsStore enforces privacy consent on userId and $identify, preserves count/uniques/series/breakdown/funnel/retention/trend accuracy, and prunes strictly older events.",
    authority: "packages/db/src/analytics.ts JSDoc for createAnalyticsStore.",
    limits: "Runs sequentially in PGlite with up to 14 events per history.",
  },
  histories: {
    arbitrary: fc.record({
      events: fc.array(analyticsEventArb, { minLength: 1, maxLength: 14 }),
      linkAnon0: fc.boolean(),
      linkAnon0Consented: fc.boolean(),
      utcOffsetMinutes: fc.constantFrom(-300, 0, 330),
      withinHours: fc.constantFrom(2, 48, 240),
      retentionDays: fc.constantFrom(3, 7, 15),
    }),
    states: [
      "privacy-consented",
      "privacy-denied",
      "identify-moved",
      "series-offset",
      "funnel-within-window",
      "funnel-expired-window",
      "retention-returned",
      "trend-with-prev",
      "trend-no-prev",
      "pruned-old",
    ],
    measured: [],
    runs: 45,
    fixedSeeds: [20261223],
    fixed: [
      {
        name: "signup before a same-timestamp view does not advance the funnel (seed 1591938162)",
        history: sameTimestampFunnelRegression(),
      },
    ],
    constructed: [
      {
        name: "consented identify, funnel within window, retention, trend with prev, prune",
        enters: [
          "privacy-consented",
          "identify-moved",
          "series-offset",
          "funnel-within-window",
          "retention-returned",
          "trend-with-prev",
          "pruned-old",
        ],
        build: (): AnalyticsHistory => ({
          events: [
            {
              personIdx: 0,
              consented: true,
              isIdentified: false,
              name: "view",
              plan: "pro",
              dayOffset: -8,
              hourOffset: 1,
              sessionIdx: 0,
            },
            {
              personIdx: 0,
              consented: true,
              isIdentified: true,
              name: "view",
              plan: "pro",
              dayOffset: -4,
              hourOffset: 2,
              sessionIdx: 1,
            },
            {
              personIdx: 0,
              consented: true,
              isIdentified: true,
              name: "signup",
              plan: "pro",
              dayOffset: -4,
              hourOffset: 3,
              sessionIdx: 1,
            },
            {
              personIdx: 0,
              consented: true,
              isIdentified: true,
              name: "buy",
              plan: "pro",
              dayOffset: -1,
              hourOffset: 4,
              sessionIdx: 2,
            },
            {
              personIdx: 1,
              consented: true,
              isIdentified: true,
              name: "view",
              plan: "free",
              dayOffset: -1,
              hourOffset: 5,
              sessionIdx: 3,
            },
          ],
          linkAnon0: true,
          linkAnon0Consented: true,
          utcOffsetMinutes: 330,
          withinHours: 240,
          retentionDays: 7,
        }),
      },
      {
        name: "denied privacy, funnel expired window, trend no prev",
        enters: ["privacy-denied", "funnel-expired-window", "trend-no-prev"],
        build: (): AnalyticsHistory => ({
          events: [
            {
              personIdx: 0,
              consented: false,
              isIdentified: true,
              name: "view",
              plan: "free",
              dayOffset: -2,
              hourOffset: 0,
              sessionIdx: 0,
            },
            {
              personIdx: 0,
              consented: false,
              isIdentified: true,
              name: "signup",
              plan: "free",
              dayOffset: 0,
              hourOffset: 12,
              sessionIdx: 1,
            },
          ],
          linkAnon0: true,
          linkAnon0Consented: false,
          utcOffsetMinutes: 0,
          withinHours: 2,
          retentionDays: 15,
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => modelAnalytics(h),
  reached: (h) => {
    const out = new Set<string>()
    const m = modelAnalytics(h)
    if (h.events.some((e) => e.isIdentified && e.consented)) out.add("privacy-consented")
    if (h.events.some((e) => e.isIdentified && !e.consented)) out.add("privacy-denied")
    if (h.linkAnon0 && h.linkAnon0Consented) out.add("identify-moved")
    if (h.utcOffsetMinutes !== 0) out.add("series-offset")
    if (m.funnelCounts[2] > 0) out.add("funnel-within-window")
    if (m.funnelCounts[0] > m.funnelCounts[1] && h.withinHours <= 2)
      out.add("funnel-expired-window")
    if (h.events.some((e) => e.name === "view") && h.events.some((e) => e.name === "buy"))
      out.add("retention-returned")
    if (m.trendPrevious > 0) out.add("trend-with-prev")
    else out.add("trend-no-prev")
    if (m.pruneCount > 0) out.add("pruned-old")
    return [...out]
  },
  driver: async (h, observe) => {
    const { db } = await analyticsHarness.reset()
    const consent = new Map<string, boolean>()
    for (const e of h.events) {
      const uid = `u${e.personIdx}`
      if (!consent.has(uid)) consent.set(uid, e.consented)
    }
    if (!consent.has("u0")) consent.set("u0", h.linkAnon0Consented)

    const store = createAnalyticsStore(db, {
      table: pgAnalyticsTable,
      retentionDays: h.retentionDays,
      privacy: {
        async has(subject) {
          return consent.get(subject) === true
        },
      },
      now: () => new Date(AN_NOW_MS),
    })

    const batch: StoredEventInput[] = h.events.map((e) => ({
      name: e.name,
      ts: AN_NOW_MS + e.dayOffset * DAY + e.hourOffset * HOUR,
      anonymousId: `a${e.personIdx}`,
      sessionId: `s${e.sessionIdx}`,
      ...(e.isIdentified ? { userId: `u${e.personIdx}` } : {}),
      props: { plan: e.plan },
    }))
    await store.write(batch)

    if (h.linkAnon0) {
      await store.write([
        {
          name: "$identify",
          ts: AN_NOW_MS - 1_000,
          anonymousId: "a0",
          userId: "u0",
        },
      ])
    }

    const from = AN_NOW_MS - 10 * DAY
    const to = AN_NOW_MS + DAY
    const totalCount = await store.count({ from, to })
    const proCount = await store.count({ from, to, where: { plan: "pro" } })
    const uniquePersons = await store.uniques({ from, to, by: "person" })
    const uniqueSessions = await store.uniques({ from, to, by: "session" })

    const ser = await store.series({
      from,
      to,
      bucket: "day",
      utcOffsetMinutes: h.utcOffsetMinutes,
    })
    const seriesSum = ser.reduce((acc, b) => acc + b.value, 0)
    const seriesSumMatchesCount = seriesSum === totalCount

    const br = await store.breakdown({ from, to, property: "plan", limit: 10 })
    const breakdownSorted = br.every((row, i) => i === 0 || (br[i - 1]?.count ?? 0) >= row.count)
    const breakdownSum = br.reduce((acc, row) => acc + row.count, 0)
    const breakdownSortedAndSumMatches = breakdownSorted && breakdownSum === totalCount

    const fn = await store.funnel({
      from,
      to,
      steps: ["view", "signup", "buy"],
      withinMs: h.withinHours * HOUR,
    })
    const funnelCounts = fn.map((s) => s.count)
    const funnelMonotone =
      funnelCounts[0] >= funnelCounts[1] &&
      funnelCounts[1] >= funnelCounts[2] &&
      fn.every((s) =>
        funnelCounts[0] === 0 ? s.rate === 0 : Math.abs(s.rate - s.count / funnelCounts[0]) < 1e-9,
      )

    const ret = await store.retention({
      from,
      to,
      startEvent: "view",
      bucket: "day",
      periods: 5,
    })
    const retentionValid = ret.every(
      (c, i) =>
        (i === 0 || (ret[i - 1]?.cohort ?? 0) < c.cohort) &&
        c.size >= 1 &&
        c.returned.length === 5 &&
        c.returned.every((r) => r >= 0 && r <= c.size),
    )

    const tr = await store.trend({
      event: "view",
      period: 3 * DAY,
      to: AN_NOW_MS + DAY,
    })
    const expectedChange = tr.previous === 0 ? null : (tr.current - tr.previous) / tr.previous
    const trendChangeMatches =
      expectedChange === null
        ? tr.change === null
        : tr.change !== null && Math.abs(tr.change - expectedChange) < 1e-9

    const evs = await store.events({ from, to })
    const evSum = evs.reduce((acc, e) => acc + e.count, 0)
    if (evSum !== totalCount) {
      throw new Error(`events() sum ${evSum} !== totalCount ${totalCount}`)
    }

    const pruneCount = await store.prune()
    const remainingAfterPrune = await store.count({ from: 0, to: AN_NOW_MS + 2 * DAY })

    observe("analytics-obs", {
      totalCount,
      proCount,
      uniquePersons,
      uniqueSessions,
      seriesSumMatchesCount,
      breakdownSortedAndSumMatches,
      funnelMonotone,
      funnelCounts,
      retentionValid,
      trendCurrent: tr.current,
      trendPrevious: tr.previous,
      trendChangeMatches,
      pruneCount,
      remainingAfterPrune,
    })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "analytics-obs")?.value as
      | AnalyticsObs
      | undefined
    if (!actual)
      return violation("analytics-obs", "missing observation", "analytics store invariants")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation(
        "analytics-obs",
        "analytics store diverged from reference model",
        "analytics store invariants",
        { actual, expected },
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "breaks series sum === count",
      law: "analytics store invariants",
      history: {
        constructed: "consented identify, funnel within window, retention, trend with prev, prune",
      },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "analytics-obs"
            ? { ...o, value: { ...(o.value as AnalyticsObs), seriesSumMatchesCount: false } }
            : o,
        ),
    },
  ],
})

// ---------------------------------------------------------------------------
// Property 2: createCharts metrics replay, attribution, FX, audiences
// ---------------------------------------------------------------------------

type ChartsScenario = {
  subGateway: "stripe" | "appstore" | "googleplay"
  subCurrency: "USD" | "INR" | "JPY"
  hasImpression: boolean
  impressionLagDays: number
  hasTrial: boolean
  trialConverts: boolean
  hasRenewal: boolean
  hasRefund: boolean
  hasOneTime: boolean
  hasPromotional: boolean
  includeJpyRate: boolean
  queryToAfterToday: boolean
  filterStore: "none" | "web" | "appstore"
}

type ChartsObs = {
  daysLenMatches: boolean
  summaryMatchesDays: boolean
  approximateMatches: boolean
  mrrTotalMatches: boolean
  trialsStartedMatches: boolean
  trialConversionsMatches: boolean
  refundCountMatches: boolean
  conversionsMatches: boolean
  promotionalIgnored: boolean
  audienceCrudWorks: boolean
}

const CH_FROM = "2026-06-01"
const CH_TODAY_STR = "2026-07-15"
const CH_TODAY_MS = Date.UTC(2026, 6, 15, 12, 0, 0)
const CH_PRODUCTS: readonly OfferingProduct[] = [
  {
    id: "pro_m",
    store: "web",
    plan: "pro",
    interval: "month",
    price: { amount: 1000, currency: "USD" },
    offers: [{ type: "free_trial", days: 7 }],
  },
  {
    id: "pro_m",
    store: "appstore",
    plan: "pro",
    interval: "month",
    price: { amount: 1000, currency: "USD" },
    offers: [{ type: "free_trial", days: 7 }],
  },
  {
    id: "pro_m",
    store: "googleplay",
    plan: "pro",
    interval: "month",
    price: { amount: 1000, currency: "USD" },
    offers: [{ type: "free_trial", days: 7 }],
  },
  {
    id: "addon",
    store: "web",
    plan: "addon",
    interval: "once",
    price: { amount: 500, currency: "USD" },
  },
]

oracleProperty({
  id: "db-analytics-charts/charts metrics and audiences",
  owns: ["packages/db/src/charts.ts#createCharts"],
  law: {
    statement:
      "createCharts clamps `to` to today, aggregates summary from daily rows, ignores promotional events, treats one-time purchases as newRevenue only, tracks App Store approximate revenue, computes FX mrrTotal respecting minorDigits, and supports saved audience CRUD and filter merging.",
    authority: "packages/db/src/charts.ts JSDoc for createCharts.",
    limits: "Tests single-subscription + one-time + promotional scenarios sequentially in PGlite.",
  },
  histories: {
    arbitrary: fc.record({
      subGateway: fc.constantFrom("stripe" as const, "appstore" as const, "googleplay" as const),
      subCurrency: fc.constantFrom("USD" as const, "INR" as const, "JPY" as const),
      hasImpression: fc.boolean(),
      impressionLagDays: fc.constantFrom(2, 10),
      hasTrial: fc.boolean(),
      trialConverts: fc.boolean(),
      hasRenewal: fc.boolean(),
      hasRefund: fc.boolean(),
      hasOneTime: fc.boolean(),
      hasPromotional: fc.boolean(),
      includeJpyRate: fc.boolean(),
      queryToAfterToday: fc.boolean(),
      filterStore: fc.constantFrom("none" as const, "web" as const, "appstore" as const),
    }),
    states: [
      "trial-converted",
      "trial-unconverted",
      "sub-renewed",
      "sub-refunded-churn",
      "one-time-purchase",
      "paywall-attributed",
      "appstore-approximate",
      "fx-converted",
      "fx-missing-rate",
      "audience-saved-applied",
    ],
    measured: [],
    runs: 40,
    fixedSeeds: [20261224],
    constructed: [
      {
        name: "appstore trial converts, renews, attributed, FX converted",
        enters: [
          "trial-converted",
          "sub-renewed",
          "paywall-attributed",
          "appstore-approximate",
          "fx-converted",
          "audience-saved-applied",
        ],
        build: (): ChartsScenario => ({
          subGateway: "appstore",
          subCurrency: "USD",
          hasImpression: true,
          impressionLagDays: 2,
          hasTrial: true,
          trialConverts: true,
          hasRenewal: true,
          hasRefund: false,
          hasOneTime: false,
          hasPromotional: true,
          includeJpyRate: true,
          queryToAfterToday: true,
          filterStore: "none",
        }),
      },
      {
        name: "stripe trial unconverted, one-time purchase, audience",
        enters: [
          "trial-unconverted",
          "one-time-purchase",
          "fx-converted",
          "audience-saved-applied",
        ],
        build: (): ChartsScenario => ({
          subGateway: "stripe",
          subCurrency: "INR",
          hasImpression: false,
          impressionLagDays: 10,
          hasTrial: true,
          trialConverts: false,
          hasRenewal: false,
          hasRefund: false,
          hasOneTime: true,
          hasPromotional: false,
          includeJpyRate: true,
          queryToAfterToday: false,
          filterStore: "web",
        }),
      },
      {
        name: "jpy purchase refunded with missing FX rate",
        enters: ["sub-refunded-churn", "fx-missing-rate", "audience-saved-applied"],
        build: (): ChartsScenario => ({
          subGateway: "stripe",
          subCurrency: "JPY",
          hasImpression: false,
          impressionLagDays: 10,
          hasTrial: false,
          trialConverts: false,
          hasRenewal: false,
          hasRefund: true,
          hasOneTime: false,
          hasPromotional: false,
          includeJpyRate: false,
          queryToAfterToday: false,
          filterStore: "none",
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: (): ChartsObs => ({
    daysLenMatches: true,
    summaryMatchesDays: true,
    approximateMatches: true,
    mrrTotalMatches: true,
    trialsStartedMatches: true,
    trialConversionsMatches: true,
    refundCountMatches: true,
    conversionsMatches: true,
    promotionalIgnored: true,
    audienceCrudWorks: true,
  }),
  reached: (h) => {
    const out: string[] = ["audience-saved-applied"]
    if (h.hasTrial && h.trialConverts) out.push("trial-converted")
    if (h.hasTrial && !h.trialConverts) out.push("trial-unconverted")
    if ((!h.hasTrial || h.trialConverts) && h.hasRenewal) out.push("sub-renewed")
    if ((!h.hasTrial || h.trialConverts) && h.hasRefund) out.push("sub-refunded-churn")
    if (h.hasOneTime) out.push("one-time-purchase")
    if (h.hasImpression && h.impressionLagDays <= 7) out.push("paywall-attributed")
    if (h.subGateway === "appstore" && (!h.hasTrial || h.trialConverts))
      out.push("appstore-approximate")
    if (h.subCurrency === "JPY" && !h.includeJpyRate && (!h.hasTrial || h.trialConverts))
      out.push("fx-missing-rate")
    else out.push("fx-converted")
    return out
  },
  driver: async (h, observe) => {
    const { db } = await chartsHarness.reset()
    const E = pgChartsMon.customerEvents
    const rowsToInsert: Array<Record<string, unknown>> = []
    let eid = 0
    const pushEvt = (fields: Record<string, unknown>) => {
      eid++
      rowsToInsert.push({
        id: `ce_${eid}`,
        subject: "user_1",
        country: "US",
        approximate: false,
        ...fields,
      })
    }

    const startDay = Date.UTC(2026, 5, 10, 6, 0, 0) // 2026-06-10
    if (h.hasImpression) {
      pushEvt({
        kind: "impression",
        gateway: "paywall",
        eventType: "paywall.impression",
        offering: "spring_pw",
        occurredAt: new Date(startDay - h.impressionLagDays * DAY),
      })
    }

    const amount = h.subCurrency === "JPY" ? 1500 : 1000
    const subPurchased = !h.hasTrial || h.trialConverts
    if (h.hasTrial) {
      pushEvt({
        kind: "trial",
        gateway: h.subGateway,
        eventType: "sub.trial",
        subscriptionId: "sub_1",
        productId: "pro_m",
        occurredAt: new Date(startDay),
      })
    }
    if (subPurchased) {
      const purchaseDay = h.hasTrial ? startDay + 5 * DAY : startDay
      pushEvt({
        kind: "purchase",
        gateway: h.subGateway,
        eventType: "sub.purchase",
        subscriptionId: "sub_1",
        productId: "pro_m",
        amount,
        currency: h.subCurrency,
        occurredAt: new Date(purchaseDay),
      })
      if (h.hasRenewal) {
        pushEvt({
          kind: "renewal",
          gateway: h.subGateway,
          eventType: "sub.renewal",
          subscriptionId: "sub_1",
          productId: "pro_m",
          amount,
          currency: h.subCurrency,
          occurredAt: new Date(purchaseDay + 30 * DAY),
        })
      }
      if (h.hasRefund) {
        pushEvt({
          kind: "refund",
          gateway: h.subGateway,
          eventType: "sub.refund",
          subscriptionId: "sub_1",
          productId: "pro_m",
          amount,
          currency: h.subCurrency,
          occurredAt: new Date(purchaseDay + 10 * DAY),
        })
      }
    }
    if (h.hasOneTime) {
      pushEvt({
        subject: "user_2",
        kind: "purchase",
        gateway: "stripe",
        eventType: "one_time",
        subscriptionId: null,
        productId: "addon",
        amount: 500,
        currency: "USD",
        occurredAt: new Date(startDay + 2 * DAY),
      })
    }
    if (h.hasPromotional) {
      pushEvt({
        subject: "user_promo",
        kind: "purchase",
        gateway: "promotional",
        eventType: "promo.grant",
        subscriptionId: "sub_promo",
        productId: "pro_m",
        amount: 9999,
        currency: "USD",
        occurredAt: new Date(startDay),
      })
    }

    if (rowsToInsert.length > 0) {
      // biome-ignore lint/suspicious/noExplicitAny: Drizzle insert on dynamic harness table
      await (db.orm as any).insert(E).values(rowsToInsert)
    }

    const rates: Record<string, number> = { INR: 0.012 }
    if (h.includeJpyRate) rates.JPY = 0.007

    const charts = createCharts(db, {
      tables: {
        customerEvents: pgChartsMon.customerEvents,
        chartAudiences: pgChartsMon.chartAudiences,
        offerings: pgChartsMon.offerings,
      },
      products: CH_PRODUCTS,
      fx: { base: "USD", rates },
      now: () => new Date(CH_TODAY_MS),
    })

    // Audience CRUD check
    const saved = await charts.saveAudience("US Users", { country: "us" }, { actor: ACTOR })
    const list1 = await charts.audiences()
    const res = await charts.metrics({
      from: CH_FROM,
      to: h.queryToAfterToday ? "2026-08-01" : CH_TODAY_STR,
      audience: saved.id,
      ...(h.filterStore !== "none" ? { store: h.filterStore } : {}),
    })
    const removed = await charts.removeAudience(saved.id, { actor: ACTOR })
    const list2 = await charts.audiences()
    const audienceCrudWorks =
      saved.filter.country === "US" && list1.length === 1 && removed === true && list2.length === 0

    // Expected days: 2026-06-01 .. 2026-07-15 inclusive = 45 days
    const daysLenMatches = res.from === CH_FROM && res.to === CH_TODAY_STR && res.days.length === 45
    const lastDay = res.days[res.days.length - 1]
    const sumNum = (k: keyof ChartDay) => res.days.reduce((a, d) => a + (d[k] as number), 0)
    const summaryMatchesDays =
      lastDay !== undefined &&
      JSON.stringify(res.summary.mrr) === JSON.stringify(lastDay.mrr) &&
      res.summary.mrrTotal === lastDay.mrrTotal &&
      res.summary.activeSubscribers === lastDay.activeSubscribers &&
      res.summary.activeTrials === lastDay.activeTrials &&
      res.summary.newSubscriptions === sumNum("newSubscriptions") &&
      res.summary.trialsStarted === sumNum("trialsStarted") &&
      res.summary.churned === sumNum("churned") &&
      res.summary.refundCount === sumNum("refundCount") &&
      res.summary.impressions === sumNum("impressions") &&
      res.summary.conversions === sumNum("conversions")

    const storeMatchesSub =
      h.filterStore === "none" ||
      (h.filterStore === "web" && h.subGateway === "stripe") ||
      (h.filterStore === "appstore" && h.subGateway === "appstore")

    const expectedApprox = storeMatchesSub && h.subGateway === "appstore" && subPurchased
    const approximateMatches = res.approximate === expectedApprox

    const expectedTrials = storeMatchesSub && h.hasTrial ? 1 : 0
    const trialsStartedMatches = res.summary.trialsStarted === expectedTrials
    const expectedTrialConv = storeMatchesSub && h.hasTrial && h.trialConverts ? 1 : 0
    const trialConversionsMatches = sumNum("trialConversions") === expectedTrialConv
    const expectedRefunds = storeMatchesSub && subPurchased && h.hasRefund ? 1 : 0
    const refundCountMatches = res.summary.refundCount === expectedRefunds
    const expectedConv = storeMatchesSub && h.hasImpression && h.impressionLagDays <= 7 ? 1 : 0
    const conversionsMatches = res.summary.conversions === expectedConv

    // Promotional gateway must never appear in activeSubscribers or newRevenue (9999)
    const promotionalIgnored = (res.summary.newRevenue.USD ?? 0) < 9999

    // Check FX mrrTotal on last day
    let mrrTotalMatches = true
    if (lastDay) {
      const mrrEntries = Object.entries(lastDay.mrr).filter(([, v]) => v !== 0)
      let expectedTotal: number | null = 0
      for (const [cur, v] of mrrEntries) {
        const rate = cur === "USD" ? 1 : rates[cur]
        if (rate === undefined) {
          expectedTotal = null
          break
        }
        expectedTotal = (expectedTotal ?? 0) + (v / 10 ** minorDigits(cur)) * rate * 100
      }
      if (expectedTotal !== null) expectedTotal = Math.round(expectedTotal)
      mrrTotalMatches = lastDay.mrrTotal === expectedTotal
    }

    observe("charts-obs", {
      daysLenMatches,
      summaryMatchesDays,
      approximateMatches,
      mrrTotalMatches,
      trialsStartedMatches,
      trialConversionsMatches,
      refundCountMatches,
      conversionsMatches,
      promotionalIgnored,
      audienceCrudWorks,
    })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "charts-obs")?.value as ChartsObs | undefined
    if (!actual)
      return violation("charts-obs", "missing observation", "charts metrics and audiences")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation(
        "charts-obs",
        "charts metrics diverged from invariants",
        "charts metrics and audiences",
        { actual, expected },
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "breaks summary === sum(days)",
      law: "charts metrics and audiences",
      history: { constructed: "appstore trial converts, renews, attributed, FX converted" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "charts-obs"
            ? { ...o, value: { ...(o.value as ChartsObs), summaryMatchesDays: false } }
            : o,
        ),
    },
  ],
})

// ---------------------------------------------------------------------------
// Property 3: chartsCsv (pure)
// ---------------------------------------------------------------------------

type CsvHistory = {
  currencies: Array<"USD" | "JPY" | "KWD">
  base: "USD" | "JPY" | null
  dayCount: number
  mrrAmount: number
  mrrTotalNull: boolean
}

type CsvObs = {
  endsWithNewline: boolean
  lineCountMatches: boolean
  headerMatches: boolean
  allRowsColumnCountMatch: boolean
  moneyDigitsCorrect: boolean
  mrrTotalCellCorrect: boolean
}

oracleProperty({
  id: "db-analytics-charts/chartsCsv formatting",
  owns: ["packages/db/src/charts.ts#chartsCsv"],
  law: {
    statement:
      "chartsCsv produces a header + one row per day ending in '\\n', with uniform column counts, minorDigits-exact currency formatting, and an optional mrr_total_<base> column (blank when mrrTotal is null).",
    authority: "packages/db/src/charts.ts JSDoc for chartsCsv.",
    limits: "Tests USD (2dp), JPY (0dp), KWD (3dp) and 1..5 day windows.",
  },
  histories: {
    arbitrary: fc.record({
      currencies: fc.array(fc.constantFrom("USD" as const, "JPY" as const, "KWD" as const), {
        minLength: 0,
        maxLength: 3,
      }),
      base: fc.constantFrom("USD" as const, "JPY" as const, null),
      dayCount: fc.integer({ min: 1, max: 5 }),
      mrrAmount: fc.integer({ min: 0, max: 50_000 }),
      mrrTotalNull: fc.boolean(),
    }),
    states: [
      "no-currencies-no-base",
      "multi-currency-with-base",
      "zero-decimal-jpy",
      "null-mrr-total",
    ],
    measured: [],
    runs: 200,
    fixedSeeds: [20261225],
    constructed: [
      {
        name: "no currencies no base",
        enters: ["no-currencies-no-base"],
        build: (): CsvHistory => ({
          currencies: [],
          base: null,
          dayCount: 2,
          mrrAmount: 0,
          mrrTotalNull: true,
        }),
      },
      {
        name: "multi currency with base",
        enters: ["multi-currency-with-base", "zero-decimal-jpy"],
        build: (): CsvHistory => ({
          currencies: ["JPY", "KWD", "USD"],
          base: "USD",
          dayCount: 3,
          mrrAmount: 12345,
          mrrTotalNull: false,
        }),
      },
      {
        name: "jpy with null mrrTotal",
        enters: ["zero-decimal-jpy", "null-mrr-total"],
        build: (): CsvHistory => ({
          currencies: ["JPY"],
          base: "JPY",
          dayCount: 1,
          mrrAmount: 500,
          mrrTotalNull: true,
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: (): CsvObs => ({
    endsWithNewline: true,
    lineCountMatches: true,
    headerMatches: true,
    allRowsColumnCountMatch: true,
    moneyDigitsCorrect: true,
    mrrTotalCellCorrect: true,
  }),
  reached: (h) => {
    const out: string[] = []
    if (h.currencies.length === 0 && h.base === null) out.push("no-currencies-no-base")
    if (h.currencies.length >= 2 && h.base !== null) out.push("multi-currency-with-base")
    if (h.currencies.includes("JPY") || h.base === "JPY") out.push("zero-decimal-jpy")
    if (h.base !== null && h.mrrTotalNull) out.push("null-mrr-total")
    return out
  },
  driver: (h, observe) => {
    const currencies = [...new Set(h.currencies)].sort()
    const days: ChartDay[] = Array.from({ length: h.dayCount }, (_, i) => {
      const mrr = Object.fromEntries(currencies.map((c) => [c, h.mrrAmount]))
      return {
        day: `2026-06-0${i + 1}`,
        activeSubscribers: i + 1,
        activeTrials: 0,
        mrr,
        mrrTotal: h.base === null || h.mrrTotalNull ? null : h.mrrAmount,
        newRevenue: {},
        renewalRevenue: {},
        refunds: {},
        refundCount: 0,
        newSubscriptions: 1,
        trialsStarted: 0,
        trialConversions: 0,
        churned: 0,
        impressions: 0,
        conversions: 0,
      }
    })
    const result: ChartResult = {
      from: days[0]?.day ?? "2026-06-01",
      to: days[days.length - 1]?.day ?? "2026-06-01",
      filter: {},
      currencies,
      base: h.base,
      approximate: false,
      days,
      summary: {
        mrr: days[days.length - 1]?.mrr ?? {},
        mrrTotal: days[days.length - 1]?.mrrTotal ?? null,
        activeSubscribers: h.dayCount,
        activeTrials: 0,
        newRevenue: {},
        renewalRevenue: {},
        refunds: {},
        refundCount: 0,
        newSubscriptions: h.dayCount,
        trialsStarted: 0,
        trialConversion: null,
        churned: 0,
        churnRate: null,
        impressions: 0,
        conversions: 0,
        paywallConversion: null,
      },
    }

    const csv = chartsCsv(result)
    const endsWithNewline = csv.endsWith("\n")
    const lines = csv.slice(0, -1).split("\n")
    const lineCountMatches = lines.length === 1 + h.dayCount
    const headerCols = (lines[0] ?? "").split(",")
    const expectedColCount = 1 + 9 + 4 * currencies.length + (h.base ? 1 : 0)
    const headerMatches =
      headerCols.length === expectedColCount &&
      headerCols[0] === "day" &&
      (h.base === null || headerCols[headerCols.length - 1] === `mrr_total_${h.base}`)

    const dataRows = lines.slice(1).map((l) => l.split(","))
    const allRowsColumnCountMatch = dataRows.every((r) => r.length === expectedColCount)

    // Verify first money block (mrr_<cur>) formatting matches minorDigits
    const moneyDigitsCorrect = dataRows.every((r) =>
      currencies.every((c, idx) => {
        const cell = r[10 + idx]
        const d = minorDigits(c)
        const expected = (h.mrrAmount / 10 ** d).toFixed(d)
        return cell === expected
      }),
    )

    const mrrTotalCellCorrect =
      h.base === null
        ? true
        : dataRows.every((r) => {
            const last = r[r.length - 1]
            if (h.mrrTotalNull) return last === ""
            const d = minorDigits(h.base as string)
            return last === (h.mrrAmount / 10 ** d).toFixed(d)
          })

    observe("csv-obs", {
      endsWithNewline,
      lineCountMatches,
      headerMatches,
      allRowsColumnCountMatch,
      moneyDigitsCorrect,
      mrrTotalCellCorrect,
    })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "csv-obs")?.value as CsvObs | undefined
    if (!actual) return violation("csv-obs", "missing observation", "chartsCsv formatting")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation("csv-obs", "chartsCsv formatting mismatch", "chartsCsv formatting", {
        actual,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "breaks zero-decimal JPY formatting",
      law: "chartsCsv formatting",
      history: { constructed: "multi currency with base" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "csv-obs"
            ? { ...o, value: { ...(o.value as CsvObs), moneyDigitsCorrect: false } }
            : o,
        ),
    },
  ],
})
