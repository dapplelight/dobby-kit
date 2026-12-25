/**
 * This oracle owns `@dobbykit/cli`'s backend module wiring (`wire`), package manager detection
 * (`packageManager` / `addCommand`).
 * Owns: packages/cli/src/modules.ts#wire,
 *   packages/cli/src/modules.ts#packageManager,
 *   packages/cli/src/modules.ts#addCommand
 *
 * Laws:
 * 1. `wire idempotency across module subsets and orderings`: wiring any subset of `MODULES` in
 *    any order into `src/app.ts`, `src/env.ts`, and `.env.example`, then wiring the same subset
 *    again, produces byte-for-byte identical files.
 * 2. `packageManager detection matches lockfiles`: `bun.lock` -> `bun`, `pnpm-lock.yaml` -> `pnpm`,
 *    `yarn.lock` -> `yarn`, `package-lock.json` -> `npm`, with non-empty `addCommand` argv.
 *
 * Authority: `packages/cli/src/modules.ts`.
 */

import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { addCommand, MODULES, packageManager, wire } from "../packages/cli/src/modules.ts"

const WIRED_MODULES = Object.entries(MODULES)
  .filter(([, m]) => Boolean(m.wire))
  .map(([k]) => k)

type WireHistory = { modules: string[] }

oracleProperty<WireHistory, WireHistory, { ok: true }>({
  id: "setup-cli-modules/wire idempotency across module subsets and orderings",
  owns: ["packages/cli/src/modules.ts#wire"],
  law: {
    statement:
      "Wiring any subset of backend modules in any order is idempotent: a second pass over the same modules leaves src/app.ts, src/env.ts, and .env.example byte-for-byte unchanged.",
    authority: "packages/cli/src/modules.ts#wire",
    limits: "Tests against a standard Hono app skeleton (src/app.ts, src/env.ts, .env.example).",
  },
  histories: {
    arbitrary: fc.record({
      modules: fc.array(fc.constantFrom(...WIRED_MODULES), {
        minLength: 1,
        maxLength: WIRED_MODULES.length,
      }),
    }),
    states: ["single", "multiple"],
    measured: [],
    runs: 30,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "single wired module",
        enters: ["single"],
        build: () => {
          const first = WIRED_MODULES[0]
          assert(first !== undefined, "the fixture needs a wired module")
          return { modules: [first] }
        },
      },
      {
        name: "all wired modules in order",
        enters: ["multiple"],
        build: () => ({ modules: [...WIRED_MODULES] }),
      },
      {
        name: "all wired modules reversed",
        enters: ["multiple"],
        build: () => ({ modules: [...WIRED_MODULES].reverse() }),
      },
    ],
  },
  resolve: (h) => h,
  model: () => ({ ok: true }),
  reached: (h) => [h.modules.length === 1 ? "single" : "multiple"],
  driver: (h, observe) => {
    const dir = mkdtempSync(join(tmpdir(), "oracle-cli-wire-"))
    try {
      mkdirSync(join(dir, "src"), { recursive: true })
      writeFileSync(
        join(dir, "src/app.ts"),
        `import { Hono } from "hono"\nexport const app = new Hono()\nexport default app\n`,
      )
      writeFileSync(
        join(dir, "src/env.ts"),
        `import { z } from "zod"\nexport const envSchema = z.object({\n  PORT: z.string().default("3000"),\n})\n`,
      )
      writeFileSync(join(dir, ".env.example"), `PORT=3000\n`)

      const wiring = h.modules.map((name) => {
        const entry = MODULES[name]?.wire
        assert(entry, `the fixture needs wiring for ${name}`)
        return entry
      })
      for (const entry of wiring) wire(dir, entry)
      const snap1 = {
        app: readFileSync(join(dir, "src/app.ts"), "utf8"),
        env: readFileSync(join(dir, "src/env.ts"), "utf8"),
        ex: readFileSync(join(dir, ".env.example"), "utf8"),
      }
      for (const entry of wiring) wire(dir, entry)
      const snap2 = {
        app: readFileSync(join(dir, "src/app.ts"), "utf8"),
        env: readFileSync(join(dir, "src/env.ts"), "utf8"),
        ex: readFileSync(join(dir, ".env.example"), "utf8"),
      }
      observe("wire", {
        changed: snap1.app !== snap2.app || snap1.env !== snap2.env || snap1.ex !== snap2.ex,
      })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  },
  check: (_h, obs) => {
    const actual = obs.find((o) => o.checkpoint === "wire")?.value as
      | { changed: boolean }
      | undefined
    if (!actual) return violation("wire", "missing observation", "wire idempotency")
    if (actual.changed)
      return violation("wire", "second wire() pass mutated files", "wire idempotency")
    return pass
  },
  calibrations: [
    {
      name: "non-idempotent wire detected",
      law: "wire idempotency",
      history: { constructed: "single wired module" },
      corrupt: (t) =>
        t.map((o) => (o.checkpoint === "wire" ? { ...o, value: { changed: true } } : o)),
    },
  ],
})

