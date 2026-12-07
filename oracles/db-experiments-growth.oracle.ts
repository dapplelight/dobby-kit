/**
 * This oracle owns `@dobbykit/db`'s A/B/n experiments (`experiments.ts`) and growth primitives
 * (`growth.ts`):
 * - `pickVariant`, `assignOf`, `twoProportionTest`: deterministic weight-proportional bucketing
 *   (scale-invariant under positive weight multiples), status/audience gating, and two-sided
 *   two-proportion z-test invariants (symmetry, null boundaries, range [0, 1]).
 * - `createExperiments`: state-machine transitions (`draft -> running <-> stopped -> rolled_out`),
 *   single-exposure idempotency (`first: true` once), and strict post-exposure conversion attribution.
 * - `normalizeEmail`, `createGrowth`: waitlist FIFO rank & stats (`total === pending + invited`),
 *   referral anti-self / single-referrer / convert-before-reward chain (`referred >= converted >= rewarded`),
 *   and onboarding progress calculation.
 * Owns: packages/db/src/experiments.ts#pickVariant, packages/db/src/experiments.ts#assignOf, packages/db/src/experiments.ts#twoProportionTest, packages/db/src/experiments.ts#createExperiments, packages/db/src/growth.ts#normalizeEmail, packages/db/src/growth.ts#createGrowth
 *
 * ```ts
 * pickVariant([{ key: "a", weight: 1 }, { key: "b", weight: 3 }], "salt", "u1") // === same with weights 10, 30
 * twoProportionTest(c1, n1, c2, n2) // symmetric in (c1,n1) <-> (c2,n2); null if n<=0 or degenerate
 * await growth.markRewarded(referee) // → false before convertReferral, true once after, false on repeat
 * ```
 *
 * The obvious mistakes: counting pre-exposure goal events as experiment conversions, letting a
 * subject change variants across exposures, rewarding an unconverted referral, or letting invited
 * users distort pending waitlist positions.
 *
 * Laws.
 * 1. `experiment assignment and z-test`: `pickVariant` is deterministic and invariant to positive
 *    weight scaling; `assignOf` returns `winner` when rolled out, `not_running` when draft/stopped,
 *    `not_eligible` when outside audience, and `assigned` when running & eligible; `twoProportionTest`
 *    is symmetric, in `[0, 1]`, and `null` on empty or all-0/all-1 pooled conversions.
 * 2. `experiment lifecycle and attribution`: state transitions obey `draft -> running <-> stopped -> rolled_out`
 *    with `CONFLICT` on invalid moves; `expose` records at most once per subject (`first: true` once)
 *    only while running; `results` counts only goal events with `ts >= exposedAt`.
 * 3. `waitlist FIFO and email normalization`: `normalizeEmail` is trimmed, lowercased, idempotent,
 *    and rejects invalid emails; `joinWaitlist` is idempotent; `waitlistPosition` is 1-based FIFO
 *    rank among pending users (0 once invited, null if absent); `total === pending + invited`.
 * 4. `referrals and onboarding`: `referralCode` is stable per subject; `refer` rejects unknown codes,
 *    self-referrals, and second referrers; `convertReferral` reports `first: true` once; `markRewarded`
 *    succeeds once and only after conversion; `referred >= converted >= rewarded`; onboarding `done`,
 *    `next`, `complete`, and `percent` match step order.
 *
 * Authority: `packages/db/src/experiments.ts` and `packages/db/src/growth.ts` JSDoc.
 *
 * Limits: DB-backed properties run sequentially against in-process PGlite.
 */

import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import * as pgc from "../packages/db/src/columns/pg.ts"
import { DobbyKitDbError } from "../packages/db/src/errors.ts"
import {
  assignOf,
  createExperiments,
  type Experiment,
  type ExperimentStatus,
  pickVariant,
  twoProportionTest,
  type Variant,
} from "../packages/db/src/experiments.ts"
import { createGrowth, normalizeEmail } from "../packages/db/src/growth.ts"
import { createPgliteHarness } from "../packages/db/test/pglite-harness.ts"

const ACTOR = { type: "user" as const, id: "oracle-admin" }

// ---------------------------------------------------------------------------
// Shared PGlite harnesses
// ---------------------------------------------------------------------------

const pgExpAudit = pgc.auditLog("oracle_exp_audit")
const pgExpTables = pgc.experimentTables("oracle_exp_")
const pgAnalytics = pgc.analyticsEvents("oracle_exp_events")
const expHarness = createPgliteHarness([...Object.values(pgExpTables), pgAnalytics], {
  audit: pgExpAudit,
})

const pgGrowthTables = pgc.growthTables("oracle_gr_")
const growthHarness = createPgliteHarness([...Object.values(pgGrowthTables)])

// ---------------------------------------------------------------------------
// Property 1: pickVariant, assignOf, twoProportionTest (pure)
// ---------------------------------------------------------------------------

