/**
 * This oracle owns `@dobbykit/db`'s AI spend accounting, cap enforcement, overage rejection,
 * spend conservation, and UTC period window math:
 * - Pure helpers (`usdToUnits`, `spendKey`, `parseSpendKey`, `periodEnd`): micro-dollar rounding
 *   without float noise, spend-key round-tripping, and UTC day/month reset boundaries across leap
 *   years and year rollovers.
 * - Stateful `createAiSpend` (on PGlite): atomic `reserve` + `settle` with rollback on partial
 *   refusal, cap precedence (`own row > * row > option caps > unlimited`, where `null` beats `*`
 *   and options), conservation of recorded/settled spend across user/org/global counters and the
 *   dated ledger, and daily/monthly UTC window rollovers.
 * Owns: packages/db/src/ai-spend.ts#usdToUnits, packages/db/src/ai-spend.ts#spendKey, packages/db/src/ai-spend.ts#parseSpendKey, packages/db/src/ai-spend.ts#periodEnd, packages/db/src/ai-spend.ts#createAiSpend
 *
 * ```ts
 * usdToUnits(0.07)                                     // → 70_000 (no IEEE-754 float drift)
 * parseSpendKey(spendKey({ userId: "u1", orgId: "o1" })) // → { userId: "u1", orgId: "o1" }
 * periodEnd("day", new Date("2026-12-31T23:59:59Z"))   // → 2027-01-01T00:00:00.000Z
 * await spend.reserve({ userId: "u1", orgId: "o1" }, 80) // → refuses & rolls back global hold if user cap < 80
 * ```
 *
 * Common bugs: float drift turning `$0.07` into `70_001` units, refusing a user cap after
 * incrementing the global counter without releasing the hold, `null` (unlimited) cap rows falling
 * back to `*` or options instead of winning, or monthly counters resetting on day boundaries.
 *
 * Laws. `pure helpers and period windows`: `usdToUnits` is monotonic, integer, exact on
 * micro-dollar multiples, and rounds sub-micro-dollar spend up; `spendKey`/`parseSpendKey`
 * round-trip; `periodEnd` lands on the exact next UTC day/month boundary.
 * `stateful spend accounting caps and conservation`: across arbitrary sequences of `record`,
 * `reserve`+`settle`, `setCap`/`removeCap`, and UTC day/month rollovers, `createAiSpend` matches
 * the reference model on every refusal, rollback, cap precedence, counter conservation, and ledger
 * total.
 *
 * Authority: `packages/db/src/ai-spend.ts` JSDoc and `packages/db/test/ai-spend.test.ts`.
 *
 * Limits: `periodEnd` tested across years 2000-2099; stateful `createAiSpend` tested on in-process
 * PGlite (Postgres WASM) with deterministic UTC clock and SHA-256 subject hashing.
 */

import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { vi } from "vitest"
import { PGlite } from "../packages/db/node_modules/@electric-sql/pglite/dist/index.js"
import {
  type Column,
  getTableColumns,
  getTableName,
  is,
  SQL,
  type Table,
} from "../packages/db/node_modules/drizzle-orm/index.js"
import {
  getTableConfig as getPgConfig,
  PgDialect,
  type PgTable,
} from "../packages/db/node_modules/drizzle-orm/pg-core/index.js"
import { drizzle as drizzlePglite } from "../packages/db/node_modules/drizzle-orm/pglite/index.js"

vi.mock("@dobbykit/lib/crypto", () => import("../packages/lib/src/crypto/index.ts"))

import {
  createAiSpend,
  parseSpendKey,
  periodEnd,
  type SpendPeriod,
  type SpendScope,
  spendKey,
  UNITS_PER_USD,
  usdToUnits,
} from "../packages/db/src/ai-spend.ts"
import * as pgc from "../packages/db/src/columns/pg.ts"
import { fromDrizzle } from "../packages/db/src/db.ts"
import { periodOf } from "../packages/db/src/entitlements.ts"

// ---- law 1: pure helpers and period windows --------------------------------------------------------

