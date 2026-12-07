/**
 * Lightweight PGlite harness for Node/Vitest oracle suites (no `bun:sqlite` dependency).
 * Lives inside `packages/db/test/` so Node ESM resolves `@electric-sql/pglite` and `drizzle-orm`
 * from `packages/db`'s devDependencies.
 */
import { PGlite } from "@electric-sql/pglite"
import { type Column, eq, getTableColumns, getTableName, is, SQL, type Table } from "drizzle-orm"
import {
  getTableConfig as getPgConfig,
  integer,
  PgDialect,
  type PgTable,
  pgTable,
  text,
} from "drizzle-orm/pg-core"
import { drizzle as drizzlePglite } from "drizzle-orm/pglite"
import type { Cipher } from "../src/cipher"
import * as pgc from "../src/columns/pg"
import { type DobbyKitDb, fromDrizzle } from "../src/db"

export { eq }

export function makeAdminTestSchema() {
  const items = pgTable("oracle_admin_items", {
    id: pgc.id(),
    orgId: text("org_id").notNull(),
    title: text("title").notNull(),
    score: integer("score").notNull(),
    passwordHash: text("password_hash"),
    apiToken: text("api_token"),
    ...pgc.softDelete(),
  })
  const globals = pgTable("oracle_admin_globals", {
    id: pgc.id(),
    key: text("key").notNull(),
  })
  const audit = pgc.auditLog("oracle_admin_audit_log")
  return { items, globals, audit }
}

export function pgDdlStatements(table: Table): string[] {
  const dialect = new PgDialect()
  const def = (c: Column) =>
    c.default === undefined
      ? ""
      : is(c.default, SQL)
        ? ` default ${dialect.sqlToQuery(c.default).sql}`
        : ` default '${String(c.default)}'`
  const cols = Object.values(getTableColumns(table) as Record<string, Column>).map(
    (c) =>
      `"${c.name}" ${c.getSQLType()}${c.primary ? " primary key" : ""}${c.notNull && !c.primary ? " not null" : ""}${def(c)}`,
  )
  const cfg = getPgConfig(table as PgTable)
  const pk = cfg.primaryKeys[0]
  if (pk) cols.push(`primary key (${pk.columns.map((c) => `"${c.name}"`).join(", ")})`)
  const tableName = getTableName(table)
  const stmts = [`create table if not exists "${tableName}" (${cols.join(", ")})`]
  for (const idx of cfg.indexes) {
    if (!idx.config.unique) continue
    const idxCols = idx.config.columns
      .map((c) => ("name" in c ? `"${c.name}"` : dialect.sqlToQuery(c as SQL).sql))
      .join(", ")
    stmts.push(
      `create unique index if not exists "${idx.config.name}" on "${tableName}" (${idxCols})`,
    )
  }
  return stmts
}

export function makeCollabTestSchema() {
  const tasks = pgTable("oracle_collab_tasks", {
    id: pgc.id(),
    orgId: text("org_id").notNull(),
    title: text("title").notNull(),
    status: text("status").notNull(),
    secret: pgc.encrypted("secret"),
    ...pgc.timestamps(),
    ...pgc.softDelete(),
  })
  const orgs = pgc.orgTables("oracle_collab_")
  const collab = pgc.collabTables("oracle_collab_")
  const audit = pgc.auditLog("oracle_collab_audit_log")
  return { tasks, orgs, collab, audit }
}

export function createPgliteHarness(
  tables: readonly Table[],
  opts: {
    audit?: Table
    cipher?: Cipher
    versions?: { table: Table; track: readonly Table[] }
  } = {},
) {
  const extra: Table[] = []
  if (opts.audit && !tables.includes(opts.audit)) extra.push(opts.audit)
  if (opts.versions && !tables.includes(opts.versions.table)) extra.push(opts.versions.table)
  const all = [...extra, ...tables]
  let ready: Promise<{ pg: PGlite; db: DobbyKitDb<unknown> }> | null = null

  return {
    async reset(): Promise<{ pg: PGlite; db: DobbyKitDb<unknown> }> {
      if (!ready) {
        ready = (async () => {
          const pg = new PGlite()
          for (const t of all) {
            for (const stmt of pgDdlStatements(t)) {
              await pg.exec(stmt)
            }
          }
          const db = fromDrizzle(drizzlePglite(pg), {
            dialect: "pg",
            atomicity: "transaction",
            ...(opts.audit ? { audit: opts.audit } : {}),
            ...(opts.cipher ? { cipher: opts.cipher } : {}),
            ...(opts.versions
              ? { versions: { table: opts.versions.table, track: [...opts.versions.track] } }
              : {}),
          }) as DobbyKitDb<unknown>
          return { pg, db }
        })()
      }
      const inst = await ready
      const names = all.map((t) => `"${getTableName(t)}"`).join(", ")
      await inst.pg.exec(`truncate table ${names} cascade`)
      return inst
    },
  }
}
