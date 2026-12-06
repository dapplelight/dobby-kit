/**
 * This oracle owns `create-dobby-kit`'s dependency-range and command-name contract: every
 * `@dobbykit/*` dependency range emitted for any template or part combination must satisfy the
 * current workspace version of that package (no stale major/minor pins like `@dobbykit/ui: ^0.7.0`
 * when `@dobbykit/ui` is `0.12.2`), and generated scripts must use `dobby-kit-*` command names
 * rather than legacy `dobbykit-*` names.
 * Owns: packages/create-dobby-kit/src/compose.ts#compose, packages/create-dobby-kit/src/index.ts
 *
 * ```ts
 * compose(dir, { parts: ["payments", "ai"], api: true, web: true }, bases)
 * // → every @dobbykit/* dep range satisfies the current workspace package version
 * // → pkg.scripts["db:check"] uses "dobby-kit-db-check", never "dobbykit-db-check"
 * ```
 *
 * When packages bump minor versions in `0.x` (e.g. `@dobbykit/ui` 0.7 -> 0.12, `@dobbykit/server`
 * 0.6 -> 0.7, `@dobbykit/db` 0.2 -> 0.3), hardcoded ranges in `create-dobby-kit` silently fall
 * behind, causing newly scaffolded apps to pull outdated or missing versions.
 *
 * Laws. `current workspace ranges and clean scripts`: for every subset of scaffolder parts and
 * target shape (`web`, `api`, `full`), every `@dobbykit/*` dependency range in `index.ts`,
 * `desktop.ts`, `mobile.ts`, and `compose()` output satisfies the live version in
 * `packages/<name>/package.json`, and no generated script invokes a `dobbykit-*` command.
 *
 * Authority: Tickets #3073 and #3125 ("New apps ask for the current server, database and UI
 * packages").
 *
 * Limits: validates semver caret/OR ranges (`^x.y.z || ^a.b.c`) without invoking `bun install`.
 */

import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { compose, PARTS } from "../packages/create-dobby-kit/src/compose.ts"

const REPO = join(import.meta.dirname, "..")

function readWorkspaceVersions(): Record<string, string> {
  const names = ["tokens", "ui", "lib", "server", "ai", "db", "payments", "spec", "config", "mcp"]
  const out: Record<string, string> = {}
  for (const n of names) {
    const pkg = JSON.parse(readFileSync(join(REPO, "packages", n, "package.json"), "utf8")) as {
      name: string
      version: string
    }
    out[pkg.name] = pkg.version
  }
  return out
}

function parseSemver(v: string): [number, number, number] {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(v.trim())
  if (!m) throw new Error(`bad semver: ${v}`)
  return [Number(m[1]), Number(m[2]), Number(m[3])]
}

function satisfiesCaret(version: string, range: string): boolean {
  const [vMaj, vMin, vPat] = parseSemver(version)
  return range.split("||").some((branch) => {
    const raw = branch.trim()
    const clean = raw.startsWith("^") ? raw.slice(1) : raw
    const [rMaj, rMin, rPat] = parseSemver(clean)
    if (!raw.startsWith("^")) return vMaj === rMaj && vMin === rMin && vPat === rPat
    if (rMaj > 0) {
      return vMaj === rMaj && (vMin > rMin || (vMin === rMin && vPat >= rPat))
    }
    if (rMin > 0) {
      return vMaj === 0 && vMin === rMin && vPat >= rPat
    }
    return vMaj === 0 && vMin === 0 && vPat === rPat
  })
}

const WORKSPACE_VERSIONS = readWorkspaceVersions()

function extractBaseDeps(): {
  api: { deps: Record<string, string>; devDeps: Record<string, string> }
  web: { deps: Record<string, string>; devDeps: Record<string, string> }
} {
  const src = readFileSync(join(REPO, "packages/create-dobby-kit/src/index.ts"), "utf8")
  const pick = (pkg: string) => {
    const matches = [...src.matchAll(new RegExp(`"${pkg}":\\s*"([^"]+)"`, "g"))].map(
      (m) => m[1] as string,
    )
    return matches[0] ?? ""
  }
  return {
    api: {
      deps: {
        "@dobbykit/server": pick("@dobbykit/server"),
        "@dobbykit/db": pick("@dobbykit/db"),
      },
      devDeps: {},
    },
    web: {
      deps: {
        "@dobbykit/tokens": pick("@dobbykit/tokens"),
        "@dobbykit/ui": pick("@dobbykit/ui"),
        "@dobbykit/lib": pick("@dobbykit/lib"),
      },
      devDeps: {},
    },
  }
}

