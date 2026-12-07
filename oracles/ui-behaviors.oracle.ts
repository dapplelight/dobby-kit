/**
 * This oracle owns `@dobbykit/ui`'s shared pure behavior primitives used across both web and
 * React Native (`@dobbykit/native`): numeric clamps, trace waterfall tree/timing, diff parsing,
 * and log search highlighting.
 * Owns: packages/ui/src/behaviors/screen-tile.ts#clampZoom,
 *   packages/ui/src/behaviors/compare-slider.ts#clampSplit,
 *   packages/ui/src/behaviors/pin-comment.ts#clampUnit,
 *   packages/ui/src/behaviors/trace-waterfall.ts#buildTraceTree,
 *   packages/ui/src/behaviors/diff.ts#parseDiff,
 *   packages/ui/src/behaviors/log-view.ts#splitMatches
 *
 * Laws:
 * 1. `clamps always return finite in-bounds numbers`: for any number including `NaN`, `±Infinity`,
 *    and extreme floats, `clampZoom` ∈ [0.5, 4], `clampSplit` ∈ [0, 100], and `clampUnit` ∈ [0, 1].
 * 2. `buildTraceTree preserves every span exactly once`: for any span list including orphans and
 *    cycles, flattening the built tree yields every input span ID exactly once with non-negative depth.
 * 3. `splitMatches is a lossless partition`: for any text and arbitrary query string (including
 *    regex metacharacters), `splitMatches(text, queryRegex(query)).join("") === text`.
 *
 * Authority: `packages/ui/src/behaviors/*`.
 */

import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { clampSplit } from "../packages/ui/src/behaviors/compare-slider.ts"
import { parseDiff } from "../packages/ui/src/behaviors/diff.ts"
import { queryRegex, splitMatches } from "../packages/ui/src/behaviors/log-view.ts"
import { clampUnit } from "../packages/ui/src/behaviors/pin-comment.ts"
import { clampZoom, MAX_ZOOM, MIN_ZOOM } from "../packages/ui/src/behaviors/screen-tile.ts"
import {
  buildTraceTree,
  descendants,
  type TraceSpan,
} from "../packages/ui/src/behaviors/trace-waterfall.ts"

// ── Law 1: Numeric clamps never leak NaN or out-of-bounds values ─────────────

type ClampHistory = { value: number }

