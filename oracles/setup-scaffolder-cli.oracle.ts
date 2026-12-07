/**
 * This oracle owns the `create-dobby-kit` CLI's setup contract: package name sanitization,
 * platform/target/pm matrix validity, and rejection of incompatible flag combinations or
 * non-empty target directories.
 * Owns: packages/create-dobby-kit/src/index.ts
 *
 * Laws:
 * 1. `valid npm package.json name`: for any user-provided directory name (uppercase, spaces,
 *    punctuation, digits), the generated `package.json` `name` is always a valid npm package name.
 * 2. `incompatible setup flags rejected cleanly`: `apiOnly` parts with `--ui`, `webOnly` parts
 *    with `--api`, `--target cloudflare|vercel` on composed apps, `--pm deno` on `--platform cli`,
 *    unknown themes/starters, and non-empty target directories exit non-zero without clobbering
 *    existing files.
 * 3. `platform and target matrix validity`: every valid platform (`web`, `api`, `cli`, `extension`,
 *    `desktop`) and API target (`cloudflare`, `bun`, `deno`, `node`, `vercel`) produces valid
 *    JSON manifests with zero `workspace:` dependencies.
 *
 * Authority: `packages/create-dobby-kit/src/index.ts` and `create-dobby-kit --help`.
 */

import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"
import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"

const CLI = join(import.meta.dirname, "../packages/create-dobby-kit/src/index.ts")
const BUN = existsSync(join(homedir(), ".bun/bin/bun")) ? join(homedir(), ".bun/bin/bun") : "bun"
const NPM_NAME_RE = /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/

function runCreate(cwd: string, args: string[]) {
  return spawnSync(BUN, [CLI, ...args], { cwd, encoding: "utf8", timeout: 15_000 })
}

// ── Law 1: Valid npm package.json name for arbitrary directory names ─────────

type NameHistory = { dirName: string; mode: "blank" | "web" | "mobile" }

const dirNameArb = fc
  .stringMatching(/^[A-Za-z0-9 _.!-]{1,20}$/)
  .filter(
    (s) =>
      s.trim().length > 0 && !/^\.+$/.test(s.trim()) && !s.startsWith("-") && /[A-Za-z0-9]/.test(s),
  )

oracleProperty<NameHistory, NameHistory, { ok: true }>({
  id: "setup-scaffolder-cli/valid npm package.json name",
  owns: ["packages/create-dobby-kit/src/index.ts"],
  law: {
    statement:
      "Every scaffolded app writes a valid lowercase npm package.json name regardless of spaces, uppercase letters, or punctuation in the target directory name.",
    authority: "npm package.json specification & packages/create-dobby-kit/src/index.ts",
    limits: "Tests ASCII directory names containing at least one alphanumeric character.",
  },
  histories: {
    arbitrary: fc.record({
      dirName: dirNameArb,
      mode: fc.constantFrom("blank" as const, "web" as const, "mobile" as const),
    }),
    states: ["uppercase", "spaces", "mobile", "plain"],
    measured: [],
    runs: 15,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "uppercase with spaces and bang",
        enters: ["uppercase", "spaces"],
        build: () => ({ dirName: "My Cool App!", mode: "blank" }),
      },
      {
        name: "mobile app with uppercase name",
        enters: ["uppercase", "mobile"],
        build: () => ({ dirName: "FieldOps", mode: "mobile" }),
      },
      {
        name: "plain lowercase web app",
        enters: ["plain"],
        build: () => ({ dirName: "my-web-app", mode: "web" }),
      },
    ],
  },
  resolve: (h) => h,
  model: () => ({ ok: true }),
  reached: (h) => [
    ...(/[A-Z]/.test(h.dirName) ? ["uppercase"] : []),
    ...(/\s/.test(h.dirName) ? ["spaces"] : []),
    ...(h.mode === "mobile" ? ["mobile"] : []),
    ...(!/[A-Z\s]/.test(h.dirName) && h.mode !== "mobile" ? ["plain"] : []),
  ],
  driver: (h, observe) => {
    const dir = mkdtempSync(join(tmpdir(), "oracle-cdk-name-"))
    const issues: string[] = []
    try {
      const args =
        h.mode === "web"
          ? [h.dirName, "--platform", "web"]
          : h.mode === "mobile"
            ? [h.dirName, "--starter", "mobile"]
            : [h.dirName, "--starter", "blank"]
      const r = runCreate(dir, args)
      if (r.status !== 0) {
        issues.push(`CLI exited ${r.status}: ${r.stderr.trim()}`)
      } else {
        const pkgPaths =
          h.mode === "mobile"
            ? [
                join(dir, h.dirName, "server/package.json"),
                join(dir, h.dirName, "mobile/package.json"),
              ]
            : [join(dir, h.dirName, "package.json")]
        for (const p of pkgPaths) {
          const pkg = JSON.parse(readFileSync(p, "utf8")) as { name: string }
          if (!NPM_NAME_RE.test(pkg.name)) {
            issues.push(
              `invalid npm name ${JSON.stringify(pkg.name)} from dir ${JSON.stringify(h.dirName)}`,
            )
          }
        }
      }
      observe("name", { issues })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  },
  check: (_h, obs) => {
    const actual = obs.find((o) => o.checkpoint === "name")?.value as
      | { issues: string[] }
      | undefined
    if (!actual) return violation("name", "missing observation", "valid npm name")
    if (actual.issues.length > 0)
      return violation("name", actual.issues.join("; "), "valid npm name")
    return pass
  },
  calibrations: [
    {
      name: "invalid uppercase space name detected",
      law: "valid npm name",
      history: { constructed: "plain lowercase web app" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "name"
            ? { ...o, value: { issues: ['invalid npm name "My Cool App!"'] } }
            : o,
        ),
    },
  ],
})

