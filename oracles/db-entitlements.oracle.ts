/**
 * This oracle owns `@dobbykit/db`'s entitlement periods, feature flags, and stateful plan/usage
 * enforcement:
 * - `periodOf` & `definePlans`: exact UTC day/month/total window keys, leap-year and year-end
 *   rollovers, and lexicographic monotonicity.
 * - `defineFlags`, `evaluateFlag`, `bucket`, `matchesRule`: strict precedence
 *   (`override > rules in order > rollout > default`), deterministic bucketing in `[0, 10000)`
 *   (i.e. `[0, 100)%`), `0%` never rolls out, `100%` always rolls out, rollout monotonicity, and
 *   invalid rule/rollout validation.
 * - `createEntitlements` (on PGlite): highest active plan wins across manual + promotional sources,
 *   promotional grants lapse at exact expiry with no grace, newest unexpired feature/limit override
 *   wins, and `consume` enforces limits atomically across `"day"` and `"total"` periods.
 * Owns: packages/db/src/entitlements.ts#periodOf, packages/db/src/entitlements.ts#definePlans, packages/db/src/entitlements.ts#createEntitlements, packages/db/src/flags.ts#defineFlags, packages/db/src/flags.ts#evaluateFlag, packages/db/src/flags.ts#bucket, packages/db/src/flags.ts#matchesRule
 *
 * ```ts
 * periodOf("day", new Date("2024-02-29T23:59:59.999Z")) // → "2024-02-29"
 * evaluateFlag("f", def, subject, { value: true })       // → override beats rules/rollout/default
 * await ent.consume("u1", "credits", 3)                  // → atomic check + increment within limit
 * ```
 *
 * Common bugs: local-timezone period formatting drifting across UTC midnight, rollout `0%`
 * matching bucket `0` via `<=`, mismatched-type overrides crashing or shadowing defaults, or
 * `consume` overspending when limits drop or periods roll over.
 *
 * Laws. `periodOf UTC boundaries and monotonicity`: `periodOf` produces exact UTC keys and is
 * monotonic across leap years and month/year rollovers.
 * `flags precedence bucketing and validation`: `evaluateFlag` obeys strict precedence, `bucket` is
 * deterministic in `[0, 10000)`, rollout is monotonic with `0%` never and `100%` always, and
 * `defineFlags` rejects mismatched types or out-of-range percentages.
 * `stateful plans overrides and usage limits`: `createEntitlements` matches the reference model
 * across sequences of plan changes, promotional grants, overrides, consumption, and UTC day jumps.
 *
 * Authority: `packages/db/src/entitlements.ts` and `packages/db/src/flags.ts` JSDoc.
 *
 * Limits: `periodOf` tested across years 2000-2099; stateful `createEntitlements` tested on
 * in-process PGlite (Postgres WASM) with deterministic clock.
 */

import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { vi } from "vitest"
import { PGlite } from "../packages/db/node_modules/@electric-sql/pglite/dist/index.js"

vi.mock("@dobbykit/lib/crypto", () => import("../packages/lib/src/crypto/index.ts"))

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
import * as pgc from "../packages/db/src/columns/pg.ts"
import { fromDrizzle } from "../packages/db/src/db.ts"
import { createEntitlements, definePlans, periodOf } from "../packages/db/src/entitlements.ts"
import { DobbyKitDbError } from "../packages/db/src/errors.ts"
import {
  bucket,
  defineFlags,
  evaluateFlag,
  type FlagDef,
  type FlagResult,
  type FlagSubject,
  type FlagValue,
  matchesRule,
} from "../packages/db/src/flags.ts"

// ---- law 1: periodOf UTC boundaries and monotonicity -----------------------------------------------

type PeriodHistory = {
  year: number
  month: number // 1..12
  day: number // 1..31 (clamped to valid days in month in resolve)
  msInDay: number // 0..86_399_999
  deltaMs: number // 0..40 days
}

type ResolvedPeriodHistory = {
  year: number
  month: number
  day: number
  daysInMonth: number
  t1: Date
  t2: Date
  endOfDay: Date
  nextDay: Date
}

type PeriodObs = {
  totalOk: boolean
  dayKey: string
  monthKey: string
  dayStartsWithMonth: boolean
  sameDayInvariant: boolean
  nextDayAdvancesDay: boolean
  monthRolloverOk: boolean
  monotonicDay: boolean
  monotonicMonth: boolean
  plansOrderOk: boolean
}

const pad2 = (n: number) => String(n).padStart(2, "0")
const pad4 = (n: number) => String(n).padStart(4, "0")
const utcDaysInMonth = (year: number, month: number) =>
  new Date(Date.UTC(year, month, 0)).getUTCDate()

