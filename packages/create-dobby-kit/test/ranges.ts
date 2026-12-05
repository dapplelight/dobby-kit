/**
 * Every Dobby Kit range the scaffolder asks for must take the version in this
 * workspace: on 0.x a caret pins the minor, so a stale `^0.5.0` installs 0.5
 * from npm (or nothing at all, if 0.5 was never published) while the install
 * tests swap in local packs and pass. Offline: it only reads files.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"

const ROOT = new URL("../../..", import.meta.url).pathname.replace(/\/$/, "")
const PKG = join(ROOT, "packages/create-dobby-kit")

const local = Object.fromEntries(
  readdirSync(join(ROOT, "packages"))
    .map((d) => join(ROOT, "packages", d, "package.json"))
    .filter((f) => existsSync(f))
    .map((f) => JSON.parse(readFileSync(f, "utf8")))
    .map((p: { name: string; version: string }) => [p.name, p.version]),
)

// The scaffolder's own manifest, its sources, its parts and its templates.
const files = readdirSync(PKG, { recursive: true, encoding: "utf8" }).filter(
  (f) => !/(^|\/)(node_modules|test)\//.test(f) && /(\.ts|\.md|package\.json)$/.test(f),
)
const ranges = files.flatMap((f) =>
  [
    ...readFileSync(join(PKG, f), "utf8").matchAll(/"(@dobbykit\/[\w-]+)": "([\^~>=\d][^"]*)"/g),
  ].map(([, name = "", range = ""]) => ({ f, name, range })),
)
const stale = ranges
  .filter((r) => !local[r.name] || !Bun.semver.satisfies(local[r.name], r.range))
  .map((r) => `${r.f}: ${r.name} ${r.range} misses ${local[r.name]}`)

if (!ranges.length || stale.length) {
  console.log("  FAIL Dobby Kit ranges take the current releases", stale.join("; "))
  process.exit(1)
}
console.log(`  PASS ${ranges.length} Dobby Kit ranges take the current releases`)
