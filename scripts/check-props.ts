#!/usr/bin/env bun
/**
 * Fails when the built kit-ui has lost an export path, an export or a
 * component prop that the published package has, so an app does not lose an
 * option in a quiet update. A removal passes once a pending .changes fragment
 * names kit-ui with (minor) or (major) and has a line naming both in
 * backticks: "`Checkbox` no longer takes `asChild`: ...". For a path or an
 * export, the line names just that.
 *
 *   bun run build:all && bun run scripts/check-props.ts
 *
 * The baseline is the package.json version on npm, or the latest one while that
 * version is not published. `--base <dir>` and `--head <dir>` compare two built
 * package directories instead (their dependencies installed, no network).
 * CHANGES_ROOT moves the .changes/ lookup (tests). Tested by check-props.test.ts.
 *
 * ponytail: compares names only; a prop whose type got narrower still passes.
 */

import { spawnSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { headings, named, packages } from "./bump.ts"

const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "")
const UI = join(ROOT, "packages/ui")

type Removal = { path: string; name?: string; prop?: string }

const json = (file: string) => JSON.parse(readFileSync(file, "utf8"))

function run(cmd: string, args: string[], cwd: string) {
  const out = spawnSync(cmd, args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
  if (out.error) throw out.error
  return out
}

/** Installs the published package, with every peer, into `dir`. */
async function published(dir: string): Promise<string> {
  const { name, version } = json(join(UI, "package.json"))
  const get = (v: string) =>
    fetch(`https://registry.npmjs.org/${name}/${v}`, { signal: AbortSignal.timeout(15_000) })
  let res = await get(version)
  // ponytail: between a release commit and its publish, `latest` is one release
  // behind and can report removals that are already noted; re-run the job then.
  if (res.status === 404) res = await get("latest")
  // A package not on npm yet (first release under a new name) has no removals to find.
  if (res.status === 404) {
    console.log(`${name} is not on npm yet: nothing to compare, skipping.`)
    rmSync(dir, { recursive: true, force: true })
    process.exit(0)
  }
  if (!res.ok) throw new Error(`${name}: registry returned ${res.status}; re-run the job`)
  const meta = (await res.json()) as {
    version: string
    peerDependencies?: Record<string, string>
    peerDependenciesMeta?: Record<string, { optional?: boolean }>
  }
  const deps: Record<string, string> = { [name]: meta.version }
  // Peers at the versions this repo has, so a newer release of one cannot look
  // like a removal here. Peers the repo no longer has come from their range.
  for (const [peer, range] of Object.entries(meta.peerDependencies ?? {})) {
    const local = join(UI, "node_modules", peer, "package.json")
    deps[peer] = !peer.startsWith("@dobbykit/") && existsSync(local) ? json(local).version : range
  }
  // Optional peers listed only in peerDependenciesMeta still need to be present
  // when importing every subpath of the published baseline.
  for (const peer of Object.keys(meta.peerDependenciesMeta ?? {})) {
    if (peer in deps || peer.startsWith("@dobbykit/")) continue
    const local = join(UI, "node_modules", peer, "package.json")
    if (existsSync(local)) deps[peer] = json(local).version
  }
  writeFileSync(join(dir, "package.json"), JSON.stringify({ private: true, dependencies: deps }))
  const install = run("bun", ["install", "--ignore-scripts"], dir)
  if (install.status !== 0) throw new Error(`bun install failed:\n${install.stderr}`)
  console.log(`Baseline: ${name}@${meta.version} from npm`)
  return join(dir, "node_modules", name)
}

/** Everything `base` offers that `head` does not. Both are built package directories. */
async function compare(base: string, head: string, work: string): Promise<Removal[]> {
  const baseExports = json(join(base, "package.json")).exports
  const headExports = json(join(head, "package.json")).exports
  const removed: Removal[] = []
  const imports: string[] = []
  const probes: string[] = []
  const probed: Removal[] = []
  let n = 0
  for (const [path, target] of Object.entries<{ types?: string; import?: string }>(baseExports)) {
    if (!target.types || !target.import) continue // css and other non-modules
    const now = headExports[path]
    if (!now) {
      removed.push({ path })
      continue
    }
    const was = Object.keys(await import(join(base, target.import)))
    const is = new Set(Object.keys(await import(join(head, now.import))))
    for (const name of was) if (!is.has(name)) removed.push({ path, name })
    // PascalCase exports are the components.
    const components = was.filter((name) => is.has(name) && /^[A-Z].*[a-z]/.test(name))
    if (!components.length) continue
    imports.push(
      `import type * as B${n} from ${JSON.stringify(join(base, target.import))}`,
      `import type * as H${n} from ${JSON.stringify(join(head, now.import))}`,
    )
    for (const name of components) {
      const i = probes.length
      probes.push(
        `declare const r${i}: Removed<typeof B${n}.${name}, typeof H${n}.${name}>; export const c${i}: never = r${i}`,
      )
      probed.push({ path, name })
    }
    n++
  }

  const lines = [
    ...imports,
    "type Props<C> = C extends (props: infer P, ...rest: never[]) => unknown ? P : C extends new (props: infer P, ...rest: never[]) => unknown ? P : never",
    "type Keys<C> = Props<C> extends infer P ? (P extends unknown ? Extract<keyof P, string> : never) : never",
    // Props that accept any string (an unresolved type) would hide every removal.
    // JSX takes `key` on every component, listed in its props or not.
    'type Removed<B, H> = string extends Keys<B> | Keys<H> ? "*unreadable*" : Exclude<Keys<B>, Keys<H> | "key">',
  ]
  const first = lines.length + 1
  writeFileSync(join(work, "probe.ts"), [...lines, ...probes].join("\n"))
  const types = (p: string) => [join(UI, "node_modules/@types", p)]
  writeFileSync(
    join(work, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        target: "ES2022",
        module: "ESNext",
        moduleResolution: "bundler",
        jsx: "react-jsx",
        strict: true,
        noEmit: true,
        types: [],
        // Off, so an import that fails inside either package is reported.
        skipLibCheck: false,
        // One copy of React's types for both sides.
        paths: {
          react: types("react"),
          "react/*": types("react/*"),
          "react-dom": types("react-dom"),
          "react-dom/*": types("react-dom/*"),
        },
      },
      files: ["probe.ts"],
    }),
  )
  const tsc = run(
    join(UI, "node_modules/.bin/tsc"),
    ["-p", "tsconfig.json", "--pretty", "false", "--noErrorTruncation"],
    work,
  )
  const broken: string[] = []
  for (const line of tsc.stdout.split("\n")) {
    const probe = line.match(/^probe\.ts\((\d+),\d+\): error TS(\d+): (.*)$/)
    if (probe) {
      const at = probed[Number(probe[1]) - first]
      const union = probe[3]?.match(/^Type '(.*)' is not assignable to type 'never'\.$/)?.[1]
      const props = union?.match(/"[^"]*"/g)?.map((s) => s.slice(1, -1))
      if (probe[2] !== "2322" || !at || !props || props.includes("*unreadable*")) broken.push(line)
      else for (const prop of props) removed.push({ ...at, prop })
    } else if (/error TS(2307|2305|2694):/.test(line)) {
      // Unresolved imports in third-party types are theirs; in ours they blind the check.
      const file = resolve(work, line.slice(0, line.indexOf("(")))
      if ([base, head].some((d) => file.startsWith(join(realpathSync(d), "dist"))))
        broken.push(line)
    } else if (/^error TS/.test(line)) broken.push(line)
  }
  if (tsc.status !== 0 && !tsc.stdout.includes("error TS"))
    broken.push(`tsc exited ${tsc.status}: ${tsc.stderr}`)
  if (broken.length) throw new Error(`Cannot compare props:\n${broken.join("\n")}`)
  return removed
}

