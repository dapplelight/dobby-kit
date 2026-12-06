/**
 * This oracle owns `@dobbykit/payments`'s GSTIN check-character and validation rules:
 * `isValidGstin` accepts any well-formed regular taxpayer GSTIN whose 15th character equals
 * `gstinCheckChar(first14)` and rejects any single-character mutation to the check digit or an
 * invalid state code.
 * Owns: packages/payments/src/gst.ts#isValidGstin, packages/payments/src/gst.ts#gstinCheckChar
 *
 * ```ts
 * isValidGstin(first14 + gstinCheckChar(first14)) // → true for every valid state code + PAN + entity + "Z"
 * isValidGstin(first14 + wrongCheckChar) // → false
 * isValidGstin("99" + validRest) // → false: state code 99 is not in GST_STATES
 * ```
 *
 * The obvious validator checks only the 15-character regex and misses the base-36 mod-36 check
 * character or invalid state codes like "00", "25", or "99".
 *
 * Laws. `gstin validity`: for every valid state code in `GST_STATES`, 10-character PAN, entity code,
 * and literal `"Z"`, appending `gstinCheckChar(first14)` produces a valid GSTIN (case-insensitively),
 * changing the 15th character to any other base-36 symbol makes it invalid, and replacing the state
 * code with a non-GST state code makes it invalid even with a recomputed check character.
 *
 * Authority: `packages/payments/src/gst.ts` JSDoc (Rule 46 CGST Rules, regular taxpayer GSTIN).
 *
 * Limits: covers regular taxpayer GSTINs only; TDS/TCS, non-resident and UN-body formats are
 * intentionally refused by `isValidGstin`.
 */

import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { GST_STATES, gstinCheckChar, isValidGstin } from "../packages/payments/src/gst.ts"

const VALID_STATES = Object.keys(GST_STATES)
const INVALID_STATES = ["00", "25", "28", "39", "97", "99"] as const
const BASE36 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"
const AZ = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
const DIGITS = "0123456789"
const ENTITY = "123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"

const pickStr = (alphabet: string, len: number) =>
  fc.array(fc.constantFrom(...alphabet.split("")), { minLength: len, maxLength: len }).map(
    (a) => a.join(""),
    (v) => {
      if (typeof v !== "string" || v.length !== len) throw new Error("bad len")
      return v.split("")
    },
  )

type GstinHistory = {
  state: string
  panLetters1: string
  panDigits: string
  panLetter2: string
  entity: string
  lowercase: boolean
  badState: string
  badShift: number
}

type GstinObs = {
  valid: boolean
  lowerValid: boolean
  badCheckValid: boolean
  badStateValid: boolean
}

oracleProperty({
  id: "payments-gst/gstin validity",
  owns: [
    "packages/payments/src/gst.ts#isValidGstin",
    "packages/payments/src/gst.ts#gstinCheckChar",
  ],
  law: {
    statement:
      "Every regular taxpayer GSTIN built from a valid state code, PAN, entity, 'Z', and gstinCheckChar(first14) is accepted (case-insensitively), while any wrong check character or unknown state code is rejected.",
    authority: "packages/payments/src/gst.ts JSDoc (CGST Rule 46 regular taxpayer GSTIN).",
    limits: "Regular taxpayer GSTINs only.",
  },
  histories: {
    arbitrary: fc.record({
      state: fc.constantFrom(...VALID_STATES),
      panLetters1: pickStr(AZ, 5),
      panDigits: pickStr(DIGITS, 4),
      panLetter2: pickStr(AZ, 1),
      entity: pickStr(ENTITY, 1),
      lowercase: fc.boolean(),
      badState: fc.constantFrom(...INVALID_STATES),
      badShift: fc.integer({ min: 1, max: 35 }),
    }),
    states: ["uppercase", "lowercase", "union territory"],
    measured: [],
    runs: 300,
    fixedSeeds: [20261206],
    constructed: [
      {
        name: "Karnataka regular GSTIN",
        enters: ["uppercase"],
        build: (): GstinHistory => ({
          state: "29",
          panLetters1: "ABCDE",
          panDigits: "1234",
          panLetter2: "F",
          entity: "1",
          lowercase: false,
          badState: "99",
          badShift: 1,
        }),
      },
      {
        name: "Chandigarh UT lowercase GSTIN",
        enters: ["lowercase", "union territory"],
        build: (): GstinHistory => ({
          state: "04",
          panLetters1: "AABCU",
          panDigits: "9603",
          panLetter2: "R",
          entity: "1",
          lowercase: true,
          badState: "00",
          badShift: 7,
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: () => ({ valid: true, lowerValid: true, badCheckValid: false, badStateValid: false }),
  reached: (h) => [
    h.lowercase ? "lowercase" : "uppercase",
    ...(GST_STATES[h.state]?.ut ? ["union territory"] : []),
  ],
  driver: (h, observe) => {
    const body = `${h.panLetters1}${h.panDigits}${h.panLetter2}${h.entity}Z`
    const first14 = `${h.state}${body}`
    const check = gstinCheckChar(first14)
    const good = `${first14}${check}`
    const wrongCheck = BASE36[(BASE36.indexOf(check) + h.badShift) % 36]
    const badCheck = `${first14}${wrongCheck}`
    const badStateFirst14 = `${h.badState}${body}`
    const badState = `${badStateFirst14}${gstinCheckChar(badStateFirst14)}`
    observe("gstin", {
      valid: isValidGstin(good),
      lowerValid: isValidGstin(good.toLowerCase()),
      badCheckValid: isValidGstin(badCheck),
      badStateValid: isValidGstin(badState),
    })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "gstin")?.value as GstinObs
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation("gstin", "GSTIN validation broke contract", "gstin validity", {
        actual,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "accepts wrong check digit",
      law: "gstin validity",
      history: { constructed: "Karnataka regular GSTIN" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "gstin"
            ? { ...o, value: { ...(o.value as GstinObs), badCheckValid: true } }
            : o,
        ),
    },
    {
      name: "accepts invalid state code",
      law: "gstin validity",
      history: { constructed: "Karnataka regular GSTIN" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "gstin"
            ? { ...o, value: { ...(o.value as GstinObs), badStateValid: true } }
            : o,
        ),
    },
  ],
})