type PureHistory = {
  microA: number // -500_000..5_000_000
  microB: number // 0..5_000_000
  subMicro: boolean
  userId: string | null
  orgId: string | null
  year: number
  month: number // 1..12
  day: number // 1..31
  msInDay: number // 0..86_399_999
  deltaMs: number // 0..35 days
}

type ResolvedPureHistory = {
  microA: number
  microB: number
  subMicro: boolean
  userId: string | null
  orgId: string | null
  year: number
  month: number
  day: number
  daysInMonth: number
  t1: Date
  t2: Date
}

type PureObs = {
  nonPositiveZero: boolean
  exactMicroRoundTrip: boolean
  subMicroRoundsUp: boolean
  monotonicUsd: boolean
  keyRoundTrip: boolean
  plainKeyFallback: boolean
  dayEndExact: boolean
  monthEndExact: boolean
  periodEndMonotonic: boolean
}

const utcDaysInMonth = (year: number, month: number) =>
  new Date(Date.UTC(year, month, 0)).getUTCDate()

oracleProperty({
  id: "db-ai-spend/pure helpers and period windows",
  owns: [
    "packages/db/src/ai-spend.ts#usdToUnits",
    "packages/db/src/ai-spend.ts#spendKey",
    "packages/db/src/ai-spend.ts#parseSpendKey",
    "packages/db/src/ai-spend.ts#periodEnd",
  ],
  law: {
    statement:
      "usdToUnits is integer, monotonic, zero for non-positive inputs, exact on micro-dollar multiples, and rounds sub-micro-dollar spend up; spendKey/parseSpendKey round-trip; periodEnd lands on the exact next UTC day or month boundary.",
    authority: "packages/db/src/ai-spend.ts JSDoc.",
    limits: "USD amounts up to $5.00 in micro-dollar steps; UTC dates in 2000-2099.",
  },
  histories: {
    arbitrary: fc.record({
      microA: fc.integer({ min: -500_000, max: 5_000_000 }),
      microB: fc.integer({ min: 0, max: 5_000_000 }),
      subMicro: fc.boolean(),
      userId: fc.constantFrom("u1", "user:with:colons", null),
      orgId: fc.constantFrom("o1", "org-42", null),
      year: fc.integer({ min: 2000, max: 2099 }),
      month: fc.integer({ min: 1, max: 12 }),
      day: fc.integer({ min: 1, max: 31 }),
      msInDay: fc.integer({ min: 0, max: 86_399_999 }),
      deltaMs: fc.integer({ min: 0, max: 35 * 86_400_000 }),
    }),
    states: [
      "zero-or-negative-usd",
      "exact-micro-usd",
      "sub-micro-usd",
      "both-user-and-org",
      "org-only",
      "leap-feb-29",
      "year-rollover",
    ],
    measured: [],
    runs: 300,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "negative USD and leap Feb 29 with user and org",
        enters: ["zero-or-negative-usd", "both-user-and-org", "leap-feb-29"],
        build: (): PureHistory => ({
          microA: -100,
          microB: 70_000,
          subMicro: false,
          userId: "u1",
          orgId: "o1",
          year: 2024,
          month: 2,
          day: 29,
          msInDay: 86_399_999,
          deltaMs: 1,
        }),
      },
      {
        name: "exact micro USD and sub-micro round-up on year rollover",
        enters: ["exact-micro-usd", "sub-micro-usd", "org-only", "year-rollover"],
        build: (): PureHistory => ({
          microA: 70_000,
          microB: 100_000,
          subMicro: true,
          userId: null,
          orgId: "o1",
          year: 2026,
          month: 12,
          day: 31,
          msInDay: 86_399_999,
          deltaMs: 1,
        }),
      },
    ],
  },
  resolve: (h): ResolvedPureHistory => {
    const daysInMonth = utcDaysInMonth(h.year, h.month)
    const day = Math.min(h.day, daysInMonth)
    const startMs = Date.UTC(h.year, h.month - 1, day, 0, 0, 0, 0)
    const t1 = new Date(startMs + h.msInDay)
    const t2 = new Date(t1.getTime() + h.deltaMs)
    return {
      microA: h.microA,
      microB: h.microB,
      subMicro: h.subMicro,
      userId: h.userId,
      orgId: h.orgId,
      year: h.year,
      month: h.month,
      day,
      daysInMonth,
      t1,
      t2,
    }
  },
  model: (): PureObs => ({
    nonPositiveZero: true,
    exactMicroRoundTrip: true,
    subMicroRoundsUp: true,
    monotonicUsd: true,
    keyRoundTrip: true,
    plainKeyFallback: true,
    dayEndExact: true,
    monthEndExact: true,
    periodEndMonotonic: true,
  }),
  reached: (h) => {
    const out: string[] = []
    if (h.microA <= 0) out.push("zero-or-negative-usd")
    else out.push("exact-micro-usd")
    if (h.subMicro) out.push("sub-micro-usd")
    if (h.userId && h.orgId) out.push("both-user-and-org")
    if (!h.userId && h.orgId) out.push("org-only")
    if (h.month === 2 && h.day === 29) out.push("leap-feb-29")
    if (h.month === 12 && h.day === 31) out.push("year-rollover")
    return out
  },
  driver: (h, observe) => {
    const nonPositiveZero =
      usdToUnits(0) === 0 &&
      usdToUnits(-0) === 0 &&
      usdToUnits(Number.NaN) === 0 &&
      (h.microA <= 0 ? usdToUnits(h.microA / UNITS_PER_USD) === 0 : true)

    const exactMicroRoundTrip =
      usdToUnits(h.microB / UNITS_PER_USD) === h.microB &&
      (h.microA >= 0 ? usdToUnits(h.microA / UNITS_PER_USD) === h.microA : true)

    const subMicroVal = (h.microB + 0.1) / UNITS_PER_USD
    const subMicroRoundsUp = h.subMicro
      ? usdToUnits(subMicroVal) === h.microB + 1 && usdToUnits(0.0000001) === 1
      : true

    const lo = Math.max(0, Math.min(h.microA, h.microB)) / UNITS_PER_USD
    const hi = Math.max(0, Math.max(h.microA, h.microB)) / UNITS_PER_USD
    const uLo = usdToUnits(lo)
    const uHi = usdToUnits(hi)
    const monotonicUsd = Number.isSafeInteger(uLo) && Number.isSafeInteger(uHi) && uLo <= uHi

    const subject = {
      ...(h.userId ? { userId: h.userId } : {}),
      ...(h.orgId ? { orgId: h.orgId } : {}),
    }
    const parsed = parseSpendKey(spendKey(subject))
    const keyRoundTrip = parsed.userId === subject.userId && parsed.orgId === subject.orgId
    const plainKeyFallback =
      parseSpendKey("plain-user").userId === "plain-user" &&
      parseSpendKey("plain-user").orgId === undefined &&
      parseSpendKey('["only-one"]').userId === '["only-one"]' &&
      Object.keys(parseSpendKey(undefined)).length === 0 &&
      Object.keys(parseSpendKey("")).length === 0

    const dEnd = periodEnd("day", h.t1)
    const mEnd = periodEnd("month", h.t1)
    const expectedDayEnd = Date.UTC(h.year, h.month - 1, h.day + 1, 0, 0, 0, 0)
    const expectedMonthEnd = Date.UTC(h.year, h.month, 1, 0, 0, 0, 0)
    const dayEndExact =
      dEnd.getTime() === expectedDayEnd &&
      dEnd.getTime() > h.t1.getTime() &&
      periodOf("day", new Date(dEnd.getTime() - 1)) === periodOf("day", h.t1) &&
      periodOf("day", dEnd) > periodOf("day", h.t1)

    const monthEndExact =
      mEnd.getTime() === expectedMonthEnd &&
      mEnd.getTime() > h.t1.getTime() &&
      periodOf("month", new Date(mEnd.getTime() - 1)) === periodOf("month", h.t1) &&
      periodOf("month", mEnd) > periodOf("month", h.t1)

    const periodEndMonotonic =
      periodEnd("day", h.t1).getTime() <= periodEnd("day", h.t2).getTime() &&
      periodEnd("month", h.t1).getTime() <= periodEnd("month", h.t2).getTime()

    observe("pure", {
      nonPositiveZero,
      exactMicroRoundTrip,
      subMicroRoundsUp,
      monotonicUsd,
      keyRoundTrip,
      plainKeyFallback,
      dayEndExact,
      monthEndExact,
      periodEndMonotonic,
    })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "pure")?.value as PureObs | undefined
    if (!actual) return violation("pure", "missing pure observation", "pure helpers")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation("pure", "pure helper invariant broken", "pure helpers", {
        actual,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "drops sub-micro-dollar spend instead of rounding up",
      law: "pure helpers",
      history: { constructed: "exact micro USD and sub-micro round-up on year rollover" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "pure"
            ? { ...o, value: { ...(o.value as PureObs), subMicroRoundsUp: false } }
            : o,
        ),
    },
  ],
})

