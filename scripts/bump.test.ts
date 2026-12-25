#!/usr/bin/env bun
// Checks scripts/bump.ts on a scratch repo: which packages a fragment names,
// one bump per package at the highest level asked, hand bumps and private
// packages left alone, unknown names refused.
import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const ROOT = new URL("..", import.meta.url).pathname
let fail = 0
const ok = (name: string, c: boolean) => {
  if (!c) fail++
  console.log(c ? "  PASS" : "  FAIL", name)
}

const tmp = mkdtempSync(join(tmpdir(), "dobby-kit-bump-"))
const pkg = (dir: string, name: string, version: string, priv = false) => {
  mkdirSync(join(tmp, "packages", dir), { recursive: true })
  writeFileSync(
    join(tmp, "packages", dir, "package.json"),
    `{\n  "name": "${name}",\n  "version": "${version}",\n${priv ? '  "private": true,\n' : ""}  "type": "module"\n}\n`,
  )
}
const version = (dir: string) =>
  JSON.parse(readFileSync(join(tmp, "packages", dir, "package.json"), "utf8")).version
const frag = (f: string, text: string) => writeFileSync(join(tmp, ".changes", f), text)
const run = (...args: string[]) =>
  spawnSync("bun", [join(ROOT, "scripts/bump.ts"), ...args], {
    env: {
      ...process.env,
      CHANGES_ROOT: tmp,
      BUMP_PUBLISHED: JSON.stringify({
        "@dobbykit/db": ["0.2.0"],
        "@dobbykit/ui": ["0.4.0"],
        "@dobbykit/server": ["0.6.1"],
        "create-dobby-kit": ["0.5.0"],
        // kit-lib 0.4.3 is not listed: bumped by hand, waiting for release.
      }),
    },
    encoding: "utf8",
  })

