/**
 * This oracle owns `@dobbykit/payments`'s double-entry ledger contract: `toEntries` validates and
 * builds balanced integer minor-unit legs, and `post` writes them atomically with `txId`
 * idempotency and optional balance floors.
 * Owns: packages/payments/src/ledger.ts#post, packages/payments/src/ledger.ts#toEntries
 *
 * ```ts
 * await post(store, { txId: "t1", kind: "topup", legs: transfer("wallet:u1", "bank", 500, "INR") }) // → true; balances sum to 0
 * await post(store, { txId: "t1", kind: "topup", legs: transfer("wallet:u1", "bank", 500, "INR") }) // → false; replay is a no-op
 * await post(store, { txId: "t2", kind: "spend", legs: transfer("revenue", "wallet:u1", 600, "INR") }, { floor: { "wallet:u1": 0 } }) // → throws INSUFFICIENT_BALANCE; balances unchanged
 * toEntries({ txId: "t3", kind: "bad", legs: [{ account: "a", amount: 100, currency: "INR" }] }) // → throws UNBALANCED
 * ```
 *
 * The obvious ledger implementation updates balances per leg and checks floors only after writing,
 * or lets a duplicate `txId` apply twice. Both break conservation or let a floored account dip
 * negative when an error or replay lands.
 *
 * Laws. `conservation and idempotency`: for every sequence of balanced transactions (including
 * replayed `txId`s and transactions guarded by floors), every account balance equals the independent
 * model's running total, every currency's sum across all accounts is 0, a duplicate `txId` returns
 * `false` without altering any balance, and any spend that would drop a floored account below its
 * `min` throws `INSUFFICIENT_BALANCE` without writing any leg. `invalid transactions`: `toEntries`
 * rejects any transaction with fewer than 2 legs, a zero or non-safe-integer amount, or a non-zero
 * per-currency sum with `UNBALANCED` or `BAD_INPUT`.
 *
 * Authority: `packages/payments/src/ledger.ts` JSDoc ("signed amounts sum to zero per currency",
 * "posting the same transaction twice is a no-op", "writes nothing and throws INSUFFICIENT_BALANCE").
 *
 * Limits: exercises `memoryStore()` sequentially; concurrent SQL/Postgres floor races are covered
 * separately by `packages/payments/test/floor.test.ts`.
 */