type PmHistory = {
  lockfile: "bun.lock" | "pnpm-lock.yaml" | "yarn.lock" | "package-lock.json"
  specs: string[]
}
type PmResolved = PmHistory & { expected: "bun" | "pnpm" | "yarn" | "npm" }

oracleProperty<PmHistory, PmResolved, { ok: true }>({
  id: "setup-cli-modules/packageManager detection and addCommand",
  owns: ["packages/cli/src/modules.ts#packageManager", "packages/cli/src/modules.ts#addCommand"],
  law: {
    statement:
      "packageManager detects the lockfile's package manager and addCommand produces a valid command argv containing all requested package specs.",
    authority: "packages/cli/src/modules.ts#packageManager",
    limits: "Tests single-lockfile directories.",
  },
  histories: {
    arbitrary: fc.record({
      lockfile: fc.constantFrom(
        "bun.lock" as const,
        "pnpm-lock.yaml" as const,
        "yarn.lock" as const,
        "package-lock.json" as const,
      ),
      specs: fc.uniqueArray(fc.constantFrom("hono", "zod", "@dobbykit/server", "@dobbykit/db"), {
        minLength: 1,
        maxLength: 3,
      }),
    }),
    states: ["bun", "pnpm", "yarn", "npm"],
    measured: [],
    runs: 20,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "bun lockfile",
        enters: ["bun"],
        build: () => ({ lockfile: "bun.lock", specs: ["hono"] }),
      },
      {
        name: "pnpm lockfile",
        enters: ["pnpm"],
        build: () => ({ lockfile: "pnpm-lock.yaml", specs: ["zod"] }),
      },
      {
        name: "yarn lockfile",
        enters: ["yarn"],
        build: () => ({ lockfile: "yarn.lock", specs: ["hono"] }),
      },
      {
        name: "npm lockfile",
        enters: ["npm"],
        build: () => ({ lockfile: "package-lock.json", specs: ["zod"] }),
      },
    ],
  },
  resolve: (h) => ({
    ...h,
    expected:
      h.lockfile === "bun.lock"
        ? "bun"
        : h.lockfile === "pnpm-lock.yaml"
          ? "pnpm"
          : h.lockfile === "yarn.lock"
            ? "yarn"
            : "npm",
  }),
  model: () => ({ ok: true }),
  reached: (h) => [h.expected],
  driver: (h, observe) => {
    const dir = mkdtempSync(join(tmpdir(), "oracle-cli-pm-"))
    try {
      writeFileSync(join(dir, h.lockfile), "")
      const pm = packageManager(dir)
      const cmd = addCommand(pm, h.specs)
      observe("pm", { pm, cmd })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  },
  check: (h, obs) => {
    const actual = obs.find((o) => o.checkpoint === "pm")?.value as
      | { pm: string; cmd: string[] }
      | undefined
    if (!actual) return violation("pm", "missing observation", "packageManager detection")
    if (actual.pm !== h.expected) {
      return violation("pm", `got ${actual.pm}, expected ${h.expected}`, "packageManager detection")
    }
    if (actual.cmd[0] !== actual.pm || !h.specs.every((s) => actual.cmd.includes(s))) {
      return violation(
        "pm",
        `bad addCommand: ${JSON.stringify(actual.cmd)}`,
        "packageManager detection",
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "wrong pm detected",
      law: "packageManager detection",
      history: { constructed: "bun lockfile" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "pm" ? { ...o, value: { pm: "npm", cmd: ["npm", "i"] } } : o,
        ),
    },
  ],
})