try {
  pkg("db", "@dobbykit/db", "0.2.0")
  pkg("ui", "@dobbykit/ui", "0.4.0")
  pkg("server", "@dobbykit/server", "0.6.1")
  pkg("lib", "@dobbykit/lib", "0.4.3")
  pkg("create-dobby-kit", "create-dobby-kit", "0.5.0")
  pkg("test", "@dobbykit/test", "0.0.1", true)
  pkg("config", "@dobbykit/config", "0.3.0")
  mkdirSync(join(tmp, ".changes"))
  frag("README.md", "# not an entry\n")

  // bump.ts reads git history: a hand bump is a human's commit, not post-merge's.
  const git = (...args: string[]) =>
    spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], {
      cwd: tmp,
      encoding: "utf8",
    })
  git("init", "-q")
  git("add", "-A")
  git("commit", "-q", "-m", "release: hand-set versions")
  // post-merge bumped config 0.3.0 -> 0.3.1; its release is still running, so 0.3.1 is not on npm.
  pkg("config", "@dobbykit/config", "0.3.1")
  git("add", "-A")
  git("commit", "-q", "-m", "chore: release, fold changelog fragments, regenerate API.md [skip ci]")

  ok("no fragments bumps nothing", run().status === 0 && version("db") === "0.2.0")

  frag("a.md", "### kit-db: ledger\n\n- x\n")
  frag("b.md", "### db and kit-server: shared fix\n\n- y\n")
  frag("c.md", "### ui (minor), create-dobby-kit: new screen\n\n- z\n")
  frag("d.md", "### kit-ui: small fix\n\n- w\n")
  frag("e.md", "### kit-lib, kit-test, kit-config: tweak\n\n- v\n")

  ok("--check passes known names", run("--check").status === 0)
  ok("--check writes nothing", version("db") === "0.2.0")
  const r = run()
  ok("bump exits 0", r.status === 0)
  ok("two fragments for db bump it once", version("db") === "0.2.1")
  ok("'and' names both packages", version("server") === "0.6.2")
  ok("highest level wins: ui minor beats a later patch", version("ui") === "0.5.0")
  ok("unscoped create-dobby-kit bumps", version("create-dobby-kit") === "0.5.1")
  ok("a version not on npm yet is left as is", version("lib") === "0.4.3")
  ok(
    "a version post-merge just set, release still running, is bumped again",
    version("config") === "0.3.2",
  )
  ok("private packages are never bumped", version("test") === "0.0.1")
  ok(
    "only the version line changes",
    readFileSync(join(tmp, "packages/db/package.json"), "utf8") ===
      '{\n  "name": "@dobbykit/db",\n  "version": "0.2.1",\n  "type": "module"\n}\n',
  )

  frag("f.md", "### Release notes: nothing\n\n- u\n")
  const bad = run("--check")
  ok("unknown package names fail --check", bad.status === 1 && bad.stderr.includes("Release notes"))
  rmSync(join(tmp, ".changes/f.md"))
  frag("g.md", "### all packages: shared bump\n\n- t\n")
  ok("all packages is a known name", run("--check").status === 0)
  const OLD = "### signet-db, create-signet-app: old branch\n" // legacy-name
  frag("h.md", OLD)
  ok("names from before the rename still resolve", run("--check").status === 0)

  for (const f of ["a", "b", "c", "d", "e", "g", "h"]) rmSync(join(tmp, ".changes", `${f}.md`))
  writeFileSync(
    join(tmp, "CHANGELOG.md"),
    "# Changelog\n\n## Unreleased\n\n### kit-db: ledger\n\n- x\n",
  )
  frag("again.md", "### kit-db: ledger\n\n- x\n")
  frag("new.md", "### kit-server: another fix\n\n- s\n")
  // old entry first, new entry second: only the new entry's package bumps
  frag("mixed.md", "### kit-db: ledger\n\n- x\n\n### kit-ui: fresh\n\n- m\n")
  git("add", "-A")
  git("commit", "-q", "-m", "chore: release, fold changelog fragments, regenerate API.md [skip ci]")
  const dbBefore = version("db")
  const uiBefore = version("ui")
  const rerun = spawnSync("bun", [join(ROOT, "scripts/bump.ts")], {
    env: {
      ...process.env,
      CHANGES_ROOT: tmp,
      BUMP_PUBLISHED: JSON.stringify({
        "@dobbykit/server": [version("server")],
        "@dobbykit/ui": [version("ui")],
      }),
    },
    encoding: "utf8",
  })
  ok(
    "a repeated fragment bumps nothing, a new one still does",
    rerun.status === 0 && version("db") === dbBefore && version("server") === "0.6.3",
  )
  ok("a mixed fragment bumps only its new entry's package", version("ui") !== uiBefore)

  // mcp and cli carry the other packages inside them.
  pkg("mcp", "@dobbykit/mcp", "1.0.1")
  pkg("cli", "@dobbykit/cli", "1.0.1")
  for (const f of ["again", "new", "mixed"]) rmSync(join(tmp, ".changes", `${f}.md`))
  git("add", "-A")
  git("commit", "-q", "-m", "chore: release, fold changelog fragments, regenerate API.md [skip ci]")
  frag("i.md", "### test: only a private package\n\n- p\n")
  run()
  ok("a release of nothing public leaves mcp alone", version("mcp") === "1.0.1")
  frag("i.md", "### db, cli (minor): a fix\n\n- q\n")
  run()
  ok("any release also patches mcp", version("mcp") === "1.0.2")
  ok("a level asked for by name wins over the patch", version("cli") === "1.1.0")
} finally {
  rmSync(tmp, { recursive: true, force: true })
}

// release.yml must stay startable from post-merge, which bumps then dispatches.
const wf = readFileSync(join(ROOT, ".github/workflows/post-merge.yml"), "utf8")
ok(
  "post-merge runs bump before folding",
  wf.indexOf("scripts/bump.ts") < wf.indexOf("bun run changes"),
)
ok("post-merge starts release.yml", wf.includes("gh workflow run release.yml"))
ok(
  "release.yml can be dispatched",
  readFileSync(join(ROOT, ".github/workflows/release.yml"), "utf8").includes("workflow_dispatch"),
)

console.log(fail ? `\n${fail} failed` : "\nall passed")
process.exit(fail ? 1 : 0)