// ── Law 2: Incompatible setup flags & non-empty dir rejected cleanly ─────────

type InvalidCase = { label: string; args: string[]; prepopulate?: boolean }

const INVALID_CASES: InvalidCase[] = [
  { label: "ai with --ui", args: ["app", "--ui", "--with", "ai"] },
  { label: "dashboard with --api", args: ["app", "--api", "--with", "dashboard"] },
  { label: "pwa with --api", args: ["app", "--api", "--with", "pwa"] },
  { label: "mcp with --ui", args: ["app", "--ui", "--with", "mcp"] },
  { label: "mobile with --ui", args: ["app", "--ui", "--with", "mobile"] },
  {
    label: "cloudflare target on composed starter",
    args: ["app", "--starter", "saas", "--target", "cloudflare"],
  },
  {
    label: "vercel target on composed starter",
    args: ["app", "--starter", "saas", "--target", "vercel"],
  },
  { label: "deno pm on cli platform", args: ["app", "--platform", "cli", "--pm", "deno"] },
  { label: "unknown starter", args: ["app", "--starter", "does-not-exist"] },
  { label: "unknown theme", args: ["app", "--platform", "web", "--theme", "atelier"] },
  { label: "non-empty target dir", args: ["app", "--starter", "blank"], prepopulate: true },
]

