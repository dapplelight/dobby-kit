#!/usr/bin/env bun
/**
 * Bump every package a pending `.changes/*.md` fragment names, once, so PRs
 * never touch versions and never conflict on them. The post-merge workflow
 * runs it on main before folding the fragments, then starts release.yml.
 *
 * A fragment's heading names its packages before the colon, short or full:
 * `### kit-db: ...`, `### db, ui: ...`, `### kit-db and kit-server: ...`,
 * `### all packages: ...`. Patch by default; `(minor)` or `(major)` after a
 * name raises that one: `### kit-ui (minor): ...`. Several fragments for
 * one package bump it once, at the highest level asked. A version a human
 * committed that is not on npm yet is a hand bump and is left as it is. A
 * version the last post-merge release commit set is bumped again even when not
 * on npm yet (its release may still be running). Needs git history. Private
 * packages are never bumped, and neither is anything for a repeated fragment
 * (every entry already under Unreleased).
 *
 * mcp and cli are built from the other packages (docs index, component source),
 * so any bump also patches them; otherwise npm serves agents an old copy.
 *
 *   bun run scripts/bump.ts          bump (post-merge, on main)
 *   bun run scripts/bump.ts --check  every fragment names known packages (CI)
 *
 * BUMP_PUBLISHED='{"@dobbykit/db":["0.2.0"]}' replaces the npm
 * lookup (tests). Tested by bump.test.ts.
 */

import { spawnSync } from "node:child_process"
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

/** Start of the subject post-merge.yml gives its commit. Keep the two in step. */
export const RELEASE_COMMIT = "chore: release,"

export type Level = "patch" | "minor" | "major"
export type Pkg = { dir: string; name: string; version: string; private: boolean }

const RANK: Record<Level, number> = { patch: 0, minor: 1, major: 2 }
/** Packages whose build embeds the others: released with every release. */
const EMBEDS_OTHERS = ["mcp", "cli"]
// Old names still appear in CHANGELOG headings, open branches and unmigrated apps.
export const short = (name: string) =>
  name
    .replace(/^@(?:dapplelight|dobby-ai|dobbykit)\//, "") // legacy-name
    .replace(/^(?:signet|kit)-/, "") // legacy-name
    .replace(/^create-signet-app$/, "create-dobby-kit") // legacy-name

/** Packages under packages/, keyed by short name ("db", "create-dobby-kit"). */
export function packages(root: string): Map<string, Pkg> {
  const out = new Map<string, Pkg>()
  for (const d of readdirSync(join(root, "packages"))) {
    const file = join(root, "packages", d, "package.json")
    if (!existsSync(file)) continue
    const p = JSON.parse(readFileSync(file, "utf8"))
    out.set(short(p.name), { dir: d, name: p.name, version: p.version, private: !!p.private })
  }
  return out
}

/** Pending fragments' headings, in file-name order. */
export function headings(root: string): { file: string; heading: string }[] {
  const dir = join(root, ".changes")
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter((f) => f.endsWith(".md") && f !== "README.md")
    .sort()
    .map((file) => ({ file, heading: readFileSync(join(dir, file), "utf8").split("\n")[0] ?? "" }))
}

export const UNRELEASED = "## Unreleased\n\n"

/** Cut before each "##" or "###" heading outside a code fence; join("") gives the text back. */
export function blocks(text: string): string[] {
  const out = [""]
  let fence = ""
  for (const line of text.split(/(?<=\n)/)) {
    const mark = line.match(/^\s*(`{3,}(?=[^`]*$)|~{3,})/)?.[1]
    if (!fence && /^###? /.test(line)) out.push("")
    if (!fence) fence = mark ?? ""
    else if (mark?.startsWith(fence) && line.trim() === mark) fence = ""
    out[out.length - 1] += line
  }
  return out.filter(Boolean)
}

