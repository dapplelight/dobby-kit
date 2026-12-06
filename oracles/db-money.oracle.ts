/**
 * This oracle owns `@dobbykit/db`'s integer minor-unit money algebra (`addMoney`, `subtractMoney`,
 * `sumMoney`, `compareMoney`, `formatMoney`): operations obey exact integer arithmetic, reject
 * mismatched currencies with `CURRENCY_MISMATCH`, reject non-safe-integer amounts with `BAD_MONEY`,
 * and format exact decimal strings across 0-, 2-, and 3-decimal currencies without float drift.
 * Owns: packages/db/src/money.ts#addMoney, packages/db/src/money.ts#subtractMoney, packages/db/src/money.ts#sumMoney, packages/db/src/money.ts#formatMoney
 *
 * ```ts
 * subtractMoney(addMoney(a, b), b) // → a (exact inverse for same currency)
 * addMoney({ amount: 100, currency: "INR" }, { amount: 100, currency: "USD" }) // → throws CURRENCY_MISMATCH
 * formatMoney({ amount: 123456, currency: "KWD" }, "en-US") // → contains "123.456" (3 minor digits)
 * ```
 *
 * The obvious money helper divides by `100` into a JS float before formatting or assumes every
 * currency has 2 decimals (breaking JPY = 0 and KWD/BHD = 3).
 *
 * Laws. `money algebra and formatting`: for every currency in `{INR, USD, JPY, KWD}` and safe
 * integer amounts, `addMoney` is commutative, `subtractMoney(addMoney(a, b), b) === a`, `sumMoney`
 * equals the exact integer sum, cross-currency operations throw `CURRENCY_MISMATCH`, and
 * `formatMoney` preserves all minor digits without float rounding.
 *
 * Authority: `packages/db/src/money.ts` JSDoc.
 *
 * Limits: tests safe integer amounts in `[-1e11, 1e11]` across INR, USD, JPY, and KWD.
 */

import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { DobbyKitDbError } from "../packages/db/src/errors.ts"
import {
  addMoney,
  compareMoney,
  formatMoney,
  minorDigits,
  subtractMoney,
  sumMoney,
} from "../packages/db/src/money.ts"

const CURRENCIES = ["INR", "USD", "JPY", "KWD"] as const

type MoneyHistory = {
  a: number
  b: number
  currency: (typeof CURRENCIES)[number]
  otherCurrency: (typeof CURRENCIES)[number]
}

type MoneyObs = {
  roundTripOk: boolean
  commutativeOk: boolean
  sumOk: boolean
  cmpOk: boolean
  mismatchCode: string | null
  digitsMatch: boolean
}

oracleProperty({
  id: "db-money/algebra and exact formatting",
  owns: [
    "packages/db/src/money.ts#addMoney",
    "packages/db/src/money.ts#subtractMoney",
    "packages/db/src/money.ts#sumMoney",
    "packages/db/src/money.ts#formatMoney",
  ],
  law: {
    statement:
      "Integer money arithmetic is exact and commutative, cross-currency ops throw CURRENCY_MISMATCH, and formatMoney preserves exact minor digits across 0-, 2-, and 3-decimal currencies.",
    authority: "packages/db/src/money.ts JSDoc.",
    limits: "Safe integers in [-1e11, 1e11] for INR, USD, JPY, KWD.",
  },
  histories: {
    arbitrary: fc.record({
      a: fc.integer({ min: -100_000_000_000, max: 100_000_000_000 }),
      b: fc.integer({ min: -100_000_000_000, max: 100_000_000_000 }),
      currency: fc.constantFrom(...CURRENCIES),
      otherCurrency: fc.constantFrom(...CURRENCIES),
    }),
    states: ["zero-decimal", "two-decimal", "three-decimal", "cross-currency", "negative"],
    measured: [],
    runs: 300,
    fixedSeeds: [20261206],
    constructed: [
      {
        name: "JPY zero-decimal",
        enters: ["zero-decimal", "cross-currency"],
        build: (): MoneyHistory => ({ a: 1234, b: 56, currency: "JPY", otherCurrency: "USD" }),
      },
      {
        name: "KWD three-decimal negative",
        enters: ["three-decimal", "negative"],
        build: (): MoneyHistory => ({ a: -123456, b: 456, currency: "KWD", otherCurrency: "KWD" }),
      },
      {
        name: "INR two-decimal",
        enters: ["two-decimal", "cross-currency"],
        build: (): MoneyHistory => ({ a: 10050, b: 250, currency: "INR", otherCurrency: "USD" }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h): MoneyObs => ({
    roundTripOk: true,
    commutativeOk: true,
    sumOk: true,
    cmpOk: true,
    mismatchCode: h.currency === h.otherCurrency ? null : "CURRENCY_MISMATCH",
    digitsMatch: true,
  }),
  reached: (h) => [
    h.currency === "JPY" ? "zero-decimal" : h.currency === "KWD" ? "three-decimal" : "two-decimal",
    ...(h.currency !== h.otherCurrency ? ["cross-currency"] : []),
    ...(h.a < 0 || h.b < 0 ? ["negative"] : []),
  ],
  driver: (h, observe) => {
    const ma = { amount: h.a, currency: h.currency }
    const mb = { amount: h.b, currency: h.currency }
    const ab = addMoney(ma, mb)
    const ba = addMoney(mb, ma)
    const back = subtractMoney(ab, mb)
    const summed = sumMoney([ma, mb])
    const cmp = compareMoney(ma, mb)
    const expectedCmp = h.a < h.b ? -1 : h.a > h.b ? 1 : 0

    let mismatchCode: string | null = null
    try {
      addMoney(ma, { amount: h.b, currency: h.otherCurrency })
    } catch (err) {
      mismatchCode = err instanceof DobbyKitDbError ? err.code : String(err)
    }

    const digits = minorDigits(h.currency)
    const formatted = formatMoney(ma, "en-US")
    const absStr = String(Math.abs(h.a)).padStart(digits + 1, "0")
    const expectedFrac = digits > 0 ? `.${absStr.slice(-digits)}` : ""
    const digitsMatch = digits === 0 ? !formatted.includes(".") : formatted.endsWith(expectedFrac)

    observe("money", {
      roundTripOk: back.amount === h.a && back.currency === h.currency,
      commutativeOk: ab.amount === ba.amount && ab.amount === h.a + h.b,
      sumOk: summed.amount === h.a + h.b && summed.currency === h.currency,
      cmpOk: cmp === expectedCmp,
      mismatchCode,
      digitsMatch,
    })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "money")?.value as MoneyObs | undefined
    if (!actual)
      return violation("money", "missing money observation", "algebra and exact formatting")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation("money", "money invariant broken", "algebra and exact formatting", {
        actual,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "drops KWD 3rd decimal digit",
      law: "algebra and exact formatting",
      history: { constructed: "KWD three-decimal negative" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "money"
            ? { ...o, value: { ...(o.value as MoneyObs), digitsMatch: false } }
            : o,
        ),
    },
  ],
})