oracleProperty({
  id: "db-entitlements/periodOf UTC boundaries and monotonicity",
  owns: ["packages/db/src/entitlements.ts#periodOf", "packages/db/src/entitlements.ts#definePlans"],
  law: {
    statement:
      "periodOf returns exact UTC YYYY-MM-DD / YYYY-MM / 'all' keys, advances cleanly across leap years and month/year boundaries, and is lexicographically monotonic for ordered timestamps.",
    authority: "packages/db/src/entitlements.ts#periodOf JSDoc.",
    limits: "UTC dates in years 2000-2099.",
  },
  histories: {
    arbitrary: fc.record({
      year: fc.integer({ min: 2000, max: 2099 }),
      month: fc.integer({ min: 1, max: 12 }),
      day: fc.integer({ min: 1, max: 31 }),
      msInDay: fc.integer({ min: 0, max: 86_399_999 }),
      deltaMs: fc.integer({ min: 0, max: 40 * 86_400_000 }),
    }),
    states: ["leap-feb-29", "non-leap-feb-28", "year-rollover", "mid-month", "same-day-pair"],
    measured: [],
    runs: 300,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "leap year Feb 29 rollover",
        enters: ["leap-feb-29"],
        build: (): PeriodHistory => ({
          year: 2024,
          month: 2,
          day: 29,
          msInDay: 86_399_999,
          deltaMs: 1,
        }),
      },
      {
        name: "non-leap year Feb 28 rollover",
        enters: ["non-leap-feb-28"],
        build: (): PeriodHistory => ({
          year: 2026,
          month: 2,
          day: 28,
          msInDay: 86_399_999,
          deltaMs: 1,
        }),
      },
      {
        name: "UTC year rollover Dec 31 to Jan 1",
        enters: ["year-rollover"],
        build: (): PeriodHistory => ({
          year: 2026,
          month: 12,
          day: 31,
          msInDay: 86_399_999,
          deltaMs: 1,
        }),
      },
      {
        name: "mid-month same-day pair",
        enters: ["mid-month", "same-day-pair"],
        build: (): PeriodHistory => ({
          year: 2026,
          month: 7,
          day: 15,
          msInDay: 1000,
          deltaMs: 5000,
        }),
      },
    ],
  },
  resolve: (h): ResolvedPeriodHistory => {
    const daysInMonth = utcDaysInMonth(h.year, h.month)
    const day = Math.min(h.day, daysInMonth)
    const dayStartMs = Date.UTC(h.year, h.month - 1, day, 0, 0, 0, 0)
    const t1 = new Date(dayStartMs + h.msInDay)
    const t2 = new Date(t1.getTime() + h.deltaMs)
    const endOfDay = new Date(dayStartMs + 86_399_999)
    const nextDay = new Date(dayStartMs + 86_400_000)
    return { year: h.year, month: h.month, day, daysInMonth, t1, t2, endOfDay, nextDay }
  },
  model: (h): PeriodObs => ({
    totalOk: true,
    dayKey: `${pad4(h.year)}-${pad2(h.month)}-${pad2(h.day)}`,
    monthKey: `${pad4(h.year)}-${pad2(h.month)}`,
    dayStartsWithMonth: true,
    sameDayInvariant: true,
    nextDayAdvancesDay: true,
    monthRolloverOk: true,
    monotonicDay: true,
    monotonicMonth: true,
    plansOrderOk: true,
  }),
  reached: (h) => {
    const out: string[] = []
    if (h.month === 2 && h.day === 29) out.push("leap-feb-29")
    if (h.month === 2 && h.day === 28 && h.daysInMonth === 28) out.push("non-leap-feb-28")
    if (h.month === 12 && h.day === 31) out.push("year-rollover")
    if (h.day > 1 && h.day < h.daysInMonth) out.push("mid-month")
    if (
      h.t1.getUTCFullYear() === h.t2.getUTCFullYear() &&
      h.t1.getUTCMonth() === h.t2.getUTCMonth() &&
      h.t1.getUTCDate() === h.t2.getUTCDate()
    ) {
      out.push("same-day-pair")
    }
    return out
  },
  driver: (h, observe) => {
    const plans = definePlans({
      free: { features: ["export"], limits: { seats: 1 } },
      pro: { features: ["export", "sso"], limits: { seats: 10 } },
      enterprise: {
        features: ["export", "sso", "audit"],
        limits: { seats: Number.POSITIVE_INFINITY },
      },
    })
    const plansOrderOk = Object.keys(plans).join(",") === "free,pro,enterprise"

    const dayKey = periodOf("day", h.t1)
    const monthKey = periodOf("month", h.t1)
    const total1 = periodOf("total", h.t1)
    const total2 = periodOf("total", h.t2)

    const startOfDay = new Date(Date.UTC(h.year, h.month - 1, h.day, 0, 0, 0, 0))
    const sameDayInvariant =
      periodOf("day", startOfDay) === dayKey &&
      periodOf("day", h.endOfDay) === dayKey &&
      periodOf("month", startOfDay) === monthKey &&
      periodOf("month", h.endOfDay) === monthKey

    const nextDayKey = periodOf("day", h.nextDay)
    const nextMonthKey = periodOf("month", h.nextDay)
    const isLastDayOfMonth = h.day === h.daysInMonth
    const monthRolloverOk = isLastDayOfMonth ? nextMonthKey > monthKey : nextMonthKey === monthKey

    observe("period", {
      totalOk: total1 === "all" && total2 === "all",
      dayKey,
      monthKey,
      dayStartsWithMonth: dayKey.startsWith(monthKey),
      sameDayInvariant,
      nextDayAdvancesDay: nextDayKey > dayKey,
      monthRolloverOk,
      monotonicDay: periodOf("day", h.t1) <= periodOf("day", h.t2),
      monotonicMonth: periodOf("month", h.t1) <= periodOf("month", h.t2),
      plansOrderOk,
    })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "period")?.value as PeriodObs | undefined
    if (!actual) return violation("period", "missing period observation", "periodOf boundaries")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation("period", "periodOf invariant broken", "periodOf boundaries", {
        actual,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "fails to roll over month on leap Feb 29",
      law: "periodOf boundaries",
      history: { constructed: "leap year Feb 29 rollover" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "period"
            ? { ...o, value: { ...(o.value as PeriodObs), monthRolloverOk: false } }
            : o,
        ),
    },
  ],
})

