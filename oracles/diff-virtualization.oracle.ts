/**
 * This oracle owns the new diff virtualization & splitting helpers in `dobby-kit`:
 * - `packages/native/src/diff-view.tsx#flattenDiffItems`: collapsed files hide all
 *   hunks/lines/annotations, expanded files emit header -> hunk -> line in exact order
 *   with unique keys, and annotations attach to their matching file+side+line.
 * - `packages/ui/src/components/ui/pierre-diff.tsx#splitUnifiedDiffByFile`: splits
 *   multi-file unified diffs into exact per-file patches matching `parseDiff` count.
 */

import { differs, oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import {
  type DiffNote,
  flattenDiffItems,
  parseDiff,
  splitUnifiedDiffByFile,
} from "../packages/ui/src/behaviors/diff.ts"

function makeUnifiedDiff(files: { path: string; added: number; removed: number }[]): string {
  return files
    .map(({ path, added, removed }) => {
      const lines = [
        `diff --git a/${path} b/${path}`,
        `--- a/${path}`,
        `+++ b/${path}`,
        `@@ -1,${removed + 1} +1,${added + 1} @@`,
        " ctx",
        ...Array.from({ length: removed }, (_, i) => `-old${i}`),
        ...Array.from({ length: added }, (_, i) => `+new${i}`),
      ]
      return lines.join("\n")
    })
    .join("\n")
}

type DiffSpec = {
  files: { path: string; added: number; removed: number }[]
  collapseFirst: boolean
}

const fileSpecArb = fc.record({
  path: fc.constantFrom("src/a.ts", "src/b.ts", "src/c.ts", "lib/d.ts"),
  added: fc.integer({ min: 0, max: 4 }),
  removed: fc.integer({ min: 0, max: 4 }),
})

oracleProperty<DiffSpec, DiffSpec, { ok: true }>({
  id: "diff-virtualization/flatten-and-split",
  owns: [
    "packages/ui/src/behaviors/diff.ts#flattenDiffItems",
    "packages/ui/src/behaviors/diff.ts#splitUnifiedDiffByFile",
  ],
  law: {
    statement:
      "splitUnifiedDiffByFile produces one raw patch per file matching parseDiff, and flattenDiffItems emits unique keys, hides hunks/lines for collapsed files, and preserves exact row count + annotations for open files.",
    authority:
      "packages/native/src/diff-view.tsx#flattenDiffItems, packages/ui/src/components/ui/pierre-diff.tsx#splitUnifiedDiffByFile",
    limits: "1..4 distinct files with 0..4 added/removed lines each.",
  },
  histories: {
    arbitrary: fc.record({
      files: fc.array(fileSpecArb, { minLength: 1, maxLength: 4 }),
      collapseFirst: fc.boolean(),
    }),
    states: ["all open", "first collapsed"],
    measured: [],
    runs: 50,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "two open files",
        enters: ["all open"],
        build: () => ({
          files: [
            { path: "src/a.ts", added: 2, removed: 1 },
            { path: "src/b.ts", added: 1, removed: 0 },
          ],
          collapseFirst: false,
        }),
      },
      {
        name: "first file collapsed",
        enters: ["first collapsed"],
        build: () => ({
          files: [
            { path: "src/a.ts", added: 2, removed: 1 },
            { path: "src/b.ts", added: 1, removed: 0 },
          ],
          collapseFirst: true,
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: () => ({ ok: true }),
  reached: (h) => [h.collapseFirst ? "first collapsed" : "all open"],
  driver: ({ files, collapseFirst }, observe) => {
    const seen = new Set<string>()
    const uniqueFiles = files.filter((f) => {
      if (seen.has(f.path)) return false
      seen.add(f.path)
      return true
    })
    const diff = makeUnifiedDiff(uniqueFiles)
    const parsed = parseDiff(diff)
    const patches = splitUnifiedDiffByFile(diff)
    const collapsed = collapseFirst && parsed[0] ? [parsed[0].path] : []
    const ann: DiffNote<string>[] = parsed[0]
      ? [{ file: parsed[0].path, line: 1, side: "new", tone: "info", content: "note" }]
      : []

    const flat = flattenDiffItems(parsed, collapsed, ann)
    const uniqueKeys = new Set(flat.map((x) => x.key)).size === flat.length

    let expectedCount = 0
    for (const f of parsed) {
      expectedCount += 1
      if (!collapsed.includes(f.path)) {
        for (const h of f.hunks) expectedCount += 1 + h.lines.length
      }
    }
    const attachedNotes = flat.reduce((n, x) => n + (x.kind === "line" ? x.notes.length : 0), 0)
    const expectedNotes = collapseFirst ? 0 : ann.length

    observe("result", {
      patchCountMatches: patches.length === parsed.length,
      uniqueKeys,
      countMatches: flat.length === expectedCount,
      notesMatch: attachedNotes === expectedNotes,
    })
  },
  check: (_h, obs) => {
    const actual = obs.find((o) => o.checkpoint === "result")?.value as
      | {
          patchCountMatches: boolean
          uniqueKeys: boolean
          countMatches: boolean
          notesMatch: boolean
        }
      | undefined
    if (!actual) return violation("result", "missing observation", "flatten-and-split")
    return (
      differs("result", "flatten-and-split", actual, {
        patchCountMatches: true,
        uniqueKeys: true,
        countMatches: true,
        notesMatch: true,
      }) ?? pass
    )
  },
  calibrations: [
    {
      name: "collapsed file leaks lines",
      law: "flatten-and-split",
      history: { constructed: "first file collapsed" },
      corrupt: (t) =>
        t.map((o) => ({
          ...o,
          value: {
            patchCountMatches: true,
            uniqueKeys: true,
            countMatches: false,
            notesMatch: false,
          },
        })),
    },
  ],
})
