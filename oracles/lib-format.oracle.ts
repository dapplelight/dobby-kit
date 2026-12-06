/**
 * This oracle owns `@dobbykit/lib`'s compact Indian currency formatter (`createCompactCurrencyFormatter`):
 * short money amounts at 0, 1, and 2 decimals must preserve their magnitude (never stripping
 * significant integer zeros like `"10L"` -> `"1L"`) and roll over cleanly at lakh/crore boundaries
 * (never printing `"100L"` or `"1,00,000"`).
 * Owns: packages/lib/src/format/index.ts#createCompactCurrencyFormatter
 *
 * ```ts
 * fmt0(1_000_000)  // → "₹10L" (not "₹1L")
 * fmt0(100_000_000) // → "₹10Cr" (not "₹1Cr")
 * fmt0(9_996_000)  // → "₹1Cr" (rolls over, never "₹100L")
 * fmt1(99_999.6)   // → "₹1L" (rolls over, never "₹1,00,000")
 * ```
 *
 * The obvious `trim` helper runs `.replace(/\.?0+$/, "")` unconditionally on `toFixed(decimals)`,
 * which works when `decimals > 0` (because of the decimal point) but silently divides `"10"` into
 * `"1"` when `decimals === 0`.
 *
 * Laws. `magnitude and rollover`: for every amount in `[-1e9, 1e9]` and `decimals` in `{0, 1, 2}`,
 * parsing the formatted compact string back into rupees matches the original amount within the
 * rounding tolerance of that tier and precision, and never emits `"100L"` or `"1,00,000"`.
 *
 * Authority: Ticket #3055 ("Test that short money amounts keep their size at 0, 1 and 2 decimals");
 * `packages/lib/src/format/index.ts`.
 *
 * Limits: tests `en-IN` / `INR` lakh-crore formatting for finite numbers in `[-1e9, 1e9]`.
 */

import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { createCompactCurrencyFormatter } from "../packages/lib/src/format/index.ts"

type MoneyHistory = {
  amount10: number // tenths of a rupee
  decimals: 0 | 1 | 2
}

function parseInrCompact(
  s: string,
): { value: number; unit: "Cr" | "L" | "plain"; rawNum: number } | null {
  const m = /^(-?)₹([0-9,]+(?:\.[0-9]+)?)(Cr|L)?$/.exec(s)
  if (!m) return null
  const sign = m[1] === "-" ? -1 : 1
  const rawNum = Number(m[2]?.replace(/,/g, ""))
  if (!Number.isFinite(rawNum)) return null
  const unit = (m[3] as "Cr" | "L" | undefined) ?? "plain"
  const mult = unit === "Cr" ? 1e7 : unit === "L" ? 1e5 : 1
  return { value: sign * rawNum * mult, unit, rawNum }
}

