/**
 * This oracle owns `@dobbykit/tokens`'s theme builder, CSS validator, color math, and ANSI
 * quantization: every generated theme from any valid brand accent hex must pass `validateTheme`,
 * contrast is symmetric in [1, 21], and `nearest256` always returns an integer in [0, 255].
 * Owns: packages/tokens/src/theme.ts#buildTheme,
 *   packages/tokens/src/theme.ts#toCss,
 *   packages/tokens/src/theme.ts#validateTheme,
 *   packages/tokens/src/theme.ts#contrast,
 *   packages/tokens/src/ansi.ts#nearest256
 *
 * Laws:
 * 1. `buildTheme -> toCss always passes validateTheme`: for any valid RGB accent color,
 *    `validateTheme(toCss(buildTheme({ name: "x", accent })))` reports `ok: true` with zero
 *    missing slots or contrast failures.
 * 2. `contrast symmetry and bounds`: for any two RGB hex colors `a` and `b`,
 *    `contrast(a, b) === contrast(b, a)`, `1 <= contrast(a, b) <= 21`, and `contrast(a, a) === 1`.
 * 3. `nearest256 range`: for any hex color, `nearest256(hex)` is an integer in `[0, 255]`.
 *
 * Authority: `packages/tokens/src/theme.ts` and `packages/tokens/src/ansi.ts`.
 */

import { readFileSync } from "node:fs"
import { join } from "node:path"
import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { nearest256 } from "../packages/tokens/src/ansi.ts"
import {
  buildTheme,
  contrast,
  fromDesignTokens,
  toCss,
  toDesignTokens,
  validateTheme,
} from "../packages/tokens/src/theme.ts"

const DOBBY_CSS = readFileSync(
  join(import.meta.dirname, "../packages/tokens/src/themes/dobby.css"),
  "utf8",
)

type Rgb = [number, number, number]
const toHex = ([r, g, b]: Rgb) =>
  `#${[r, g, b].map((n) => n.toString(16).padStart(2, "0")).join("")}`
const rgbArb: fc.Arbitrary<Rgb> = fc.tuple(
  fc.integer({ min: 0, max: 255 }),
  fc.integer({ min: 0, max: 255 }),
  fc.integer({ min: 0, max: 255 }),
)

// ── Law 1: buildTheme -> toCss passes validateTheme for any accent hex ───────

type ThemeHistory = {
  rgb: Rgb
  density: "compact" | "comfortable" | "spacious"
}
type ThemeResolved = ThemeHistory & { accent: string }

oracleProperty<ThemeHistory, ThemeResolved, { ok: true }>({
  id: "tokens-theme/buildTheme toCss always passes validateTheme",
  owns: [
    "packages/tokens/src/theme.ts#buildTheme",
    "packages/tokens/src/theme.ts#toCss",
    "packages/tokens/src/theme.ts#validateTheme",
  ],
  law: {
    statement:
      "Every theme built from any valid 6-digit hex accent color compiles to CSS that passes validateTheme with zero errors.",
    authority: "packages/tokens/src/theme.ts",
    limits: "Tests 6-digit hex accent colors across all three density levels.",
  },
  histories: {
    arbitrary: fc.record({
      rgb: rgbArb,
      density: fc.constantFrom("compact" as const, "comfortable" as const, "spacious" as const),
    }),
    states: ["compact", "comfortable", "spacious"],
    measured: [],
    runs: 50,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "pure white accent",
        enters: ["comfortable"],
        build: () => ({ rgb: [255, 255, 255], density: "comfortable" }),
      },
      {
        name: "pure black accent",
        enters: ["compact"],
        build: () => ({ rgb: [0, 0, 0], density: "compact" }),
      },
      {
        name: "bright yellow accent",
        enters: ["spacious"],
        build: () => ({ rgb: [255, 255, 0], density: "spacious" }),
      },
    ],
  },
  resolve: (h) => ({ ...h, accent: toHex(h.rgb) }),
  model: () => ({ ok: true }),
  reached: (h) => [h.density],
  driver: (h, observe) => {
    const theme = buildTheme({ brand: h.accent, density: { all: h.density } })
    const css = `${DOBBY_CSS}\n${toCss(theme, { importBase: false })}`
    const check = validateTheme(css)
    const roundTripped = fromDesignTokens(toDesignTokens(theme))
    const roundTripCss = toCss(roundTripped, { importBase: false })
    observe("theme", {
      ok: check.ok,
      missing: check.missing,
      roundTripMatches: roundTripCss === toCss(theme, { importBase: false }),
    })
  },
  check: (_h, obs) => {
    const actual = obs.find((o) => o.checkpoint === "theme")?.value as
      | { ok: boolean; missing: unknown; roundTripMatches: boolean }
      | undefined
    if (!actual) return violation("theme", "missing observation", "buildTheme passes validateTheme")
    if (!actual.ok || !actual.roundTripMatches) {
      return violation(
        "theme",
        "generated theme failed validateTheme or design-token round-trip",
        "buildTheme passes validateTheme",
        {
          actual,
        },
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "invalid theme detected",
      law: "buildTheme passes validateTheme",
      history: { constructed: "pure black accent" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "theme"
            ? { ...o, value: { ok: false, missing: ["--primary"], roundTripMatches: true } }
            : o,
        ),
    },
  ],
})

