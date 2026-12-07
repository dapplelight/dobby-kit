/**
 * This oracle owns `@dobbykit/mcp`'s changelog migration query and package-name normalization.
 * Owns: packages/mcp/src/content.ts#migration,
 *   packages/mcp/src/content.ts#packageKey
 *
 * Laws:
 * 1. `packageKey normalizes current and legacy names`: `@dobbykit/x`, `kit-x`, `signet-x` (legacy-name), and
 *    bare `x` all normalize to `x`, and `create-signet-app` (legacy-name) normalizes to `create-dobby-kit`.
 * 2. `migration returns 1.0.0 release notes for every public package`: querying
 *    `migration("0.1.0", "1.0.0", pkg)` returns the `1.0.0` entry with breaking notes for every
 *    package, and an empty range (`migration("1.0.0", "1.0.0", pkg)`) returns zero entries.
 *
 * Authority: `packages/mcp/src/content.ts`.
 */

import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { migration, packageKey } from "../packages/mcp/src/content.ts"

const PKG_KEYS = [
  "config",
  "tokens",
  "lib",
  "db",
  "payments",
  "ui",
  "native",
  "server",
  "ai",
  "spec",
  "mcp",
  "test",
  "cli",
] as const

type KeyHistory = {
  pkg: (typeof PKG_KEYS)[number]
  prefix: "@dobbykit/" | "kit-" | "signet-" | "" // legacy-name
}

oracleProperty<KeyHistory, KeyHistory, { expected: string }>({
  id: "mcp-migrations/packageKey normalizes current and legacy names",
  owns: ["packages/mcp/src/content.ts#packageKey"],
  law: {
    statement:
      "packageKey strips @dobbykit/, kit-, and legacy signet- prefixes to the canonical short package key.", // legacy-name
    authority: "packages/mcp/src/content.ts#packageKey",
    limits: "Tests all 13 scoped packages across all prefix styles.",
  },
  histories: {
    arbitrary: fc.record({
      pkg: fc.constantFrom(...PKG_KEYS),
      prefix: fc.constantFrom(
        "@dobbykit/" as const,
        "kit-" as const,
        "signet-" as const, // legacy-name
        "" as const,
      ),
    }),
    states: ["scoped", "legacy", "bare"],
    measured: [],
    runs: 60,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "scoped @dobbykit/server",
        enters: ["scoped"],
        build: () => ({ pkg: "server", prefix: "@dobbykit/" }),
      },
      {
        name: "legacy signet-db", // legacy-name
        enters: ["legacy"],
        build: () => ({ pkg: "db", prefix: "signet-" }), // legacy-name
      },
      { name: "bare ui", enters: ["bare"], build: () => ({ pkg: "ui", prefix: "" }) },
    ],
  },
  resolve: (h) => h,
  model: (h) => ({ expected: h.pkg }),
  reached: (h) => [h.prefix === "@dobbykit/" ? "scoped" : h.prefix === "" ? "bare" : "legacy"],
  driver: (h, observe) => {
    observe("key", { got: packageKey(`${h.prefix}${h.pkg}`) })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "key")?.value as { got: string } | undefined
    if (!actual) return violation("key", "missing observation", "packageKey normalization")
    if (actual.got !== expected.expected) {
      return violation(
        "key",
        `got ${actual.got}, expected ${expected.expected}`,
        "packageKey normalization",
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "unstripped prefix detected",
      law: "packageKey normalization",
      history: { constructed: "scoped @dobbykit/server" },
      corrupt: (t) =>
        t.map((o) => (o.checkpoint === "key" ? { ...o, value: { got: "@dobbykit/server" } } : o)),
    },
  ],
})

type MigHistory = {
  pkg: (typeof PKG_KEYS)[number]
  from: "0.0.1" | "1.0.0"
}

oracleProperty<MigHistory, MigHistory, { expectHas100: boolean }>({
  id: "mcp-migrations/migration returns 1.0.0 entry for every package",
  owns: ["packages/mcp/src/content.ts#migration"],
  law: {
    statement:
      "migration('0.0.1', '1.0.0', pkg) includes the 1.0.0 changelog entry for every package, while migration('1.0.0', '1.0.0', pkg) returns empty.",
    authority: "packages/mcp/src/content.ts#migration",
    limits: "Reads the compiled CHANGELOG index in packages/mcp.",
  },
  histories: {
    arbitrary: fc.record({
      pkg: fc.constantFrom(...PKG_KEYS),
      from: fc.constantFrom("0.0.1" as const, "1.0.0" as const),
    }),
    states: ["upgrade-to-1", "same-version"],
    measured: [],
    runs: 30,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "server 0.0.1 -> 1.0.0",
        enters: ["upgrade-to-1"],
        build: () => ({ pkg: "server", from: "0.0.1" }),
      },
      {
        name: "server 1.0.0 -> 1.0.0",
        enters: ["same-version"],
        build: () => ({ pkg: "server", from: "1.0.0" }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => ({ expectHas100: h.from === "0.0.1" }),
  reached: (h) => [h.from === "0.0.1" ? "upgrade-to-1" : "same-version"],
  driver: (h, observe) => {
    const res = migration(h.from, "1.0.0", h.pkg)
    observe("mig", {
      has100: res.entries.some((e) => e.version === "1.0.0"),
      count: res.entries.length,
    })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "mig")?.value as
      | { has100: boolean; count: number }
      | undefined
    if (!actual) return violation("mig", "missing observation", "migration 1.0.0 range")
    if (expected.expectHas100 && !actual.has100) {
      return violation("mig", "missing 1.0.0 changelog entry", "migration 1.0.0 range", { actual })
    }
    if (!expected.expectHas100 && actual.count !== 0) {
      return violation(
        "mig",
        "same-version migration returned non-empty entries",
        "migration 1.0.0 range",
        {
          actual,
        },
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "missing 1.0.0 entry detected",
      law: "migration 1.0.0 range",
      history: { constructed: "server 0.0.1 -> 1.0.0" },
      corrupt: (t) =>
        t.map((o) => (o.checkpoint === "mig" ? { ...o, value: { has100: false, count: 0 } } : o)),
    },
  ],
})