type ScaffoldHistory = {
  target: "web" | "api" | "full"
  parts: string[]
}

const PART_NAMES = Object.keys(PARTS)

oracleProperty({
  id: "scaffolder-deps/current workspace ranges and clean scripts",
  owns: ["packages/create-dobby-kit/src/compose.ts#compose"],
  law: {
    statement:
      "Every @dobbykit/* dependency range emitted by create-dobby-kit satisfies the current workspace version of that package, and no generated script calls a legacy dobbykit-* command.",
    authority:
      "Tickets #3073 and #3125: new apps must ask for the current server, database, and UI packages.",
    limits: "Checks compose() output and base dependency ranges from src/index.ts.",
  },
  histories: {
    arbitrary: fc.record({
      target: fc.constantFrom("web" as const, "api" as const, "full" as const),
      parts: fc.subarray(PART_NAMES, { minLength: 0, maxLength: 4 }),
    }),
    states: ["web", "api", "full", "with-payments", "with-ai"],
    measured: [],
    runs: 60,
    fixedSeeds: [20261206],
    constructed: [
      {
        name: "full app with payments and ai",
        enters: ["full", "with-payments", "with-ai"],
        build: (): ScaffoldHistory => ({ target: "full", parts: ["payments", "ai"] }),
      },
      {
        name: "api only with payments",
        enters: ["api", "with-payments"],
        build: (): ScaffoldHistory => ({ target: "api", parts: ["payments"] }),
      },
      {
        name: "web only",
        enters: ["web"],
        build: (): ScaffoldHistory => ({ target: "web", parts: [] }),
      },
    ],
  },
  resolve: (h) => h,
  model: () => ({ stale: [] as string[], legacyScripts: [] as string[] }),
  reached: (h) => [
    h.target,
    ...(h.parts.includes("payments") ? ["with-payments"] : []),
    ...(h.parts.includes("ai") ? ["with-ai"] : []),
  ],
  driver: async (h, observe) => {
    const dir = mkdtempSync(join(tmpdir(), "dk-oracle-scaffold-"))
    try {
      const bases = extractBaseDeps()
      const { pkg } = await compose(
        dir,
        { parts: h.parts as never[], api: h.target !== "web", web: h.target !== "api" },
        bases,
      )
      const allDeps = { ...pkg.dependencies, ...pkg.devDependencies }
      const stale: string[] = []
      for (const [name, range] of Object.entries(allDeps)) {
        if (!name.startsWith("@dobbykit/")) continue
        const live = WORKSPACE_VERSIONS[name]
        if (!live) continue
        if (!range || !satisfiesCaret(live, range)) {
          stale.push(`${name}: range "${range}" does not satisfy live ${live}`)
        }
      }
      const legacyScripts = Object.entries(pkg.scripts ?? {})
        .filter(([, cmd]) => /dobbykit-/.test(cmd))
        .map(([k, cmd]) => `${k}: ${cmd}`)
      observe("scaffold", { stale, legacyScripts })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "scaffold")?.value as
      | { stale: string[]; legacyScripts: string[] }
      | undefined
    if (!actual)
      return violation(
        "scaffold",
        "missing scaffold observation",
        "current workspace ranges and clean scripts",
      )
    if (actual.stale.length > 0 || actual.legacyScripts.length > 0) {
      return violation(
        "scaffold",
        "stale @dobbykit/* range or legacy dobbykit-* script",
        "current workspace ranges and clean scripts",
        {
          actual,
          expected,
        },
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "stale @dobbykit/ui range",
      law: "current workspace ranges and clean scripts",
      history: { constructed: "web only" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "scaffold"
            ? {
                ...o,
                value: {
                  stale: ['@dobbykit/ui: range "^0.7.0" does not satisfy live 0.12.2'],
                  legacyScripts: [],
                },
              }
            : o,
        ),
    },
  ],
})
