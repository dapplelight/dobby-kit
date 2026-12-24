#!/usr/bin/env bun
// Checks scripts/changes.ts on a scratch CHANGELOG, and that release.yml folds
// fragments and regenerates API.md before it builds what it publishes.
import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const ROOT = new URL("..", import.meta.url).pathname
let fail = 0
const ok = (name: string, c: boolean) => {
  if (!c) fail++
  console.log(c ? "  PASS" : "  FAIL", name)
}

const tmp = mkdtempSync(join(tmpdir(), "dobby-kit-changes-"))
const run = (...args: string[]) =>
  spawnSync("bun", [join(ROOT, "scripts/changes.ts"), ...args], {
    env: { ...process.env, CHANGES_ROOT: tmp },
    encoding: "utf8",
  })
const log = () => readFileSync(join(tmp, "CHANGELOG.md"), "utf8")

writeFileSync(join(tmp, "CHANGELOG.md"), "# Changelog\n\n## Unreleased\n\n### old: entry\n\n- x\n")
ok("no .changes directory is a no-op", run().status === 0)
mkdirSync(join(tmp, ".changes"))
writeFileSync(join(tmp, ".changes/README.md"), "# not an entry\n")
writeFileSync(join(tmp, ".changes/b.md"), "### b: second\n\n- two\n")
writeFileSync(join(tmp, ".changes/a.md"), "### a: first\n\n- one\n")

ok("--check passes valid fragments", run("--check").status === 0)
ok("--check writes nothing", !log().includes("### a:") && existsSync(join(tmp, ".changes/a.md")))
ok("fold exits 0", run().status === 0)
ok(
  "fragments go on top of Unreleased, in file-name order",
  log() ===
    "# Changelog\n\n## Unreleased\n\n### a: first\n\n- one\n\n### b: second\n\n- two\n\n### old: entry\n\n- x\n",
)
ok("folded fragments are deleted", !existsSync(join(tmp, ".changes/a.md")))
ok("README.md stays", existsSync(join(tmp, ".changes/README.md")))
const before = log()
ok("second run is a no-op", run().status === 0 && log() === before)
writeFileSync(join(tmp, ".changes/c.md"), "no heading\n")
ok("a fragment without a ### heading fails --check", run("--check").status === 1)
ok("and fails the fold without writing", run().status === 1 && log() === before)
rmSync(join(tmp, ".changes/c.md"))

// A fragment that is already under Unreleased (a branch brought a folded one back).
writeFileSync(join(tmp, ".changes/again.md"), "### b: second\r\n\r\n- two  \r\n")
const again = run("--check")
ok(
  "--check fails a repeated fragment and names it",
  again.status === 1 && again.stderr.includes(".changes/again.md"),
)
ok("fold of a repeated fragment exits 0", run().status === 0)
ok("a repeated fragment adds nothing", log() === before)
ok("and is deleted", !existsSync(join(tmp, ".changes/again.md")))

writeFileSync(join(tmp, ".changes/d.md"), "### d: new\n\n- d\n")
writeFileSync(join(tmp, ".changes/e.md"), "### d: new\n\n- d\n")
const twin = run("--check")
ok(
  "--check names the second of two identical fragments",
  twin.status === 1 &&
    twin.stderr.includes(".changes/e.md") &&
    !twin.stderr.includes(".changes/d.md"),
)
run()
ok("identical fragments fold once", log().split("### d: new").length === 2)

// Repeats already in the file: the newest (topmost) copy stays. Same heading with
// other text, a "###" line in a code fence and released sections are not repeats.
const fence = "### f: fence\n\n```md\n### a: first\n\n- one\n```\n\n"
const one = "### a: first\n\n- one\n\n"
const other = "### a: first\n\n- other text\n\n"
const released = `## 1.0.0\n\n${one}${one}`.trimEnd()
writeFileSync(
  join(tmp, "CHANGELOG.md"),
  `# Changelog\n\n## Unreleased\n\n${one}${fence}${one}${other}${released}\n`,
)
writeFileSync(join(tmp, ".changes/g.md"), "### g: new\n\n- g\n")
run()
ok(
  "repeated blocks under Unreleased are dropped, newest kept, nothing else",
  log() ===
    `# Changelog\n\n## Unreleased\n\n### g: new\n\n- g\n\n${one}${fence}${other}${released}\n`,
)

// --stamp writes the versions bump.ts just set, for public packages only.
const pkg = (dir: string, version: string, priv = false) => {
  mkdirSync(join(tmp, "packages", dir), { recursive: true })
  writeFileSync(
    join(tmp, "packages", dir, "package.json"),
    JSON.stringify({ name: `@dobbykit/${dir}`, version, private: priv }),
  )
}
pkg("ui", "1.4.0")
pkg("lib", "1.2.0")
pkg("test", "0.1.0", true)
const START = "# Changelog\n\n## Unreleased\n\n### old: entry\n\n- x\n"
writeFileSync(join(tmp, "CHANGELOG.md"), START)
const FRAG = "### ui (minor), lib and test: new\n\n- n\n"
writeFileSync(join(tmp, ".changes/h.md"), FRAG)
run("--stamp")
const stamped = START.replace(
  "### old",
  "### ui (minor), lib and test: new\n\nReleased in ui 1.4.0, lib 1.2.0.\n\n- n\n\n### old",
)
ok("--stamp writes the versions under the heading", log() === stamped)
writeFileSync(join(tmp, ".changes/h.md"), FRAG)
ok("a stamped entry brought back is still a repeat", run("--check").status === 1)
run("--stamp")
ok("and folds to nothing", log() === stamped)
rmSync(tmp, { recursive: true, force: true })

const post = readFileSync(join(ROOT, ".github/workflows/post-merge.yml"), "utf8")
ok(
  "post-merge.yml bumps, then folds with the new versions",
  /bun run scripts\/bump\.ts\n\s*bun run changes --stamp\n/.test(post),
)
const release = readFileSync(join(ROOT, ".github/workflows/release.yml"), "utf8")
const at = (s: string) => release.indexOf(s)
ok(
  "release.yml folds and regenerates API.md before build:all",
  at("bun run changes && bun run gen:api") > 0 &&
    at("bun run changes && bun run gen:api") < at("bun run build:all"),
)

console.log(fail ? `\n${fail} failed` : "\nall passed")
process.exit(fail ? 1 : 0)