// ---- law 2: stateful createAiSpend on PGlite -------------------------------------------------------

function pgDdl(table: Table): string {
  const dialect = new PgDialect()
  const def = (c: Column) =>
    c.default === undefined
      ? ""
      : is(c.default, SQL)
        ? ` default ${dialect.sqlToQuery(c.default).sql}`
        : ` default '${String(c.default)}'`
  const cols = Object.values(getTableColumns(table) as Record<string, Column>).map(
    (c) =>
      `"${c.name}" ${c.getSQLType()}${c.primary ? " primary key" : ""}${c.notNull && !c.primary ? " not null" : ""}${def(c)}`,
  )
  const pk = getPgConfig(table as PgTable).primaryKeys[0]
  if (pk) cols.push(`primary key (${pk.columns.map((c) => `"${c.name}"`).join(", ")})`)
  return `create table "${getTableName(table)}" (${cols.join(", ")})`
}

const OPTION_CAPS = {
  user: { day: 100 },
  org: { month: 250 },
  global: { month: 400 },
} as const

type UserId = "u1" | "u2"
type OrgId = "o1" | "o2"

type SpendStep = {
  op: "record" | "reserve" | "setCap" | "removeCap" | "advanceDays"
  userId: UserId
  orgId: OrgId
  scope: SpendScope
  wildcard: boolean
  period: SpendPeriod
  units: number // -10..180; for setCap <0 means null (unlimited)
  actualUnits: number // 0..120 for reserve settle
  days: number // 1..35 for advanceDays
}

