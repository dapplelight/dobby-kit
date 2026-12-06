/**
 * This oracle owns `@dobbykit/ai`'s spend-cap invariants across `createBudgetLedger` and
 * `createExtractor`: reservations must never exceed global or per-key caps, a refused per-key
 * reservation must release its global hold, and `createExtractor` must enforce spend caps cleanly
 * against both modern (`reserve`) and older (`canSpend`-only, including legacy boolean `canSpend`)
 * database/ledger implementations.
 * Owns: packages/ai/src/budget.ts#createBudgetLedger, packages/ai/src/extract.ts#createExtractor
 *
 * ```ts
 * // Modern ledger (reserve): global & per-key caps hold; refused key releases global hold
 * await ledger.reserve(0.6, now, "u1") // → { ok: false, limit: "key" }; global spent unchanged
 * // Older DB ledger (canSpend returning boolean, no reserve):
 * await extractor.extract({ ... }) // → succeeds when under cap; throws BUDGET_EXCEEDED (429) when over cap
 * ```
 *
 * When `@dobbykit/ai` and `@dobbykit/db` differ in version, an older ledger may omit `reserve` or
 * return a plain boolean from `canSpend`. Checking `verdict.ok` on a boolean `true` evaluates to
 * `undefined` and refuses every call even when the cap has room.
 *
 * Laws. `ledger reserve and rollback`: for every sequence of reserve/settle steps against
 * `createBudgetLedger`, a refusal leaves both global and per-key spend unchanged, a settled spend
 * equals actual cost, and no accepted reservation ever pushes global or per-key spend over cap.
 * `mixed version extractor enforcement`: for every ledger version (`modern-reserve`,
 * `verdict-canspend`, `legacy-boolean-canspend`) and budget state (`under-cap`, `over-cap`),
 * `createExtractor` allows calls under cap and throws `BUDGET_EXCEEDED` (429) over cap.
 *
 * Authority: Ticket #3068 ("Spend cap works when AI and database packages differ in version");
 * `packages/ai/src/budget.ts` and `packages/ai/src/extract.ts` JSDoc.
 *
 * Limits: tests in-memory `memoryBudgetStore()` and deterministic fake providers.
 */

import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { z } from "zod"
import { type BudgetLedger, createBudgetLedger } from "../packages/ai/src/budget.ts"
import { AiError, BUDGET_EXCEEDED } from "../packages/ai/src/errors.ts"
import { createExtractor } from "../packages/ai/src/extract.ts"
import type { Provider } from "../packages/ai/src/types.ts"

// ---- law 1: ledger reserve and rollback -------------------------------------------------------------

type LedgerStep = {
  key: "u1" | "u2"
  estimateCents: number
  actualCents: number
}

type LedgerHistory = {
  globalCapCents: number
  perKeyCapCents: number
  steps: LedgerStep[]
}

type LedgerObs = {
  outcomes: Array<"ok" | "global" | "key">
  globalCents: number
  u1Cents: number
  u2Cents: number
}

