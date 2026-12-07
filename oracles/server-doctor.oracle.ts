/**
 * This oracle owns `@dobbykit/server`'s Wrangler / Durable Object setup doctor:
 * `stripJsonc` (preserving `//` and `/*` inside JSON strings while stripping real comments),
 * `classesAfterMigrations` (replaying `new_classes`, `new_sqlite_classes`, `renamed_classes`,
 * and `deleted_classes`), and `diagnose`.
 * Owns: packages/server/src/doctor/check.ts#stripJsonc,
 *   packages/server/src/doctor/check.ts#classesAfterMigrations,
 *   packages/server/src/doctor/check.ts#parseWranglerConfig
 *
 * Laws:
 * 1. `stripJsonc preserves URLs and comment-like strings while stripping comments`: for any
 *    JSON object containing URLs (`https://...`) and `/*` strings, adding line/block comments
 *    and trailing commas still parses back to the exact original object via `parseWranglerConfig`.
 * 2. `classesAfterMigrations matches independent set-replay model`: replaying arbitrary
 *    migration sequences (`new_sqlite_classes`, `new_classes`, `renamed_classes`,
 *    `deleted_classes`) produces the exact expected live class set.
 *
 * Authority: `packages/server/src/doctor/check.ts`.
 */

import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import {
  classesAfterMigrations,
  parseWranglerConfig,
  stripJsonc,
} from "../packages/server/src/doctor/check.ts"

// ── Law 1: stripJsonc & parseWranglerConfig round-trip with URLs & comments ──

type JsoncHistory = {
  name: string
  url: string
  withBlockComment: boolean
  withLineComment: boolean
  trailingComma: boolean
}