type SpendHistory = {
  steps: SpendStep[]
}

type StepVerdict = {
  reserveOk: boolean | null
  refusalScope: SpendScope | null
  refusalPeriod: SpendPeriod | null
  checkOkAfter: boolean
}

type UsageSnap = {
  dayUsed: number
  dayCap: number | null
  dayRemaining: number | null
  monthUsed: number
  monthCap: number | null
  monthRemaining: number | null
}

type SpendObs = {
  verdicts: StepVerdict[]
  globalUsage: UsageSnap
  u1Usage: UsageSnap
  u2Usage: UsageSnap
  o1Usage: UsageSnap
  o2Usage: UsageSnap
  conservationOk: boolean
  ledgerTotalUnits: number
}

let sharedSpendPg:
  | Promise<{
      pg: PGlite
      db: ReturnType<typeof fromDrizzle>
      usageCounters: Table
      aiSpendCaps: Table
      aiSpendLedger: Table
    }>
  | undefined

function getSpendPg() {
  if (!sharedSpendPg) {
    sharedSpendPg = (async () => {
      const pg = new PGlite()
      const usageCounters = pgc.entitlementTables().usageCounters
      const aiSpendCaps = pgc.aiSpendCaps()
      const aiSpendLedger = pgc.aiSpendLedger()
      await pg.exec(pgDdl(usageCounters))
      await pg.exec(pgDdl(aiSpendCaps))
      await pg.exec(pgDdl(aiSpendLedger))
      const db = fromDrizzle(drizzlePglite(pg), {
        dialect: "pg",
        atomicity: "transaction",
      })
      return { pg, db, usageCounters, aiSpendCaps, aiSpendLedger }
    })()
  }
  return sharedSpendPg
}