// ---- law 2: flags precedence, bucketing, and validation --------------------------------------------

const PLANS = ["free", "pro", "enterprise"] as const
const REGIONS = ["in", "us", "eu"] as const

type FlagHistory = {
  flagKey: string
  saltMode: "default" | "custom"
  subjectId: string
  subjectPlan: (typeof PLANS)[number] | null
  subjectRegion: (typeof REGIONS)[number] | null
  subjectBeta: boolean | null
  overrideMode: "none" | "valid" | "wrong-type"
  overrideVal: string
  rolloutPercent: number // 0..10000 (hundredths of a percent -> divided by 100 in resolve)
  rolloutPercentHigher: number // 0..10000
}

type ResolvedFlagHistory = {
  flagKey: string
  def: FlagDef
  subject: FlagSubject
  override: { value: FlagValue } | undefined
  salt: string
  p1: number
  p2: number
}

type FlagObs = {
  result: FlagResult<string>
  bucketDeterministic: boolean
  bucketInRange: boolean
  zeroNeverRollsOut: boolean
  fullAlwaysRollsOut: boolean
  rolloutMonotonic: boolean
  validationOk: boolean
}

oracleProperty({
  id: "db-entitlements/flags precedence bucketing and validation",
  owns: [
    "packages/db/src/flags.ts#defineFlags",
    "packages/db/src/flags.ts#evaluateFlag",
    "packages/db/src/flags.ts#bucket",
    "packages/db/src/flags.ts#matchesRule",
  ],
  law: {
    statement:
      "evaluateFlag enforces strict precedence (valid override > rules in order > rollout > default), bucket is deterministic in [0, 10000), 0% never rolls out, 100% always rolls out, rollout is monotonic in percent, and defineFlags rejects mismatched types or out-of-range percentages.",
    authority: "packages/db/src/flags.ts JSDoc.",
    limits:
      "String flags with two targeting rules, percentage rollouts in [0, 100] with 2 decimal places.",
  },
  histories: {
    arbitrary: fc.record({
      flagKey: fc.constantFrom("checkout_v2", "search_ranker", "ai_sidebar"),
      saltMode: fc.constantFrom("default" as const, "custom" as const),
      subjectId: fc.constantFrom(
        "user-0",
        "user-1",
        "user-2",
        "user-3",
        "user-4",
        "user-5",
        "user-6",
        "user-7",
        "user-8",
        "user-9",
        "org-alpha",
        "org-beta",
      ),
      subjectPlan: fc.constantFrom("free" as const, "pro" as const, "enterprise" as const, null),
      subjectRegion: fc.constantFrom("in" as const, "us" as const, "eu" as const, null),
      subjectBeta: fc.constantFrom(true, false, null),
      overrideMode: fc.constantFrom("none" as const, "valid" as const, "wrong-type" as const),
      overrideVal: fc.constantFrom("forced-a", "forced-b"),
      rolloutPercent: fc.integer({ min: 0, max: 10_000 }),
      rolloutPercentHigher: fc.integer({ min: 0, max: 10_000 }),
    }),
    states: [
      "override-wins",
      "mismatched-override",
      "rule-0-wins",
      "rule-1-wins",
      "rollout-hit",
      "rollout-miss",
      "rollout-zero",
      "rollout-full",
      "default-fallback",
    ],
    measured: [],
    runs: 350,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "override beats matching rule and 100% rollout",
        enters: ["override-wins", "rollout-full"],
        build: (): FlagHistory => ({
          flagKey: "checkout_v2",
          saltMode: "default",
          subjectId: "user-1",
          subjectPlan: "enterprise",
          subjectRegion: "in",
          subjectBeta: true,
          overrideMode: "valid",
          overrideVal: "forced-a",
          rolloutPercent: 10_000,
          rolloutPercentHigher: 10_000,
        }),
      },
      {
        name: "mismatched override falls through to rule 0",
        enters: ["mismatched-override", "rule-0-wins"],
        build: (): FlagHistory => ({
          flagKey: "checkout_v2",
          saltMode: "default",
          subjectId: "user-2",
          subjectPlan: "enterprise",
          subjectRegion: "in",
          subjectBeta: true,
          overrideMode: "wrong-type",
          overrideVal: "forced-a",
          rolloutPercent: 5_000,
          rolloutPercentHigher: 8_000,
        }),
      },
      {
        name: "rule 1 wins when rule 0 misses",
        enters: ["rule-1-wins"],
        build: (): FlagHistory => ({
          flagKey: "search_ranker",
          saltMode: "custom",
          subjectId: "user-3",
          subjectPlan: "pro",
          subjectRegion: "us",
          subjectBeta: true,
          overrideMode: "none",
          overrideVal: "forced-a",
          rolloutPercent: 5_000,
          rolloutPercentHigher: 9_000,
        }),
      },
      {
        name: "100% rollout always hits when no override or rule matches",
        enters: ["rollout-hit", "rollout-full"],
        build: (): FlagHistory => ({
          flagKey: "ai_sidebar",
          saltMode: "default",
          subjectId: "user-4",
          subjectPlan: "free",
          subjectRegion: "eu",
          subjectBeta: false,
          overrideMode: "none",
          overrideVal: "forced-a",
          rolloutPercent: 10_000,
          rolloutPercentHigher: 10_000,
        }),
      },
      {
        name: "0% rollout never hits and falls back to default",
        enters: ["rollout-miss", "rollout-zero", "default-fallback"],
        build: (): FlagHistory => ({
          flagKey: "ai_sidebar",
          saltMode: "custom",
          subjectId: "user-5",
          subjectPlan: null,
          subjectRegion: null,
          subjectBeta: null,
          overrideMode: "none",
          overrideVal: "forced-b",
          rolloutPercent: 0,
          rolloutPercentHigher: 0,
        }),
      },
    ],
  },
  resolve: (h): ResolvedFlagHistory => {
    const p1 = Math.min(h.rolloutPercent, h.rolloutPercentHigher) / 100
    const p2 = Math.max(h.rolloutPercent, h.rolloutPercentHigher) / 100
    const salt = h.saltMode === "custom" ? `${h.flagKey}:v2` : h.flagKey
    const def: FlagDef = {
      default: "control",
      rules: [
        // Rule 0: enterprise + region in ["in", "us"]
        { when: { plan: ["enterprise"], attributes: { region: ["in", "us"] } }, value: "rule-0" },
        // Rule 1: pro or enterprise + beta === true
        { when: { plan: ["pro", "enterprise"], attributes: { beta: true } }, value: "rule-1" },
      ],
      rollout: {
        percent: p1,
        value: "treatment",
        ...(h.saltMode === "custom" ? { salt } : {}),
      },
    }
    const subject: FlagSubject = {
      id: h.subjectId,
      ...(h.subjectPlan !== null ? { plan: h.subjectPlan } : {}),
      attributes: {
        region: h.subjectRegion,
        beta: h.subjectBeta,
      },
    }
    const override: { value: FlagValue } | undefined =
      h.overrideMode === "none"
        ? undefined
        : h.overrideMode === "valid"
          ? { value: h.overrideVal }
          : { value: 12345 } // wrong type for string flag
    return { flagKey: h.flagKey, def, subject, override, salt, p1, p2 }
  },
  model: (h): FlagObs => {
    const computeExpected = (): FlagResult<string> => {
      if (h.override && typeof h.override.value === "string") {
        return { value: h.override.value, reason: "override" }
      }
      const plan = h.subject.plan
      const region = h.subject.attributes?.region
      const beta = h.subject.attributes?.beta
      // Rule 0
      if (plan === "enterprise" && (region === "in" || region === "us")) {
        return { value: "rule-0", reason: "rule", rule: 0 }
      }
      // Rule 1
      if ((plan === "pro" || plan === "enterprise") && beta === true) {
        return { value: "rule-1", reason: "rule", rule: 1 }
      }
      // Rollout
      const b = bucket(h.salt, h.subject.id)
      if (b < Math.round(h.p1 * 100)) {
        return { value: "treatment", reason: "rollout" }
      }
      return { value: "control", reason: "default" }
    }
    return {
      result: computeExpected(),
      bucketDeterministic: true,
      bucketInRange: true,
      zeroNeverRollsOut: true,
      fullAlwaysRollsOut: true,
      rolloutMonotonic: true,
      validationOk: true,
    }
  },
  reached: (h) => {
    const out: string[] = []
    if (h.p1 === 0) out.push("rollout-zero")
    if (h.p1 === 100) out.push("rollout-full")
    if (h.override && typeof h.override.value !== "string") out.push("mismatched-override")
    if (h.override && typeof h.override.value === "string") {
      out.push("override-wins")
      return out
    }
    const rules = h.def.rules ?? []
    if (rules[0] && matchesRule(rules[0], h.subject)) {
      out.push("rule-0-wins")
      return out
    }
    if (rules[1] && matchesRule(rules[1], h.subject)) {
      out.push("rule-1-wins")
      return out
    }
    const b = bucket(h.salt, h.subject.id)
    if (b < Math.round(h.p1 * 100)) {
      out.push("rollout-hit")
    } else {
      out.push("rollout-miss", "default-fallback")
    }
    return out
  },
  driver: (h, observe) => {
    // Validate defineFlags accepts valid def and rejects bad ones
    let validationOk = true
    try {
      defineFlags({ [h.flagKey]: h.def })
    } catch {
      validationOk = false
    }
    const expectBadValue = (fn: () => unknown) => {
      try {
        fn()
        return false
      } catch (err) {
        return err instanceof DobbyKitDbError && err.code === "BAD_VALUE"
      }
    }
    validationOk =
      validationOk &&
      expectBadValue(() =>
        defineFlags({
          badRule: { default: false, rules: [{ when: { plan: ["pro"] }, value: "yes" }] },
        }),
      ) &&
      expectBadValue(() =>
        defineFlags({
          badRolloutType: { default: 1, rollout: { percent: 50, value: true } },
        }),
      ) &&
      expectBadValue(() =>
        defineFlags({
          negPct: { default: false, rollout: { percent: -0.01, value: true } },
        }),
      ) &&
      expectBadValue(() =>
        defineFlags({
          overPct: { default: false, rollout: { percent: 100.01, value: true } },
        }),
      ) &&
      expectBadValue(() =>
        defineFlags({
          nanPct: { default: false, rollout: { percent: Number.NaN, value: true } },
        }),
      )

    const b1 = bucket(h.salt, h.subject.id)
    const b2 = bucket(h.salt, h.subject.id)
    const bucketDeterministic = b1 === b2
    const bucketInRange = Number.isInteger(b1) && b1 >= 0 && b1 < 10_000

    const result = evaluateFlag<string>(h.flagKey, h.def, h.subject, h.override)

    // Rollout boundary & monotonicity checks on pure rollout-only definitions
    const zeroDef: FlagDef = {
      default: "control",
      rollout: { percent: 0, value: "treatment", salt: h.salt },
    }
    const fullDef: FlagDef = {
      default: "control",
      rollout: { percent: 100, value: "treatment", salt: h.salt },
    }
    const p1Def: FlagDef = {
      default: "control",
      rollout: { percent: h.p1, value: "treatment", salt: h.salt },
    }
    const p2Def: FlagDef = {
      default: "control",
      rollout: { percent: h.p2, value: "treatment", salt: h.salt },
    }
    const rZero = evaluateFlag<string>(h.flagKey, zeroDef, h.subject)
    const rFull = evaluateFlag<string>(h.flagKey, fullDef, h.subject)
    const rP1 = evaluateFlag<string>(h.flagKey, p1Def, h.subject)
    const rP2 = evaluateFlag<string>(h.flagKey, p2Def, h.subject)

    observe("flags", {
      result,
      bucketDeterministic,
      bucketInRange,
      zeroNeverRollsOut: rZero.reason === "default" && rZero.value === "control",
      fullAlwaysRollsOut: rFull.reason === "rollout" && rFull.value === "treatment",
      rolloutMonotonic: !(rP1.reason === "rollout" && rP2.reason !== "rollout"),
      validationOk,
    })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "flags")?.value as FlagObs | undefined
    if (!actual) return violation("flags", "missing flags observation", "flags precedence")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation("flags", "flags invariant broken", "flags precedence", {
        actual,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "rule overrides explicit subject override",
      law: "flags precedence",
      history: { constructed: "override beats matching rule and 100% rollout" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "flags"
            ? {
                ...o,
                value: {
                  ...(o.value as FlagObs),
                  result: { value: "rule-0", reason: "rule", rule: 0 },
                },
              }
            : o,
        ),
    },
  ],
})

