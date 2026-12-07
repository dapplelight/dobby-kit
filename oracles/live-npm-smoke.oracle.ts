/**
 * Post-publish live npm smoke oracle: exercises the REAL published `create-dobby-kit@latest`
 * and `@dobbykit/cli@latest` packages from `registry.npmjs.org` across starters, platforms,
 * and CLI component copy-in, installing real published `@dobbykit/*` dependencies and running
 * `lint`, `typecheck`, `test`, and `build` in fresh isolated directories.
 * Owns: packages/create-dobby-kit/src/index.ts, packages/cli/src/index.ts
 *
 * Run with:
 *   bun run test:oracles:live
 *
 * Laws:
 * 1. `published starters scaffold, install, lint, typecheck, test, and build`: for every
 *    composed starter sampled (`blank`, `saas`, `launch`, `ai-app`, `paywall`, `dashboard`,
 *    `pwa`, `api-billing`), `bunx create-dobby-kit@latest` + `bun install` + `lint` +
 *    `typecheck` + `test` + (`build` when web) succeeds straight from npm with zero local links.
 * 2. `published platforms and @dobbykit/cli work end-to-end`: `web`, `api`, `cli`, and
 *    `extension` platforms scaffold, install, lint, and typecheck from npm, and
 *    `bunx @dobbykit/cli@latest list` + `add <component>` works on a freshly scaffolded web app.
 *
 * Authority: `packages/create-dobby-kit/README.md` and `packages/cli/README.md`.
 *
 * Limits: runs against `registry.npmjs.org` (`@latest` or `ORACLE_NPM_TAG`); excluded from
 * default PR `test:oracles` so offline/pre-publish PRs stay fast and deterministic.
 */

import { spawnSync } from "node:child_process"
import { existsSync, mkdtempSync, rmSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"
import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"

const BUN = existsSync(join(homedir(), ".bun/bin/bun")) ? join(homedir(), ".bun/bin/bun") : "bun"
const BUNX = existsSync(join(homedir(), ".bun/bin/bunx"))
  ? join(homedir(), ".bun/bin/bunx")
  : "bunx"
const TAG = process.env.ORACLE_NPM_TAG ?? "latest"

const PUBLIC_NPM_REGISTRY = "https://registry.npmjs.org"

function run(cmd: string, args: string[], cwd: string): { ok: boolean; err: string } {
  const env: NodeJS.ProcessEnv = { ...process.env, CI: "1" }
  for (const key of Object.keys(env)) {
    if (/^(?:npm_config_|BUN_CONFIG_REGISTRY)/i.test(key)) delete env[key]
  }
  env.NPM_CONFIG_REGISTRY = PUBLIC_NPM_REGISTRY
  env.BUN_CONFIG_REGISTRY = PUBLIC_NPM_REGISTRY
  env["npm_config_@dobbykit:registry"] = PUBLIC_NPM_REGISTRY
  const r = spawnSync(cmd, args, {
    cwd,
    encoding: "utf8",
    timeout: 120_000,
    env,
  })
  if (r.status === 0) return { ok: true, err: "" }
  const tail = `${r.stderr ?? ""}\n${r.stdout ?? ""}`.trim().slice(-600)
  return { ok: false, err: `${cmd} ${args.join(" ")} exited ${r.status}: ${tail}` }
}

// ── Law 1: Live published starters ───────────────────────────────────────────

const LIVE_STARTERS = [
  "blank",
  "saas",
  "launch",
  "ai-app",
  "paywall",
  "dashboard",
  "pwa",
  "api-billing",
] as const

type StarterHistory = {
  starter: (typeof LIVE_STARTERS)[number]
  mcp: boolean
}

oracleProperty<StarterHistory, StarterHistory, { ok: true }>({
  id: "live-npm-smoke/published starters scaffold, install, lint, typecheck, test, and build",
  owns: ["packages/create-dobby-kit/src/index.ts"],
  law: {
    statement:
      "Every published create-dobby-kit starter installs from npm and passes lint, typecheck, test, and build.",
    authority: "packages/create-dobby-kit/README.md",
    limits: "Uses bunx create-dobby-kit@latest against live registry.npmjs.org.",
  },
  histories: {
    arbitrary: fc.record({
      starter: fc.constantFrom(...LIVE_STARTERS),
      mcp: fc.boolean(),
    }),
    states: ["full-starter", "api-starter"],
    measured: [],
    runs: 4,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "saas with mcp",
        enters: ["full-starter"],
        build: () => ({ starter: "saas", mcp: true }),
      },
      {
        name: "api-billing without mcp",
        enters: ["api-starter"],
        build: () => ({ starter: "api-billing", mcp: false }),
      },
    ],
  },
  resolve: (h) => h,
  model: () => ({ ok: true }),
  reached: (h) => [h.starter === "api-billing" ? "api-starter" : "full-starter"],
  driver: (h, observe) => {
    const dir = mkdtempSync(join(tmpdir(), "oracle-live-starter-"))
    const appDir = join(dir, "live-app")
    let failedStep: string | null = null
    try {
      const steps: [string, string[], string][] = [
        [
          BUNX,
          [
            `create-dobby-kit@${TAG}`,
            "live-app",
            "--starter",
            h.starter,
            "--theme",
            "dobby",
            h.mcp ? "--mcp" : "--no-mcp",
          ],
          dir,
        ],
        [BUN, ["install"], appDir],
        [BUN, ["run", "lint"], appDir],
        [BUN, ["run", "typecheck"], appDir],
        [BUN, ["run", "test"], appDir],
        ...(h.starter === "api-billing"
          ? []
          : [[BUN, ["run", "build"], appDir] as [string, string[], string]]),
      ]
      for (const [cmd, args, cwd] of steps) {
        const res = run(cmd, args, cwd)
        if (!res.ok) {
          failedStep = res.err
          break
        }
      }
      observe("live-starter", { failedStep })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  },
  check: (_h, obs) => {
    const actual = obs.find((o) => o.checkpoint === "live-starter")?.value as
      | { failedStep: string | null }
      | undefined
    if (!actual) return violation("live-starter", "missing observation", "live starter smoke")
    if (actual.failedStep) {
      return violation("live-starter", actual.failedStep, "live starter smoke")
    }
    return pass
  },
  calibrations: [
    {
      name: "broken published starter detected",
      law: "live starter smoke",
      history: { constructed: "api-billing without mcp" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "live-starter"
            ? { ...o, value: { failedStep: "bun run typecheck exited 1" } }
            : o,
        ),
    },
  ],
})

