#!/usr/bin/env bun
/**
 * Fast branch verification for dobby-kit (inspired by t3code's check:changed).
 *
 * Maps changed + untracked files to affected packages/apps, runs biome,
 * cached build:all (when needed), affected typechecks, and affected tests in
 * parallel within a CPU+RAM budget, and caches identical passing runs.
 *
 * Usage:
 *   bun run check:changed              # compare against merge-base with main
 *   bun run check:changed --compact    # only failing diagnostics + summary
 *   bun run check:changed --format     # biome check --write on changed files
 *   bun run check:changed --no-cache   # ignore passing-run cache
 *   bun run check:changed <git-ref>    # compare against merge-base with <git-ref>
 */

import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { availableParallelism, freemem } from "node:os"
import { dirname, join, resolve } from "node:path"

const ROOT = resolve(import.meta.dirname, "..")
const CACHE_FILE = join(ROOT, "node_modules/.cache/dobby-kit/check-changed.json")

const args = process.argv.slice(2)
const compact = args.includes("--compact")
const doFormat = args.includes("--format")
const noCache = args.includes("--no-cache")
const baseArg = args.find((a) => !a.startsWith("-"))

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g")
const PRIMARY_DIAG = /(?:^|\s)(?:FAIL\b|×\s|✕\s|✗\s|error\s+TS\d+:)/
const FALLBACK_DIAG =
  /(?:^|\s)(?:Error:|AssertionError|SyntaxError|TypeError|ReferenceError|error:)/

function compactOutput(output: string, maxLines = 40): string {
  const lines = output.trimEnd().split(/\r?\n/)
  while (lines.length > 0 && lines[0]?.trim() === "") lines.shift()
  if (lines.length <= maxLines) return lines.join("\n")
  const stripped = lines.map((l) => l.replace(ANSI, ""))
  let idx = stripped.findIndex((l) => PRIMARY_DIAG.test(l))
  if (idx < 0) idx = stripped.findIndex((l) => FALLBACK_DIAG.test(l))
  if (idx >= 0) {
    const start = Math.min(Math.max(0, idx - 2), Math.max(0, lines.length - maxLines))
    const end = Math.min(lines.length, start + maxLines)
    const out: string[] = []
    if (start > 0) out.push(`... (${start} earlier lines omitted)`)
    out.push(...lines.slice(start, end))
    if (end < lines.length) out.push(`... (${lines.length - end} more lines omitted)`)
    return out.join("\n")
  }
  const head = Math.floor(maxLines / 2)
  const tail = maxLines - head
  return [
    ...lines.slice(0, head),
    `... (${lines.length - maxLines} lines omitted)`,
    ...lines.slice(lines.length - tail),
  ].join("\n")
}

function git(cmdArgs: string[]): string {
  return execFileSync("git", cmdArgs, {
    cwd: ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim()
}

function findMergeBase(): string {
  const candidates = baseArg ? [baseArg] : ["origin/main", "main", "HEAD"]
  for (const ref of candidates) {
    try {
      return git(["merge-base", "HEAD", ref])
    } catch {}
  }
  return "HEAD"
}

function changedFiles(): string[] {
  const base = findMergeBase()
  const tracked = git(["diff", "--name-only", "--diff-filter=ACMRTUXB", base])
    .split("\n")
    .filter(Boolean)
  const untracked = git(["ls-files", "--others", "--exclude-standard"]).split("\n").filter(Boolean)
  return [...new Set([...tracked, ...untracked])]
    .filter((f) => {
      const full = join(ROOT, f)
      return existsSync(full) && statSync(full).isFile()
    })
    .sort()
}

function hashRun(files: string[], stepNames: string[]): string {
  const h = createHash("sha256")
  h.update(stepNames.join(","))
  h.update("\0")
  for (const f of files) {
    h.update(f)
    h.update("\0")
    h.update(readFileSync(join(ROOT, f)))
    h.update("\0")
  }
  return h.digest("hex")
}

interface Step {
  name: string
  cmd: string[]
}

interface StepResult {
  name: string
  ok: boolean
  durationMs: number
  output: string
}

async function runStep(step: Step): Promise<StepResult> {
  const start = performance.now()
  const proc = Bun.spawn(step.cmd, { cwd: ROOT, stdout: "pipe", stderr: "pipe" })
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  return {
    name: step.name,
    ok: code === 0,
    durationMs: Math.round(performance.now() - start),
    output: (stdout + stderr).trim(),
  }
}

/** Groups run in parallel; the steps inside one group run one after another. */
async function runPool(groups: Step[][], concurrency: number): Promise<StepResult[]> {
  const results: StepResult[][] = []
  let next = 0
  async function worker(): Promise<void> {
    while (next < groups.length) {
      const i = next++
      const done: StepResult[] = []
      results[i] = done
      for (const step of groups[i] ?? []) done.push(await runStep(step))
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, groups.length) }, worker))
  return results.flat()
}