// ---- law 3: stateful createEntitlements on PGlite --------------------------------------------------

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

const ENT_PLANS = definePlans({
  free: { features: ["export"], limits: { seats: 1, credits: 5 } },
  pro: { features: ["export", "sso"], limits: { seats: 5, credits: 20 } },
  enterprise: {
    features: ["export", "sso", "audit"],
    limits: { seats: Number.POSITIVE_INFINITY, credits: 100 },
  },
})
const PLAN_ORDER = ["free", "pro", "enterprise"] as const
type PlanName = (typeof PLAN_ORDER)[number]
type FeatureName = "export" | "sso" | "audit"
type LimitName = "seats" | "credits"

type EntStep = {
  op:
    | "setPlan"
    | "grantPromo"
    | "grantFeature"
    | "revokeFeature"
    | "setLimit"
    | "consume"
    | "advanceDays"
  plan: PlanName
  feature: FeatureName
  limitKey: LimitName
  amount: number // 1..25 for consume, 0..25 or -1 (null/unlimited) for setLimit, 1..5 for days
}

type EntHistory = {
  steps: EntStep[]
}

type StepObs = {
  plan: PlanName
  features: FeatureName[]
  seatsLimit: number | "inf"
  creditsLimit: number | "inf"
  consumeOk: boolean | null
  consumeUsed: number | null
  consumeRemaining: number | "inf" | null
}