oracleProperty<InvalidCase, InvalidCase, { ok: true }>({
  id: "setup-scaffolder-cli/incompatible setup flags rejected cleanly",
  owns: ["packages/create-dobby-kit/src/index.ts"],
  law: {
    statement:
      "Incompatible platform/part/target/pm flags and non-empty target directories exit non-zero with a clear error and never overwrite existing files.",
    authority: "packages/create-dobby-kit/src/index.ts",
    limits: "Covers the enumerated invalid flag and non-empty directory cases.",
  },
  histories: {
    arbitrary: fc.constantFrom(...INVALID_CASES),
    states: ["flag-error", "non-empty-dir"],
    measured: [],
    runs: 15,
    fixedSeeds: [20261207],
    constructed: INVALID_CASES.map((c) => ({
      name: c.label,
      enters: [c.prepopulate ? "non-empty-dir" : "flag-error"],
      build: () => c,
    })),
  },
  resolve: (h) => h,
  model: () => ({ ok: true }),
  reached: (h) => [h.prepopulate ? "non-empty-dir" : "flag-error"],
  driver: (h, observe) => {
    const dir = mkdtempSync(join(tmpdir(), "oracle-cdk-invalid-"))
    const issues: string[] = []
    try {
      const sentinel = join(dir, "app", "keep.txt")
      if (h.prepopulate) {
        mkdirSync(join(dir, "app"), { recursive: true })
        writeFileSync(sentinel, "untouched")
      }
      const r = runCreate(dir, h.args)
      if (r.status === 0) issues.push(`accepted invalid args: ${h.args.join(" ")}`)
      if (
        h.prepopulate &&
        (!existsSync(sentinel) || readFileSync(sentinel, "utf8") !== "untouched")
      ) {
        issues.push("clobbered existing file in non-empty dir")
      }
      observe("invalid", { issues })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  },
  check: (_h, obs) => {
    const actual = obs.find((o) => o.checkpoint === "invalid")?.value as
      | { issues: string[] }
      | undefined
    if (!actual) return violation("invalid", "missing observation", "invalid flags rejected")
    if (actual.issues.length > 0)
      return violation("invalid", actual.issues.join("; "), "invalid flags rejected")
    return pass
  },
  calibrations: [
    {
      name: "accepted invalid flag detected",
      law: "invalid flags rejected",
      history: { constructed: "ai with --ui" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "invalid"
            ? { ...o, value: { issues: ["accepted invalid args: app --ui --with ai"] } }
            : o,
        ),
    },
  ],
})

// ── Law 3: Platform & target matrix produces valid manifests ─────────────────

type PlatformCase = {
  platform: "web" | "api" | "cli" | "extension" | "desktop"
  target?: "cloudflare" | "bun" | "deno" | "node" | "vercel"
  pm: "bun" | "npm" | "pnpm" | "yarn"
}

oracleProperty<PlatformCase, PlatformCase, { ok: true }>({
  id: "setup-scaffolder-cli/platform and target matrix validity",
  owns: [
    "packages/create-dobby-kit/src/index.ts",
    "packages/create-dobby-kit/src/desktop.ts",
    "packages/create-dobby-kit/src/mobile.ts",
  ],
  law: {
    statement:
      "Every valid platform, target, and package manager combination produces valid JSON manifests with zero workspace: dependencies.",
    authority: "packages/create-dobby-kit/src/index.ts",
    limits: "Static manifest check without running package installation.",
  },
  histories: {
    arbitrary: fc.record({
      platform: fc.constantFrom(
        "web" as const,
        "api" as const,
        "cli" as const,
        "extension" as const,
        "desktop" as const,
      ),
      target: fc.constantFrom(
        undefined,
        "cloudflare" as const,
        "bun" as const,
        "deno" as const,
        "node" as const,
        "vercel" as const,
      ),
      pm: fc.constantFrom("bun" as const, "npm" as const, "pnpm" as const, "yarn" as const),
    }),
    states: ["web", "api", "cli", "extension", "desktop"],
    measured: [],
    runs: 15,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "api cloudflare bun",
        enters: ["api"],
        build: () => ({ platform: "api", target: "cloudflare", pm: "bun" }),
      },
      {
        name: "api node npm",
        enters: ["api"],
        build: () => ({ platform: "api", target: "node", pm: "npm" }),
      },
      {
        name: "desktop pnpm",
        enters: ["desktop"],
        build: () => ({ platform: "desktop", target: undefined, pm: "pnpm" }),
      },
      {
        name: "extension yarn",
        enters: ["extension"],
        build: () => ({ platform: "extension", target: undefined, pm: "yarn" }),
      },
      {
        name: "cli bun",
        enters: ["cli"],
        build: () => ({ platform: "cli", target: undefined, pm: "bun" }),
      },
      {
        name: "web bun",
        enters: ["web"],
        build: () => ({ platform: "web", target: undefined, pm: "bun" }),
      },
    ],
  },
  resolve: (h) => ({
    ...h,
    target: h.platform === "api" ? (h.target ?? "cloudflare") : undefined,
  }),
  model: () => ({ ok: true }),
  reached: (h) => [h.platform],
  driver: (h, observe) => {
    const dir = mkdtempSync(join(tmpdir(), "oracle-cdk-plat-"))
    const issues: string[] = []
    try {
      const args = ["sample-app", "--platform", h.platform, "--pm", h.pm]
      if (h.target) args.push("--target", h.target)
      const r = runCreate(dir, args)
      if (r.status !== 0) {
        issues.push(`CLI exited ${r.status}: ${r.stderr.trim()}`)
      } else {
        const pkg = JSON.parse(readFileSync(join(dir, "sample-app", "package.json"), "utf8")) as {
          name: string
          dependencies?: Record<string, string>
          devDependencies?: Record<string, string>
        }
        if (!NPM_NAME_RE.test(pkg.name)) issues.push(`invalid pkg.name: ${pkg.name}`)
        for (const [dep, range] of Object.entries({
          ...pkg.dependencies,
          ...pkg.devDependencies,
        })) {
          if (range.startsWith("workspace:")) issues.push(`workspace: leaked for ${dep}`)
        }
      }
      observe("platform", { issues })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  },
  check: (_h, obs) => {
    const actual = obs.find((o) => o.checkpoint === "platform")?.value as
      | { issues: string[] }
      | undefined
    if (!actual) return violation("platform", "missing observation", "platform matrix validity")
    if (actual.issues.length > 0)
      return violation("platform", actual.issues.join("; "), "platform matrix validity")
    return pass
  },
  calibrations: [
    {
      name: "workspace leak detected",
      law: "platform matrix validity",
      history: { constructed: "web bun" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "platform"
            ? { ...o, value: { issues: ["workspace: leaked for @dobbykit/ui"] } }
            : o,
        ),
    },
  ],
})
