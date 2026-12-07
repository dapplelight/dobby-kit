/**
 * This oracle owns `create-dobby-kit`'s composition engine: part dependency resolution,
 * conditional marker stripping (`applyBlocks`), Drizzle migration filtering (`filterMigrations`),
 * and full starter/part composition (`compose`).
 * Owns: packages/create-dobby-kit/src/compose.ts#resolveParts,
 *   packages/create-dobby-kit/src/compose.ts#applyBlocks,
 *   packages/create-dobby-kit/src/compose.ts#droppedTables,
 *   packages/create-dobby-kit/src/compose.ts#filterMigrations,
 *   packages/create-dobby-kit/src/compose.ts#compose
 *
 * ```ts
 * resolveParts(["paywalls"], [])
 * // → { parts: ["auth", "payments", "paywalls"], added: [...] }
 * applyBlocks("// auth:begin\nconst x = 1\n// auth:end\n", new Set(["auth"]))
 * // → "const x = 1\n"
 * ```
 *
 * Laws:
 * 1. `resolveParts closure and topological order`: for every subset of `chosen` and `without`,
 *    valid inputs return a duplicate-free list strictly ordered by `PART_NAMES`, closed under
 *    transitive `needs`, and disjoint from `without`; conflicts or unknown parts throw.
 * 2. `applyBlocks evaluator and marker matching`: for every generated nested block tree and
 *    active-flag set, `applyBlocks` matches an independent recursive evaluator, preserves
 *    non-marker comments (e.g. `// @ts-expect-error`), and throws on unclosed or mismatched
 *    begin/end markers.
 * 3. `compose starter, runtime, import, and migration integrity`: across every starter, runtime,
 *    and valid part subset, every emitted JSON file parses cleanly, no marker comments or
 *    `workspace:` specifiers remain, every relative `.ts`/`.tsx` import resolves on disk, and
 *    kept SQL migrations have no dangling foreign keys and an unbroken snapshot `prevId` chain.
 *
 * Authority: `packages/create-dobby-kit/src/compose.ts` docstrings and `create-dobby-kit --help`.
 *
 * Limits: validates generated source structure, JSON, relative imports, and SQL/snapshot
 * references without running `bun install` or `tsc` per generated app (covered by scaffolder E2E).
 */

import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import {
  applyBlocks,
  compose,
  droppedTables,
  PART_NAMES,
  PARTS,
  type PartName,
  RUNTIMES,
  resolveParts,
  STARTERS,
} from "../packages/create-dobby-kit/src/compose.ts"

const BASES = {
  web: {
    deps: {
      "@dobbykit/tokens": "^0.4.5",
      "@dobbykit/ui": "^0.14.0",
      "@dobbykit/lib": "^0.4.13",
    },
    devDeps: {},
  },
  api: {
    deps: {
      "@dobbykit/server": "^0.7.10",
      "@dobbykit/db": "^0.3.4",
    },
    devDeps: {},
  },
}

const PART_INDEX = new Map<string, number>(PART_NAMES.map((p, i) => [p, i]))

function transitiveNeeds(initial: readonly PartName[]): Set<PartName> {
  const closed = new Set<PartName>(initial)
  let changed = true
  while (changed) {
    changed = false
    for (const p of [...closed]) {
      for (const n of PARTS[p].needs ?? []) {
        if (!closed.has(n)) {
          closed.add(n)
          changed = true
        }
      }
    }
  }
  return closed
}

function walkFiles(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e)
    if (statSync(p).isDirectory()) walkFiles(p, out)
    else out.push(p)
  }
  return out
}

// ── Law 1: resolveParts ──────────────────────────────────────────────────────

type ResolveHistory = { chosen: string[]; without: string[] }
type ResolveModel = { throws: boolean; parts: PartName[] }
type ResolveObs = { threw: boolean; parts: PartName[]; addedParts: PartName[] }