oracleProperty({
  id: "ai-budget/ledger reserve and rollback",
  owns: ["packages/ai/src/budget.ts#createBudgetLedger"],
  law: {
    statement:
      "createBudgetLedger never allows a reservation that exceeds global or per-key caps, rolls back the global hold if per-key reserve fails, and settles each accepted reservation to its actual cost.",
    authority: "packages/ai/src/budget.ts#createBudgetLedger JSDoc.",
    limits: "Uses integer cent amounts on memoryBudgetStore() at a fixed timestamp.",
  },
  histories: {
    arbitrary: fc.record({
      globalCapCents: fc.integer({ min: 50, max: 300 }),
      perKeyCapCents: fc.integer({ min: 20, max: 150 }),
      steps: fc.array(
        fc.record({
          key: fc.constantFrom("u1" as const, "u2" as const),
          estimateCents: fc.integer({ min: 10, max: 120 }),
          actualCents: fc.integer({ min: 0, max: 120 }),
        }),
        { minLength: 1, maxLength: 8 },
      ),
    }),
    states: ["accepted", "key-refused", "global-refused"],
    measured: [],
    runs: 250,
    fixedSeeds: [20261206],
    constructed: [
      {
        name: "per-key refusal rolls back global hold",
        enters: ["key-refused", "accepted"],
        build: (): LedgerHistory => ({
          globalCapCents: 100,
          perKeyCapCents: 50,
          steps: [
            { key: "u1", estimateCents: 60, actualCents: 60 },
            { key: "u2", estimateCents: 50, actualCents: 50 },
          ],
        }),
      },
      {
        name: "global cap stops second user",
        enters: ["accepted", "global-refused"],
        build: (): LedgerHistory => ({
          globalCapCents: 80,
          perKeyCapCents: 100,
          steps: [
            { key: "u1", estimateCents: 50, actualCents: 50 },
            { key: "u2", estimateCents: 40, actualCents: 40 },
          ],
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h): LedgerObs => {
    let g = 0
    const byKey = { u1: 0, u2: 0 }
    const outcomes: Array<"ok" | "global" | "key"> = []
    for (const s of h.steps) {
      if (g + s.estimateCents > h.globalCapCents) {
        outcomes.push("global")
        continue
      }
      if (byKey[s.key] + s.estimateCents > h.perKeyCapCents) {
        outcomes.push("key")
        continue
      }
      g += s.actualCents
      byKey[s.key] += s.actualCents
      outcomes.push("ok")
    }
    return { outcomes, globalCents: g, u1Cents: byKey.u1, u2Cents: byKey.u2 }
  },
  reached: (h) => {
    const out = new Set<string>()
    let g = 0
    const byKey = { u1: 0, u2: 0 }
    for (const s of h.steps) {
      if (g + s.estimateCents > h.globalCapCents) {
        out.add("global-refused")
        continue
      }
      if (byKey[s.key] + s.estimateCents > h.perKeyCapCents) {
        out.add("key-refused")
        continue
      }
      out.add("accepted")
      g += s.actualCents
      byKey[s.key] += s.actualCents
    }
    return [...out]
  },
  driver: async (h, observe) => {
    const ledger = createBudgetLedger(h.globalCapCents / 100, 3600, {
      perKeyUsd: h.perKeyCapCents / 100,
    })
    const now = 1_700_000_000_000
    const outcomes: Array<"ok" | "global" | "key"> = []
    for (const s of h.steps) {
      const r = await ledger.reserve(s.estimateCents / 100, now, s.key)
      if (!r.ok) {
        outcomes.push(r.limit)
        continue
      }
      outcomes.push("ok")
      await r.settle(s.actualCents / 100)
    }
    observe("ledger", {
      outcomes,
      globalCents: Math.round((await ledger.spentUsd(now)) * 100),
      u1Cents: Math.round((await ledger.spentUsd(now, "u1")) * 100),
      u2Cents: Math.round((await ledger.spentUsd(now, "u2")) * 100),
    })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "ledger")?.value as LedgerObs | undefined
    if (!actual)
      return violation("ledger", "missing ledger observation", "ledger reserve and rollback")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation(
        "ledger",
        "budget ledger diverged from model",
        "ledger reserve and rollback",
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
      name: "leaks global hold on per-key refusal",
      law: "ledger reserve and rollback",
      history: { constructed: "per-key refusal rolls back global hold" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "ledger"
            ? {
                ...o,
                value: { ...(o.value as LedgerObs), outcomes: ["key", "global"], globalCents: 60 },
              }
            : o,
        ),
    },
  ],
})

// ---- law 2: mixed-version ledger compatibility (#3068) ----------------------------------------------

type VersionHistory = {
  ledgerKind: "modern-reserve" | "verdict-canspend" | "legacy-boolean-canspend"
  overCap: boolean
}

type VersionObs = {
  outcome: "ok" | "budget-exceeded" | "other-error"
  providerCalled: boolean
}

const schema = z.object({ ok: z.boolean() })

oracleProperty({
  id: "ai-budget/mixed version extractor enforcement",
  owns: ["packages/ai/src/extract.ts#createExtractor"],
  law: {
    statement:
      "createExtractor enforces spend caps across modern reserve ledgers, SpendVerdict canSpend ledgers, and legacy boolean canSpend ledgers: allowing calls under cap and throwing BUDGET_EXCEEDED (429) without calling the provider when over cap.",
    authority: "Ticket #3068: Spend cap works when AI and database packages differ in version.",
    limits: "Single fake provider with deterministic cost.",
  },
  histories: {
    arbitrary: fc.record({
      ledgerKind: fc.constantFrom(
        "modern-reserve" as const,
        "verdict-canspend" as const,
        "legacy-boolean-canspend" as const,
      ),
      overCap: fc.boolean(),
    }),
    states: [
      "modern-reserve-under",
      "modern-reserve-over",
      "verdict-canspend-under",
      "verdict-canspend-over",
      "legacy-boolean-canspend-under",
      "legacy-boolean-canspend-over",
    ],
    measured: [],
    runs: 120,
    fixedSeeds: [20261206],
    constructed: [
      {
        name: "modern under cap",
        enters: ["modern-reserve-under"],
        build: (): VersionHistory => ({ ledgerKind: "modern-reserve", overCap: false }),
      },
      {
        name: "modern over cap",
        enters: ["modern-reserve-over"],
        build: (): VersionHistory => ({ ledgerKind: "modern-reserve", overCap: true }),
      },
      {
        name: "verdict under cap",
        enters: ["verdict-canspend-under"],
        build: (): VersionHistory => ({ ledgerKind: "verdict-canspend", overCap: false }),
      },
      {
        name: "verdict over cap",
        enters: ["verdict-canspend-over"],
        build: (): VersionHistory => ({ ledgerKind: "verdict-canspend", overCap: true }),
      },
      {
        name: "legacy boolean under cap",
        enters: ["legacy-boolean-canspend-under"],
        build: (): VersionHistory => ({ ledgerKind: "legacy-boolean-canspend", overCap: false }),
      },
      {
        name: "legacy boolean over cap",
        enters: ["legacy-boolean-canspend-over"],
        build: (): VersionHistory => ({ ledgerKind: "legacy-boolean-canspend", overCap: true }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h): VersionObs =>
    h.overCap
      ? { outcome: "budget-exceeded", providerCalled: false }
      : { outcome: "ok", providerCalled: true },
  reached: (h) => [`${h.ledgerKind}-${h.overCap ? "over" : "under"}`],
  driver: async (h, observe) => {
    const cap = h.overCap ? 0.01 : 1.0
    const base = createBudgetLedger(cap, 3600)
    if (h.overCap) await base.record(0.05, Date.now(), "u1")

    const ledger: BudgetLedger =
      h.ledgerKind === "modern-reserve"
        ? base
        : h.ledgerKind === "verdict-canspend"
          ? ({
              windowUsd: base.windowUsd,
              spentUsd: base.spentUsd,
              remainingUsd: base.remainingUsd,
              canSpend: base.canSpend,
              record: base.record,
            } as unknown as BudgetLedger)
          : ({
              windowUsd: base.windowUsd,
              spentUsd: base.spentUsd,
              remainingUsd: base.remainingUsd,
              canSpend: async (est: number, at?: number, key?: string) =>
                (await base.canSpend(est, at, key)).ok,
              record: base.record,
            } as unknown as BudgetLedger)

    let providerCalled = false
    const provider: Provider = {
      name: "fake",
      model: "fake-1",
      pricing: { perCallUsd: 0.01 },
      async generate() {
        providerCalled = true
        return { value: { ok: true } as never, usage: { inputTokens: 10, outputTokens: 5 } }
      },
    }

    const extractor = createExtractor({ providers: [provider], ledger })
    try {
      await extractor.extract({
        schema,
        instructions: "return ok",
        input: "hi",
        budget: { key: "u1", maxCostUsd: 0.02 },
      })
      observe("extract", { outcome: "ok", providerCalled })
    } catch (err) {
      if (err instanceof AiError && err.code === BUDGET_EXCEEDED && err.status === 429) {
        observe("extract", { outcome: "budget-exceeded", providerCalled })
      } else {
        observe("extract", { outcome: "other-error", providerCalled })
      }
    }
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "extract")?.value as VersionObs | undefined
    if (!actual)
      return violation(
        "extract",
        "missing extract observation",
        "mixed version extractor enforcement",
      )
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation(
        "extract",
        "extractor spend cap failed under ledger version",
        "mixed version extractor enforcement",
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
      name: "refuses legacy boolean under cap",
      law: "mixed version extractor enforcement",
      history: { constructed: "legacy boolean under cap" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "extract"
            ? { ...o, value: { outcome: "budget-exceeded", providerCalled: false } }
            : o,
        ),
    },
  ],
})