type EntObs = {
  trace: StepObs[]
}

let sharedEntPg:
  | Promise<{
      pg: PGlite
      db: ReturnType<typeof fromDrizzle>
      tables: ReturnType<typeof pgc.entitlementTables>
    }>
  | undefined

function getEntPg() {
  if (!sharedEntPg) {
    sharedEntPg = (async () => {
      const pg = new PGlite()
      const audit = pgc.auditLog()
      const tables = pgc.entitlementTables()
      await pg.exec(pgDdl(audit))
      await pg.exec(pgDdl(tables.subjectPlans))
      await pg.exec(pgDdl(tables.entitlementOverrides))
      await pg.exec(pgDdl(tables.usageCounters))
      const db = fromDrizzle(drizzlePglite(pg), {
        dialect: "pg",
        atomicity: "transaction",
        audit,
      })
      return { pg, db, tables }
    })()
  }
  return sharedEntPg
}

const encNum = (n: number): number | "inf" => (Number.isFinite(n) ? n : "inf")

function runEntModel(steps: EntStep[]): { trace: StepObs[]; states: string[] } {
  const states = new Set<string>()
  let clockMs = Date.UTC(2026, 10, 1, 12, 0, 0) // 2026-11-01T12:00:00Z
  let manualPlan: PlanName | null = null
  const promos: Array<{ plan: PlanName; expiresAtMs: number }> = []
  const featureOverrides: Array<{ key: FeatureName; granted: boolean }> = []
  const limitOverrides: Array<{ key: LimitName; value: number }> = []
  const usage = new Map<string, number>()

  const resolveNow = () => {
    const activePlans = new Set<PlanName>()
    if (manualPlan) activePlans.add(manualPlan)
    for (const p of promos) {
      if (p.expiresAtMs > clockMs) {
        activePlans.add(p.plan)
        states.add("promo-active")
      } else {
        states.add("promo-expired")
      }
    }
    let plan: PlanName = "free"
    for (const candidate of PLAN_ORDER) {
      if (activePlans.has(candidate)) plan = candidate
    }
    const def = ENT_PLANS[plan]
    const features = new Set<FeatureName>(def.features as readonly FeatureName[])
    const limits: Record<LimitName, number> = {
      seats: def.limits.seats,
      credits: def.limits.credits,
    }
    // Newest override wins per key
    const seenF = new Set<FeatureName>()
    for (let i = featureOverrides.length - 1; i >= 0; i--) {
      const ov = featureOverrides[i]
      if (!ov || seenF.has(ov.key)) continue
      seenF.add(ov.key)
      if (ov.granted) features.add(ov.key)
      else features.delete(ov.key)
    }
    const seenL = new Set<LimitName>()
    for (let i = limitOverrides.length - 1; i >= 0; i--) {
      const ov = limitOverrides[i]
      if (!ov || seenL.has(ov.key)) continue
      seenL.add(ov.key)
      limits[ov.key] = ov.value
    }
    return { plan, features: [...features].sort() as FeatureName[], limits }
  }

  const trace: StepObs[] = []
  for (const s of steps) {
    let consumeOk: boolean | null = null
    let consumeUsed: number | null = null
    let consumeRemaining: number | "inf" | null = null

    if (s.op === "setPlan") {
      manualPlan = s.plan
    } else if (s.op === "grantPromo") {
      const days = Math.max(1, (Math.abs(s.amount) % 5) + 1)
      promos.push({ plan: s.plan, expiresAtMs: clockMs + days * 86_400_000 })
    } else if (s.op === "grantFeature") {
      featureOverrides.push({ key: s.feature, granted: true })
      states.add("feature-override")
    } else if (s.op === "revokeFeature") {
      featureOverrides.push({ key: s.feature, granted: false })
      states.add("feature-override")
    } else if (s.op === "setLimit") {
      const val = s.amount < 0 ? Number.POSITIVE_INFINITY : s.amount
      limitOverrides.push({ key: s.limitKey, value: val })
      states.add("limit-override")
    } else if (s.op === "advanceDays") {
      const days = Math.max(1, (Math.abs(s.amount) % 5) + 1)
      clockMs += days * 86_400_000
      states.add("day-rollover")
    } else if (s.op === "consume") {
      const n = Math.max(1, Math.abs(s.amount))
      const cur = resolveNow()
      const lim = cur.limits[s.limitKey]
      const period = periodOf(s.limitKey === "credits" ? "day" : "total", new Date(clockMs))
      const uKey = `${s.limitKey}|${period}`
      const prev = usage.get(uKey) ?? 0
      if (!Number.isFinite(lim) || prev + n <= lim) {
        const next = prev + n
        usage.set(uKey, next)
        consumeOk = true
        consumeUsed = next
        consumeRemaining = encNum(Math.max(0, lim - next))
        states.add("consume-ok")
      } else {
        consumeOk = false
        consumeUsed = prev
        consumeRemaining = encNum(Math.max(0, lim - prev))
        states.add("consume-rejected")
      }
    }

    const snap = resolveNow()
    trace.push({
      plan: snap.plan,
      features: snap.features,
      seatsLimit: encNum(snap.limits.seats),
      creditsLimit: encNum(snap.limits.credits),
      consumeOk,
      consumeUsed,
      consumeRemaining,
    })
  }
  return { trace, states: [...states] }
}