function runSpendModel(steps: SpendStep[]): { obs: SpendObs; states: string[] } {
  const states = new Set<string>()
  let clockMs = Date.UTC(2026, 10, 28, 12, 0, 0) // 2026-11-28T12:00:00Z (close to month end!)
  const counters = new Map<string, number>() // `${scope}:${id}|${periodKey}`
  const adminCaps = new Map<string, number | null>() // `${scope}:${id}:${period}`
  let ledgerTotalUnits = 0

  const getUsed = (scope: SpendScope, id: string, p: SpendPeriod, at: Date) =>
    counters.get(`${scope}:${id}|${periodOf(p, at)}`) ?? 0

  const addUsed = (scope: SpendScope, id: string, p: SpendPeriod, at: Date, delta: number) => {
    const key = `${scope}:${id}|${periodOf(p, at)}`
    counters.set(key, (counters.get(key) ?? 0) + delta)
  }

  const getCap = (scope: SpendScope, id: string, p: SpendPeriod): number => {
    const ownKey = `${scope}:${id}:${p}`
    if (adminCaps.has(ownKey)) {
      const v = adminCaps.get(ownKey)
      return v === null || v === undefined ? Number.POSITIVE_INFINITY : v
    }
    const starKey = `${scope}:*:${p}`
    if (adminCaps.has(starKey)) {
      const v = adminCaps.get(starKey)
      return v === null || v === undefined ? Number.POSITIVE_INFINITY : v
    }
    const opt = (OPTION_CAPS as Record<string, Record<string, number | undefined>>)[scope]?.[p]
    return opt === undefined ? Number.POSITIVE_INFINITY : opt
  }

  const targetsOf = (userId: UserId, orgId: OrgId): Array<[SpendScope, string]> => [
    ["global", "*"],
    ["user", userId],
    ["org", orgId],
  ]

  const checkModel = (
    userId: UserId,
    orgId: OrgId,
    estimate: number,
    at: Date,
  ): { ok: true } | { ok: false; scope: SpendScope; period: SpendPeriod } => {
    for (const [scope, id] of targetsOf(userId, orgId)) {
      for (const p of ["day", "month"] as const) {
        const cap = getCap(scope, id, p)
        const u = getUsed(scope, id, p, at)
        if (Number.isFinite(cap) && (u >= cap || u + estimate > cap)) {
          return { ok: false, scope, period: p }
        }
      }
    }
    return { ok: true }
  }

  const verdicts: StepVerdict[] = []

  for (const s of steps) {
    const at = new Date(clockMs)
    let reserveOk: boolean | null = null
    let refusalScope: SpendScope | null = null
    let refusalPeriod: SpendPeriod | null = null

    if (s.op === "record") {
      const n = s.units > 0 ? Math.ceil(s.units) : 0
      if (n > 0) {
        states.add("record-spend")
        for (const [scope, id] of targetsOf(s.userId, s.orgId)) {
          addUsed(scope, id, "day", at, n)
          addUsed(scope, id, "month", at, n)
        }
        ledgerTotalUnits += n
      } else {
        states.add("record-non-positive")
      }
    } else if (s.op === "reserve") {
      const n = s.units > 0 ? Math.ceil(s.units) : 0
      if (n === 0) {
        const c = checkModel(s.userId, s.orgId, 0, at)
        if (c.ok) {
          reserveOk = true
          states.add("reserve-accepted")
          const a = s.actualUnits > 0 ? Math.ceil(s.actualUnits) : 0
          if (a > 0) {
            for (const [scope, id] of targetsOf(s.userId, s.orgId)) {
              addUsed(scope, id, "day", at, a)
              addUsed(scope, id, "month", at, a)
            }
            ledgerTotalUnits += a
          }
        } else {
          reserveOk = false
          refusalScope = c.scope
          refusalPeriod = c.period
          states.add("reserve-refused-rollback")
        }
      } else {
        // Reserve checks n <= cap and used + n <= cap across targets in order
        let refused: [SpendScope, SpendPeriod] | undefined
        outer: for (const [scope, id] of targetsOf(s.userId, s.orgId)) {
          for (const p of ["day", "month"] as const) {
            const cap = getCap(scope, id, p)
            const u = getUsed(scope, id, p, at)
            if (Number.isFinite(cap) && (n > cap || u + n > cap)) {
              refused = [scope, p]
              break outer
            }
          }
        }
        if (refused) {
          reserveOk = false
          refusalScope = refused[0]
          refusalPeriod = refused[1]
          states.add("reserve-refused-rollback")
        } else {
          reserveOk = true
          states.add("reserve-accepted")
          const a = s.actualUnits > 0 ? Math.ceil(s.actualUnits) : 0
          if (a > 0) {
            for (const [scope, id] of targetsOf(s.userId, s.orgId)) {
              addUsed(scope, id, "day", at, a)
              addUsed(scope, id, "month", at, a)
            }
            ledgerTotalUnits += a
          }
        }
      }
    } else if (s.op === "setCap") {
      const subject =
        s.scope === "global" ? "*" : s.wildcard ? "*" : s.scope === "user" ? s.userId : s.orgId
      const val = s.units < 0 ? null : s.units
      adminCaps.set(`${s.scope}:${subject}:${s.period}`, val)
      if (val === null) states.add("unlimited-override")
      else states.add("admin-cap-override")
    } else if (s.op === "removeCap") {
      const subject =
        s.scope === "global" ? "*" : s.wildcard ? "*" : s.scope === "user" ? s.userId : s.orgId
      if (adminCaps.delete(`${s.scope}:${subject}:${s.period}`)) {
        states.add("cap-removed")
      }
    } else if (s.op === "advanceDays") {
      const prevMonth = periodOf("month", at)
      clockMs += s.days * 86_400_000
      const nextAt = new Date(clockMs)
      states.add("day-rollover")
      if (periodOf("month", nextAt) > prevMonth) states.add("month-rollover")
    }

    const afterAt = new Date(clockMs)
    const checkAfter = checkModel(s.userId, s.orgId, 0, afterAt)
    verdicts.push({
      reserveOk,
      refusalScope,
      refusalPeriod,
      checkOkAfter: checkAfter.ok,
    })
  }

  const finalAt = new Date(clockMs)
  const snap = (scope: SpendScope, id: string): UsageSnap => {
    const dUsed = getUsed(scope, id, "day", finalAt)
    const dCap = getCap(scope, id, "day")
    const mUsed = getUsed(scope, id, "month", finalAt)
    const mCap = getCap(scope, id, "month")
    return {
      dayUsed: dUsed,
      dayCap: Number.isFinite(dCap) ? dCap : null,
      dayRemaining: Number.isFinite(dCap) ? Math.max(0, dCap - dUsed) : null,
      monthUsed: mUsed,
      monthCap: Number.isFinite(mCap) ? mCap : null,
      monthRemaining: Number.isFinite(mCap) ? Math.max(0, mCap - mUsed) : null,
    }
  }

  return {
    obs: {
      verdicts,
      globalUsage: snap("global", "*"),
      u1Usage: snap("user", "u1"),
      u2Usage: snap("user", "u2"),
      o1Usage: snap("org", "o1"),
      o2Usage: snap("org", "o2"),
      conservationOk: true,
      ledgerTotalUnits,
    },
    states: [...states],
  }
}