function pkgScripts(relDir: string): Record<string, string> {
  const p = join(ROOT, relDir, "package.json")
  if (!existsSync(p)) return {}
  return (JSON.parse(readFileSync(p, "utf8")) as { scripts?: Record<string, string> }).scripts ?? {}
}

const files = changedFiles()
if (files.length === 0) {
  console.log("check:changed: no changed files")
  process.exit(0)
}

const biomeFiles = files.filter((f) => /\.(?:[cm]?[jt]sx?|jsonc?|css)$/.test(f))
const affectedDirs = new Set<string>()
let needsBuild = false

for (const f of files) {
  const parts = f.split("/")
  if ((parts[0] === "packages" || parts[0] === "apps") && parts[1]) {
    const dir = `${parts[0]}/${parts[1]}`
    if (existsSync(join(ROOT, dir, "package.json"))) affectedDirs.add(dir)
    if (parts[0] === "packages") needsBuild = true
  } else if (parts[0] === "docs") {
    needsBuild = true
  }
}

if (doFormat && biomeFiles.length > 0) {
  execFileSync(
    "bun",
    ["run", "biome", "check", "--write", "--no-errors-on-unmatched", ...biomeFiles],
    {
      cwd: ROOT,
      stdio: "inherit",
    },
  )
}

const steps: Step[] = []
if (!doFormat && biomeFiles.length > 0) {
  steps.push({
    name: `biome (${biomeFiles.length})`,
    cmd: ["bun", "run", "biome", "check", "--no-errors-on-unmatched", ...biomeFiles],
  })
}

// One group per package: its test rebuilds dist, which its typecheck may read.
const packageGroups: Step[][] = []
for (const dir of [...affectedDirs].sort()) {
  const scripts = pkgScripts(dir)
  const postBuildSteps: Step[] = []
  packageGroups.push(postBuildSteps)
  if (scripts.typecheck) {
    postBuildSteps.push({
      name: `typecheck:${dir}`,
      cmd: ["bun", "run", "--cwd", dir, "typecheck"],
    })
  }
  if (scripts.test && dir.startsWith("packages/")) {
    postBuildSteps.push({ name: `test:${dir}`, cmd: ["bun", "run", "--cwd", dir, "test"] })
  }
}

const allStepNames = [
  ...steps.map((s) => s.name),
  ...(needsBuild ? ["build:all"] : []),
  ...packageGroups.flat().map((s) => s.name),
]
if (allStepNames.length === 0) {
  console.log(`check:changed: ${files.length} changed file(s), no code checks needed`)
  process.exit(0)
}

const runHash = hashRun(files, allStepNames)
if (!noCache && existsSync(CACHE_FILE)) {
  try {
    const prev = JSON.parse(readFileSync(CACHE_FILE, "utf8")) as { hash: string; summary: string }
    if (prev.hash === runHash) {
      console.log(`check:changed: cached pass (${files.length} files)\n${prev.summary}`)
      process.exit(0)
    }
  } catch {}
}

const concurrency = Math.max(
  1,
  Math.min(Math.floor(availableParallelism() / 2), Math.floor(freemem() / (2 * 1024 ** 3)) || 1, 4),
)
const totalStart = performance.now()
const results: StepResult[] = []

if (needsBuild) {
  const buildRes = await runStep({ name: "build:all", cmd: ["bun", "run", "build:all"] })
  results.push(buildRes)
  if (!buildRes.ok) {
    console.error(
      `\n--- build:all ---\n${compact ? compactOutput(buildRes.output) : buildRes.output}`,
    )
    process.exit(1)
  }
}

const groups = [...steps.map((s) => [s]), ...packageGroups]
if (groups.length > 0) {
  results.push(...(await runPool(groups, concurrency)))
}

const totalMs = Math.round(performance.now() - totalStart)
const summary = results
  .map((r) => `  ${r.ok ? "PASS" : "FAIL"} ${r.name} (${r.durationMs}ms)`)
  .join("\n")

for (const r of results) {
  if (!r.ok && r.output) {
    console.error(`\n--- ${r.name} ---\n${compact ? compactOutput(r.output) : r.output}`)
  } else if (!compact && r.output) {
    console.log(`\n--- ${r.name} ---\n${r.output}`)
  }
}

const allOk = results.every((r) => r.ok)
console.log(
  `\ncheck:changed (${files.length} files, ${totalMs}ms, concurrency=${concurrency}):\n${summary}`,
)

if (allOk) {
  mkdirSync(dirname(CACHE_FILE), { recursive: true })
  writeFileSync(CACHE_FILE, `${JSON.stringify({ hash: runHash, summary }, null, 2)}\n`)
}
process.exit(allOk ? 0 : 1)