oracleProperty<ClampHistory, ClampHistory, { ok: true }>({
  id: "ui-behaviors/clamps always return finite in-bounds numbers",
  owns: [
    "packages/ui/src/behaviors/screen-tile.ts#clampZoom",
    "packages/ui/src/behaviors/compare-slider.ts#clampSplit",
    "packages/ui/src/behaviors/pin-comment.ts#clampUnit",
  ],
  law: {
    statement:
      "clampZoom, clampSplit, and clampUnit always return finite numbers within their declared bounds, even for NaN and ±Infinity.",
    authority: "packages/ui/src/behaviors/{screen-tile,compare-slider,pin-comment}.ts",
    limits: "Tests double-precision IEEE-754 numbers including NaN and infinities.",
  },
  histories: {
    arbitrary: fc.record({
      value: fc.oneof(
        fc.double({ min: -1000, max: 1000, noNaN: false, noDefaultInfinity: false }),
        fc.constantFrom(
          Number.NaN,
          Number.POSITIVE_INFINITY,
          Number.NEGATIVE_INFINITY,
          0,
          1,
          50,
          100,
        ),
      ),
    }),
    states: ["finite", "nan", "infinite"],
    measured: [],
    runs: 100,
    fixedSeeds: [20261207],
    constructed: [
      { name: "NaN input", enters: ["nan"], build: () => ({ value: Number.NaN }) },
      {
        name: "positive infinity",
        enters: ["infinite"],
        build: () => ({ value: Number.POSITIVE_INFINITY }),
      },
      { name: "in-range finite", enters: ["finite"], build: () => ({ value: 0.75 }) },
    ],
  },
  resolve: (h) => h,
  model: () => ({ ok: true }),
  reached: (h) => [
    Number.isNaN(h.value) ? "nan" : Number.isFinite(h.value) ? "finite" : "infinite",
  ],
  driver: (h, observe) => {
    observe("clamps", {
      zoom: clampZoom(h.value),
      split: clampSplit(h.value),
      unit: clampUnit(h.value),
    })
  },
  check: (_h, obs) => {
    const actual = obs.find((o) => o.checkpoint === "clamps")?.value as
      | { zoom: number; split: number; unit: number }
      | undefined
    if (!actual) return violation("clamps", "missing observation", "finite in-bounds clamps")
    if (!Number.isFinite(actual.zoom) || actual.zoom < MIN_ZOOM || actual.zoom > MAX_ZOOM) {
      return violation(
        "clamps",
        `clampZoom out of bounds: ${actual.zoom}`,
        "finite in-bounds clamps",
      )
    }
    if (!Number.isFinite(actual.split) || actual.split < 0 || actual.split > 100) {
      return violation(
        "clamps",
        `clampSplit out of bounds: ${actual.split}`,
        "finite in-bounds clamps",
      )
    }
    if (!Number.isFinite(actual.unit) || actual.unit < 0 || actual.unit > 1) {
      return violation(
        "clamps",
        `clampUnit out of bounds: ${actual.unit}`,
        "finite in-bounds clamps",
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "NaN leak detected",
      law: "finite in-bounds clamps",
      history: { constructed: "in-range finite" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "clamps"
            ? { ...o, value: { zoom: Number.NaN, split: 50, unit: 0.5 } }
            : o,
        ),
    },
  ],
})

// ── Law 2: buildTraceTree preserves every span exactly once ──────────────────

type TraceHistory = {
  count: number
  parents: (number | null)[]
}

oracleProperty<TraceHistory, TraceHistory, { expectedIds: string[] }>({
  id: "ui-behaviors/buildTraceTree preserves every span even with cycles and orphans",
  owns: ["packages/ui/src/behaviors/trace-waterfall.ts#buildTraceTree"],
  law: {
    statement:
      "buildTraceTree places every input span into the resulting forest exactly once with non-negative depth, even when parent links form cycles or reference missing IDs.",
    authority: "packages/ui/src/behaviors/trace-waterfall.ts#buildTraceTree",
    limits: "Unique span IDs up to 10 spans.",
  },
  histories: {
    arbitrary: fc.record({
      count: fc.integer({ min: 1, max: 8 }),
      parents: fc.array(fc.oneof(fc.constant(null), fc.integer({ min: 0, max: 9 })), {
        minLength: 8,
        maxLength: 8,
      }),
    }),
    states: ["acyclic", "cyclic-or-orphan"],
    measured: [],
    runs: 80,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "2-span cycle",
        enters: ["cyclic-or-orphan"],
        build: () => ({ count: 2, parents: [1, 0, null, null, null, null, null, null] }),
      },
      {
        name: "simple 3-span chain",
        enters: ["acyclic"],
        build: () => ({ count: 3, parents: [null, 0, 1, null, null, null, null, null] }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => ({ expectedIds: Array.from({ length: h.count }, (_, i) => `s${i}`) }),
  reached: (h) => {
    const hasWeird = h.parents
      .slice(0, h.count)
      .some((p, i) => p !== null && (p >= h.count || p >= i))
    return [hasWeird ? "cyclic-or-orphan" : "acyclic"]
  },
  driver: (h, observe) => {
    const spans: TraceSpan[] = Array.from({ length: h.count }, (_, i) => ({
      id: `s${i}`,
      name: `span ${i}`,
      startMs: i * 10,
      endMs: i * 10 + 25,
      ...(h.parents[i] !== null ? { parentId: `s${h.parents[i]}` } : {}),
    }))
    const roots = buildTraceTree(spans)
    const all = roots.flatMap((r) => [r, ...descendants(r)])
    observe("tree", {
      ids: all.map((n) => n.span.id).sort(),
      minDepth: all.reduce((m, n) => Math.min(m, n.depth), Number.POSITIVE_INFINITY),
    })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "tree")?.value as
      | { ids: string[]; minDepth: number }
      | undefined
    if (!actual) return violation("tree", "missing observation", "trace tree completeness")
    const want = [...expected.expectedIds].sort()
    if (JSON.stringify(actual.ids) !== JSON.stringify(want) || actual.minDepth < 0) {
      return violation("tree", "span set mismatch or negative depth", "trace tree completeness", {
        actual,
        want,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "dropped cyclic span detected",
      law: "trace tree completeness",
      history: { constructed: "2-span cycle" },
      corrupt: (t) =>
        t.map((o) => (o.checkpoint === "tree" ? { ...o, value: { ids: ["s0"], minDepth: 0 } } : o)),
    },
  ],
})

// ── Law 3: Log search splitMatches is a lossless partition & parseDiff safety ─

type LogDiffHistory = { text: string; query: string }

oracleProperty<LogDiffHistory, LogDiffHistory, { text: string }>({
  id: "ui-behaviors/log splitMatches lossless partition and parseDiff crash-freedom",
  owns: [
    "packages/ui/src/behaviors/log-view.ts#splitMatches",
    "packages/ui/src/behaviors/diff.ts#parseDiff",
  ],
  law: {
    statement:
      "splitMatches(text, queryRegex(query)).join('') === text for every string and regex-metacharacter query, and parseDiff never throws on arbitrary input.",
    authority: "packages/ui/src/behaviors/{log-view,diff}.ts",
    limits: "Tests strings up to 80 characters.",
  },
  histories: {
    arbitrary: fc.record({
      text: fc.string({ maxLength: 80 }),
      query: fc.oneof(
        fc.string({ maxLength: 12 }),
        fc.constantFrom("", ".*", "[a-z]+", "(foo|bar)", "\\"),
      ),
    }),
    states: ["empty-query", "non-empty-query"],
    measured: [],
    runs: 80,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "regex metacharacters",
        enters: ["non-empty-query"],
        build: () => ({ text: "err [a-z]+ (foo)", query: "[a-z]+" }),
      },
      {
        name: "empty query",
        enters: ["empty-query"],
        build: () => ({ text: "hello world", query: "" }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => ({ text: h.text }),
  reached: (h) => [h.query.length === 0 ? "empty-query" : "non-empty-query"],
  driver: (h, observe) => {
    const re = queryRegex(h.query)
    const parts = splitMatches(h.text, re)
    const parsed = parseDiff(h.text)
    observe("logdiff", { rejoined: parts.join(""), parsedArray: Array.isArray(parsed) })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "logdiff")?.value as
      | { rejoined: string; parsedArray: boolean }
      | undefined
    if (!actual) return violation("logdiff", "missing observation", "lossless splitMatches")
    if (actual.rejoined !== expected.text || !actual.parsedArray) {
      return violation("logdiff", "splitMatches lost/altered characters", "lossless splitMatches", {
        actual,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "dropped characters detected",
      law: "lossless splitMatches",
      history: { constructed: "regex metacharacters" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "logdiff"
            ? { ...o, value: { rejoined: "corrupted", parsedArray: true } }
            : o,
        ),
    },
  ],
})