oracleProperty<ResolveHistory, ResolveHistory, ResolveModel>({
  id: "setup-compose/resolveParts closure and topological order",
  owns: ["packages/create-dobby-kit/src/compose.ts#resolveParts"],
  law: {
    statement:
      "resolveParts returns a duplicate-free, PART_NAMES-ordered closure of chosen parts under needs, disjoint from without, and throws on unknown parts or excluded needs.",
    authority: "packages/create-dobby-kit/src/compose.ts#resolveParts",
    limits: "Tests all 15 built-in parts plus synthetic unknown part names.",
  },
  histories: {
    arbitrary: fc.record({
      chosen: fc.array(fc.constantFrom(...PART_NAMES, "bogus-part"), { maxLength: 6 }),
      without: fc.array(fc.constantFrom(...PART_NAMES), { maxLength: 4 }),
    }),
    states: ["valid", "unknown", "overlap", "excluded-need"],
    measured: [],
    runs: 80,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "transitive need (paywalls -> payments -> auth)",
        enters: ["valid"],
        build: () => ({ chosen: ["paywalls"], without: [] }),
      },
      {
        name: "excluded transitive need throws",
        enters: ["excluded-need"],
        build: () => ({ chosen: ["paywalls"], without: ["auth"] }),
      },
      {
        name: "same part in chosen and without throws",
        enters: ["overlap"],
        build: () => ({ chosen: ["orgs"], without: ["orgs"] }),
      },
      {
        name: "unknown part throws",
        enters: ["unknown"],
        build: () => ({ chosen: ["bogus-part"], without: [] }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => {
    const unknown = [...h.chosen, ...h.without].some((p) => !PART_INDEX.has(p))
    const overlap = h.chosen.some((p) => h.without.includes(p))
    if (unknown || overlap) return { throws: true, parts: [] }
    const closure = transitiveNeeds(h.chosen as PartName[])
    if (h.without.some((w) => closure.has(w as PartName))) return { throws: true, parts: [] }
    return { throws: false, parts: PART_NAMES.filter((p) => closure.has(p)) }
  },
  reached: (h) => {
    const unknown = [...h.chosen, ...h.without].some((p) => !PART_INDEX.has(p))
    if (unknown) return ["unknown"]
    if (h.chosen.some((p) => h.without.includes(p))) return ["overlap"]
    const closure = transitiveNeeds(h.chosen as PartName[])
    if (h.without.some((w) => closure.has(w as PartName))) return ["excluded-need"]
    return ["valid"]
  },
  driver: (h, observe) => {
    try {
      const res = resolveParts(h.chosen, h.without)
      observe("resolve", {
        threw: false,
        parts: res.parts,
        addedParts: res.added.map((a) => a.part),
      } satisfies ResolveObs)
    } catch {
      observe("resolve", { threw: true, parts: [], addedParts: [] } satisfies ResolveObs)
    }
  },
  check: (h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "resolve")?.value as ResolveObs | undefined
    if (!actual) return violation("resolve", "missing observation", "resolveParts closure")
    if (actual.threw !== expected.throws) {
      return violation("resolve", "throw/succeed mismatch", "resolveParts closure", {
        actual,
        expected,
      })
    }
    if (!expected.throws) {
      if (JSON.stringify(actual.parts) !== JSON.stringify(expected.parts)) {
        return violation("resolve", "part list diverged from model", "resolveParts closure", {
          actual,
          expected,
        })
      }
      for (const a of actual.addedParts) {
        if (h.chosen.includes(a) || !expected.parts.includes(a)) {
          return violation("resolve", "invalid added part reported", "resolveParts closure", {
            added: a,
            chosen: h.chosen,
          })
        }
      }
    }
    return pass
  },
  calibrations: [
    {
      name: "drops transitive need",
      law: "resolveParts closure",
      history: { constructed: "transitive need (paywalls -> payments -> auth)" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "resolve"
            ? { ...o, value: { threw: false, parts: ["paywalls"], addedParts: [] } }
            : o,
        ),
    },
  ],
})

// ── Law 2: applyBlocks ───────────────────────────────────────────────────────

type BlockNode =
  | { kind: "line"; text: string; tag?: string }
  | { kind: "block"; cond: string; children: BlockNode[] }

const KNOWN_FLAGS = ["auth", "payments", "orgs", "web", "api", "bun", "node"] as const

const COND_POOL = [
  "auth",
  "!auth",
  "payments",
  "!payments",
  "orgs",
  "auth|payments",
  "!auth|orgs",
  "web",
  "api",
  "bun",
  "node",
] as const

const condArb = fc.constantFrom(...COND_POOL)

const lineArb: fc.Arbitrary<BlockNode> = fc.record({
  kind: fc.constant("line" as const),
  text: fc.constantFrom("const a = 1", "export const b = 2", "// @ts-expect-error keep me"),
  tag: fc.option(condArb, { nil: undefined }),
})

const blockTreeArb: fc.Arbitrary<BlockNode[]> = fc.array(
  fc.oneof(
    lineArb,
    fc.record({
      kind: fc.constant("block" as const),
      cond: condArb,
      children: fc.array(
        fc.oneof(
          lineArb,
          fc.record({
            kind: fc.constant("block" as const),
            cond: condArb,
            children: fc.array(lineArb, { minLength: 1, maxLength: 2 }),
          }),
        ),
        { minLength: 1, maxLength: 3 },
      ),
    }),
  ),
  { minLength: 1, maxLength: 4 },
)

function evalCond(cond: string, on: ReadonlySet<string>): boolean {
  const neg = cond.startsWith("!")
  const names = (neg ? cond.slice(1) : cond).split("|")
  const anyOn = names.some((n) => on.has(n))
  return neg ? !anyOn : anyOn
}

function renderNodes(nodes: BlockNode[]): string {
  const lines: string[] = []
  for (const n of nodes) {
    if (n.kind === "line") lines.push(n.tag ? `${n.text} // @${n.tag}` : n.text)
    else {
      lines.push(`// ${n.cond}:begin`)
      lines.push(renderNodes(n.children))
      lines.push(`// ${n.cond}:end`)
    }
  }
  return lines.join("\n")
}

function modelEval(nodes: BlockNode[], on: ReadonlySet<string>): string[] {
  const out: string[] = []
  for (const n of nodes) {
    if (n.kind === "line") {
      if (!n.tag || evalCond(n.tag, on)) out.push(n.text)
    } else if (evalCond(n.cond, on)) {
      out.push(...modelEval(n.children, on))
    }
  }
  return out
}

type ApplyHistory =
  | { mode: "valid"; nodes: BlockNode[]; active: string[] }
  | { mode: "mismatched"; openCond: string; closeCond: string }
  | { mode: "unclosed"; openCond: string }

type ApplyModel = { throws: boolean; output: string }
type ApplyObs = { threw: boolean; output: string }

oracleProperty<ApplyHistory, ApplyHistory, ApplyModel>({
  id: "setup-compose/applyBlocks evaluator and marker matching",
  owns: ["packages/create-dobby-kit/src/compose.ts#applyBlocks"],
  law: {
    statement:
      "applyBlocks matches an independent recursive evaluator on valid nested marker trees, preserves non-marker comments, and throws on unclosed or mismatched begin/end markers.",
    authority: "packages/create-dobby-kit/src/compose.ts#applyBlocks",
    limits: "Uses // comment syntax for generated trees.",
  },
  histories: {
    arbitrary: fc.oneof(
      {
        weight: 8,
        arbitrary: fc.record({
          mode: fc.constant("valid" as const),
          nodes: blockTreeArb,
          active: fc.subarray([...KNOWN_FLAGS]),
        }),
      },
      {
        weight: 1,
        arbitrary: fc
          .record({
            mode: fc.constant("mismatched" as const),
            openCond: condArb,
            closeCond: condArb,
          })
          .filter((r) => r.openCond !== r.closeCond),
      },
      {
        weight: 1,
        arbitrary: fc.record({
          mode: fc.constant("unclosed" as const),
          openCond: condArb,
        }),
      },
    ),
    states: ["valid", "mismatched", "unclosed"],
    measured: [],
    runs: 80,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "mismatched auth:begin closed by payments:end throws",
        enters: ["mismatched"],
        build: () => ({ mode: "mismatched", openCond: "auth", closeCond: "payments" }),
      },
      {
        name: "unclosed auth:begin throws",
        enters: ["unclosed"],
        build: () => ({ mode: "unclosed", openCond: "auth" }),
      },
      {
        name: "nested valid tree",
        enters: ["valid"],
        build: () => ({
          mode: "valid",
          nodes: [
            {
              kind: "block",
              cond: "auth",
              children: [{ kind: "line", text: "const a = 1", tag: undefined }],
            },
          ],
          active: ["auth"],
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => {
    if (h.mode !== "valid") return { throws: true, output: "" }
    return { throws: false, output: modelEval(h.nodes, new Set(h.active)).join("\n") }
  },
  reached: (h) => [h.mode],
  driver: (h, observe) => {
    const text =
      h.mode === "mismatched"
        ? `// ${h.openCond}:begin\nconst x = 1\n// ${h.closeCond}:end`
        : h.mode === "unclosed"
          ? `// ${h.openCond}:begin\nconst x = 1`
          : renderNodes(h.nodes)
    const on = new Set(h.mode === "valid" ? h.active : ["auth", "payments"])
    try {
      const output = applyBlocks(text, on)
      observe("apply", { threw: false, output } satisfies ApplyObs)
    } catch {
      observe("apply", { threw: true, output: "" } satisfies ApplyObs)
    }
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "apply")?.value as ApplyObs | undefined
    if (!actual) return violation("apply", "missing observation", "applyBlocks")
    if (actual.threw !== expected.throws) {
      return violation("apply", "throw/succeed mismatch", "applyBlocks", { actual, expected })
    }
    if (!expected.throws && actual.output !== expected.output) {
      return violation("apply", "output diverged from recursive evaluator", "applyBlocks", {
        actual,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "drops kept block content",
      law: "applyBlocks",
      history: { constructed: "nested valid tree" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "apply" ? { ...o, value: { threw: false, output: "" } } : o,
        ),
    },
  ],
})

// ── Law 3: compose() starter, runtime, import, and migration integrity ───────

type ComposeHistory = {
  surface: "web" | "api" | "full"
  parts: PartName[]
  runtime: (typeof RUNTIMES)[number]
}

const VALID_WEB_PARTS = PART_NAMES.filter((p) => !PARTS[p].apiOnly)
const VALID_API_PARTS = PART_NAMES.filter((p) => !PARTS[p].webOnly)

const composeHistoryArb: fc.Arbitrary<ComposeHistory> = fc.record({
  surface: fc.constantFrom("web" as const, "api" as const, "full" as const),
  parts: fc.subarray([...PART_NAMES.filter((p) => p !== "mobile")]),
  runtime: fc.constantFrom(...RUNTIMES),
})

oracleProperty<ComposeHistory, ComposeHistory, { issues: string[] }>({
  id: "setup-compose/starter, runtime, import, and migration integrity",
  owns: [
    "packages/create-dobby-kit/src/compose.ts#compose",
    "packages/create-dobby-kit/src/compose.ts#filterMigrations",
    "packages/create-dobby-kit/src/compose.ts#droppedTables",
  ],
  law: {
    statement:
      "Every valid composed app produces valid JSON files, zero leftover block markers or workspace: specs, valid relative TS/TSX imports, and SQL migrations with no dangling foreign keys and an unbroken snapshot prevId chain.",
    authority: "packages/create-dobby-kit/src/compose.ts",
    limits: "Static file/import/SQL verification without running bun install.",
  },
  histories: {
    arbitrary: composeHistoryArb,
    states: ["web", "api", "full", "non-bun-runtime"],
    measured: [],
    runs: 24,
    fixedSeeds: [20261207],
    constructed: [
      ...Object.entries(STARTERS)
        .filter(([, s]) => s.surface !== "mobile")
        .map(([name, s]) => ({
          name: `starter:${name}`,
          enters: [(s.surface ?? "full") as string],
          build: (): ComposeHistory => ({
            surface: (s.surface ?? "full") as "web" | "api" | "full",
            parts: resolveParts([...s.parts], []).parts,
            runtime: "bun",
          }),
        })),
      {
        name: "web-only with auth and payments",
        enters: ["web"],
        build: (): ComposeHistory => ({
          surface: "web",
          parts: ["auth", "payments"],
          runtime: "bun",
        }),
      },
      {
        name: "starter:saas on node runtime",
        enters: ["full", "non-bun-runtime"],
        build: (): ComposeHistory => ({
          surface: "full",
          parts: resolveParts([...STARTERS.saas.parts], []).parts,
          runtime: "node",
        }),
      },
    ],
  },
  resolve: (h) => {
    const allowed =
      h.surface === "web"
        ? VALID_WEB_PARTS
        : h.surface === "api"
          ? VALID_API_PARTS
          : PART_NAMES.filter((p) => p !== "mobile")
    const filtered = h.parts.filter((p) => allowed.includes(p))
    return { ...h, parts: resolveParts(filtered, []).parts }
  },
  model: () => ({ issues: [] }),
  reached: (h) => [h.surface, ...(h.runtime !== "bun" ? ["non-bun-runtime"] : [])],
  driver: async (h, observe) => {
    const dir = mkdtempSync(join(tmpdir(), "oracle-compose-"))
    const issues: string[] = []
    try {
      const web = h.surface !== "api"
      const api = h.surface !== "web"
      const res = await compose(dir, { web, api, parts: h.parts, runtime: h.runtime }, BASES)

      for (const f of walkFiles(dir)) {
        if (f.endsWith(".png")) continue
        const rel = f.slice(dir.length + 1)
        const text = readFileSync(f, "utf8")
        if (f.endsWith(".json")) {
          try {
            JSON.parse(text)
          } catch (e) {
            issues.push(`invalid JSON ${rel}: ${(e as Error).message}`)
          }
        }
        if (/(?:\/\/|\{\/\*|<!--|#)\s*!?[\w|-]+:(begin|end)/.test(text)) {
          issues.push(`leftover marker in ${rel}`)
        }
        if (/workspace:/.test(text)) {
          issues.push(`workspace: leaked in ${rel}`)
        }
        if (/\.(ts|tsx)$/.test(f)) {
          for (const m of text.matchAll(/(?:from|import)\s+["'](\.\.?\/[^"']+)["']/g)) {
            const spec = m[1] as string
            const base = resolve(dirname(f), spec)
            const candidates = [
              base,
              `${base}.ts`,
              `${base}.tsx`,
              `${base}.js`,
              `${base}.css`,
              base.replace(/\.js$/, ".ts"),
              base.replace(/\.js$/, ".tsx"),
              join(base, "index.ts"),
              join(base, "index.tsx"),
            ]
            if (!candidates.some((c) => existsSync(c))) {
              issues.push(`broken import in ${rel} -> ${spec}`)
            }
          }
        }
      }

      if (api) {
        if (!res.pkg.scripts["db:generate"] || !res.pkg.scripts["db:check"]) {
          issues.push("api app missing db:generate or db:check scripts")
        }
        const dropped = droppedTables(h.parts)
        const drizzleDir = join(dir, "drizzle")
        const journal = JSON.parse(
          readFileSync(join(drizzleDir, "meta/_journal.json"), "utf8"),
        ) as { entries: { idx: number; tag: string }[] }
        const created = new Set<string>()
        let prevSnapId: string | null = null
        for (let i = 0; i < journal.entries.length; i++) {
          const entry = journal.entries[i]
          if (!entry) continue
          if (entry.idx !== i || !entry.tag.startsWith(String(i).padStart(4, "0"))) {
            issues.push(`non-contiguous migration ${entry.tag} at idx ${i}`)
          }
          const sql = readFileSync(join(drizzleDir, `${entry.tag}.sql`), "utf8")
          for (const m of sql.matchAll(/CREATE TABLE `(\w+)`/g)) {
            const tbl = m[1] as string
            created.add(tbl)
            if (dropped.has(tbl)) {
              issues.push(`dropped table ${tbl} still created in ${entry.tag}.sql`)
            }
          }
          for (const m of sql.matchAll(/REFERENCES `(\w+)`/g)) {
            if (!created.has(m[1] as string)) {
              issues.push(`dangling SQL FK in ${entry.tag}.sql -> ${m[1]}`)
            }
          }
          const snap = JSON.parse(
            readFileSync(join(drizzleDir, `meta/${entry.tag.slice(0, 4)}_snapshot.json`), "utf8"),
          ) as { id: string; prevId: string; tables?: Record<string, unknown> }
          for (const tbl of Object.keys(snap.tables ?? {})) {
            if (dropped.has(tbl)) {
              issues.push(`dropped table ${tbl} still in snapshot ${entry.tag}`)
            }
          }
          if (prevSnapId !== null && snap.prevId !== prevSnapId) {
            issues.push(`broken snapshot prevId chain at ${entry.tag}`)
          }
          prevSnapId = snap.id
        }
      } else {
        if (res.pkg.scripts["db:generate"] || res.pkg.scripts["db:check"]) {
          issues.push("web-only app unexpectedly includes db:generate or db:check")
        }
        if (res.env.length !== 0) {
          issues.push("web-only app unexpectedly emitted env lines")
        }
      }

      if (!res.pkg.devDependencies || typeof res.pkg.devDependencies !== "object") {
        issues.push("compose() missing devDependencies object")
      } else if (web && api) {
        for (const p of h.parts) {
          for (const dep of Object.keys(PARTS[p].both?.devDeps ?? {})) {
            if (!(dep in res.pkg.devDependencies)) {
              issues.push(`missing both.devDeps ${dep} for part ${p}`)
            }
          }
        }
      }

      for (const [k, v] of Object.entries({
        ...res.pkg.dependencies,
        ...res.pkg.devDependencies,
      })) {
        if (v.startsWith("workspace:")) issues.push(`workspace: dep ${k}=${v}`)
      }
      observe("compose", { issues })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  },
  check: (_h, obs) => {
    const actual = obs.find((o) => o.checkpoint === "compose")?.value as
      | { issues: string[] }
      | undefined
    if (!actual) return violation("compose", "missing observation", "compose integrity")
    if (actual.issues.length > 0) {
      return violation("compose", actual.issues.join("; "), "compose integrity", { actual })
    }
    return pass
  },
  calibrations: [
    {
      name: "leftover marker detected",
      law: "compose integrity",
      history: { constructed: "starter:blank" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "compose"
            ? { ...o, value: { issues: ["leftover marker in api/app.ts"] } }
            : o,
        ),
    },
  ],
})
