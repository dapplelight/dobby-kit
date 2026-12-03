#!/usr/bin/env bun
// Runs scripts/check-props.ts on two made-up built packages: what it reports as
// removed, and which .changes fragments count as warning about it.
import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const ROOT = new URL("..", import.meta.url).pathname
let fail = 0
const ok = (name: string, c: boolean, out = "") => {
  if (!c) fail++
  console.log(c ? "  PASS" : "  FAIL", name)
  if (!c && out) console.log(out)
}

const tmp = mkdtempSync(join(tmpdir(), "signet-props-test-"))

/** A built package: export path -> [js, d.ts]. */
function pkg(name: string, modules: Record<string, [string, string]>) {
  const dir = join(tmp, name)
  mkdirSync(join(dir, "dist"), { recursive: true })
  const exports: Record<string, unknown> = { "./styles.css": "./dist/styles.css" }
  for (const [path, [js, dts]] of Object.entries(modules)) {
    writeFileSync(join(dir, `dist/${path}.js`), js)
    writeFileSync(join(dir, `dist/${path}.d.ts`), dts)
    exports[`./${path}`] = { types: `./dist/${path}.d.ts`, import: `./dist/${path}.js` }
  }
  writeFileSync(join(dir, "package.json"), JSON.stringify({ type: "module", exports }))
  return dir
}

const box = (props: string): [string, string] => [
  "export function Box() {}\nexport const helper = 1\n",
  `export declare function Box(props: ${props}): null\nexport declare const helper: number\n`,
]
const extra: [string, string] = ["export const x = 1\n", "export declare const x: number\n"]

const base = pkg("base", {
  box: box("{ open?: boolean; asChild?: boolean; key?: string } | { loop?: boolean }"),
  extra,
})
const less = pkg("less", {
  box: [
    "export function Box() {}\n",
    "export declare function Box(props: { open?: boolean }): null\n",
  ],
})
const unresolved = pkg("unresolved", {
  box: [
    box("")[0],
    'import type { P } from "no-such-package"\nexport declare function Box(props: P): null\nexport declare const helper: number\n',
  ],
  extra,
})

function check(head: string, fragment?: string, from = base) {
  const root = join(tmp, "notes")
  rmSync(root, { recursive: true, force: true })
  mkdirSync(join(root, ".changes"), { recursive: true })
  if (fragment) writeFileSync(join(root, ".changes/a.md"), fragment)
  const run = spawnSync(
    "bun",
    [join(ROOT, "scripts/check-props.ts"), "--base", from, "--head", head],
    { env: { ...process.env, CHANGES_ROOT: root }, encoding: "utf8" },
  )
  return { status: run.status, out: run.stdout + run.stderr }
}

const same = check(base)
ok("an unchanged package passes", same.status === 0, same.out)

const lost = check(less)
ok("a lost option fails", lost.status === 1, lost.out)
ok(
  "it lists the lost path, export and props, from every member of a union",
  ["./extra", "./box helper", "Box prop asChild", "Box prop loop"].every((s) =>
    lost.out.includes(s),
  ),
  lost.out,
)
ok("key and a kept prop are not listed", !/prop (key|open)/.test(lost.out), lost.out)

const lines = "\n\n- `Box` drops `asChild` and `loop`.\n- Gone: `helper`.\n- Gone: `./extra`.\n"
const noted = check(less, `### signet-ui (minor): breaking${lines}`)
ok("a breaking fragment naming each removal passes", noted.status === 0, noted.out)
ok("a patch fragment does not", check(less, `### signet-ui: breaking${lines}`).status === 1)
ok(
  "another package's fragment does not",
  check(less, `### signet-db (minor): breaking${lines}`).status === 1,
)
const half = check(less, `### signet-ui (minor): breaking${lines.replace("`Box`", "It")}`)
ok("a line that does not name the component does not", half.status === 1, half.out)

const blind = check(base, undefined, unresolved)
ok(
  "types that do not resolve fail instead of passing",
  blind.status !== 0 && blind.out.includes("Cannot compare props"),
  blind.out,
)

rmSync(tmp, { recursive: true, force: true })
process.exit(fail ? 1 : 0)
