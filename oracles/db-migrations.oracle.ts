/**
 * This oracle owns `@dobbykit/db`'s SQL migration safety checker (`checkMigrationSql`):
 * destructive DDL (`DROP TABLE`, `DROP COLUMN`, `RENAME`, `NOT NULL` without `DEFAULT`)
 * must always be flagged unless explicitly allowed via `-- dobbykit-allow:<kind>` or part of
 * a SQLite `__new_<table>` rebuild.
 * Owns: packages/db/src/migrations/check.ts#checkMigrationSql
 *
 * Laws:
 * 1. `destructive DDL detection and allowlist overrides`: every generated destructive DDL
 *    statement is reported with the exact expected `MigrationIssueKind`, suppressed if and
 *    only if annotated with `-- dobbykit-allow:<kind>` or `-- dobbykit-allow:all`, and safe
 *    `CREATE TABLE` / `ADD COLUMN ... DEFAULT` statements produce zero issues.
 *
 * Authority: `packages/db/src/migrations/check.ts`.
 */

import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { checkMigrationSql, type MigrationIssueKind } from "../packages/db/src/migrations/check.ts"

type DdlHistory = {
  kind: MigrationIssueKind | "safe-create" | "safe-add-default" | "sqlite-rebuild"
  table: string
  col: string
  allowMode: "none" | "exact" | "all"
}

oracleProperty<DdlHistory, DdlHistory, { expectedKind: MigrationIssueKind | null }>({
  id: "db-migrations/destructive DDL detection and allowlist overrides",
  owns: ["packages/db/src/migrations/check.ts#checkMigrationSql"],
  law: {
    statement:
      "checkMigrationSql flags drop-table, drop-column, rename, and not-null-without-default with the exact kind unless suppressed by dobbykit-allow or a SQLite __new_ rebuild, and stays silent on safe DDL.",
    authority: "packages/db/src/migrations/check.ts#checkMigrationSql",
    limits: "Tests single-statement migrations and SQLite rebuild pairs.",
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom(
        "drop-table" as const,
        "drop-column" as const,
        "rename" as const,
        "not-null-without-default" as const,
        "safe-create" as const,
        "safe-add-default" as const,
        "sqlite-rebuild" as const,
      ),
      table: fc.constantFrom("users", "orders", "invoices"),
      col: fc.constantFrom("email", "status", "total_cents"),
      allowMode: fc.constantFrom("none" as const, "exact" as const, "all" as const),
    }),
    states: ["flagged", "suppressed", "safe"],
    measured: [],
    runs: 80,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "DROP TABLE flagged",
        enters: ["flagged"],
        build: () => ({ kind: "drop-table", table: "users", col: "email", allowMode: "none" }),
      },
      {
        name: "DROP COLUMN suppressed by exact allow",
        enters: ["suppressed"],
        build: () => ({ kind: "drop-column", table: "users", col: "email", allowMode: "exact" }),
      },
      {
        name: "SQLite __new_ rebuild is safe",
        enters: ["safe"],
        build: () => ({ kind: "sqlite-rebuild", table: "users", col: "email", allowMode: "none" }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => {
    if (h.kind === "safe-create" || h.kind === "safe-add-default" || h.kind === "sqlite-rebuild") {
      return { expectedKind: null }
    }
    if (h.allowMode !== "none") return { expectedKind: null }
    return { expectedKind: h.kind }
  },
  reached: (h) => {
    if (h.kind === "safe-create" || h.kind === "safe-add-default" || h.kind === "sqlite-rebuild") {
      return ["safe"]
    }
    return [h.allowMode === "none" ? "flagged" : "suppressed"]
  },
  driver: (h, observe) => {
    const prefix =
      h.allowMode === "all"
        ? "-- dobbykit-allow: all\n"
        : h.allowMode === "exact" &&
            h.kind !== "safe-create" &&
            h.kind !== "safe-add-default" &&
            h.kind !== "sqlite-rebuild"
          ? `-- dobbykit-allow: ${h.kind}\n`
          : ""
    const sql =
      h.kind === "drop-table"
        ? `${prefix}DROP TABLE \`${h.table}\`;`
        : h.kind === "drop-column"
          ? `${prefix}ALTER TABLE \`${h.table}\` DROP COLUMN \`${h.col}\`;`
          : h.kind === "rename"
            ? `${prefix}ALTER TABLE \`${h.table}\` RENAME COLUMN \`${h.col}\` TO \`${h.col}_v2\`;`
            : h.kind === "not-null-without-default"
              ? `${prefix}ALTER TABLE \`${h.table}\` ADD COLUMN \`${h.col}\` text NOT NULL;`
              : h.kind === "safe-create"
                ? `CREATE TABLE \`${h.table}\` (id text PRIMARY KEY);`
                : h.kind === "safe-add-default"
                  ? `ALTER TABLE \`${h.table}\` ADD COLUMN \`${h.col}\` text NOT NULL DEFAULT '';`
                  : `DROP TABLE \`${h.table}\`;\nALTER TABLE \`__new_${h.table}\` RENAME TO \`${h.table}\`;`
    const issues = checkMigrationSql(sql)
    observe("migration", { kinds: issues.map((i) => i.kind) })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "migration")?.value as
      | { kinds: MigrationIssueKind[] }
      | undefined
    if (!actual) return violation("migration", "missing observation", "checkMigrationSql")
    const want = expected.expectedKind ? [expected.expectedKind] : []
    if (JSON.stringify(actual.kinds) !== JSON.stringify(want)) {
      return violation("migration", "migration issue kinds mismatch", "checkMigrationSql", {
        actual,
        want,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "missed DROP TABLE detected",
      law: "checkMigrationSql",
      history: { constructed: "DROP TABLE flagged" },
      corrupt: (t) =>
        t.map((o) => (o.checkpoint === "migration" ? { ...o, value: { kinds: [] } } : o)),
    },
  ],
})