/** Two entries are the same when only line endings, trailing space or the release stamp differ. */
export const entryKey = (block: string) =>
  block
    .replace(/[ \t\r]+$/gm, "")
    .trim()
    .replace(/^(### .*\n+)Released in .+\.(?:\n+|$)/, "$1")
    .trim()

/**
 * Pending fragments, each with its `fresh` entries: those neither under
 * Unreleased already nor in an earlier fragment. None fresh = a repeat.
 */
export function pending(root: string): { file: string; text: string; fresh: string[] }[] {
  const log = join(root, "CHANGELOG.md")
  const text = existsSync(log) ? readFileSync(log, "utf8").replace(/\r\n/g, "\n") : ""
  const at = text.indexOf(UNRELEASED)
  const old = at < 0 ? [] : blocks(text.slice(at + UNRELEASED.length))
  const end = old.findIndex((b) => b.startsWith("## "))
  const seen = new Set(old.slice(0, end < 0 ? old.length : end).map(entryKey))
  return headings(root).map(({ file }) => {
    const body = readFileSync(join(root, ".changes", file), "utf8").trim()
    const fresh = blocks(body)
      .map((b) => b.trim())
      .filter((b) => !seen.has(entryKey(b)) && !!seen.add(entryKey(b)))
    return { file, text: body, fresh }
  })
}

/** The packages one heading names, with the level asked for each. */
export function named(heading: string, known: Map<string, Pkg>) {
  const head = heading.replace(/^###\s*/, "")
  const colon = head.indexOf(":")
  const names = (colon < 0 ? head : head.slice(0, colon)).split(/,|\band\b/)
  const pkgs = new Map<string, Level>()
  const unknown: string[] = []
  for (const raw of names) {
    const level = (raw.match(/\((patch|minor|major)\)/)?.[1] ?? "patch") as Level
    const name = raw.replace(/\(.*?\)/g, "").trim()
    if (!name) continue
    if (name === "all packages") {
      for (const [k, p] of known) if (!p.private) pkgs.set(k, level)
      continue
    }
    const key = short(name)
    if (known.has(key)) pkgs.set(key, level)
    else unknown.push(name)
  }
  return { pkgs, unknown }
}

/**
 * "Released in ui 1.4.0, lib 1.2.0." for the public packages a heading names,
 * at their current versions; "" for none. dobby-kit-mcp's `migration` reads it.
 */
export function stamp(heading: string, known: Map<string, Pkg>): string {
  const names = [...named(heading, known).pkgs.keys()].filter((k) => !known.get(k)?.private)
  return names.length
    ? `Released in ${names.map((k) => `${k} ${known.get(k)?.version}`).join(", ")}.`
    : ""
}

export function next(version: string, level: Level): string {
  const [maj = 0, min = 0, pat = 0] = version.split(/[.-]/).map(Number)
  if (level === "major") return `${maj + 1}.0.0`
  if (level === "minor") return `${maj}.${min + 1}.0`
  return `${maj}.${min}.${pat + 1}`
}

/**
 * True when the last commit to change this package's version line is a
 * post-merge release commit, not a human's. Such a version is bumped again even
 * if its release is still running and it is not on npm yet: that release was
 * checked out before this merge, so it publishes without this change.
 */
function bumpedByRelease(root: string, dir: string): boolean {
  const out = spawnSync(
    "git",
    ["log", "-1", "--format=%s", "-G", '"version":', "--", `packages/${dir}/package.json`],
    { cwd: root, encoding: "utf8" },
  )
  return out.status === 0 && out.stdout.startsWith(RELEASE_COMMIT)
}

async function onNpm(name: string, version: string): Promise<boolean> {
  if (process.env.BUMP_PUBLISHED)
    return (JSON.parse(process.env.BUMP_PUBLISHED)[name] ?? []).includes(version)
  // Three tries, then fail: guessing wrong either double-bumps a hand-bumped
  // package or skips one whose version is already taken.
  for (let i = 0; i < 3; i++) {
    if (i) await Bun.sleep(2000 * i)
    const res = await fetch(`https://registry.npmjs.org/${name}/${version}`, {
      signal: AbortSignal.timeout(15_000),
    }).catch(() => null)
    if (res?.status === 404) return false
    if (res?.ok) return true
  }
  throw new Error(`${name}@${version}: npm registry unreachable; re-run the job`)
}

if (import.meta.main) {
  const ROOT =
    process.env.CHANGES_ROOT ?? new URL("..", import.meta.url).pathname.replace(/\/$/, "")
  const known = packages(ROOT)
  const wanted = new Map<string, Level>()
  const bad: string[] = []
  const fresh = new Map(pending(ROOT).map((f) => [f.file, f.fresh]))
  for (const { file, heading } of headings(ROOT)) {
    const { pkgs: first, unknown } = named(heading, known)
    if (unknown.length || !first.size)
      bad.push(
        `.changes/${file}: ${unknown.length ? `unknown ${unknown.join(", ")}` : "names no package"}`,
      )
    // Only entries not already under Unreleased count, each by its own heading;
    // a fully repeated fragment is already released: changes.ts only deletes it.
    const pkgs = new Map<string, Level>()
    for (const b of fresh.get(file) ?? [])
      if (b.startsWith("### "))
        for (const [k, l] of named(b.split("\n")[0] ?? "", known).pkgs) pkgs.set(k, l)
    for (const [k, l] of pkgs) {
      const prev = wanted.get(k)
      if (!prev || RANK[l] > RANK[prev]) wanted.set(k, l)
    }
  }
  if (bad.length) {
    console.error(
      `${bad.join("\n")}\n\nName packages before the colon, e.g. "### kit-db: ..." or "### db, ui (minor): ...". Known: ${[...known.keys()].join(", ")}`,
    )
    process.exit(1)
  }
  if (process.argv.includes("--check")) {
    console.log(`  PASS fragments name ${wanted.size} package(s)`)
    process.exit(0)
  }
  if ([...wanted.keys()].some((k) => !known.get(k)?.private))
    for (const k of EMBEDS_OTHERS) if (known.has(k) && !wanted.has(k)) wanted.set(k, "patch")
  for (const [k, level] of wanted) {
    const p = known.get(k) as Pkg
    if (p.private) continue
    if (!bumpedByRelease(ROOT, p.dir) && !(await onNpm(p.name, p.version))) {
      console.log(`${p.name}@${p.version}: not on npm yet, left as is`)
      continue
    }
    const file = join(ROOT, "packages", p.dir, "package.json")
    const v = next(p.version, level)
    // Only the version line changes, so the file keeps its formatting.
    writeFileSync(file, readFileSync(file, "utf8").replace(/("version":\s*")[^"]+(")/, `$1${v}$2`))
    console.log(`${p.name}: ${p.version} -> ${v}`)
  }
}