// ── Law 2: contrast symmetry/bounds & nearest256 range ───────────────────────

type ColorHistory = { a: Rgb; b: Rgb }
type ColorResolved = { a: string; b: string }

oracleProperty<ColorHistory, ColorResolved, { ok: true }>({
  id: "tokens-theme/contrast symmetry, bounds, and nearest256 range",
  owns: ["packages/tokens/src/theme.ts#contrast", "packages/tokens/src/ansi.ts#nearest256"],
  law: {
    statement:
      "contrast(a, b) is symmetric, lies in [1, 21], equals 1 when a === b, and nearest256(a) is an integer in [0, 255].",
    authority: "WCAG 2.1 contrast ratio & packages/tokens/src/ansi.ts",
    limits: "Tests 6-digit hex colors.",
  },
  histories: {
    arbitrary: fc.record({ a: rgbArb, b: rgbArb }),
    states: ["same", "different"],
    measured: [],
    runs: 80,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "black vs white",
        enters: ["different"],
        build: () => ({ a: [0, 0, 0], b: [255, 255, 255] }),
      },
      {
        name: "same color",
        enters: ["same"],
        build: () => ({ a: [51, 102, 153], b: [51, 102, 153] }),
      },
    ],
  },
  resolve: (h) => ({ a: toHex(h.a), b: toHex(h.b) }),
  model: () => ({ ok: true }),
  reached: (h) => [h.a === h.b ? "same" : "different"],
  driver: (h, observe) => {
    const ab = contrast(h.a, h.b)
    const ba = contrast(h.b, h.a)
    const aa = contrast(h.a, h.a)
    const idx = nearest256(h.a)
    observe("color", { ab, ba, aa, idx })
  },
  check: (_h, obs) => {
    const actual = obs.find((o) => o.checkpoint === "color")?.value as
      | { ab: number; ba: number; aa: number; idx: number }
      | undefined
    if (!actual) return violation("color", "missing observation", "contrast & ansi")
    if (Math.abs(actual.ab - actual.ba) > 1e-9) {
      return violation(
        "color",
        `contrast asymmetric: ${actual.ab} vs ${actual.ba}`,
        "contrast & ansi",
      )
    }
    if (actual.ab < 1 - 1e-9 || actual.ab > 21 + 1e-9 || Math.abs(actual.aa - 1) > 1e-9) {
      return violation(
        "color",
        `contrast out of bounds: ab=${actual.ab} aa=${actual.aa}`,
        "contrast & ansi",
      )
    }
    if (!Number.isInteger(actual.idx) || actual.idx < 0 || actual.idx > 255) {
      return violation("color", `nearest256 out of bounds: ${actual.idx}`, "contrast & ansi")
    }
    return pass
  },
  calibrations: [
    {
      name: "out of range contrast detected",
      law: "contrast & ansi",
      history: { constructed: "black vs white" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "color" ? { ...o, value: { ab: 25, ba: 25, aa: 1, idx: 0 } } : o,
        ),
    },
  ],
})
