#!/usr/bin/env bun
/**
 * Parallel, content-hashed build runner for all dobby-kit packages.
 *
 * Runs independent packages concurrently in topological waves and skips any
 * package whose inputs (own files + upstream dependency hashes) haven't
 * changed since the last successful build.
 *
 * Usage:
 *   bun run build:all          # parallel + cached
 *   bun run build:all --force  # parallel, ignore cache
 */

import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"

const ROOT = resolve(import.meta.dirname, "..")
const CACHE_FILE = join(ROOT, "node_modules/.cache/dobby-kit/build-hashes.json")
const force = process.argv.includes("--force") || process.argv.includes("--no-cache")

export interface PkgSpec {
  name: string
  deps: string[]
  extraInputDirs?: string[]
}

export function computeWaves(specs: PkgSpec[]): PkgSpec[][] {
  const remaining = new Map(specs.map((p) => [p.name, p]))
  const done = new Set<string>()
  const waves: PkgSpec[][] = []
  while (remaining.size > 0) {
    const wave: PkgSpec[] = []
    for (const spec of remaining.values()) {
      if (spec.deps.every((d) => done.has(d))) {
        wave.push(spec)
      }
    }
    if (wave.length === 0) {
      throw new Error(`Cyclic dependency in build graph: ${[...remaining.keys()].join(", ")}`)
    }
    waves.push(wave)
    for (const spec of wave) {
      remaining.delete(spec.name)
      done.add(spec.name)
    }
  }
  return waves
}

export function combinePackageHash(
  ownHash: string,
  deps: string[],
  resolvedHashes: Map<string, string>,
): string {
  const combined = createHash("sha256").update(ownHash)
  for (const dep of deps) {
    combined.update("\0")
    combined.update(dep)
    combined.update("=")
    combined.update(resolvedHashes.get(dep) ?? "")
  }
  return combined.digest("hex")
}

const PACKAGES: PkgSpec[] = [
  // Wave 1: zero internal workspace deps
  { name: "tokens", deps: [] },
  { name: "lib", deps: [] },
  { name: "payments", deps: [] },
  { name: "server", deps: [] },
  { name: "spec", deps: [] },
  // Wave 2: depend on Wave 1
  { name: "ui", deps: ["tokens"] },
  { name: "ai", deps: ["lib"] },
  { name: "db", deps: ["lib"] },
  // Wave 3: depend on Wave 1 + Wave 2 (and repo-wide docs/ui for cli & mcp)
  { name: "native", deps: ["tokens", "ui"] },
  { name: "test", deps: ["payments", "server", "ui", "db"] },
  { name: "cli", deps: ["tokens", "spec", "ui"] },
  {
    name: "mcp",
    deps: ["tokens", "lib", "payments", "server", "spec", "ui", "ai", "db", "native", "test"],
    extraInputDirs: ["docs", "packages/create-dobby-kit", "packages/config"],
  },
]

// "docs" is what scripts/pack-docs.ts writes into a package, not an input.
const SKIP_DIRS = new Set(["dist", "docs", "node_modules", ".git", "generated", ".turbo", ".cache"])

function walkFiles(dir: string, out: string[]): void {
  if (!existsSync(dir)) return
  const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  )
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      walkFiles(full, out)
    } else if (entry.isFile()) {
      out.push(full)
    }
  }
}

function hashFiles(files: string[]): string {
  const hash = createHash("sha256")
  for (const file of files) {
    hash.update(file.slice(ROOT.length))
    hash.update("\0")
    hash.update(readFileSync(file))
    hash.update("\0")
  }
  return hash.digest("hex")
}

function computePackageHash(spec: PkgSpec, resolvedHashes: Map<string, string>): string {
  const files: string[] = []
  walkFiles(join(ROOT, "packages", spec.name), files)
  for (const relDir of spec.extraInputDirs ?? []) {
    walkFiles(join(ROOT, relDir), files)
  }
  return combinePackageHash(hashFiles(files), spec.deps, resolvedHashes)
}

function loadCache(): Record<string, string> {
  if (force || !existsSync(CACHE_FILE)) return {}
  try {
    return JSON.parse(readFileSync(CACHE_FILE, "utf8")) as Record<string, string>
  } catch {
    return {}
  }
}

function saveCache(cache: Record<string, string>): void {
  mkdirSync(dirname(CACHE_FILE), { recursive: true })
  writeFileSync(CACHE_FILE, `${JSON.stringify(cache, null, 2)}\n`)
}

function hasDist(pkg: string): boolean {
  const distDir = join(ROOT, "packages", pkg, "dist")
  return existsSync(distDir) && statSync(distDir).isDirectory()
}

async function runBuild(pkg: string): Promise<{ ok: boolean; durationMs: number; output: string }> {
  const start = performance.now()
  const proc = Bun.spawn(["bun", "run", "--cwd", `packages/${pkg}`, "build"], {
    cwd: ROOT,
    stdout: "pipe",
    stderr: "pipe",
  })
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  return {
    ok: exitCode === 0,
    durationMs: Math.round(performance.now() - start),
    output: (stdout + stderr).trim(),
  }
}

async function main(): Promise<void> {
  const totalStart = performance.now()
  const cache = loadCache()
  const nextCache: Record<string, string> = { ...cache }
  const resolvedHashes = new Map<string, string>()

  let hits = 0
  let built = 0

  for (const wave of computeWaves(PACKAGES)) {
    const results = await Promise.all(
      wave.map(async (spec) => {
        const hash = computePackageHash(spec, resolvedHashes)
        resolvedHashes.set(spec.name, hash)
        if (!force && cache[spec.name] === hash && hasDist(spec.name)) {
          return { spec, hash, cached: true as const }
        }
        const res = await runBuild(spec.name)
        return { spec, hash, cached: false as const, res }
      }),
    )

    let waveFailed = false
    for (const item of results) {
      if (item.cached) {
        hits += 1
      } else if (item.res.ok) {
        built += 1
        nextCache[item.spec.name] = item.hash
        console.log(`  built ${item.spec.name} (${item.res.durationMs}ms)`)
      } else {
        waveFailed = true
        delete nextCache[item.spec.name]
        console.error(`\nFAIL ${item.spec.name} (${item.res.durationMs}ms):\n${item.res.output}\n`)
      }
    }

    if (waveFailed) {
      saveCache(nextCache)
      process.exit(1)
    }
  }

  saveCache(nextCache)
  const totalMs = Math.round(performance.now() - totalStart)
  console.log(`build:all done in ${totalMs}ms (${built} built, ${hits} cached)`)
}

if (import.meta.main) {
  await main()
}