oracleProperty({
  id: "db-ai-spend/stateful spend accounting caps and conservation",
  owns: ["packages/db/src/ai-spend.ts#createAiSpend"],
  law: {
    statement:
      "createAiSpend enforces user, org, and global caps across day and month windows, rolls back partial holds on refused reserves, applies cap precedence (own > * > option, null = unlimited), and conserves spend across counters and the dated ledger.",
    authority: "packages/db/src/ai-spend.ts JSDoc and packages/db/test/ai-spend.test.ts.",
    limits: "Two users and two orgs on in-process PGlite with deterministic UTC clock.",
  },
  histories: {
    arbitrary: fc.record({
      steps: fc.array(
        fc.record({
          op: fc.constantFrom(
            "record" as const,
            "reserve" as const,
            "setCap" as const,
            "removeCap" as const,
            "advanceDays" as const,
          ),
          userId: fc.constantFrom("u1" as const, "u2" as const),
          orgId: fc.constantFrom("o1" as const, "o2" as const),
          scope: fc.constantFrom("user" as const, "org" as const, "global" as const),
          wildcard: fc.boolean(),
          period: fc.constantFrom("day" as const, "month" as const),
          units: fc.integer({ min: -10, max: 180 }),
          actualUnits: fc.integer({ min: 0, max: 120 }),
          days: fc.integer({ min: 1, max: 10 }),
        }),
        { minLength: 1, maxLength: 8 },
      ),
    }),
    states: [
      "record-spend",
      "record-non-positive",
      "reserve-accepted",
      "reserve-refused-rollback",
      "admin-cap-override",
      "unlimited-override",
      "cap-removed",
      "day-rollover",
      "month-rollover",
    ],
    measured: [],
    runs: 50,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "reserve refusal rolls back global hold and settles actual cost",
        enters: [
          "record-spend",
          "record-non-positive",
          "reserve-accepted",
          "reserve-refused-rollback",
        ],
        build: (): SpendHistory => ({
          steps: [
            {
              op: "record",
              userId: "u1",
              orgId: "o1",
              scope: "user",
              wildcard: false,
              period: "day",
              units: 0,
              actualUnits: 0,
              days: 1,
            },
            {
              op: "record",
              userId: "u1",
              orgId: "o1",
              scope: "user",
              wildcard: false,
              period: "day",
              units: 60,
              actualUnits: 0,
              days: 1,
            },
            // User u1 has 40 left in day cap (100), so reserving 50 must refuse and leave global/org untouched
            {
              op: "reserve",
              userId: "u1",
              orgId: "o1",
              scope: "user",
              wildcard: false,
              period: "day",
              units: 50,
              actualUnits: 50,
              days: 1,
            },
            // Reserving 40 fits, settling to 25 leaves u1 at 85
            {
              op: "reserve",
              userId: "u1",
              orgId: "o1",
              scope: "user",
              wildcard: false,
              period: "day",
              units: 40,
              actualUnits: 25,
              days: 1,
            },
          ],
        }),
      },
      {
        name: "admin cap override, null unlimited, removeCap, and month rollover",
        enters: [
          "admin-cap-override",
          "unlimited-override",
          "cap-removed",
          "day-rollover",
          "month-rollover",
        ],
        build: (): SpendHistory => ({
          steps: [
            {
              op: "setCap",
              userId: "u1",
              orgId: "o1",
              scope: "user",
              wildcard: true,
              period: "day",
              units: 20,
              actualUnits: 0,
              days: 1,
            },
            {
              op: "setCap",
              userId: "u1",
              orgId: "o1",
              scope: "user",
              wildcard: false,
              period: "day",
              units: -1, // null = unlimited
              actualUnits: 0,
              days: 1,
            },
            {
              op: "removeCap",
              userId: "u1",
              orgId: "o1",
              scope: "user",
              wildcard: false,
              period: "day",
              units: 0,
              actualUnits: 0,
              days: 1,
            },
            {
              op: "advanceDays",
              userId: "u1",
              orgId: "o1",
              scope: "user",
              wildcard: false,
              period: "day",
              units: 0,
              actualUnits: 0,
              days: 5, // Nov 28 + 5 days -> Dec 3 (crosses day AND month)
            },
          ],
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h): SpendObs => runSpendModel(h.steps).obs,
  reached: (h) => runSpendModel(h.steps).states,
  driver: async (h, observe) => {
    const { pg, db, usageCounters, aiSpendCaps, aiSpendLedger } = await getSpendPg()
    await pg.exec('truncate table "usage_counters", "ai_spend_caps", "ai_spend_ledger"')

    let clockMs = Date.UTC(2026, 10, 28, 12, 0, 0)
    const spend = createAiSpend(db, {
      tables: { usageCounters, aiSpendCaps, aiSpendLedger },
      caps: OPTION_CAPS,
      now: () => new Date(clockMs),
    })

    const verdicts: StepVerdict[] = []
    for (const s of h.steps) {
      let reserveOk: boolean | null = null
      let refusalScope: SpendScope | null = null
      let refusalPeriod: SpendPeriod | null = null

      if (s.op === "record") {
        await spend.record({ userId: s.userId, orgId: s.orgId }, s.units)
      } else if (s.op === "reserve") {
        const res = await spend.reserve({ userId: s.userId, orgId: s.orgId }, s.units)
        if (res.ok) {
          reserveOk = true
          await res.settle(s.actualUnits)
        } else {
          reserveOk = false
          refusalScope = res.scope
          refusalPeriod = res.period
        }
      } else if (s.op === "setCap") {
        const subject =
          s.scope === "global" ? "*" : s.wildcard ? "*" : s.scope === "user" ? s.userId : s.orgId
        await spend.setCap(
          {
            scope: s.scope,
            subject,
            period: s.period,
            units: s.units < 0 ? null : s.units,
          },
          { actor: { id: "admin-1" } },
        )
      } else if (s.op === "removeCap") {
        const subject =
          s.scope === "global" ? "*" : s.wildcard ? "*" : s.scope === "user" ? s.userId : s.orgId
        await spend.removeCap(s.scope, subject, s.period)
      } else if (s.op === "advanceDays") {
        clockMs += s.days * 86_400_000
      }

      const checkAfter = await spend.check({ userId: s.userId, orgId: s.orgId }, 0)
      verdicts.push({
        reserveOk,
        refusalScope,
        refusalPeriod,
        checkOkAfter: checkAfter.ok,
      })
    }

    const toSnap = (u: Awaited<ReturnType<typeof spend.usage>>): UsageSnap => ({
      dayUsed: u.day.used,
      dayCap: u.day.cap,
      dayRemaining: u.day.remaining,
      monthUsed: u.month.used,
      monthCap: u.month.cap,
      monthRemaining: u.month.remaining,
    })

    const [g, u1, u2, o1, o2] = await Promise.all([
      spend.usage("global", "*"),
      spend.usage("user", "u1"),
      spend.usage("user", "u2"),
      spend.usage("org", "o1"),
      spend.usage("org", "o2"),
    ])

    const seriesRows = await spend.series({ days: 200 })
    const ledgerTotalUnits = seriesRows.reduce((sum, r) => sum + r.units, 0)

    const conservationOk =
      g.day.used === u1.day.used + u2.day.used &&
      g.day.used === o1.day.used + o2.day.used &&
      g.month.used === u1.month.used + u2.month.used &&
      g.month.used === o1.month.used + o2.month.used

    observe("spend", {
      verdicts,
      globalUsage: toSnap(g),
      u1Usage: toSnap(u1),
      u2Usage: toSnap(u2),
      o1Usage: toSnap(o1),
      o2Usage: toSnap(o2),
      conservationOk,
      ledgerTotalUnits,
    })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "spend")?.value as SpendObs | undefined
    if (!actual) return violation("spend", "missing spend observation", "stateful ai-spend")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation("spend", "ai-spend invariant broken", "stateful ai-spend", {
        actual,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "leaks global hold on refused user reserve",
      law: "stateful ai-spend",
      history: { constructed: "reserve refusal rolls back global hold and settles actual cost" },
      corrupt: (t) =>
        t.map((o) => {
          if (o.checkpoint !== "spend") return o
          const val = o.value as SpendObs
          return {
            ...o,
            value: {
              ...val,
              globalUsage: {
                ...val.globalUsage,
                dayUsed: val.globalUsage.dayUsed + 50,
              },
              conservationOk: false,
            },
          }
        }),
    },
  ],
})