import { type Observation, oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { PaymentsError } from "../packages/payments/src/errors.ts"
import {
  balance,
  post,
  type Transaction,
  toEntries,
  transfer,
} from "../packages/payments/src/ledger.ts"
import { memoryStore } from "../packages/payments/src/store.ts"

const ACCOUNTS = ["wallet:u1", "wallet:u2", "revenue", "bank"] as const
const CURRENCIES = ["INR", "USD"] as const

type Step = {
  txId: string
  debit: (typeof ACCOUNTS)[number]
  credit: (typeof ACCOUNTS)[number]
  amount: number
  currency: (typeof CURRENCIES)[number]
  floorMin: number | null
}

type History = { steps: Step[] }
type StepResult = { ok: true; posted: boolean } | { ok: false; code: string }
type LedgerSnap = {
  results: StepResult[]
  balances: Record<string, number>
}

const balKey = (account: string, currency: string) => `${account}|${currency}`

function modelLedger(h: History): LedgerSnap {
  const seen = new Set<string>()
  const bal = new Map<string, number>()
  const get = (a: string, c: string) => bal.get(balKey(a, c)) ?? 0
  const results: StepResult[] = []

  for (const s of h.steps) {
    if (seen.has(s.txId)) {
      results.push({ ok: true, posted: false })
      continue
    }
    if (s.floorMin !== null && s.credit !== s.debit) {
      const next = get(s.credit, s.currency) - s.amount
      if (next < s.floorMin) {
        results.push({ ok: false, code: "INSUFFICIENT_BALANCE" })
        continue
      }
    }
    seen.add(s.txId)
    bal.set(balKey(s.debit, s.currency), get(s.debit, s.currency) + s.amount)
    bal.set(balKey(s.credit, s.currency), get(s.credit, s.currency) - s.amount)
    results.push({ ok: true, posted: true })
  }

  const balances: Record<string, number> = {}
  for (const a of ACCOUNTS) {
    for (const c of CURRENCIES) {
      balances[balKey(a, c)] = get(a, c)
    }
  }
  return { results, balances }
}

async function driverLedger(h: History, observe: (c: string, v: unknown) => void) {
  const store = memoryStore()
  const results: StepResult[] = []

  for (const s of h.steps) {
    const tx: Transaction = {
      txId: s.txId,
      kind: "transfer",
      legs: transfer(s.debit, s.credit, s.amount, s.currency),
    }
    const opts = s.floorMin !== null ? { floor: { [s.credit]: s.floorMin } } : {}
    try {
      const posted = await post(store, tx, opts)
      results.push({ ok: true, posted })
    } catch (err) {
      const code = err instanceof PaymentsError ? err.code : String(err)
      results.push({ ok: false, code })
    }
  }

  const balances: Record<string, number> = {}
  for (const a of ACCOUNTS) {
    for (const c of CURRENCIES) {
      balances[balKey(a, c)] = await balance(store, a, c)
    }
  }
  observe("ledger", { results, balances })
}

const getSnap = (obs: ReadonlyArray<Observation>) =>
  obs.find((o) => o.checkpoint === "ledger")?.value as LedgerSnap

const stepArb: fc.Arbitrary<Step> = fc.record({
  txId: fc.constantFrom("tx1", "tx2", "tx3", "tx4", "tx5", "tx6"),
  debit: fc.constantFrom(...ACCOUNTS),
  credit: fc.constantFrom(...ACCOUNTS),
  amount: fc.integer({ min: 1, max: 1000 }),
  currency: fc.constantFrom(...CURRENCIES),
  floorMin: fc.option(fc.constantFrom(-100, 0, 100), { nil: null }),
})

oracleProperty({
  id: "payments-ledger/conservation and idempotency",
  owns: ["packages/payments/src/ledger.ts#post"],
  law: {
    statement:
      "For every sequence of balanced transfers, per-currency balances sum to 0, replaying a txId returns false without changing balances, and any spend that would breach a floor throws INSUFFICIENT_BALANCE without writing any leg.",
    authority:
      "packages/payments/src/ledger.ts JSDoc: double-entry conservation, txId idempotency, and atomic floor enforcement.",
    limits:
      "Runs sequentially against memoryStore(); concurrent SQL floor races are tested in floor.test.ts.",
  },
  histories: {
    arbitrary: fc.record({ steps: fc.array(stepArb, { minLength: 1, maxLength: 10 }) }),
    states: ["duplicate txId", "floor breach", "floor allowed", "multi-currency"],
    measured: [],
    runs: 300,
    fixedSeeds: [20261206],
    constructed: [
      {
        name: "duplicate txId is a no-op",
        enters: ["duplicate txId"],
        build: (): History => ({
          steps: [
            {
              txId: "tx1",
              debit: "wallet:u1",
              credit: "bank",
              amount: 500,
              currency: "INR",
              floorMin: null,
            },
            {
              txId: "tx1",
              debit: "wallet:u1",
              credit: "bank",
              amount: 500,
              currency: "INR",
              floorMin: null,
            },
          ],
        }),
      },
      {
        name: "floor blocks overspend",
        enters: ["floor breach"],
        build: (): History => ({
          steps: [
            {
              txId: "tx1",
              debit: "wallet:u1",
              credit: "bank",
              amount: 200,
              currency: "INR",
              floorMin: null,
            },
            {
              txId: "tx2",
              debit: "revenue",
              credit: "wallet:u1",
              amount: 300,
              currency: "INR",
              floorMin: 0,
            },
          ],
        }),
      },
      {
        name: "floor allows exact spend to zero",
        enters: ["floor allowed"],
        build: (): History => ({
          steps: [
            {
              txId: "tx1",
              debit: "wallet:u1",
              credit: "bank",
              amount: 200,
              currency: "INR",
              floorMin: null,
            },
            {
              txId: "tx2",
              debit: "revenue",
              credit: "wallet:u1",
              amount: 200,
              currency: "INR",
              floorMin: 0,
            },
          ],
        }),
      },
      {
        name: "two currencies stay independent",
        enters: ["multi-currency"],
        build: (): History => ({
          steps: [
            {
              txId: "tx1",
              debit: "wallet:u1",
              credit: "bank",
              amount: 500,
              currency: "INR",
              floorMin: null,
            },
            {
              txId: "tx2",
              debit: "wallet:u1",
              credit: "bank",
              amount: 100,
              currency: "USD",
              floorMin: null,
            },
          ],
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: modelLedger,
  reached: (h) => {
    const out: string[] = []
    const seen = new Set<string>()
    const bal = new Map<string, number>()
    const curs = new Set<string>()
    for (const s of h.steps) {
      curs.add(s.currency)
      if (seen.has(s.txId)) {
        out.push("duplicate txId")
        continue
      }
      const cur = bal.get(balKey(s.credit, s.currency)) ?? 0
      if (s.floorMin !== null && s.credit !== s.debit) {
        if (cur - s.amount < s.floorMin) {
          out.push("floor breach")
          continue
        }
        out.push("floor allowed")
      }
      seen.add(s.txId)
      bal.set(balKey(s.debit, s.currency), (bal.get(balKey(s.debit, s.currency)) ?? 0) + s.amount)
      bal.set(balKey(s.credit, s.currency), cur - s.amount)
    }
    if (curs.size >= 2) out.push("multi-currency")
    return out
  },
  driver: driverLedger,
  check: (_h, obs, expected) => {
    const actual = getSnap(obs)
    for (const c of CURRENCIES) {
      const sum = ACCOUNTS.reduce((acc, a) => acc + (actual.balances[balKey(a, c)] ?? 0), 0)
      if (sum !== 0) {
        return violation(
          "ledger",
          `currency ${c} balances sum to ${sum}, expected 0`,
          "conservation and idempotency",
          {
            actual: actual.balances,
            expected: expected.balances,
          },
        )
      }
    }
    if (JSON.stringify(actual.results) !== JSON.stringify(expected.results)) {
      return violation(
        "ledger",
        "step outcomes differed from model",
        "conservation and idempotency",
        {
          actual: actual.results,
          expected: expected.results,
        },
      )
    }
    if (JSON.stringify(actual.balances) !== JSON.stringify(expected.balances)) {
      return violation(
        "ledger",
        "final balances differed from model",
        "conservation and idempotency",
        {
          actual: actual.balances,
          expected: expected.balances,
        },
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "duplicate txId applied twice",
      law: "conservation and idempotency",
      history: { constructed: "duplicate txId is a no-op" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "ledger"
            ? {
                ...o,
                value: {
                  ...(o.value as LedgerSnap),
                  results: [
                    { ok: true, posted: true },
                    { ok: true, posted: true },
                  ],
                },
              }
            : o,
        ),
    },
    {
      name: "floor breach allowed through",
      law: "conservation and idempotency",
      history: { constructed: "floor blocks overspend" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "ledger"
            ? {
                ...o,
                value: {
                  ...(o.value as LedgerSnap),
                  balances: {
                    ...(o.value as LedgerSnap).balances,
                    "wallet:u1|INR": -100,
                    "revenue|INR": 300,
                  },
                },
              }
            : o,
        ),
    },
  ],
})

// ---- law: invalid transactions rejected by toEntries ------------------------------------------------

type BadTxHistory =
  | { kind: "too-few-legs"; amount: number }
  | { kind: "zero-amount" }
  | { kind: "float-amount"; amount: number }
  | { kind: "unbalanced"; a: number; b: number }

oracleProperty({
  id: "payments-ledger/invalid transactions rejected",
  owns: ["packages/payments/src/ledger.ts#toEntries"],
  law: {
    statement:
      "toEntries throws UNBALANCED for fewer than 2 legs or non-zero per-currency sums, and BAD_INPUT for zero or non-integer amounts.",
    authority: "packages/payments/src/ledger.ts#toEntries JSDoc.",
    limits: "Tests single-currency invalid shapes.",
  },
  histories: {
    arbitrary: fc.oneof<BadTxHistory>(
      fc.record({
        kind: fc.constant("too-few-legs" as const),
        amount: fc.integer({ min: 1, max: 500 }),
      }),
      fc.record({ kind: fc.constant("zero-amount" as const) }),
      fc.record({
        kind: fc.constant("float-amount" as const),
        amount: fc.constantFrom(1.5, 0.1, Number.NaN, Number.POSITIVE_INFINITY),
      }),
      fc
        .record({
          kind: fc.constant("unbalanced" as const),
          a: fc.integer({ min: 1, max: 500 }),
          b: fc.integer({ min: 1, max: 500 }),
        })
        .filter((x) => x.a !== x.b),
    ),
    states: ["too-few-legs", "zero-amount", "float-amount", "unbalanced"],
    measured: [],
    runs: 150,
    fixedSeeds: [20261206],
    constructed: [
      {
        name: "single leg",
        enters: ["too-few-legs"],
        build: (): BadTxHistory => ({ kind: "too-few-legs", amount: 100 }),
      },
      {
        name: "zero leg",
        enters: ["zero-amount"],
        build: (): BadTxHistory => ({ kind: "zero-amount" }),
      },
      {
        name: "fractional leg",
        enters: ["float-amount"],
        build: (): BadTxHistory => ({ kind: "float-amount", amount: 1.5 }),
      },
      {
        name: "unbalanced pair",
        enters: ["unbalanced"],
        build: (): BadTxHistory => ({ kind: "unbalanced", a: 100, b: 90 }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => (h.kind === "too-few-legs" || h.kind === "unbalanced" ? "UNBALANCED" : "BAD_INPUT"),
  reached: (h) => [h.kind],
  driver: (h, observe) => {
    const tx: Transaction =
      h.kind === "too-few-legs"
        ? { txId: "bad", kind: "t", legs: [{ account: "a", amount: h.amount, currency: "INR" }] }
        : h.kind === "zero-amount"
          ? {
              txId: "bad",
              kind: "t",
              legs: [
                { account: "a", amount: 0, currency: "INR" },
                { account: "b", amount: 0, currency: "INR" },
              ],
            }
          : h.kind === "float-amount"
            ? {
                txId: "bad",
                kind: "t",
                legs: [
                  { account: "a", amount: h.amount, currency: "INR" },
                  { account: "b", amount: -h.amount, currency: "INR" },
                ],
              }
            : {
                txId: "bad",
                kind: "t",
                legs: [
                  { account: "a", amount: h.a, currency: "INR" },
                  { account: "b", amount: -h.b, currency: "INR" },
                ],
              }
    try {
      toEntries(tx)
      observe("code", "ACCEPTED")
    } catch (err) {
      observe("code", err instanceof PaymentsError ? err.code : String(err))
    }
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "code")?.value
    if (actual !== expected) {
      return violation(
        "code",
        `got ${String(actual)}, expected ${expected}`,
        "invalid transactions rejected",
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
      name: "accepts unbalanced tx",
      law: "invalid transactions rejected",
      history: { constructed: "unbalanced pair" },
      corrupt: (t) => t.map((o) => (o.checkpoint === "code" ? { ...o, value: "ACCEPTED" } : o)),
    },
  ],
})