oracleProperty({
  id: "lib-format/compact money magnitude and rollover",
  owns: ["packages/lib/src/format/index.ts#createCompactCurrencyFormatter"],
  law: {
    statement:
      "At decimals 0, 1, and 2, createCompactCurrencyFormatter('INR', 'en-IN', decimals) preserves magnitude within tier rounding tolerance (never stripping integer trailing zeros) and never emits 100L or 1,00,000.",
    authority: "Ticket #3055 and packages/lib/src/format/index.ts comments.",
    limits: "INR / en-IN lakh-crore path for amounts in [-5e8, 5e8].",
  },
  histories: {
    arbitrary: fc.record({
      amount10: fc.oneof(
        fc.integer({ min: -5_000_000_000, max: 5_000_000_000 }),
        fc.constantFrom(
          10_000_000, // 10L
          100_000_000, // 1Cr
          1_000_000_000, // 10Cr
          999_996, // 99,999.6
          99_960_000, // 99.96L
          -10_000_000,
        ),
      ),
      decimals: fc.constantFrom(0 as const, 1 as const, 2 as const),
    }),
    states: ["dec-0", "dec-1", "dec-2", "crore", "lakh", "plain", "negative"],
    measured: [],
    runs: 400,
    fixedSeeds: [20261206],
    constructed: [
      {
        name: "10L at 0 decimals",
        enters: ["dec-0", "lakh"],
        build: (): MoneyHistory => ({ amount10: 10_000_000, decimals: 0 }),
      },
      {
        name: "10Cr at 0 decimals",
        enters: ["dec-0", "crore"],
        build: (): MoneyHistory => ({ amount10: 1_000_000_000, decimals: 0 }),
      },
      {
        name: "99.96L rolls to 1Cr at 1 decimal",
        enters: ["dec-1", "crore"],
        build: (): MoneyHistory => ({ amount10: 99_960_000, decimals: 1 }),
      },
      {
        name: "99999.6 rolls to 1L at 2 decimals",
        enters: ["dec-2", "lakh"],
        build: (): MoneyHistory => ({ amount10: 999_996, decimals: 2 }),
      },
      {
        name: "negative plain amount",
        enters: ["dec-1", "plain", "negative"],
        build: (): MoneyHistory => ({ amount10: -50_000, decimals: 1 }),
      },
    ],
  },
  resolve: (h) => ({ amount: h.amount10 / 10, decimals: h.decimals }),
  model: (p) => p,
  reached: (p) => {
    const abs = Math.abs(p.amount)
    const out: string[] = [`dec-${p.decimals}`]
    if (abs >= 1e7 || Number((abs / 1e5).toFixed(p.decimals)) >= 100) out.push("crore")
    else if (Math.round(abs) >= 1e5) out.push("lakh")
    else out.push("plain")
    if (p.amount < 0) out.push("negative")
    return out
  },
  driver: (p, observe) => {
    const fmt = createCompactCurrencyFormatter("INR", "en-IN", p.decimals)
    observe("formatted", fmt(p.amount))
  },
  check: (p, obs) => {
    const str = obs.find((o) => o.checkpoint === "formatted")?.value as string
    const parsed = parseInrCompact(str)
    if (!parsed) {
      return violation(
        "formatted",
        `unparseable compact INR string: ${str}`,
        "compact money magnitude and rollover",
      )
    }
    if (parsed.unit === "L" && parsed.rawNum >= 100) {
      return violation(
        "formatted",
        `emitted ${str} instead of rolling over to Cr`,
        "compact money magnitude and rollover",
      )
    }
    if (parsed.unit === "plain" && parsed.rawNum >= 1e5) {
      return violation(
        "formatted",
        `emitted ${str} instead of rolling over to L`,
        "compact money magnitude and rollover",
      )
    }
    const unitSize = parsed.unit === "Cr" ? 1e7 : parsed.unit === "L" ? 1e5 : 1
    const step = parsed.unit === "plain" ? 1 : unitSize / 10 ** p.decimals
    const tol = step * 0.5001 + 1e-6
    if (Math.abs(parsed.value - p.amount) > tol) {
      return violation(
        "formatted",
        `${p.amount} formatted as ${str} (parsed ${parsed.value}), off by ${Math.abs(parsed.value - p.amount)} > ${tol}`,
        "compact money magnitude and rollover",
        { actual: str, expected: p.amount },
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "strips trailing zero at 0 decimals (10L -> 1L)",
      law: "compact money magnitude and rollover",
      history: { constructed: "10L at 0 decimals" },
      corrupt: (t) => t.map((o) => (o.checkpoint === "formatted" ? { ...o, value: "₹1L" } : o)),
    },
    {
      name: "emits 100L instead of 1Cr",
      law: "compact money magnitude and rollover",
      history: { constructed: "99.96L rolls to 1Cr at 1 decimal" },
      corrupt: (t) => t.map((o) => (o.checkpoint === "formatted" ? { ...o, value: "₹100L" } : o)),
    },
  ],
})