// ── Law 2: Live published platforms + @dobbykit/cli copy-in ──────────────────

type PlatformCliHistory = {
  platform: "web" | "api" | "cli" | "extension"
  item: "button" | "badge" | "card" | "dialog"
}

oracleProperty<PlatformCliHistory, PlatformCliHistory, { ok: true }>({
  id: "live-npm-smoke/published platforms and @dobbykit/cli add work end-to-end",
  owns: ["packages/create-dobby-kit/src/index.ts", "packages/cli/src/index.ts"],
  law: {
    statement:
      "Published platform templates install, lint, and typecheck from npm, and @dobbykit/cli@latest list + add works on web apps.",
    authority: "packages/create-dobby-kit/README.md & packages/cli/README.md",
    limits: "Uses bunx against live registry.npmjs.org.",
  },
  histories: {
    arbitrary: fc.record({
      platform: fc.constantFrom(
        "web" as const,
        "api" as const,
        "cli" as const,
        "extension" as const,
      ),
      item: fc.constantFrom(
        "button" as const,
        "badge" as const,
        "card" as const,
        "dialog" as const,
      ),
    }),
    states: ["web", "api", "cli", "extension"],
    measured: [],
    runs: 4,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "web + cli add button",
        enters: ["web"],
        build: () => ({ platform: "web", item: "button" }),
      },
      {
        name: "api cloudflare",
        enters: ["api"],
        build: () => ({ platform: "api", item: "badge" }),
      },
      { name: "cli platform", enters: ["cli"], build: () => ({ platform: "cli", item: "card" }) },
      {
        name: "extension platform",
        enters: ["extension"],
        build: () => ({ platform: "extension", item: "dialog" }),
      },
    ],
  },
  resolve: (h) => h,
  model: () => ({ ok: true }),
  reached: (h) => [h.platform],
  driver: (h, observe) => {
    const dir = mkdtempSync(join(tmpdir(), "oracle-live-plat-"))
    const appDir = join(dir, "plat-app")
    let failedStep: string | null = null
    try {
      const scaffoldArgs = [
        `create-dobby-kit@${TAG}`,
        "plat-app",
        "--platform",
        h.platform,
        ...(h.platform === "api" ? ["--no-mcp"] : []),
      ]
      const steps: [string, string[], string][] = [
        [BUNX, scaffoldArgs, dir],
        [BUN, ["install"], appDir],
        ...(h.platform === "web"
          ? [
              [BUNX, [`@dobbykit/cli@${TAG}`, "list"], appDir] as [string, string[], string],
              [BUNX, [`@dobbykit/cli@${TAG}`, "add", h.item], appDir] as [string, string[], string],
            ]
          : []),
        [BUN, ["run", "lint"], appDir],
        [BUN, ["run", "typecheck"], appDir],
      ]
      for (const [cmd, args, cwd] of steps) {
        const res = run(cmd, args, cwd)
        if (!res.ok) {
          failedStep = res.err
          break
        }
      }
      if (!failedStep && h.platform === "web") {
        const copied = join(appDir, "src/components/dobbykit", `${h.item}.tsx`)
        if (!existsSync(copied)) {
          failedStep = `expected copied component at ${copied}`
        }
      }
      observe("live-platform", { failedStep })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  },
  check: (_h, obs) => {
    const actual = obs.find((o) => o.checkpoint === "live-platform")?.value as
      | { failedStep: string | null }
      | undefined
    if (!actual)
      return violation("live-platform", "missing observation", "live platform + cli smoke")
    if (actual.failedStep) {
      return violation("live-platform", actual.failedStep, "live platform + cli smoke")
    }
    return pass
  },
  calibrations: [
    {
      name: "cli add failure detected",
      law: "live platform + cli smoke",
      history: { constructed: "web + cli add button" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "live-platform"
            ? { ...o, value: { failedStep: "bunx @dobbykit/cli@latest add button exited 1" } }
            : o,
        ),
    },
  ],
})
