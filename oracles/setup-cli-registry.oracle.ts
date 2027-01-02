/**
 * This oracle owns `@dobbykit/cli`'s core setup & registry operations: dependency resolution,
 * config loading, `add` atomicity/idempotency/`--force`, and 3-way `upgrade` merging.
 * Owns: packages/cli/src/core.ts#resolve,
 *   packages/cli/src/core.ts#loadConfig,
 *   packages/cli/src/core.ts#add,
 *   packages/cli/src/core.ts#upgrade
 *
 * Laws:
 * 1. `resolve topological order and cycle detection`: for every acyclic graph, every dependency
 *    appears before its dependent with no duplicates; for cyclic graphs, `resolve` throws
 *    `DobbyKitCliError` instead of overflowing the stack.
 * 2. `add atomicity, idempotency, force semantics, and config resilience`: re-adding is a no-op;
 *    local edits with upstream drift refuse all-or-nothing without touching disk when `force` is
 *    false; with `force: true`, every conflicting file is written and `res.refused` is empty;
 *    `{ config: { dir: undefined } }` falls back to defaults; malformed `dobbykit.json` throws
 *    `DobbyKitCliError`.
 * 3. `upgrade 3-way merge preserves local edits`: clean files update automatically, disjoint
 *    local + upstream edits merge cleanly, and overlapping edits report `conflict` without
 *    losing user content.
 *
 * Authority: `packages/cli/src/core.ts` docstrings and `packages/cli/README.md`.
 */

import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import {
  add,
  DobbyKitCliError,
  loadConfig,
  resolve as resolveItems,
  upgrade,
} from "../packages/cli/src/core.ts"
import type { Registry } from "../packages/cli/src/registry.ts"

const REAL_REG = JSON.parse(
  readFileSync(join(import.meta.dirname, "../packages/cli/dist/registry.json"), "utf8"),
) as Registry

const SAMPLE_ITEMS = Object.keys(REAL_REG.items).slice(0, 20)

// ── Law 1: resolve() topological order & cycle detection ─────────────────────

type GraphHistory =
  | { kind: "dag"; edges: [number, number][]; targets: number[] }
  | { kind: "cycle"; size: number }