oracleProperty<JsoncHistory, JsoncHistory, { name: string; url: string }>({
  id: "server-doctor/stripJsonc preserves URLs inside strings while stripping comments",
  owns: [
    "packages/server/src/doctor/check.ts#stripJsonc",
    "packages/server/src/doctor/check.ts#parseWranglerConfig",
  ],
  law: {
    statement:
      "stripJsonc strips line/block comments and trailing commas while preserving // and /* inside quoted JSON strings.",
    authority: "packages/server/src/doctor/check.ts#stripJsonc",
    limits: "Tests valid JSONC objects with URL values and comments.",
  },
  histories: {
    arbitrary: fc.record({
      name: fc.constantFrom("api-worker", "my-app", "dobby-api"),
      url: fc.constantFrom(
        "https://api.example.com/v1",
        "http://localhost:8787/*wildcard*/test",
        "https://hooks.dobbykit.dev//double-slash",
      ),
      withBlockComment: fc.boolean(),
      withLineComment: fc.boolean(),
      trailingComma: fc.boolean(),
    }),
    states: ["with-comments", "plain"],
    measured: [],
    runs: 60,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "URL with // and /* plus comments and trailing comma",
        enters: ["with-comments"],
        build: () => ({
          name: "api-worker",
          url: "http://localhost:8787/*wildcard*/test",
          withBlockComment: true,
          withLineComment: true,
          trailingComma: true,
        }),
      },
      {
        name: "plain JSON without comments",
        enters: ["plain"],
        build: () => ({
          name: "my-app",
          url: "https://api.example.com/v1",
          withBlockComment: false,
          withLineComment: false,
          trailingComma: false,
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => ({ name: h.name, url: h.url }),
  reached: (h) => [
    h.withBlockComment || h.withLineComment || h.trailingComma ? "with-comments" : "plain",
  ],
  driver: (h, observe) => {
    const lines = [
      ...(h.withBlockComment ? ["/* wrangler config block comment */"] : []),
      "{",
      ...(h.withLineComment ? ["  // app name"] : []),
      `  "name": ${JSON.stringify(h.name)},`,
      `  "vars": { "API_URL": ${JSON.stringify(h.url)}${h.trailingComma ? "," : ""} }${h.trailingComma ? "," : ""}`,
      "}",
    ]
    const raw = lines.join("\n")
    const stripped = stripJsonc(raw)
    const parsed = JSON.parse(stripped) as { name: string; vars: { API_URL: string } }
    const wrangler = parseWranglerConfig(raw)
    observe("jsonc", {
      name: parsed.name,
      url: parsed.vars.API_URL,
      wranglerName: (wrangler as { name?: string }).name,
    })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "jsonc")?.value as
      | { name: string; url: string; wranglerName?: string }
      | undefined
    if (!actual) return violation("jsonc", "missing observation", "stripJsonc")
    if (actual.name !== expected.name || actual.url !== expected.url) {
      return violation("jsonc", "stripJsonc corrupted string value", "stripJsonc", {
        actual,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "truncated URL after // detected",
      law: "stripJsonc",
      history: { constructed: "URL with // and /* plus comments and trailing comma" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "jsonc"
            ? { ...o, value: { name: "api-worker", url: "http:", wranglerName: "api-worker" } }
            : o,
        ),
    },
  ],
})

// ── Law 2: classesAfterMigrations set-replay model ───────────────────────────

type MigOp =
  | { op: "add-sqlite"; cls: string }
  | { op: "add"; cls: string }
  | { op: "rename"; from: string; to: string }
  | { op: "delete"; cls: string }

const CLASS_POOL = ["RateLimitCounter", "BudgetCounter", "LegacyLimiter", "RoomDO"] as const

type ClassesHistory = { ops: MigOp[] }

oracleProperty<ClassesHistory, ClassesHistory, { live: string[] }>({
  id: "server-doctor/classesAfterMigrations matches independent set-replay model",
  owns: ["packages/server/src/doctor/check.ts#classesAfterMigrations"],
  law: {
    statement:
      "classesAfterMigrations replays new_sqlite_classes, new_classes, renamed_classes, and deleted_classes in order and returns the exact set of live Durable Object classes.",
    authority: "packages/server/src/doctor/check.ts#classesAfterMigrations",
    limits: "Tests up to 8 migration tags over 4 class names.",
  },
  histories: {
    arbitrary: fc.record({
      ops: fc.array(
        fc.oneof(
          fc.record({
            op: fc.constant("add-sqlite" as const),
            cls: fc.constantFrom(...CLASS_POOL),
          }),
          fc.record({ op: fc.constant("add" as const), cls: fc.constantFrom(...CLASS_POOL) }),
          fc
            .record({
              op: fc.constant("rename" as const),
              from: fc.constantFrom(...CLASS_POOL),
              to: fc.constantFrom(...CLASS_POOL),
            })
            .filter((r) => r.from !== r.to),
          fc.record({ op: fc.constant("delete" as const), cls: fc.constantFrom(...CLASS_POOL) }),
        ),
        { minLength: 1, maxLength: 8 },
      ),
    }),
    states: ["has-rename", "has-delete", "add-only"],
    measured: [],
    runs: 80,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "create then delete legacy class",
        enters: ["has-delete"],
        build: () => ({
          ops: [
            { op: "add-sqlite", cls: "LegacyLimiter" },
            { op: "add-sqlite", cls: "RateLimitCounter" },
            { op: "delete", cls: "LegacyLimiter" },
          ],
        }),
      },
      {
        name: "create then rename class",
        enters: ["has-rename"],
        build: () => ({
          ops: [
            { op: "add-sqlite", cls: "LegacyLimiter" },
            { op: "rename", from: "LegacyLimiter", to: "RateLimitCounter" },
          ],
        }),
      },
      {
        name: "add only",
        enters: ["add-only"],
        build: () => ({ ops: [{ op: "add-sqlite", cls: "RateLimitCounter" }] }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => {
    const live = new Set<string>()
    for (const o of h.ops) {
      if (o.op === "add-sqlite" || o.op === "add") live.add(o.cls)
      else if (o.op === "delete") live.delete(o.cls)
      else if (o.op === "rename") {
        live.delete(o.from)
        live.add(o.to)
      }
    }
    return { live: [...live].sort() }
  },
  reached: (h) => [
    ...(h.ops.some((o) => o.op === "rename") ? ["has-rename"] : []),
    ...(h.ops.some((o) => o.op === "delete") ? ["has-delete"] : []),
    ...(h.ops.every((o) => o.op === "add" || o.op === "add-sqlite") ? ["add-only"] : []),
  ],
  driver: (h, observe) => {
    const migrations = h.ops.map((o, i) => ({
      tag: `v${i + 1}`,
      ...(o.op === "add-sqlite" ? { new_sqlite_classes: [o.cls] } : {}),
      ...(o.op === "add" ? { new_classes: [o.cls] } : {}),
      ...(o.op === "delete" ? { deleted_classes: [o.cls] } : {}),
      ...(o.op === "rename" ? { renamed_classes: [{ from: o.from, to: o.to }] } : {}),
    }))
    const got = [...classesAfterMigrations(migrations)].sort()
    observe("classes", { live: got })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "classes")?.value as
      | { live: string[] }
      | undefined
    if (!actual) return violation("classes", "missing observation", "classesAfterMigrations")
    if (JSON.stringify(actual.live) !== JSON.stringify(expected.live)) {
      return violation("classes", "live class set diverged from model", "classesAfterMigrations", {
        actual,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "deleted class left live detected",
      law: "classesAfterMigrations",
      history: { constructed: "create then delete legacy class" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "classes"
            ? { ...o, value: { live: ["LegacyLimiter", "RateLimitCounter"] } }
            : o,
        ),
    },
  ],
})
