#!/usr/bin/env bun
/**
 * Fold `.changes/*.md` into CHANGELOG.md under "## Unreleased", then delete
 * them. PRs add a fragment instead of editing CHANGELOG.md, so parallel PRs
 * never conflict on it; the post-merge workflow runs this on main.
 *
 * Fragments go in at the top of Unreleased (newest first, as the file reads),
 * in file-name order among themselves. An entry already under Unreleased is not
 * added again, and repeated blocks there are dropped, keeping the newest.
 *
 *   bun run changes --stamp   fold and delete, and write under each heading the
 *                             versions it ships in (post-merge, after bump.ts)
 *   bun run changes           the same without versions
 *   bun run changes --check   only validate the fragments, repeats fail (CI on PRs)
 *
 * release.yml also runs it (without committing or stamping: what is still
 * pending there has not been bumped) before building, so the
 * kit-mcp index it publishes carries the folded changelog even when the
 * release commit lands before the post-merge fold. Tested by changes.test.ts.
 */

import { readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { blocks, entryKey, packages, pending, stamp, UNRELEASED } from "./bump.ts"

const ROOT = process.env.CHANGES_ROOT ?? new URL("..", import.meta.url).pathname.replace(/\/$/, "")
const DIR = join(ROOT, ".changes")
const LOG = join(ROOT, "CHANGELOG.md")

const frags = pending(ROOT)
if (!frags.length) process.exit(0)

for (const { file, text } of frags)
  if (!text.startsWith("### ")) {
    console.error(`.changes/${file} must start with a "### package: title" heading`)
    process.exit(1)
  }
if (process.argv.includes("--check")) {
  const repeats = frags.filter((f) => !f.fresh.length)
  for (const { file } of repeats)
    console.error(`.changes/${file} repeats an entry already there; delete it`)
  if (repeats.length) process.exit(1)
  console.log(`  PASS ${frags.length} changelog fragment(s)`)
  process.exit(0)
}

const log = readFileSync(LOG, "utf8")
const at = log.indexOf(UNRELEASED)
if (at < 0) {
  console.error(`CHANGELOG.md has no "## Unreleased" section`)
  process.exit(1)
}
const cut = at + UNRELEASED.length

// Under Unreleased only the topmost (newest) copy of an entry stays.
const seen = new Set<string>()
let unreleased = true
const rest = blocks(log.slice(cut)).filter((b) => {
  if (b.startsWith("## ")) unreleased = false
  if (!unreleased || !b.startsWith("### ")) return true
  return !seen.has(entryKey(b)) && !!seen.add(entryKey(b))
})
const known = process.argv.includes("--stamp") ? packages(ROOT) : null
const entries = frags
  .flatMap((f) => f.fresh)
  .map((b) => {
    const [heading = "", ...body] = b.split("\n")
    const line = known && stamp(heading, known)
    return line ? `${heading}\n\n${line}\n\n${body.join("\n").trim()}`.trim() : b
  })
const out = `${log.slice(0, cut)}${[...entries, rest.join("")].join("\n\n")}`
writeFileSync(LOG, out.replace(/\n+$/, "\n"))
for (const { file } of frags) rmSync(join(DIR, file))
console.log(`CHANGELOG.md: folded ${frags.map((f) => f.file).join(", ")}`)