oracleProperty({
  id: "db-entitlements/stateful plans overrides and usage limits",
  owns: ["packages/db/src/entitlements.ts#createEntitlements"],
  law: {
    statement:
      "createEntitlements resolves the highest active plan across manual and promotional sources, lapses promotional grants at exact expiry, applies newest unexpired feature/limit overrides, and enforces usage limits atomically across day and total periods.",
    authority: "packages/db/src/entitlements.ts JSDoc.",
    limits: "Single subject per sequence on in-process PGlite with deterministic UTC clock.",
  },
  histories: {
    arbitrary: fc.record({
      steps: fc.array(
        fc.record({
          op: fc.constantFrom(
            "setPlan" as const,
            "grantPromo" as const,
            "grantFeature" as const,
            "revokeFeature" as const,
            "setLimit" as const,
            "consume" as const,
            "advanceDays" as const,
          ),
          plan: fc.constantFrom(...PLAN_ORDER),
          feature: fc.constantFrom("export" as const, "sso" as const, "audit" as const),
          limitKey: fc.constantFrom("seats" as const, "credits" as const),
          amount: fc.integer({ min: -1, max: 25 }),
        }),
        { minLength: 1, maxLength: 8 },
      ),
    }),
    states: [
      "promo-active",
      "promo-expired",
      "feature-override",
      "limit-override",
      "consume-ok",
      "consume-rejected",
      "day-rollover",
    ],
    measured: [],
    runs: 50,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "promo grants pro then expires after day rollover",
        enters: ["promo-active", "promo-expired", "day-rollover", "consume-ok", "consume-rejected"],
        build: (): EntHistory => ({
          steps: [
            { op: "grantPromo", plan: "pro", feature: "sso", limitKey: "credits", amount: 1 },
            { op: "consume", plan: "pro", feature: "sso", limitKey: "credits", amount: 10 },
            { op: "advanceDays", plan: "pro", feature: "sso", limitKey: "credits", amount: 2 },
            { op: "consume", plan: "free", feature: "sso", limitKey: "credits", amount: 6 },
          ],
        }),
      },
      {
        name: "feature and limit overrides beat plan defaults",
        enters: ["feature-override", "limit-override", "consume-ok", "consume-rejected"],
        build: (): EntHistory => ({
          steps: [
            { op: "setPlan", plan: "pro", feature: "sso", limitKey: "seats", amount: 1 },
            { op: "revokeFeature", plan: "pro", feature: "sso", limitKey: "seats", amount: 1 },
            { op: "grantFeature", plan: "pro", feature: "audit", limitKey: "seats", amount: 1 },
            { op: "setLimit", plan: "pro", feature: "audit", limitKey: "seats", amount: 2 },
            { op: "consume", plan: "pro", feature: "audit", limitKey: "seats", amount: 2 },
            { op: "consume", plan: "pro", feature: "audit", limitKey: "seats", amount: 1 },
          ],
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h): EntObs => ({ trace: runEntModel(h.steps).trace }),
  reached: (h) => runEntModel(h.steps).states,
  driver: async (h, observe) => {
    const { pg, db, tables } = await getEntPg()
    await pg.exec(
      'truncate table "subject_plans", "entitlement_overrides", "usage_counters", "audit_log"',
    )
    let clockMs = Date.UTC(2026, 10, 1, 12, 0, 0)
    const ent = createEntitlements(db, {
      plans: ENT_PLANS,
      default: "free",
      tables,
      periods: { seats: "total", credits: "day" },
      now: () => new Date(clockMs),
    })
    const actor = { type: "user" as const, id: "admin-1" }
    const subject = "org-1"
    const trace: StepObs[] = []

    for (const s of h.steps) {
      let consumeOk: boolean | null = null
      let consumeUsed: number | null = null
      let consumeRemaining: number | "inf" | null = null

      if (s.op === "setPlan") {
        await ent.setPlan(subject, s.plan, { actor })
      } else if (s.op === "grantPromo") {
        const days = Math.max(1, (Math.abs(s.amount) % 5) + 1)
        await ent.grantPromotional(subject, s.plan, {
          actor,
          expiresAt: new Date(clockMs + days * 86_400_000),
        })
      } else if (s.op === "grantFeature") {
        await ent.grant(subject, s.feature, { actor })
      } else if (s.op === "revokeFeature") {
        await ent.revoke(subject, s.feature, { actor })
      } else if (s.op === "setLimit") {
        await ent.setLimit(subject, s.limitKey, s.amount < 0 ? null : s.amount, { actor })
      } else if (s.op === "advanceDays") {
        const days = Math.max(1, (Math.abs(s.amount) % 5) + 1)
        clockMs += days * 86_400_000
      } else if (s.op === "consume") {
        const n = Math.max(1, Math.abs(s.amount))
        const res = await ent.consume(subject, s.limitKey, n)
        consumeOk = res.ok
        consumeUsed = res.used
        consumeRemaining = encNum(res.remaining)
      }

      const resolved = await ent.get(subject)
      trace.push({
        plan: resolved.plan,
        features: [...resolved.features].sort() as FeatureName[],
        seatsLimit: encNum(resolved.limits.seats),
        creditsLimit: encNum(resolved.limits.credits),
        consumeOk,
        consumeUsed,
        consumeRemaining,
      })
    }

    observe("entitlements", { trace })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "entitlements")?.value as EntObs | undefined
    if (!actual) return violation("entitlements", "missing observation", "stateful entitlements")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation("entitlements", "entitlements state mismatch", "stateful entitlements", {
        actual,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "allows consume past limit",
      law: "stateful entitlements",
      history: { constructed: "feature and limit overrides beat plan defaults" },
      corrupt: (t) =>
        t.map((o) => {
          if (o.checkpoint !== "entitlements") return o
          const val = o.value as EntObs
          const lastIdx = val.trace.length - 1
          return {
            ...o,
            value: {
              trace: val.trace.map((step, i) =>
                i === lastIdx ? { ...step, consumeOk: true } : step,
              ),
            },
          }
        }),
    },
  ],
})