oracleProperty<GraphHistory, GraphHistory, { ok: true }>({
  id: "setup-cli-registry/resolve topological order and cycle detection",
  owns: ["packages/cli/src/core.ts#resolve"],
  law: {
    statement:
      "resolve returns a duplicate-free topological ordering on DAGs and throws DobbyKitCliError on cycles (never RangeError).",
    authority: "packages/cli/src/core.ts#resolve",
    limits: "Tests synthetic DAGs up to 7 nodes and cycles up to 5 nodes.",
  },
  histories: {
    arbitrary: fc.oneof(
      {
        weight: 4,
        arbitrary: fc.record({
          kind: fc.constant("dag" as const),
          edges: fc.array(
            fc
              .tuple(fc.integer({ min: 0, max: 6 }), fc.integer({ min: 0, max: 6 }))
              .filter(([a, b]) => a > b),
            { maxLength: 12 },
          ),
          targets: fc.array(fc.integer({ min: 0, max: 6 }), { minLength: 1, maxLength: 4 }),
        }),
      },
      {
        weight: 1,
        arbitrary: fc.record({
          kind: fc.constant("cycle" as const),
          size: fc.integer({ min: 1, max: 5 }),
        }),
      },
    ),
    states: ["dag", "cycle"],
    measured: [],
    runs: 60,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "2-node cycle throws DobbyKitCliError",
        enters: ["cycle"],
        build: () => ({ kind: "cycle", size: 2 }),
      },
      {
        name: "self-cycle throws DobbyKitCliError",
        enters: ["cycle"],
        build: () => ({ kind: "cycle", size: 1 }),
      },
      {
        name: "simple chain DAG",
        enters: ["dag"],
        build: () => ({
          kind: "dag",
          edges: [
            [2, 1],
            [1, 0],
          ],
          targets: [2],
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: () => ({ ok: true }),
  reached: (h) => [h.kind],
  driver: (h, observe) => {
    if (h.kind === "cycle") {
      const items: Registry["items"] = {}
      for (let i = 0; i < h.size; i++) {
        items[`n${i}`] = { files: [], deps: [`n${(i + 1) % h.size}`], peers: {}, hash: String(i) }
      }
      const reg: Registry = { version: "1.0.0", items, files: {} }
      try {
        resolveItems(reg, ["n0"])
        observe("resolve", { issue: "resolve() did not throw on a cycle" })
      } catch (e) {
        if (!(e instanceof DobbyKitCliError)) {
          observe("resolve", { issue: `threw ${(e as Error).name} instead of DobbyKitCliError` })
        } else {
          observe("resolve", { issue: null })
        }
      }
      return
    }
    const items: Registry["items"] = {}
    for (let i = 0; i <= 6; i++)
      items[`n${i}`] = { files: [], deps: [], peers: {}, hash: String(i) }
    for (const [a, b] of h.edges) {
      const item = items[`n${a}`]
      assert(item, `the fixture needs registry item n${a}`)
      if (!item.deps.includes(`n${b}`)) item.deps.push(`n${b}`)
    }
    const reg: Registry = { version: "1.0.0", items, files: {} }
    const out = resolveItems(
      reg,
      h.targets.map((t) => `n${t}`),
    )
    let issue: string | null = null
    if (new Set(out).size !== out.length) issue = `duplicates in ${JSON.stringify(out)}`
    const pos = new Map(out.map((n, i) => [n, i]))
    for (const n of out) {
      const item = items[n]
      const itemPosition = pos.get(n)
      assert(item && itemPosition !== undefined, `unexpected resolved item ${n}`)
      for (const dep of item.deps) {
        const depPosition = pos.get(dep)
        if (depPosition === undefined || depPosition >= itemPosition) {
          issue = `dep ${dep} did not precede ${n}`
        }
      }
    }
    observe("resolve", { issue })
  },
  check: (_h, obs) => {
    const actual = obs.find((o) => o.checkpoint === "resolve")?.value as
      | { issue: string | null }
      | undefined
    if (!actual) return violation("resolve", "missing observation", "resolve topological order")
    if (actual.issue) return violation("resolve", actual.issue, "resolve topological order")
    return pass
  },
  calibrations: [
    {
      name: "wrong topological order detected",
      law: "resolve topological order",
      history: { constructed: "simple chain DAG" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "resolve" ? { ...o, value: { issue: "dep n0 did not precede n1" } } : o,
        ),
    },
  ],
})

// ── Law 2: add() atomicity, idempotency, force semantics, config resilience ──

type AddHistory = {
  items: string[]
  localEdit: boolean
  upstreamEdit: boolean
  force: boolean
  undefinedConfig: boolean
}

oracleProperty<AddHistory, AddHistory, { ok: true }>({
  id: "setup-cli-registry/add atomicity, idempotency, and force semantics",
  owns: ["packages/cli/src/core.ts#add", "packages/cli/src/core.ts#loadConfig"],
  law: {
    statement:
      "add() is idempotent on clean re-adds, refuses all-or-nothing on local+upstream edits without force, clears refused when force: true overwrites them, ignores undefined config fields, and loadConfig throws DobbyKitCliError on invalid JSON.",
    authority: "packages/cli/src/core.ts#add",
    limits: "Samples from the built registry items.",
  },
  histories: {
    arbitrary: fc.record({
      items: fc.uniqueArray(fc.constantFrom(...SAMPLE_ITEMS), { minLength: 1, maxLength: 3 }),
      localEdit: fc.boolean(),
      upstreamEdit: fc.boolean(),
      force: fc.boolean(),
      undefinedConfig: fc.boolean(),
    }),
    states: ["idempotent", "conflict-refused", "conflict-forced", "undefined-config"],
    measured: [],
    runs: 30,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "force: true clears refused array",
        enters: ["conflict-forced"],
        build: () => ({
          items: ["button"],
          localEdit: true,
          upstreamEdit: true,
          force: true,
          undefinedConfig: false,
        }),
      },
      {
        name: "undefined config fields fall back to defaults",
        enters: ["undefined-config", "idempotent"],
        build: () => ({
          items: ["button"],
          localEdit: false,
          upstreamEdit: false,
          force: false,
          undefinedConfig: true,
        }),
      },
      {
        name: "unforced conflict refuses all-or-nothing",
        enters: ["conflict-refused"],
        build: () => ({
          items: ["button"],
          localEdit: true,
          upstreamEdit: true,
          force: false,
          undefinedConfig: false,
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: () => ({ ok: true }),
  reached: (h) => [
    ...(!h.localEdit && !h.upstreamEdit ? ["idempotent"] : []),
    ...(h.localEdit && h.upstreamEdit && !h.force ? ["conflict-refused"] : []),
    ...(h.localEdit && h.upstreamEdit && h.force ? ["conflict-forced"] : []),
    ...(h.undefinedConfig ? ["undefined-config"] : []),
  ],
  driver: (h, observe) => {
    const dir = mkdtempSync(join(tmpdir(), "oracle-cli-add-"))
    const issues: string[] = []
    try {
      writeFileSync(join(dir, "dobbykit.json"), "{ broken json")
      try {
        loadConfig(dir)
        issues.push("loadConfig accepted invalid JSON")
      } catch (e) {
        if (!(e instanceof DobbyKitCliError)) {
          issues.push(`loadConfig threw ${(e as Error).name} instead of DobbyKitCliError`)
        }
      }
      rmSync(join(dir, "dobbykit.json"))

      const first = add(
        dir,
        REAL_REG,
        h.items,
        h.undefinedConfig ? { config: { dir: undefined, alias: undefined } } : {},
      )
      if (first.refused.length > 0 || first.written.length === 0) {
        issues.push("initial add() failed unexpectedly")
      } else {
        const cfg = loadConfig(dir)
        const targetFile = first.written[0]
        assert(targetFile !== undefined, "the first add must write a file")
        const originalEntry = REAL_REG.files[targetFile]
        assert(originalEntry, `registry entry missing for ${targetFile}`)
        const appPath = join(dir, originalEntry.root === "app" ? "src" : cfg.dir, targetFile)
        const originalApp = readFileSync(appPath, "utf8")
        if (h.localEdit) writeFileSync(appPath, `${originalApp}\n// local user edit\n`)
        const reg2: Registry = h.upstreamEdit
          ? {
              ...REAL_REG,
              files: {
                ...REAL_REG.files,
                [targetFile]: {
                  ...originalEntry,
                  content: `${originalEntry.content}\n// upstream update\n`,
                  hash: "upstream-new-hash",
                },
              },
            }
          : REAL_REG
        const second = add(dir, reg2, h.items, { force: h.force })
        if (!h.localEdit && !h.upstreamEdit && second.refused.length > 0) {
          issues.push("clean re-add refused files")
        }
        if (h.localEdit && h.upstreamEdit && !h.force) {
          if (!second.refused.includes(targetFile) || second.written.length > 0) {
            issues.push("unforced conflict did not refuse all-or-nothing")
          }
          if (readFileSync(appPath, "utf8") !== `${originalApp}\n// local user edit\n`) {
            issues.push("unforced conflict mutated file on disk")
          }
        }
        if (h.localEdit && h.upstreamEdit && h.force) {
          if (!second.written.includes(targetFile)) issues.push("force: true did not write file")
          if (second.refused.length > 0)
            issues.push("force: true left written files in res.refused")
        }
      }
      observe("add", { issues })
    } catch (e) {
      observe("add", { issues: [`threw ${(e as Error).name}: ${(e as Error).message}`] })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  },
  check: (_h, obs) => {
    const actual = obs.find((o) => o.checkpoint === "add")?.value as
      | { issues: string[] }
      | undefined
    if (!actual) return violation("add", "missing observation", "add atomicity and force")
    if (actual.issues.length > 0) {
      return violation("add", actual.issues.join("; "), "add atomicity and force", { actual })
    }
    return pass
  },
  calibrations: [
    {
      name: "refused non-empty on force detected",
      law: "add atomicity and force",
      history: { constructed: "force: true clears refused array" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "add"
            ? { ...o, value: { issues: ["force: true left written files in res.refused"] } }
            : o,
        ),
    },
  ],
})

// ── Law 3: upgrade() 3-way merge ─────────────────────────────────────────────

type UpgradeHistory = { editKind: "clean" | "disjoint" | "overlapping" }

oracleProperty<UpgradeHistory, UpgradeHistory, { ok: true }>({
  id: "setup-cli-registry/upgrade 3-way merge preserves local edits",
  owns: ["packages/cli/src/core.ts#upgrade"],
  law: {
    statement:
      "upgrade() updates untouched files, cleanly merges disjoint local and upstream edits, and marks overlapping edits as conflict without dropping user lines.",
    authority: "packages/cli/src/core.ts#upgrade",
    limits: "Requires git on PATH for 3-way merge-file.",
  },
  histories: {
    arbitrary: fc.record({
      editKind: fc.constantFrom("clean" as const, "disjoint" as const, "overlapping" as const),
    }),
    states: ["clean", "disjoint", "overlapping"],
    measured: [],
    runs: 15,
    fixedSeeds: [20261207],
    constructed: [
      { name: "clean update", enters: ["clean"], build: () => ({ editKind: "clean" }) },
      {
        name: "disjoint 3-way merge",
        enters: ["disjoint"],
        build: () => ({ editKind: "disjoint" }),
      },
      {
        name: "overlapping conflict",
        enters: ["overlapping"],
        build: () => ({ editKind: "overlapping" }),
      },
    ],
  },
  resolve: (h) => h,
  model: () => ({ ok: true }),
  reached: (h) => [h.editKind],
  driver: (h, observe) => {
    const dir = mkdtempSync(join(tmpdir(), "oracle-cli-upg-"))
    const issues: string[] = []
    try {
      const baseContent = ["line 1", "line 2", "line 3", "line 4", "line 5", "line 6", ""].join(
        "\n",
      )
      const reg1: Registry = {
        version: "1.0.0",
        items: { demo: { files: ["demo.ts"], deps: [], peers: {}, hash: "h1" } },
        files: { "demo.ts": { hash: "fh1", content: baseContent, imports: {} } },
      }
      add(dir, reg1, ["demo"])
      const appPath = join(dir, "src/components/dobbykit/demo.ts")
      const upstreamContent =
        h.editKind === "overlapping"
          ? ["line 1", "UPSTREAM 2", "line 3", "line 4", "line 5", "line 6", ""].join("\n")
          : ["line 1", "line 2", "line 3", "line 4", "line 5", "UPSTREAM 6", ""].join("\n")
      if (h.editKind !== "clean") {
        writeFileSync(
          appPath,
          ["line 1", "LOCAL 2", "line 3", "line 4", "line 5", "line 6", ""].join("\n"),
        )
      }
      const reg2: Registry = {
        version: "1.0.1",
        items: { demo: { files: ["demo.ts"], deps: [], peers: {}, hash: "h2" } },
        files: { "demo.ts": { hash: "fh2", content: upstreamContent, imports: {} } },
      }
      const res = upgrade(dir, reg2, [])
      const entry = res.files.find((f) => f.path === "demo.ts")
      const after = readFileSync(appPath, "utf8")
      if (!entry) issues.push("upgrade() omitted demo.ts")
      else if (
        h.editKind === "clean" &&
        (entry.status !== "updated" || after !== upstreamContent)
      ) {
        issues.push(`clean upgrade got status=${entry.status}`)
      } else if (
        h.editKind === "disjoint" &&
        (entry.status !== "merged" || !after.includes("LOCAL 2") || !after.includes("UPSTREAM 6"))
      ) {
        issues.push(`disjoint merge failed: status=${entry.status}`)
      } else if (
        h.editKind === "overlapping" &&
        (entry.status !== "conflict" || !after.includes("LOCAL 2") || !after.includes("UPSTREAM 2"))
      ) {
        issues.push(`overlapping conflict failed: status=${entry.status}`)
      }
      observe("upgrade", { issues })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  },
  check: (_h, obs) => {
    const actual = obs.find((o) => o.checkpoint === "upgrade")?.value as
      | { issues: string[] }
      | undefined
    if (!actual) return violation("upgrade", "missing observation", "upgrade 3-way merge")
    if (actual.issues.length > 0) {
      return violation("upgrade", actual.issues.join("; "), "upgrade 3-way merge", { actual })
    }
    return pass
  },
  calibrations: [
    {
      name: "dropped local edit on merge detected",
      law: "upgrade 3-way merge",
      history: { constructed: "disjoint 3-way merge" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "upgrade"
            ? { ...o, value: { issues: ["disjoint merge failed: status=updated"] } }
            : o,
        ),
    },
  ],
})
