/**
 * Mixed option combinations (the other scripts mostly vary one option at a
 * time): runtime or target, parts, surface and platform together. Each app is
 * scaffolded outside the monorepo, installed with Signet's packages from local
 * packs, then typechecked and tested. Ends with how many apps failed.
 *
 *   bun run build:all   (at the root, first: the packs carry dist/)
 *   bun run test/scaffold-mix.ts [case]   (default: every case)
 *
 * --target vercel is not in any composed case: composed apps run on bun, deno
 * or node, so vercel is checked on the api platform, and vercel + parts as a
 * refusal.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { $ } from "bun"

const ROOT = new URL("../../..", import.meta.url).pathname.replace(/\/$/, "")
const CLI = `${ROOT}/packages/create-signet-app/src/index.ts`
const PACKAGES = ["ai", "config", "db", "lib", "payments", "server", "tokens", "ui"]
const TMP = join(tmpdir(), "__scaffold_mix__")

const CASES: Record<string, string> = {
  "mobile-deno-payments": "--starter mobile --target deno --with payments",
  "mobile-node-orgs-workflows": "--starter mobile --target node --with orgs,workflows",
  "api-node-orgs-workflows-ai": "--api --target node --with orgs,workflows,ai --mcp",
  "both-deno-orgs-inbox-growth": "--target deno --with orgs,notifications,growth --mcp",
  "both-bun-billing-pwa-dashboard": "--with payments,paywalls,pwa,dashboard --theme finance",
  "both-node-full-plus":
    "--starter full --without privacy --with dashboard,pwa,mobile --target node",
  "ui-dashboard-pwa-orgs": "--ui --with dashboard,pwa,orgs --theme cinematic",
  "platform-api-vercel-mcp": "--platform api --target vercel --mcp",
}

const only = process.argv[2]
if (only && !CASES[only]) throw new Error(`Unknown case. Available: ${Object.keys(CASES)}`)

const out = (r: { stdout: Buffer; stderr: Buffer }) =>
  (r.stdout.toString() + r.stderr.toString()).slice(-3000)

rmSync(TMP, { recursive: true, force: true })
const PACKS = join(TMP, "packs")
mkdirSync(PACKS, { recursive: true })
await Promise.all(PACKAGES.map((p) => $`npm pack ${ROOT}/packages/${p}`.cwd(PACKS).quiet()))
const packs: Record<string, string> = Object.fromEntries(
  readdirSync(PACKS).map((f) => [
    `@dapplelight/${f.replace(/^dapplelight-/, "").replace(/-\d+\.\d+\.\d+\.tgz$/, "")}`,
    `file:${join(PACKS, f)}`,
  ]),
)

/** Install one project from the packs, then typecheck and test it. Returns what failed. */
async function check(dir: string, label: string): Promise<string[]> {
  const path = join(dir, "package.json")
  const pkg = JSON.parse(readFileSync(path, "utf8"))
  for (const deps of [pkg.dependencies, pkg.devDependencies])
    for (const name of Object.keys(deps ?? {})) if (packs[name]) deps[name] = packs[name]
  // Signet packages depending on each other must resolve to the packs too.
  pkg.overrides = { ...pkg.overrides, ...packs }
  writeFileSync(path, `${JSON.stringify(pkg, null, 2)}\n`)
  const bad: string[] = []
  // A failed typecheck still runs the tests; a failed install runs neither.
  for (const [step, cmd] of [
    ["install", ["bun", "install"]],
    ["typecheck", ["bun", "run", "typecheck"]],
    ["test", ["bun", "run", "test"]],
  ] as const) {
    const r = await $`${cmd}`.cwd(dir).nothrow().quiet()
    console.log(`  ${r.exitCode === 0 ? "PASS" : "FAIL"} ${label}: ${step}`)
    if (r.exitCode === 0) continue
    console.log(out(r))
    bad.push(`${label}: ${step}`)
    if (step === "install") break
  }
  return bad
}

const failed = new Map<string, string[]>()
const names = Object.keys(CASES).filter((n) => !only || n === only)
// ponytail: one app at a time, each with its own install; share one (scaffold-parts.ts) if slow.
for (const name of names) {
  const args = (CASES[name] as string).split(" ")
  console.log(`\n${name}: ${args.join(" ")}`)
  const dir = join(TMP, name)
  const made = await $`bun run ${CLI} ${dir} ${args}`.cwd(TMP).nothrow().quiet()
  console.log(`  ${made.exitCode === 0 ? "PASS" : "FAIL"} scaffolds`)
  if (made.exitCode !== 0) {
    console.log(out(made))
    failed.set(name, ["scaffold"])
    continue
  }
  // The mobile starter is two projects.
  const halves = existsSync(join(dir, "mobile/package.json")) ? ["server", "mobile"] : ["."]
  const bad: string[] = []
  for (const half of halves) bad.push(...(await check(join(dir, half), half)))
  if (bad.length) failed.set(name, bad)
  rmSync(dir, { recursive: true, force: true })
}

// vercel with parts is not a combination the scaffolder offers: it must say so.
let refused = true
if (!only) {
  const args = "--target vercel --with orgs,workflows".split(" ")
  const r = await $`bun run ${CLI} ${join(TMP, "refused")} ${args}`.cwd(TMP).nothrow().quiet()
  refused = r.exitCode !== 0 && out(r).includes("--target vercel is for --platform api")
  console.log(`\n${refused ? "PASS" : "FAIL"} refuses ${args.join(" ")}`)
}

rmSync(TMP, { recursive: true, force: true })
console.log(`\n${failed.size} of ${names.length} apps failed`)
for (const [name, bad] of failed) console.log(`  ${name}: ${bad.join(", ")}`)
process.exit(failed.size || !refused ? 1 : 0)