/** True when a breaking kit-ui fragment (or folded Unreleased changelog entry) names this removal. */
function noted({ path, name, prop }: Removal): boolean {
  const root = process.env.CHANGES_ROOT ?? ROOT
  const known = packages(ROOT)
  const words = prop ? [name, prop] : [name ?? path]
  const inChanges = headings(root).some(({ file, heading }) => {
    const level = named(heading, known).pkgs.get("ui")
    if (level !== "minor" && level !== "major") return false
    return readFileSync(join(root, ".changes", file), "utf8")
      .split("\n")
      .some((line) => words.every((w) => line.includes(`\`${w}\``)))
  })
  if (inChanges) return true
  const changelogPath = join(root, "CHANGELOG.md")
  if (!existsSync(changelogPath)) return false
  const text = readFileSync(changelogPath, "utf8")
  const unreleased = text.split(/^## Unreleased\s*$/m)[1]?.split(/^## /m)[0] ?? ""
  return unreleased.split(/(?=^### )/m).some((block) => {
    const [heading, ...rest] = block.split("\n")
    if (!heading?.startsWith("### ")) return false
    const level = named(heading, known).pkgs.get("ui")
    if (level !== "minor" && level !== "major") return false
    return rest.some((line) => words.every((w) => line.includes(`\`${w}\``)))
  })
}

const arg = (flag: string) => {
  const i = process.argv.indexOf(flag)
  return i < 0 ? undefined : resolve(process.argv[i + 1] ?? "")
}
const work = realpathSync(mkdtempSync(join(tmpdir(), "dobby-kit-props-")))
try {
  const base = arg("--base") ?? (await published(work))
  const all = await compare(realpathSync(base), realpathSync(arg("--head") ?? UI), work)
  // A lost prop shows up on the barrel and on the component's own path: list it once.
  const removed = [
    ...new Map(
      all.map((r) => [r.prop ? `${r.name} ${r.prop}` : `${r.path} ${r.name}`, r]),
    ).values(),
  ]
  const missing = removed.filter((r) => !noted(r))
  for (const r of removed)
    console.log(
      `  ${missing.includes(r) ? "REMOVED" : "noted  "} ${r.path} ${r.name ?? ""}${r.prop ? ` prop ${r.prop}` : ""}`,
    )
  if (missing.length) {
    console.error(
      `\n${missing.length} removal(s) apps would not be warned about. Put it back, or add .changes/<name>.md headed "### kit-ui (minor): ..." with upgrade steps and a line naming each in backticks.`,
    )
    process.exitCode = 1
  } else console.log(`No unnoted removals (${removed.length} noted).`)
} finally {
  rmSync(work, { recursive: true, force: true })
}