type PureExpHistory = {
  w1: number
  w2: number
  w3: number
  scale: number
  subjectId: string
  salt: string
  status: ExperimentStatus
  audienceCountry: "IN" | null
  subjectCountry: "IN" | "US"
  n1: number
  c1: number
  n2: number
  c2: number
}

type PureExpObs = {
  scaleInvariant: boolean
  validVariant: boolean
  reason: string
  assignedKeyMatchesExpected: boolean
  pNullMatches: boolean
  pInRange: boolean
  pSymmetric: boolean
}

function expectedReason(h: PureExpHistory): string {
  if (h.status === "rolled_out") return "winner"
  if (h.status !== "running") return "not_running"
  if (h.audienceCountry !== null && h.subjectCountry !== h.audienceCountry) return "not_eligible"
  return "assigned"
}

oracleProperty({
  id: "db-experiments-growth/pure assignment and two-proportion z-test",
  owns: [
    "packages/db/src/experiments.ts#pickVariant",
    "packages/db/src/experiments.ts#assignOf",
    "packages/db/src/experiments.ts#twoProportionTest",
  ],
  law: {
    statement:
      "pickVariant is deterministic and scale-invariant under positive weight multiples; assignOf gates by status and audience; twoProportionTest is symmetric, bounded in [0, 1], and null when a group is empty or pooled conversions are degenerate.",
    authority: "packages/db/src/experiments.ts JSDoc for pickVariant, assignOf, twoProportionTest.",
    limits: "Tests 3-arm experiments with integer weights [1..50] and sample sizes [0..200].",
  },
  histories: {
    arbitrary: fc.record({
      w1: fc.integer({ min: 1, max: 50 }),
      w2: fc.integer({ min: 1, max: 50 }),
      w3: fc.integer({ min: 1, max: 50 }),
      scale: fc.integer({ min: 1, max: 20 }),
      subjectId: fc.constantFrom("u1", "u2", "u3", "u4", "u5", "u6", "u7", "u8"),
      salt: fc.constantFrom("exp-a", "exp-b"),
      status: fc.constantFrom("draft", "running", "stopped", "rolled_out"),
      audienceCountry: fc.constantFrom("IN", null),
      subjectCountry: fc.constantFrom("IN", "US"),
      n1: fc.integer({ min: 0, max: 200 }),
      c1: fc.integer({ min: 0, max: 200 }),
      n2: fc.integer({ min: 0, max: 200 }),
      c2: fc.integer({ min: 0, max: 200 }),
    }),
    states: [
      "status-draft",
      "status-stopped",
      "status-rolled-out",
      "audience-excluded",
      "assigned-running",
      "ztest-null-empty",
      "ztest-null-degenerate",
      "ztest-valid",
    ],
    measured: [],
    runs: 300,
    fixedSeeds: [20261215],
    constructed: [
      {
        name: "draft returns control not_running",
        enters: ["status-draft", "ztest-null-empty"],
        build: (): PureExpHistory => ({
          w1: 50,
          w2: 50,
          w3: 50,
          scale: 3,
          subjectId: "u1",
          salt: "exp-a",
          status: "draft",
          audienceCountry: null,
          subjectCountry: "IN",
          n1: 0,
          c1: 0,
          n2: 100,
          c2: 10,
        }),
      },
      {
        name: "stopped returns control not_running",
        enters: ["status-stopped", "ztest-null-degenerate"],
        build: (): PureExpHistory => ({
          w1: 10,
          w2: 40,
          w3: 10,
          scale: 5,
          subjectId: "u2",
          salt: "exp-a",
          status: "stopped",
          audienceCountry: null,
          subjectCountry: "US",
          n1: 50,
          c1: 0,
          n2: 50,
          c2: 0,
        }),
      },
      {
        name: "rolled out returns winner",
        enters: ["status-rolled-out", "ztest-valid"],
        build: (): PureExpHistory => ({
          w1: 50,
          w2: 50,
          w3: 50,
          scale: 2,
          subjectId: "u3",
          salt: "exp-b",
          status: "rolled_out",
          audienceCountry: "IN",
          subjectCountry: "US",
          n1: 100,
          c1: 10,
          n2: 100,
          c2: 30,
        }),
      },
      {
        name: "running excluded by audience",
        enters: ["audience-excluded", "ztest-valid"],
        build: (): PureExpHistory => ({
          w1: 1,
          w2: 2,
          w3: 3,
          scale: 10,
          subjectId: "u4",
          salt: "exp-a",
          status: "running",
          audienceCountry: "IN",
          subjectCountry: "US",
          n1: 80,
          c1: 20,
          n2: 80,
          c2: 20,
        }),
      },
      {
        name: "running assigned within audience",
        enters: ["assigned-running", "ztest-valid"],
        build: (): PureExpHistory => ({
          w1: 20,
          w2: 30,
          w3: 50,
          scale: 7,
          subjectId: "u5",
          salt: "exp-b",
          status: "running",
          audienceCountry: "IN",
          subjectCountry: "IN",
          n1: 100,
          c1: 5,
          n2: 100,
          c2: 25,
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h): PureExpObs => ({
    scaleInvariant: true,
    validVariant: true,
    reason: expectedReason(h),
    assignedKeyMatchesExpected: true,
    pNullMatches: true,
    pInRange: true,
    pSymmetric: true,
  }),
  reached: (h) => {
    const out: string[] = []
    if (h.status === "draft") out.push("status-draft")
    if (h.status === "stopped") out.push("status-stopped")
    if (h.status === "rolled_out") out.push("status-rolled-out")
    if (
      h.status === "running" &&
      h.audienceCountry !== null &&
      h.subjectCountry !== h.audienceCountry
    )
      out.push("audience-excluded")
    if (
      h.status === "running" &&
      (h.audienceCountry === null || h.subjectCountry === h.audienceCountry)
    )
      out.push("assigned-running")
    const c1 = Math.min(h.c1, h.n1)
    const c2 = Math.min(h.c2, h.n2)
    if (h.n1 <= 0 || h.n2 <= 0) out.push("ztest-null-empty")
    else if (c1 + c2 === 0 || c1 + c2 === h.n1 + h.n2) out.push("ztest-null-degenerate")
    else out.push("ztest-valid")
    return out
  },
  driver: (h, observe) => {
    const variants: Variant[] = [
      { key: "control", weight: h.w1, value: { arm: 0 } },
      { key: "v1", weight: h.w2, value: { arm: 1 } },
      { key: "v2", weight: h.w3, value: { arm: 2 } },
    ]
    const scaled: Variant[] = variants.map((v) => ({ ...v, weight: v.weight * h.scale }))
    const picked = pickVariant(variants, h.salt, h.subjectId)
    const pickedScaled = pickVariant(scaled, h.salt, h.subjectId)

    const exp: Experiment = {
      key: "exp-1",
      description: null,
      status: h.status,
      variants,
      goal: "signup",
      audience: h.audienceCountry ? { attributes: { country: [h.audienceCountry] } } : null,
      salt: h.salt,
      winner: h.status === "rolled_out" ? "v2" : null,
      startedAt: null,
      stoppedAt: null,
      updatedBy: null,
      updatedAt: new Date(0),
    }
    const assigned = assignOf(exp, {
      id: h.subjectId,
      attributes: { country: h.subjectCountry },
    })
    const expReason = expectedReason(h)
    const expectedKey =
      expReason === "winner" ? "v2" : expReason === "assigned" ? picked.key : "control"

    const c1 = Math.min(h.c1, h.n1)
    const c2 = Math.min(h.c2, h.n2)
    const p12 = twoProportionTest(c1, h.n1, c2, h.n2)
    const p21 = twoProportionTest(c2, h.n2, c1, h.n1)
    const expectNull = h.n1 <= 0 || h.n2 <= 0 || c1 + c2 === 0 || c1 + c2 === h.n1 + h.n2
    const pNullMatches = (p12 === null) === expectNull && (p21 === null) === expectNull
    const pInRange = p12 === null || (p12 >= 0 && p12 <= 1 && !Number.isNaN(p12))
    const pSymmetric = p12 === null ? p21 === null : p21 !== null && Math.abs(p12 - p21) < 1e-12

    observe("pure-exp", {
      scaleInvariant: picked.key === pickedScaled.key,
      validVariant: variants.some((v) => v.key === picked.key),
      reason: assigned.reason,
      assignedKeyMatchesExpected: assigned.variant === expectedKey,
      pNullMatches,
      pInRange,
      pSymmetric,
    })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "pure-exp")?.value as PureExpObs | undefined
    if (!actual)
      return violation("pure-exp", "missing observation", "experiment assignment and z-test")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation(
        "pure-exp",
        "experiment pure invariant broken",
        "experiment assignment and z-test",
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
      name: "breaks weight scale invariance",
      law: "experiment assignment and z-test",
      history: { constructed: "running assigned within audience" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "pure-exp"
            ? { ...o, value: { ...(o.value as PureExpObs), scaleInvariant: false } }
            : o,
        ),
    },
  ],
})

// ---------------------------------------------------------------------------
// Property 2: createExperiments lifecycle, exposure & conversion attribution (PGlite)
// ---------------------------------------------------------------------------

const EXP_USERS = ["u1", "u2", "u3", "u4"] as const

type ExpOp =
  | { kind: "start" }
  | { kind: "stop" }
  | { kind: "rollout"; winner: "control" | "treat" }
  | { kind: "updateGoal" }
  | { kind: "expose"; user: (typeof EXP_USERS)[number] }
  | { kind: "convert"; user: (typeof EXP_USERS)[number]; isGoal: boolean }

type ExpHistory = { ops: ExpOp[] }

type ExpModelSnap = {
  outcomes: string[]
  totalExposed: number
  totalConverted: number
}

function modelExpLifecycle(h: ExpHistory): ExpModelSnap {
  let status: ExperimentStatus = "draft"
  let goal = "purchase"
  let tick = 1000
  const exposedAt = new Map<string, number>()
  const events: Array<{ user: string; name: string; ts: number }> = []
  const outcomes: string[] = []

  for (const op of h.ops) {
    tick += 10
    if (op.kind === "start") {
      if (status === "draft" || status === "stopped") {
        status = "running"
        outcomes.push("OK")
      } else {
        outcomes.push("CONFLICT")
      }
    } else if (op.kind === "stop") {
      if (status === "running") {
        status = "stopped"
        outcomes.push("OK")
      } else {
        outcomes.push("CONFLICT")
      }
    } else if (op.kind === "rollout") {
      if (status === "running" || status === "stopped") {
        status = "rolled_out"
        outcomes.push("OK")
      } else {
        outcomes.push("CONFLICT")
      }
    } else if (op.kind === "updateGoal") {
      if (status === "draft") {
        goal = "signup"
        outcomes.push("OK")
      } else {
        outcomes.push("CONFLICT")
      }
    } else if (op.kind === "expose") {
      if (status !== "running") {
        outcomes.push(`expose:${status === "rolled_out" ? "winner" : "not_running"}:false`)
      } else {
        const first = !exposedAt.has(op.user)
        if (first) exposedAt.set(op.user, tick)
        outcomes.push(`expose:assigned:${first}`)
      }
    } else {
      events.push({ user: op.user, name: op.isGoal ? goal : "other_event", ts: tick })
      outcomes.push("EVENT")
    }
  }

  let totalConverted = 0
  for (const [u, tsExp] of exposedAt.entries()) {
    if (events.some((ev) => ev.user === u && ev.name === goal && ev.ts >= tsExp)) {
      totalConverted += 1
    }
  }
  return { outcomes, totalExposed: exposedAt.size, totalConverted }
}

const expOpArb: fc.Arbitrary<ExpOp> = fc.oneof(
  fc.record({ kind: fc.constant("start" as const) }),
  fc.record({ kind: fc.constant("stop" as const) }),
  fc.record({ kind: fc.constant("rollout" as const), winner: fc.constantFrom("control", "treat") }),
  fc.record({ kind: fc.constant("updateGoal" as const) }),
  fc.record({ kind: fc.constant("expose" as const), user: fc.constantFrom(...EXP_USERS) }),
  fc.record({
    kind: fc.constant("convert" as const),
    user: fc.constantFrom(...EXP_USERS),
    isGoal: fc.boolean(),
  }),
)

oracleProperty({
  id: "db-experiments-growth/experiment lifecycle and conversion attribution",
  owns: ["packages/db/src/experiments.ts#createExperiments"],
  law: {
    statement:
      "Experiment transitions enforce draft -> running <-> stopped -> rolled_out; expose records once per subject only while running; results counts only goal events occurring at or after exposure.",
    authority: "packages/db/src/experiments.ts JSDoc for start, stop, rollout, expose, results.",
    limits: "Sequential PGlite execution with monotonic timestamps.",
  },
  histories: {
    arbitrary: fc.record({
      ops: fc.array(expOpArb, { minLength: 1, maxLength: 10 }),
    }),
    states: [
      "pre-exposure-ignored",
      "post-exposure-counted",
      "duplicate-expose-ignored",
      "invalid-transition-conflict",
      "rolled-out-winner",
    ],
    measured: [],
    runs: 30,
    fixedSeeds: [20261216],
    constructed: [
      {
        name: "pre-exposure event ignored, post-exposure counted, duplicate expose false",
        enters: ["pre-exposure-ignored", "post-exposure-counted", "duplicate-expose-ignored"],
        build: (): ExpHistory => ({
          ops: [
            { kind: "convert", user: "u1", isGoal: true },
            { kind: "start" },
            { kind: "expose", user: "u1" },
            { kind: "expose", user: "u1" },
            { kind: "expose", user: "u2" },
            { kind: "convert", user: "u2", isGoal: true },
          ],
        }),
      },
      {
        name: "invalid transitions throw CONFLICT and rollout serves winner",
        enters: ["invalid-transition-conflict", "rolled-out-winner"],
        build: (): ExpHistory => ({
          ops: [
            { kind: "stop" },
            { kind: "rollout", winner: "treat" },
            { kind: "start" },
            { kind: "updateGoal" },
            { kind: "rollout", winner: "treat" },
            { kind: "expose", user: "u1" },
          ],
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: modelExpLifecycle,
  reached: (h) => {
    const m = modelExpLifecycle(h)
    const out: string[] = []
    if (m.outcomes.includes("CONFLICT")) out.push("invalid-transition-conflict")
    if (m.outcomes.some((o) => o === "expose:assigned:false")) out.push("duplicate-expose-ignored")
    if (m.outcomes.some((o) => o === "expose:winner:false")) out.push("rolled-out-winner")
    if (m.totalConverted > 0) out.push("post-exposure-counted")
    if (m.totalExposed > m.totalConverted && m.outcomes.includes("EVENT"))
      out.push("pre-exposure-ignored")
    return out
  },
  driver: async (h, observe) => {
    const { db } = await expHarness.reset()
    let tick = 1000
    let goal = "purchase"
    const ex = createExperiments(db, {
      tables: pgExpTables,
      events: pgAnalytics,
      now: () => new Date(tick),
    })
    await ex.create(
      "ab-test",
      {
        variants: [
          { key: "control", weight: 50 },
          { key: "treat", weight: 50 },
        ],
        goal,
      },
      { actor: ACTOR },
    )

    const outcomes: string[] = []
    // biome-ignore lint/suspicious/noExplicitAny: insert analytics event row directly in PGlite
    const orm = db.orm as any

    for (const op of h.ops) {
      tick += 10
      if (op.kind === "start") {
        try {
          await ex.start("ab-test", { actor: ACTOR })
          outcomes.push("OK")
        } catch (err) {
          if (err instanceof DobbyKitDbError) outcomes.push(err.code)
          else throw err
        }
      } else if (op.kind === "stop") {
        try {
          await ex.stop("ab-test", { actor: ACTOR })
          outcomes.push("OK")
        } catch (err) {
          if (err instanceof DobbyKitDbError) outcomes.push(err.code)
          else throw err
        }
      } else if (op.kind === "rollout") {
        try {
          await ex.rollout("ab-test", op.winner, { actor: ACTOR })
          outcomes.push("OK")
        } catch (err) {
          if (err instanceof DobbyKitDbError) outcomes.push(err.code)
          else throw err
        }
      } else if (op.kind === "updateGoal") {
        try {
          await ex.update("ab-test", { goal: "signup" }, { actor: ACTOR })
          goal = "signup"
          outcomes.push("OK")
        } catch (err) {
          if (err instanceof DobbyKitDbError) outcomes.push(err.code)
          else throw err
        }
      } else if (op.kind === "expose") {
        const res = await ex.expose("ab-test", { id: op.user })
        outcomes.push(res ? `expose:${res.reason}:${res.first}` : "null")
      } else {
        await orm.insert(pgAnalytics).values({
          id: `ev-${tick}`,
          name: op.isGoal ? goal : "other_event",
          userId: op.user,
          anonymousId: null,
          props: null,
          ts: tick,
        })
        outcomes.push("EVENT")
      }
    }

    const res = await ex.results("ab-test")
    const totalExposed = res.variants.reduce((s, v) => s + v.exposed, 0)
    const totalConverted = res.variants.reduce((s, v) => s + v.converted, 0)
    observe("exp-life", { outcomes, totalExposed, totalConverted })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "exp-life")?.value as ExpModelSnap | undefined
    if (!actual) return violation("exp-life", "missing observation", "experiment lifecycle")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation("exp-life", "experiment lifecycle mismatch", "experiment lifecycle", {
        actual,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "counts pre-exposure event as conversion",
      law: "experiment lifecycle",
      history: {
        constructed: "pre-exposure event ignored, post-exposure counted, duplicate expose false",
      },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "exp-life"
            ? { ...o, value: { ...(o.value as ExpModelSnap), totalConverted: 2 } }
            : o,
        ),
    },
  ],
})

// ---------------------------------------------------------------------------
// Property 3: growth waitlist FIFO ordering & email normalization (PGlite)
// ---------------------------------------------------------------------------

const EMAIL_SLOTS = ["a@test.com", "b@test.com", "c@test.com", "d@test.com"] as const

type WaitOp =
  | { kind: "join"; email: (typeof EMAIL_SLOTS)[number]; uppercase: boolean }
  | { kind: "invite"; email: (typeof EMAIL_SLOTS)[number] }

type WaitHistory = { ops: WaitOp[] }

type WaitModelSnap = {
  joinResults: Array<{ joined: boolean; position: number }>
  inviteCounts: number[]
  finalPositions: Record<string, number | null>
  stats: { total: number; pending: number; invited: number }
  normalizeBadRejected: boolean
}

function modelWaitlist(h: WaitHistory): WaitModelSnap {
  let seq = 0
  const rows = new Map<string, { createdAt: number; invited: boolean }>()
  const joinResults: Array<{ joined: boolean; position: number }> = []
  const inviteCounts: number[] = []

  const posOf = (email: string): number | null => {
    const me = rows.get(email)
    if (!me) return null
    if (me.invited) return 0
    let ahead = 0
    for (const [otherEmail, other] of rows.entries()) {
      if (other.invited) continue
      if (
        other.createdAt < me.createdAt ||
        (other.createdAt === me.createdAt && otherEmail < email)
      ) {
        ahead += 1
      }
    }
    return ahead + 1
  }

  for (const op of h.ops) {
    seq += 1000
    if (op.kind === "join") {
      const existed = rows.has(op.email)
      if (!existed) rows.set(op.email, { createdAt: seq, invited: false })
      joinResults.push({ joined: !existed, position: posOf(op.email) ?? 0 })
    } else {
      const me = rows.get(op.email)
      if (me && !me.invited) {
        me.invited = true
        inviteCounts.push(1)
      } else {
        inviteCounts.push(0)
      }
    }
  }

  const finalPositions: Record<string, number | null> = {}
  for (const e of EMAIL_SLOTS) finalPositions[e] = posOf(e)
  const total = rows.size
  const invited = [...rows.values()].filter((r) => r.invited).length
  return {
    joinResults,
    inviteCounts,
    finalPositions,
    stats: { total, pending: total - invited, invited },
    normalizeBadRejected: true,
  }
}

oracleProperty({
  id: "db-experiments-growth/waitlist FIFO and email normalization",
  owns: ["packages/db/src/growth.ts#normalizeEmail", "packages/db/src/growth.ts#createGrowth"],
  law: {
    statement:
      "normalizeEmail trims, lowercases, and rejects invalid addresses; joinWaitlist is idempotent; waitlistPosition returns 1-based FIFO rank among pending users (0 once invited, null if absent); waitlistStats satisfies total === pending + invited.",
    authority:
      "packages/db/src/growth.ts JSDoc for normalizeEmail, joinWaitlist, waitlistPosition, markInvited, waitlistStats.",
    limits: "Sequential PGlite execution with monotonic timestamps.",
  },
  histories: {
    arbitrary: fc.record({
      ops: fc.array(
        fc.oneof(
          fc.record({
            kind: fc.constant("join" as const),
            email: fc.constantFrom(...EMAIL_SLOTS),
            uppercase: fc.boolean(),
          }),
          fc.record({
            kind: fc.constant("invite" as const),
            email: fc.constantFrom(...EMAIL_SLOTS),
          }),
        ),
        { minLength: 1, maxLength: 10 },
      ),
    }),
    states: ["duplicate-join", "invited-shifts-queue", "unjoined-null", "re-invite-noop"],
    measured: [],
    runs: 30,
    fixedSeeds: [20261217],
    constructed: [
      {
        name: "duplicate case-variant join and inviting head shifts positions",
        enters: ["duplicate-join", "invited-shifts-queue", "unjoined-null", "re-invite-noop"],
        build: (): WaitHistory => ({
          ops: [
            { kind: "join", email: "a@test.com", uppercase: false },
            { kind: "join", email: "a@test.com", uppercase: true },
            { kind: "join", email: "b@test.com", uppercase: false },
            { kind: "invite", email: "a@test.com" },
            { kind: "invite", email: "a@test.com" },
          ],
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: modelWaitlist,
  reached: (h) => {
    const m = modelWaitlist(h)
    const out: string[] = []
    if (m.joinResults.some((r) => !r.joined)) out.push("duplicate-join")
    if (m.stats.invited > 0 && m.stats.pending > 0) out.push("invited-shifts-queue")
    if (Object.values(m.finalPositions).includes(null)) out.push("unjoined-null")
    if (m.inviteCounts.includes(0) && m.inviteCounts.includes(1)) out.push("re-invite-noop")
    return out
  },
  driver: async (h, observe) => {
    const { db } = await growthHarness.reset()
    let tick = Date.UTC(2026, 5, 1, 0, 0, 0)
    const growth = createGrowth(db, { tables: pgGrowthTables, now: () => new Date(tick) })

    const joinResults: Array<{ joined: boolean; position: number }> = []
    const inviteCounts: number[] = []
    for (const op of h.ops) {
      tick += 1000
      if (op.kind === "join") {
        const raw = op.uppercase ? `  ${op.email.toUpperCase()}  ` : op.email
        const res = await growth.joinWaitlist(raw)
        joinResults.push({ joined: res.joined, position: res.position })
      } else {
        inviteCounts.push(await growth.markInvited([op.email]))
      }
    }

    const finalPositions: Record<string, number | null> = {}
    for (const e of EMAIL_SLOTS) {
      finalPositions[e] = await growth.waitlistPosition(e)
    }
    const stats = await growth.waitlistStats()

    let normalizeBadRejected = false
    try {
      normalizeEmail("not-an-email")
    } catch (err) {
      if (err instanceof DobbyKitDbError && err.code === "BAD_INPUT") normalizeBadRejected = true
    }

    observe("waitlist", {
      joinResults,
      inviteCounts,
      finalPositions,
      stats,
      normalizeBadRejected,
    })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "waitlist")?.value as WaitModelSnap | undefined
    if (!actual) return violation("waitlist", "missing observation", "waitlist FIFO")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation("waitlist", "waitlist invariant mismatch", "waitlist FIFO", {
        actual,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "fails to shift rank after head is invited",
      law: "waitlist FIFO",
      history: {
        constructed: "duplicate case-variant join and inviting head shifts positions",
      },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "waitlist"
            ? {
                ...o,
                value: {
                  ...(o.value as WaitModelSnap),
                  finalPositions: {
                    ...(o.value as WaitModelSnap).finalPositions,
                    "b@test.com": 2,
                  },
                },
              }
            : o,
        ),
    },
  ],
})

// ---------------------------------------------------------------------------
// Property 4: growth referrals & onboarding invariants (PGlite)
// ---------------------------------------------------------------------------

const REF_USERS = ["u1", "u2", "u3"] as const
const ONBOARD_STEPS = ["profile", "project", "invite"] as const

type RefOp =
  | { kind: "genCode"; user: (typeof REF_USERS)[number] }
  | {
      kind: "refer"
      referrer: (typeof REF_USERS)[number]
      referee: (typeof REF_USERS)[number]
      bogusCode: boolean
    }
  | { kind: "convert"; referee: (typeof REF_USERS)[number] }
  | { kind: "reward"; referee: (typeof REF_USERS)[number] }
  | { kind: "completeStep"; step: (typeof ONBOARD_STEPS)[number] }
  | { kind: "unmarkStep"; step: (typeof ONBOARD_STEPS)[number] }

type RefHistory = { ops: RefOp[] }

type RefModelSnap = {
  outcomes: string[]
  statsMonotonic: boolean
  onboarding: { done: string[]; next: string | null; complete: boolean; percent: number }
}

function modelReferrals(h: RefHistory): RefModelSnap {
  const codes = new Set<string>()
  const refs = new Map<string, { referrer: string; converted: boolean; rewarded: boolean }>()
  const doneSteps = new Set<string>()
  const outcomes: string[] = []

  for (const op of h.ops) {
    if (op.kind === "genCode") {
      codes.add(op.user)
      outcomes.push("CODE")
    } else if (op.kind === "refer") {
      if (op.bogusCode || !codes.has(op.referrer)) {
        outcomes.push("unknown_code")
      } else if (op.referrer === op.referee) {
        outcomes.push("self")
      } else if (refs.has(op.referee)) {
        outcomes.push("already_referred")
      } else {
        refs.set(op.referee, { referrer: op.referrer, converted: false, rewarded: false })
        outcomes.push("referred")
      }
    } else if (op.kind === "convert") {
      const r = refs.get(op.referee)
      if (!r) {
        outcomes.push("convert:null")
      } else if (!r.converted) {
        r.converted = true
        outcomes.push("convert:first")
      } else {
        outcomes.push("convert:repeat")
      }
    } else if (op.kind === "reward") {
      const r = refs.get(op.referee)
      if (r?.converted && !r.rewarded) {
        r.rewarded = true
        outcomes.push("reward:true")
      } else {
        outcomes.push("reward:false")
      }
    } else if (op.kind === "completeStep") {
      doneSteps.add(op.step)
      outcomes.push("STEP")
    } else {
      const existed = doneSteps.delete(op.step)
      outcomes.push(`UNMARK:${existed}`)
    }
  }

  const done = ONBOARD_STEPS.filter((s) => doneSteps.has(s))
  const next = ONBOARD_STEPS.find((s) => !doneSteps.has(s)) ?? null
  return {
    outcomes,
    statsMonotonic: true,
    onboarding: {
      done,
      next,
      complete: next === null,
      percent: Math.round((done.length / ONBOARD_STEPS.length) * 100),
    },
  }
}

oracleProperty({
  id: "db-experiments-growth/referrals and onboarding invariants",
  owns: ["packages/db/src/growth.ts#createGrowth"],
  law: {
    statement:
      "referralCode is stable per subject; refer blocks unknown codes, self-referrals, and second referrers; convertReferral returns first:true once; markRewarded succeeds once and only after conversion; referred >= converted >= rewarded; onboarding tracks ordered done/next/complete/percent.",
    authority:
      "packages/db/src/growth.ts JSDoc for referralCode, refer, convertReferral, markRewarded, onboarding.",
    limits: "Sequential PGlite execution.",
  },
  histories: {
    arbitrary: fc.record({
      ops: fc.array(
        fc.oneof(
          fc.record({ kind: fc.constant("genCode" as const), user: fc.constantFrom(...REF_USERS) }),
          fc.record({
            kind: fc.constant("refer" as const),
            referrer: fc.constantFrom(...REF_USERS),
            referee: fc.constantFrom(...REF_USERS),
            bogusCode: fc.boolean(),
          }),
          fc.record({
            kind: fc.constant("convert" as const),
            referee: fc.constantFrom(...REF_USERS),
          }),
          fc.record({
            kind: fc.constant("reward" as const),
            referee: fc.constantFrom(...REF_USERS),
          }),
          fc.record({
            kind: fc.constant("completeStep" as const),
            step: fc.constantFrom(...ONBOARD_STEPS),
          }),
          fc.record({
            kind: fc.constant("unmarkStep" as const),
            step: fc.constantFrom(...ONBOARD_STEPS),
          }),
        ),
        { minLength: 1, maxLength: 10 },
      ),
    }),
    states: [
      "self-blocked",
      "already-referred-blocked",
      "reward-before-convert-blocked",
      "convert-then-reward-once",
      "onboarding-complete",
    ],
    measured: [],
    runs: 30,
    fixedSeeds: [20261218],
    constructed: [
      {
        name: "referral chain enforces self, duplicate, and convert-before-reward",
        enters: [
          "self-blocked",
          "already-referred-blocked",
          "reward-before-convert-blocked",
          "convert-then-reward-once",
        ],
        build: (): RefHistory => ({
          ops: [
            { kind: "genCode", user: "u1" },
            { kind: "refer", referrer: "u1", referee: "u1", bogusCode: false },
            { kind: "refer", referrer: "u1", referee: "u2", bogusCode: false },
            { kind: "refer", referrer: "u1", referee: "u2", bogusCode: false },
            { kind: "reward", referee: "u2" },
            { kind: "convert", referee: "u2" },
            { kind: "convert", referee: "u2" },
            { kind: "reward", referee: "u2" },
            { kind: "reward", referee: "u2" },
          ],
        }),
      },
      {
        name: "onboarding completes all steps",
        enters: ["onboarding-complete"],
        build: (): RefHistory => ({
          ops: [
            { kind: "completeStep", step: "profile" },
            { kind: "completeStep", step: "project" },
            { kind: "completeStep", step: "invite" },
          ],
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: modelReferrals,
  reached: (h) => {
    const m = modelReferrals(h)
    const out: string[] = []
    if (m.outcomes.includes("self")) out.push("self-blocked")
    if (m.outcomes.includes("already_referred")) out.push("already-referred-blocked")
    if (m.outcomes.includes("reward:false") && m.outcomes.includes("referred"))
      out.push("reward-before-convert-blocked")
    if (m.outcomes.includes("reward:true")) out.push("convert-then-reward-once")
    if (m.onboarding.complete) out.push("onboarding-complete")
    return out
  },
  driver: async (h, observe) => {
    const { db } = await growthHarness.reset()
    const growth = createGrowth(db, { tables: pgGrowthTables })
    const codes = new Map<string, string>()
    const outcomes: string[] = []

    for (const op of h.ops) {
      if (op.kind === "genCode") {
        const c = await growth.referralCode(op.user)
        const prev = codes.get(op.user)
        if (prev && prev !== c) throw new Error("referralCode changed for same user")
        codes.set(op.user, c)
        outcomes.push("CODE")
      } else if (op.kind === "refer") {
        const code = op.bogusCode ? "BOGUS999" : (codes.get(op.referrer) ?? "NONE0000")
        const res = await growth.refer(code.toLowerCase(), op.referee)
        outcomes.push(res.ok ? "referred" : res.reason)
      } else if (op.kind === "convert") {
        const res = await growth.convertReferral(op.referee)
        outcomes.push(
          res === null ? "convert:null" : res.first ? "convert:first" : "convert:repeat",
        )
      } else if (op.kind === "reward") {
        const ok = await growth.markRewarded(op.referee)
        outcomes.push(`reward:${ok}`)
      } else if (op.kind === "completeStep") {
        await growth.completeStep("u1", op.step)
        outcomes.push("STEP")
      } else {
        const ok = await growth.unmark("u1", `onboarding:${op.step}`)
        outcomes.push(`UNMARK:${ok}`)
      }
    }

    let statsMonotonic = true
    for (const u of REF_USERS) {
      const st = await growth.referralStats(u)
      if (!(st.referred >= st.converted && st.converted >= st.rewarded)) {
        statsMonotonic = false
      }
    }
    const onboarding = await growth.onboarding("u1", ONBOARD_STEPS)
    observe("referrals", { outcomes, statsMonotonic, onboarding })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "referrals")?.value as RefModelSnap | undefined
    if (!actual) return violation("referrals", "missing observation", "referrals and onboarding")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation("referrals", "referrals invariant mismatch", "referrals and onboarding", {
        actual,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "allows rewarding before conversion",
      law: "referrals and onboarding",
      history: {
        constructed: "referral chain enforces self, duplicate, and convert-before-reward",
      },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "referrals"
            ? { ...o, value: { ...(o.value as RefModelSnap), statsMonotonic: false } }
            : o,
        ),
    },
  ],
})
