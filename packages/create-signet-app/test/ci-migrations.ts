/**
 * An app with a database fails its CI when drizzle/ is behind the schema (a
 * signet-db update can add a column). The step is taken from the scaffolded
 * ci.yml and run as GitHub runs it, with a stand-in db:generate that prints
 * what drizzle-kit prints. No install, no network.
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { $ } from "bun"

const CLI = join(import.meta.dirname, "../src/index.ts")
const TMP = mkdtempSync(join(tmpdir(), "csa-ci-migrations-"))

let pass = 0,
  fail = 0
const ok = (n: string, c: boolean, d: unknown = "") => {
  c ? (pass++, console.log("  PASS", n)) : (fail++, console.log("  FAIL", n, JSON.stringify(d)))
}

async function ciOf(name: string, args: string[]) {
  await $`bun run ${CLI} ${join(TMP, name)} ${args}`.cwd(TMP).quiet()
  return readFileSync(join(TMP, name, ".github/workflows/ci.yml"), "utf8")
}
const step = (ci: string) => /^\s+run: (.*db:generate.*)$/m.exec(ci)?.[1]

/** The step's exit code when db:generate prints `says` and exits 0. */
async function run(command: string, says: string) {
  const dir = mkdtempSync(join(TMP, "run-"))
  writeFileSync(join(dir, "says.txt"), `${says}\n`)
  writeFileSync(join(dir, "package.json"), `{ "scripts": { "db:generate": "cat says.txt" } }`)
  return (await $`bash -e -c ${command}`.cwd(dir).nothrow().quiet()).exitCode
}

try {
  const api = step(await ciOf("api", ["--api", "--starter", "blank", "--no-mcp"]))
  ok("an API app's CI generates migrations", !!api?.startsWith("bun run db:generate"), api)
  if (api) {
    ok(
      "passes with nothing to generate",
      (await run(api, "No schema changes, nothing to migrate")) === 0,
    )
    ok(
      "fails when a migration was missing",
      (await run(api, "[✓] Your SQL migration file ➜ drizzle/0003_new.sql")) !== 0,
    )
    // drizzle-kit exits 0 here and writes nothing, so the exit code alone lies.
    ok(
      "fails when drizzle-kit needs to ask about a rename",
      (await run(api, "error: Interactive prompts require a TTY terminal")) !== 0,
    )
  }
  const npm = step(await ciOf("npm", ["--api", "--starter", "blank", "--no-mcp", "--pm", "npm"]))
  ok("--pm npm runs it with npm", !!npm?.startsWith("npm run db:generate"), npm)
  const mobile = await ciOf("mobile", ["--starter", "mobile"])
  ok("the mobile starter's server job runs it", !!step(mobile.split("\n  mobile:")[0] ?? ""))
  const web = await ciOf("web", ["--ui", "--starter", "blank"])
  ok("a web-only app has no such step", !web.includes("db:generate"))
} finally {
  rmSync(TMP, { recursive: true, force: true })
}

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
