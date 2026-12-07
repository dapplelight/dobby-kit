/**
 * This oracle owns `@dobbykit/db`'s multi-tenant and per-user scoping (`scoped`, `audited` in
 * `packages/db/src/scoped.ts`): interleaved CRUD across multiple orgs and users never leaks,
 * overwrites, or deletes another tenant's rows; org scopes are deny-by-default on non-tenant
 * tables (`NOT_TENANT_TABLE`); cross-tenant write forgery is rejected (`CROSS_ORG_WRITE`,
 * `CROSS_USER_WRITE`); unscoped mutations without a `where` clause throw `UNSCOPED_WRITE`; and
 * `audited()` records every mutation with ciphertext-only snapshots.
 * Owns: packages/db/src/scoped.ts#scoped, packages/db/src/scoped.ts#audited
 *
 * ```ts
 * const orgA = scoped(db, { orgId: "orgA" })
 * const orgB = scoped(db, { orgId: "orgB" })
 * await orgB.update(items, { title: "hijack" }, eq(items.id, orgAItem.id)) // → [] (orgA untouched)
 * await orgA.select(globalConfig) // → throws NOT_TENANT_TABLE (deny-by-default)
 * await orgA.insert(items, { title: "x", orgId: "orgB" } as never) // → throws CROSS_ORG_WRITE
 * ```
 *
 * The obvious scoping wrapper forgets to apply the tenant predicate on `update`/`delete` when a
 * caller passes a primary-key `where` clause, silently allows reads on tables lacking `orgId`, or
 * lets a caller override `orgId`/`userId` in insert/update payloads.
 *
 * Laws. `multi-tenant isolation under interleaved operations`: for every sequence of interleaved
 * inserts, selects (including paginated `limit`/`offset` slices), updates (by id, cross-org, or
 * unscoped within org), soft deletes, and hard deletes across `orgA`/`orgB`/`orgC`, every
 * operation's result and final per-org database state match an independent reference model, no org
 * ever reads or mutates another org's rows, and encrypted fields stay ciphertext at rest. `member
 * scope dual-key isolation`: `scoped(db, { orgId, userId })` enforces both `orgId` and `userId`
 * predicates simultaneously so neither same-user in another org nor another user in the same org
 * can access a row. `scope guards deny-by-default and audited trail`: invalid scopes, non-tenant
 * tables, cross-tenant writes, unscoped writes without `where`, and missing audit config/actor fail
 * closed with their documented error codes, and `audited()` writes ciphertext-only audit entries
 * recording exact `rowId` targets and before/after snapshots.
 *
 * Authority: `packages/db/src/scoped.ts` JSDoc and implementation.
 *
 * Limits: executes real SQL against in-process PGlite (`drizzle-orm/pglite`) under Node/Vitest;
 * SQLite/D1 backend parity is covered by `packages/db/test/db.test.ts` and
 * `oracles/db-columns-parity.oracle.ts`.
 */

import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { PGlite } from "../packages/db/node_modules/@electric-sql/pglite/dist/index.js"
import { eq } from "../packages/db/node_modules/drizzle-orm/index.js"
import { pgTable, text } from "../packages/db/node_modules/drizzle-orm/pg-core/index.js"
import { drizzle as drizzlePglite } from "../packages/db/node_modules/drizzle-orm/pglite/index.js"
import { createCipher, generateKey, isCiphertext } from "../packages/db/src/cipher.ts"
import * as pgc from "../packages/db/src/columns/pg.ts"
import { type DobbyKitDb, fromDrizzle } from "../packages/db/src/db.ts"
import { DobbyKitDbError } from "../packages/db/src/errors.ts"
import { audited, type SelectOptions, scoped } from "../packages/db/src/scoped.ts"

const orgItems = pgTable("org_items", {
  id: pgc.id(),
  orgId: text("org_id").notNull(),
  title: text("title").notNull(),
  secret: pgc.encrypted("secret"),
  ...pgc.timestamps(),
  ...pgc.softDelete(),
})

const memberNotes = pgTable("member_notes", {
  id: pgc.id(),
  orgId: text("org_id").notNull(),
  userId: text("user_id").notNull(),
  body: text("body").notNull(),
  ...pgc.softDelete(),
})

const userTags = pgTable("user_tags", {
  id: pgc.id(),
  userId: text("user_id").notNull(),
  label: text("label").notNull(),
})

const globalConfig = pgTable("global_config", {
  id: pgc.id(),
  key: text("key").notNull(),
  val: text("val").notNull(),
})

const auditTable = pgc.auditLog("audit_log")

const TEST_CIPHER = createCipher({ keys: { k1: generateKey() }, current: "k1" })

type TestEnv = {
  pg: PGlite
  db: DobbyKitDb<ReturnType<typeof drizzlePglite>>
  dbNoAudit: DobbyKitDb<ReturnType<typeof drizzlePglite>>
}

let envPromise: Promise<TestEnv> | undefined
let queue: Promise<unknown> = Promise.resolve()

function getEnv(): Promise<TestEnv> {
  if (!envPromise) {
    envPromise = (async () => {
      const pg = new PGlite()
      await pg.exec(`
        CREATE TABLE org_items (
          id text PRIMARY KEY,
          org_id text NOT NULL,
          title text NOT NULL,
          secret text,
          created_at timestamp with time zone NOT NULL DEFAULT now(),
          updated_at timestamp with time zone NOT NULL DEFAULT now(),
          deleted_at timestamp with time zone
        );
        CREATE TABLE member_notes (
          id text PRIMARY KEY,
          org_id text NOT NULL,
          user_id text NOT NULL,
          body text NOT NULL,
          deleted_at timestamp with time zone
        );
        CREATE TABLE user_tags (
          id text PRIMARY KEY,
          user_id text NOT NULL,
          label text NOT NULL
        );
        CREATE TABLE global_config (
          id text PRIMARY KEY,
          key text NOT NULL,
          val text NOT NULL
        );
        CREATE TABLE audit_log (
          id text PRIMARY KEY,
          at timestamp with time zone NOT NULL DEFAULT now(),
          actor_type text NOT NULL,
          actor_id text NOT NULL,
          action text NOT NULL,
          table_name text NOT NULL,
          row_id text,
          before jsonb,
          after jsonb
        );
      `)
      const orm = drizzlePglite(pg)
      const db = fromDrizzle(orm, {
        dialect: "pg",
        atomicity: "transaction",
        cipher: TEST_CIPHER,
        audit: auditTable,
      })
      const dbNoAudit = fromDrizzle(orm, {
        dialect: "pg",
        atomicity: "transaction",
        cipher: TEST_CIPHER,
      })
      return { pg, db, dbNoAudit }
    })()
  }
  return envPromise
}

async function withFreshDb<T>(fn: (env: TestEnv) => Promise<T>): Promise<T> {
  const run = queue.then(async () => {
    const env = await getEnv()
    await env.pg.exec("TRUNCATE TABLE org_items, member_notes, user_tags, global_config, audit_log")
    return fn(env)
  })
  queue = run.catch(() => {})
  return run
}

// ---------------------------------------------------------------------------
// Property 1: Multi-tenant isolation under interleaved operations
// ---------------------------------------------------------------------------

const ORGS = ["orgA", "orgB", "orgC"] as const
type OrgId = (typeof ORGS)[number]

type TenantOp =
  | "insert"
  | "select"
  | "select-paginated"
  | "select-with-deleted"
  | "update-own"
  | "update-cross-org"
  | "update-all"
  | "soft-delete-own"
  | "soft-delete-cross-org"
  | "hard-delete-own"
  | "hard-delete-cross-org"

type TenantStep = {
  op: TenantOp
  org: OrgId
  otherOrg: OrgId
  slot: number
  titleIdx: number
  hasSecret: boolean
  limit: number | undefined
  offset: number | undefined
}

type TenantHistory = { steps: TenantStep[] }

type ItemView = {
  id: string
  orgId: string
  title: string
  secret: string | null
  deleted: boolean
}

type TenantSnap = {
  stepResults: Array<string[]>
  finalActive: Record<OrgId, ItemView[]>
  finalWithDeleted: Record<OrgId, ItemView[]>
  rawCiphertextOk: boolean
}

function sortViews(rows: ItemView[]): ItemView[] {
  return [...rows].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

function pickOtherOrg(org: OrgId, candidate: OrgId): OrgId {
  if (candidate !== org) return candidate
  return org === "orgA" ? "orgB" : "orgA"
}

function modelTenant(h: TenantHistory): TenantSnap {
  const rows = new Map<string, ItemView>()
  const orgIdsByOrg: Record<OrgId, string[]> = { orgA: [], orgB: [], orgC: [] }
  const stepResults: Array<string[]> = []
  let seq = 0

  const pickId = (org: OrgId, slot: number): string | undefined => {
    const ids = orgIdsByOrg[org]
    if (ids.length === 0) return undefined
    return ids[slot % ids.length]
  }

  for (const s of h.steps) {
    const title = `t-${s.titleIdx}`
    const secret = s.hasSecret ? `sec-${s.org}-${seq}` : null
    const victimOrg = pickOtherOrg(s.org, s.otherOrg)

    switch (s.op) {
      case "insert": {
        const id = `item-${String(seq++).padStart(2, "0")}`
        const row: ItemView = { id, orgId: s.org, title, secret, deleted: false }
        rows.set(id, row)
        orgIdsByOrg[s.org].push(id)
        stepResults.push([`${id}:${row.orgId}:${row.title}:${row.secret ?? "null"}`])
        break
      }
      case "select": {
        const matched = sortViews([...rows.values()].filter((r) => r.orgId === s.org && !r.deleted))
        stepResults.push(matched.map((r) => `${r.id}:${r.title}:${r.secret ?? "null"}`))
        break
      }
      case "select-paginated": {
        const matched = sortViews([...rows.values()].filter((r) => r.orgId === s.org && !r.deleted))
        const start = s.offset ?? 0
        const sliced =
          s.limit !== undefined ? matched.slice(start, start + s.limit) : matched.slice(start)
        stepResults.push(sliced.map((r) => `${r.id}:${r.title}:${r.secret ?? "null"}`))
        break
      }
      case "select-with-deleted": {
        const matched = sortViews([...rows.values()].filter((r) => r.orgId === s.org))
        stepResults.push(matched.map((r) => `${r.id}:${r.title}:${r.deleted ? "del" : "act"}`))
        break
      }
      case "update-own": {
        const targetId = pickId(s.org, s.slot)
        const row = targetId ? rows.get(targetId) : undefined
        if (row && row.orgId === s.org && !row.deleted) {
          row.title = title
          stepResults.push([`${row.id}:${row.title}`])
        } else {
          stepResults.push([])
        }
        break
      }
      case "update-cross-org": {
        // Attempting to update another org's row by id must affect 0 rows.
        stepResults.push([])
        break
      }
      case "update-all": {
        const updated: ItemView[] = []
        for (const r of rows.values()) {
          if (r.orgId === s.org && !r.deleted) {
            r.title = title
            updated.push(r)
          }
        }
        stepResults.push(sortViews(updated).map((r) => `${r.id}:${r.title}`))
        break
      }
      case "soft-delete-own": {
        const targetId = pickId(s.org, s.slot)
        const row = targetId ? rows.get(targetId) : undefined
        if (row && row.orgId === s.org && !row.deleted) {
          row.deleted = true
          stepResults.push([row.id])
        } else {
          stepResults.push([])
        }
        break
      }
      case "soft-delete-cross-org": {
        void victimOrg
        stepResults.push([])
        break
      }
      case "hard-delete-own": {
        const targetId = pickId(s.org, s.slot)
        const row = targetId ? rows.get(targetId) : undefined
        if (row && row.orgId === s.org) {
          rows.delete(row.id)
          stepResults.push([row.id])
        } else {
          stepResults.push([])
        }
        break
      }
      case "hard-delete-cross-org": {
        void victimOrg
        stepResults.push([])
        break
      }
    }
  }

  const finalActive = {} as Record<OrgId, ItemView[]>
  const finalWithDeleted = {} as Record<OrgId, ItemView[]>
  for (const org of ORGS) {
    finalActive[org] = sortViews([...rows.values()].filter((r) => r.orgId === org && !r.deleted))
    finalWithDeleted[org] = sortViews([...rows.values()].filter((r) => r.orgId === org))
  }
  return { stepResults, finalActive, finalWithDeleted, rawCiphertextOk: true }
}

oracleProperty({
  id: "db-scoped/multi-tenant isolation under interleaved operations",
  owns: ["packages/db/src/scoped.ts#scoped"],
  law: {
    statement:
      "Interleaved CRUD operations across multiple org scopes never leak, overwrite, or delete another org's rows, paginated select with limit/offset matches the reference slice, soft-delete hides rows unless withDeleted is set, and encrypted fields stay ciphertext at rest.",
    authority: "packages/db/src/scoped.ts JSDoc.",
    limits: "Executes against in-process PGlite across 3 tenants (orgA, orgB, orgC).",
  },
  histories: {
    arbitrary: fc.record({
      steps: fc.array(
        fc.record({
          op: fc.constantFrom<TenantOp>(
            "insert",
            "select",
            "select-paginated",
            "select-with-deleted",
            "update-own",
            "update-cross-org",
            "update-all",
            "soft-delete-own",
            "soft-delete-cross-org",
            "hard-delete-own",
            "hard-delete-cross-org",
          ),
          org: fc.constantFrom<OrgId>(...ORGS),
          otherOrg: fc.constantFrom<OrgId>(...ORGS),
          slot: fc.integer({ min: 0, max: 5 }),
          titleIdx: fc.integer({ min: 0, max: 9 }),
          hasSecret: fc.boolean(),
          limit: fc.option(fc.integer({ min: 0, max: 3 }), { nil: undefined }),
          offset: fc.option(fc.integer({ min: 0, max: 3 }), { nil: undefined }),
        }),
        { minLength: 1, maxLength: 12 },
      ),
    }),
    states: [
      "insert",
      "select",
      "select-paginated",
      "select-with-deleted",
      "update-own",
      "update-cross-org",
      "update-all",
      "soft-delete-own",
      "soft-delete-cross-org",
      "hard-delete-own",
      "hard-delete-cross-org",
    ],
    measured: [],
    runs: 80,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "cross-org update and delete attempts leave victim untouched",
        enters: [
          "insert",
          "select",
          "update-own",
          "update-cross-org",
          "update-all",
          "soft-delete-cross-org",
          "hard-delete-cross-org",
        ],
        build: (): TenantHistory => ({
          steps: [
            {
              op: "insert",
              org: "orgA",
              otherOrg: "orgB",
              slot: 0,
              titleIdx: 1,
              hasSecret: true,
              limit: undefined,
              offset: undefined,
            },
            {
              op: "insert",
              org: "orgB",
              otherOrg: "orgA",
              slot: 0,
              titleIdx: 2,
              hasSecret: false,
              limit: undefined,
              offset: undefined,
            },
            {
              op: "update-cross-org",
              org: "orgB",
              otherOrg: "orgA",
              slot: 0,
              titleIdx: 9,
              hasSecret: false,
              limit: undefined,
              offset: undefined,
            },
            {
              op: "soft-delete-cross-org",
              org: "orgB",
              otherOrg: "orgA",
              slot: 0,
              titleIdx: 0,
              hasSecret: false,
              limit: undefined,
              offset: undefined,
            },
            {
              op: "hard-delete-cross-org",
              org: "orgB",
              otherOrg: "orgA",
              slot: 0,
              titleIdx: 0,
              hasSecret: false,
              limit: undefined,
              offset: undefined,
            },
            {
              op: "update-all",
              org: "orgB",
              otherOrg: "orgA",
              slot: 0,
              titleIdx: 7,
              hasSecret: false,
              limit: undefined,
              offset: undefined,
            },
            {
              op: "update-own",
              org: "orgA",
              otherOrg: "orgB",
              slot: 0,
              titleIdx: 3,
              hasSecret: false,
              limit: undefined,
              offset: undefined,
            },
            {
              op: "select",
              org: "orgA",
              otherOrg: "orgB",
              slot: 0,
              titleIdx: 0,
              hasSecret: false,
              limit: undefined,
              offset: undefined,
            },
          ],
        }),
      },
      {
        name: "soft delete and hard delete lifecycle",
        enters: ["insert", "soft-delete-own", "select-with-deleted", "hard-delete-own"],
        build: (): TenantHistory => ({
          steps: [
            {
              op: "insert",
              org: "orgA",
              otherOrg: "orgB",
              slot: 0,
              titleIdx: 1,
              hasSecret: true,
              limit: undefined,
              offset: undefined,
            },
            {
              op: "insert",
              org: "orgC",
              otherOrg: "orgA",
              slot: 0,
              titleIdx: 2,
              hasSecret: true,
              limit: undefined,
              offset: undefined,
            },
            {
              op: "soft-delete-own",
              org: "orgA",
              otherOrg: "orgB",
              slot: 0,
              titleIdx: 0,
              hasSecret: false,
              limit: undefined,
              offset: undefined,
            },
            {
              op: "select-with-deleted",
              org: "orgA",
              otherOrg: "orgB",
              slot: 0,
              titleIdx: 0,
              hasSecret: false,
              limit: undefined,
              offset: undefined,
            },
            {
              op: "hard-delete-own",
              org: "orgA",
              otherOrg: "orgB",
              slot: 0,
              titleIdx: 0,
              hasSecret: false,
              limit: undefined,
              offset: undefined,
            },
          ],
        }),
      },
      {
        name: "paginated select with limit and offset",
        enters: ["insert", "select", "select-paginated"],
        build: (): TenantHistory => ({
          steps: [
            {
              op: "insert",
              org: "orgA",
              otherOrg: "orgB",
              slot: 0,
              titleIdx: 1,
              hasSecret: false,
              limit: undefined,
              offset: undefined,
            },
            {
              op: "insert",
              org: "orgA",
              otherOrg: "orgB",
              slot: 0,
              titleIdx: 2,
              hasSecret: false,
              limit: undefined,
              offset: undefined,
            },
            {
              op: "insert",
              org: "orgA",
              otherOrg: "orgB",
              slot: 0,
              titleIdx: 3,
              hasSecret: false,
              limit: undefined,
              offset: undefined,
            },
            {
              op: "insert",
              org: "orgB",
              otherOrg: "orgA",
              slot: 0,
              titleIdx: 9,
              hasSecret: false,
              limit: undefined,
              offset: undefined,
            },
            {
              op: "select",
              org: "orgA",
              otherOrg: "orgB",
              slot: 0,
              titleIdx: 0,
              hasSecret: false,
              limit: undefined,
              offset: undefined,
            },
            {
              op: "select-paginated",
              org: "orgA",
              otherOrg: "orgB",
              slot: 0,
              titleIdx: 0,
              hasSecret: false,
              limit: 1,
              offset: 1,
            },
            {
              op: "select-paginated",
              org: "orgA",
              otherOrg: "orgB",
              slot: 0,
              titleIdx: 0,
              hasSecret: false,
              limit: 0,
              offset: undefined,
            },
            {
              op: "select-paginated",
              org: "orgA",
              otherOrg: "orgB",
              slot: 0,
              titleIdx: 0,
              hasSecret: false,
              limit: 2,
              offset: undefined,
            },
            {
              op: "select-paginated",
              org: "orgA",
              otherOrg: "orgB",
              slot: 0,
              titleIdx: 0,
              hasSecret: false,
              limit: undefined,
              offset: 1,
            },
            {
              op: "select-paginated",
              org: "orgA",
              otherOrg: "orgB",
              slot: 0,
              titleIdx: 0,
              hasSecret: false,
              limit: undefined,
              offset: 0,
            },
          ],
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: modelTenant,
  reached: (h) => [...new Set(h.steps.map((s) => s.op))],
  driver: async (h, observe) => {
    const snap = await withFreshDb(async ({ db }) => {
      const scopes = {
        orgA: scoped(db, { orgId: "orgA" }),
        orgB: scoped(db, { orgId: "orgB" }),
        orgC: scoped(db, { orgId: "orgC" }),
      }
      const orgIdsByOrg: Record<OrgId, string[]> = { orgA: [], orgB: [], orgC: [] }
      const stepResults: Array<string[]> = []
      const insertedPlainSecrets = new Map<string, string>()
      let seq = 0

      const pickId = (org: OrgId, slot: number): string | undefined => {
        const ids = orgIdsByOrg[org]
        if (ids.length === 0) return undefined
        return ids[slot % ids.length]
      }

      for (const s of h.steps) {
        const ops = scopes[s.org]
        const title = `t-${s.titleIdx}`
        const secret = s.hasSecret ? `sec-${s.org}-${seq}` : null
        const victimOrg = pickOtherOrg(s.org, s.otherOrg)

        switch (s.op) {
          case "insert": {
            const id = `item-${String(seq++).padStart(2, "0")}`
            const res = await ops.insert(orgItems, { id, title, secret })
            orgIdsByOrg[s.org].push(id)
            if (secret !== null) insertedPlainSecrets.set(id, secret)
            stepResults.push(res.map((r) => `${r.id}:${r.orgId}:${r.title}:${r.secret ?? "null"}`))
            break
          }
          case "select": {
            const res = await ops.select(orgItems)
            const sorted = [...res].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
            stepResults.push(sorted.map((r) => `${r.id}:${r.title}:${r.secret ?? "null"}`))
            break
          }
          case "select-paginated": {
            const opts: SelectOptions = { orderBy: orgItems.id }
            if (s.limit !== undefined) opts.limit = s.limit
            if (s.offset !== undefined) opts.offset = s.offset
            const res = await ops.select(orgItems, undefined, opts)
            stepResults.push(res.map((r) => `${r.id}:${r.title}:${r.secret ?? "null"}`))
            break
          }
          case "select-with-deleted": {
            const res = await ops.select(orgItems, undefined, { withDeleted: true })
            const sorted = [...res].sort((a, b) => a.id.localeCompare(b.id))
            stepResults.push(sorted.map((r) => `${r.id}:${r.title}:${r.deletedAt ? "del" : "act"}`))
            break
          }
          case "update-own": {
            const targetId = pickId(s.org, s.slot)
            if (!targetId) {
              stepResults.push([])
              break
            }
            const res = await ops.update(orgItems, { title }, eq(orgItems.id, targetId))
            stepResults.push(res.map((r) => `${r.id}:${r.title}`))
            break
          }
          case "update-cross-org": {
            const victimId = pickId(victimOrg, s.slot)
            if (!victimId) {
              stepResults.push([])
              break
            }
            const res = await ops.update(orgItems, { title }, eq(orgItems.id, victimId))
            stepResults.push(res.map((r) => `${r.id}:${r.title}`))
            break
          }
          case "update-all": {
            const res = await ops.update(orgItems, { title })
            const sorted = [...res].sort((a, b) => a.id.localeCompare(b.id))
            stepResults.push(sorted.map((r) => `${r.id}:${r.title}`))
            break
          }
          case "soft-delete-own": {
            const targetId = pickId(s.org, s.slot)
            if (!targetId) {
              stepResults.push([])
              break
            }
            const res = await ops.delete(orgItems, eq(orgItems.id, targetId))
            stepResults.push(res.map((r) => r.id))
            break
          }
          case "soft-delete-cross-org": {
            const victimId = pickId(victimOrg, s.slot)
            if (!victimId) {
              stepResults.push([])
              break
            }
            const res = await ops.delete(orgItems, eq(orgItems.id, victimId))
            stepResults.push(res.map((r) => r.id))
            break
          }
          case "hard-delete-own": {
            const targetId = pickId(s.org, s.slot)
            if (!targetId) {
              stepResults.push([])
              break
            }
            const res = await ops.delete(orgItems, eq(orgItems.id, targetId), {
              hard: true,
              withDeleted: true,
            })
            stepResults.push(res.map((r) => r.id))
            break
          }
          case "hard-delete-cross-org": {
            const victimId = pickId(victimOrg, s.slot)
            if (!victimId) {
              stepResults.push([])
              break
            }
            const res = await ops.delete(orgItems, eq(orgItems.id, victimId), {
              hard: true,
              withDeleted: true,
            })
            stepResults.push(res.map((r) => r.id))
            break
          }
        }
      }

      // Verify raw rows at rest keep secrets as ciphertext
      const rawRows = await db.orm.select().from(orgItems)
      let rawCiphertextOk = true
      for (const r of rawRows) {
        const plain = insertedPlainSecrets.get(r.id)
        if (plain !== undefined) {
          if (!isCiphertext(r.secret) || (r.secret ?? "").includes(plain)) {
            rawCiphertextOk = false
          }
        }
      }

      const toView = (r: typeof orgItems.$inferSelect): ItemView => ({
        id: r.id,
        orgId: r.orgId,
        title: r.title,
        secret: r.secret,
        deleted: r.deletedAt !== null,
      })

      const finalActive = {} as Record<OrgId, ItemView[]>
      const finalWithDeleted = {} as Record<OrgId, ItemView[]>
      for (const org of ORGS) {
        finalActive[org] = sortViews((await scopes[org].select(orgItems)).map(toView))
        finalWithDeleted[org] = sortViews(
          (await scopes[org].select(orgItems, undefined, { withDeleted: true })).map(toView),
        )
      }

      return { stepResults, finalActive, finalWithDeleted, rawCiphertextOk }
    })

    observe("tenant", snap)
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "tenant")?.value as TenantSnap | undefined
    if (!actual) {
      return violation("tenant", "missing tenant observation", "multi-tenant isolation")
    }
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation("tenant", "multi-tenant isolation violation", "multi-tenant isolation", {
        actual,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "cross-org update leaks into orgA",
      law: "multi-tenant isolation",
      history: { constructed: "cross-org update and delete attempts leave victim untouched" },
      corrupt: (t) =>
        t.map((o) => {
          if (o.checkpoint !== "tenant") return o
          const val = o.value as TenantSnap
          return {
            ...o,
            value: {
              ...val,
              stepResults: val.stepResults.map((r, i) => (i === 2 ? ["item-00:t-9"] : r)),
            },
          }
        }),
    },
    {
      name: "ignoring select limit and offset is detected",
      law: "multi-tenant isolation",
      history: { constructed: "paginated select with limit and offset" },
      corrupt: (t) =>
        t.map((o) => {
          if (o.checkpoint !== "tenant") return o
          const val = o.value as TenantSnap
          return {
            ...o,
            value: {
              ...val,
              stepResults: val.stepResults.map((r, i) =>
                i === 5 ? ["item-00:t-1:null", "item-01:t-2:null", "item-02:t-3:null"] : r,
              ),
            },
          }
        }),
    },
  ],
})

// ---------------------------------------------------------------------------
// Property 2: Member scope ({ orgId, userId }) dual-key isolation
// ---------------------------------------------------------------------------

type MemberPrincipal = "orgA:u1" | "orgA:u2" | "orgB:u1" | "orgB:u2"
const PRINCIPALS: readonly MemberPrincipal[] = ["orgA:u1", "orgA:u2", "orgB:u1", "orgB:u2"]

function splitPrincipal(p: MemberPrincipal): { orgId: string; userId: string } {
  const [orgId, userId] = p.split(":") as [string, string]
  return { orgId, userId }
}

type MemberAttack =
  | "same-org-other-user"
  | "other-org-same-user"
  | "other-org-other-user"
  | "own-crud"
  | "user-only-table"

type MemberHistory = {
  owner: MemberPrincipal
  attack: MemberAttack
  bodyIdx: number
}

type MemberObs = {
  ownerSawOwn: boolean
  attackerSawCount: number
  attackerUpdatedCount: number
  attackerDeletedCount: number
  ownerStillIntact: boolean
  userOnlyTableOk: boolean
}

function attackerFor(owner: MemberPrincipal, attack: MemberAttack): MemberPrincipal {
  const { orgId, userId } = splitPrincipal(owner)
  const otherOrg = orgId === "orgA" ? "orgB" : "orgA"
  const otherUser = userId === "u1" ? "u2" : "u1"
  switch (attack) {
    case "same-org-other-user":
      return `${orgId}:${otherUser}` as MemberPrincipal
    case "other-org-same-user":
      return `${otherOrg}:${userId}` as MemberPrincipal
    case "other-org-other-user":
      return `${otherOrg}:${otherUser}` as MemberPrincipal
    case "own-crud":
    case "user-only-table":
      return owner
  }
}

oracleProperty({
  id: "db-scoped/member scope dual-key isolation",
  owns: ["packages/db/src/scoped.ts#scoped"],
  law: {
    statement:
      "scoped(db, { orgId, userId }) enforces both orgId and userId on dual-key tables so neither same-org/other-user nor other-org/same-user can read, update, or delete rows, while permitting user-only tables filtered by userId.",
    authority: "packages/db/src/scoped.ts JSDoc and make().",
    limits: "Executes against in-process PGlite across 4 (org, user) principals.",
  },
  histories: {
    arbitrary: fc.record({
      owner: fc.constantFrom<MemberPrincipal>(...PRINCIPALS),
      attack: fc.constantFrom<MemberAttack>(
        "same-org-other-user",
        "other-org-same-user",
        "other-org-other-user",
        "own-crud",
        "user-only-table",
      ),
      bodyIdx: fc.integer({ min: 0, max: 20 }),
    }),
    states: [
      "same-org-other-user",
      "other-org-same-user",
      "other-org-other-user",
      "own-crud",
      "user-only-table",
    ],
    measured: [],
    runs: 60,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "same org other user blocked",
        enters: ["same-org-other-user"],
        build: (): MemberHistory => ({
          owner: "orgA:u1",
          attack: "same-org-other-user",
          bodyIdx: 1,
        }),
      },
      {
        name: "other org same user blocked",
        enters: ["other-org-same-user"],
        build: (): MemberHistory => ({
          owner: "orgA:u1",
          attack: "other-org-same-user",
          bodyIdx: 2,
        }),
      },
      {
        name: "other org other user blocked",
        enters: ["other-org-other-user"],
        build: (): MemberHistory => ({
          owner: "orgA:u1",
          attack: "other-org-other-user",
          bodyIdx: 3,
        }),
      },
      {
        name: "owner crud succeeds",
        enters: ["own-crud"],
        build: (): MemberHistory => ({ owner: "orgB:u2", attack: "own-crud", bodyIdx: 4 }),
      },
      {
        name: "member scope on user-only table filters by userId",
        enters: ["user-only-table"],
        build: (): MemberHistory => ({ owner: "orgA:u1", attack: "user-only-table", bodyIdx: 5 }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h): MemberObs => {
    const isOwn = h.attack === "own-crud"
    return {
      ownerSawOwn: true,
      attackerSawCount: isOwn ? 1 : 0,
      attackerUpdatedCount: isOwn ? 1 : 0,
      attackerDeletedCount: isOwn ? 1 : 0,
      ownerStillIntact: !isOwn,
      userOnlyTableOk: true,
    }
  },
  reached: (h) => [h.attack],
  driver: async (h, observe) => {
    const obs = await withFreshDb(async ({ db }) => {
      const ownerScope = scoped(db, splitPrincipal(h.owner))
      const attackerPrincipal = attackerFor(h.owner, h.attack)
      const attackerScope = scoped(db, splitPrincipal(attackerPrincipal))
      const body = `note-${h.bodyIdx}`

      const [inserted] = await ownerScope.insert(memberNotes, { id: "m-1", body })
      const ownerSawOwn =
        inserted !== undefined &&
        inserted.orgId === splitPrincipal(h.owner).orgId &&
        inserted.userId === splitPrincipal(h.owner).userId &&
        inserted.body === body

      if (h.attack === "user-only-table") {
        // user_tags has userId but no orgId: member scope must allow it and filter by userId.
        const otherUser = splitPrincipal(h.owner).userId === "u1" ? "u2" : "u1"
        await ownerScope.insert(userTags, { id: "tag-1", label: "mine" })
        await scoped(db, { userId: otherUser }).insert(userTags, { id: "tag-2", label: "theirs" })
        const seen = await ownerScope.select(userTags)
        const userOnlyTableOk = seen.length === 1 && seen[0]?.id === "tag-1"
        return {
          ownerSawOwn,
          attackerSawCount: 0,
          attackerUpdatedCount: 0,
          attackerDeletedCount: 0,
          ownerStillIntact: true,
          userOnlyTableOk,
        }
      }

      const attackerSeen = await attackerScope.select(memberNotes)
      const attackerUpdated = await attackerScope.update(
        memberNotes,
        { body: "hijacked" },
        eq(memberNotes.id, "m-1"),
      )
      const attackerDeleted = await attackerScope.delete(memberNotes, eq(memberNotes.id, "m-1"), {
        hard: true,
        withDeleted: true,
      })
      const ownerAfter = await ownerScope.select(memberNotes)
      const ownerStillIntact = ownerAfter.length === 1 && ownerAfter[0]?.body === body

      return {
        ownerSawOwn,
        attackerSawCount: attackerSeen.length,
        attackerUpdatedCount: attackerUpdated.length,
        attackerDeletedCount: attackerDeleted.length,
        ownerStillIntact,
        userOnlyTableOk: true,
      }
    })

    observe("member", obs)
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "member")?.value as MemberObs | undefined
    if (!actual)
      return violation("member", "missing member observation", "member dual-key isolation")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation("member", "member scope isolation breach", "member dual-key isolation", {
        actual,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "other org with same userId can see note",
      law: "member dual-key isolation",
      history: { constructed: "other org same user blocked" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "member"
            ? { ...o, value: { ...(o.value as MemberObs), attackerSawCount: 1 } }
            : o,
        ),
    },
  ],
})

// ---------------------------------------------------------------------------
// Property 3: Scope guards, deny-by-default & audited ciphertext trail
// ---------------------------------------------------------------------------

type GuardCase =
  | "empty-org-id"
  | "empty-user-id"
  | "empty-member-user-id"
  | "org-scope-non-tenant-table"
  | "member-scope-non-tenant-table"
  | "cross-org-insert"
  | "cross-org-update"
  | "cross-user-insert"
  | "cross-user-update"
  | "unscoped-write-no-where"
  | "audited-no-table"
  | "audited-no-actor"
  | "audited-trail-ciphertext"

type GuardHistory = {
  caseKind: GuardCase
  org: OrgId
  secretIdx: number
}

type GuardObs = {
  errorCode: string | null
  sideEffectFree: boolean
  auditOk: boolean
  auditRowIds: (string | null)[] | null
}

const EXPECTED_ERROR: Record<GuardCase, string | null> = {
  "empty-org-id": "NO_ORG_ID",
  "empty-user-id": "NO_USER_ID",
  "empty-member-user-id": "NO_USER_ID",
  "org-scope-non-tenant-table": "NOT_TENANT_TABLE",
  "member-scope-non-tenant-table": "NOT_TENANT_TABLE",
  "cross-org-insert": "CROSS_ORG_WRITE",
  "cross-org-update": "CROSS_ORG_WRITE",
  "cross-user-insert": "CROSS_USER_WRITE",
  "cross-user-update": "CROSS_USER_WRITE",
  "unscoped-write-no-where": "UNSCOPED_WRITE",
  "audited-no-table": "NO_AUDIT_TABLE",
  "audited-no-actor": "NO_ACTOR",
  "audited-trail-ciphertext": null,
}

async function captureDbError(fn: () => unknown): Promise<string | null> {
  try {
    await fn()
    return null
  } catch (err) {
    return err instanceof DobbyKitDbError ? err.code : String(err)
  }
}

oracleProperty({
  id: "db-scoped/scope guards deny-by-default and audited trail",
  owns: ["packages/db/src/scoped.ts#scoped", "packages/db/src/scoped.ts#audited"],
  law: {
    statement:
      "Invalid scopes, non-tenant tables under org/member scopes, cross-org/cross-user write forgery, unscoped writes without where, and misconfigured audited() wrappers fail closed with their documented DobbyKitDbError codes and zero side effects; audited() logs insert/update/delete with exact rowId targets and ciphertext-only snapshots.",
    authority: "packages/db/src/scoped.ts JSDoc and error definitions.",
    limits: "Executes against in-process PGlite.",
  },
  histories: {
    arbitrary: fc.record({
      caseKind: fc.constantFrom<GuardCase>(
        "empty-org-id",
        "empty-user-id",
        "empty-member-user-id",
        "org-scope-non-tenant-table",
        "member-scope-non-tenant-table",
        "cross-org-insert",
        "cross-org-update",
        "cross-user-insert",
        "cross-user-update",
        "unscoped-write-no-where",
        "audited-no-table",
        "audited-no-actor",
        "audited-trail-ciphertext",
      ),
      org: fc.constantFrom<OrgId>(...ORGS),
      secretIdx: fc.integer({ min: 0, max: 20 }),
    }),
    states: [
      "empty-org-id",
      "empty-user-id",
      "empty-member-user-id",
      "org-scope-non-tenant-table",
      "member-scope-non-tenant-table",
      "cross-org-insert",
      "cross-org-update",
      "cross-user-insert",
      "cross-user-update",
      "unscoped-write-no-where",
      "audited-no-table",
      "audited-no-actor",
      "audited-trail-ciphertext",
    ],
    measured: [],
    runs: 60,
    fixedSeeds: [20261207],
    constructed: (Object.keys(EXPECTED_ERROR) as GuardCase[]).map((caseKind) => ({
      name: `guard: ${caseKind}`,
      enters: [caseKind],
      build: (): GuardHistory => ({ caseKind, org: "orgA", secretIdx: 7 }),
    })),
  },
  resolve: (h) => h,
  model: (h): GuardObs => ({
    errorCode: EXPECTED_ERROR[h.caseKind],
    sideEffectFree: true,
    auditOk: true,
    auditRowIds:
      h.caseKind === "audited-trail-ciphertext"
        ? [`a-${h.secretIdx}`, `a-${h.secretIdx}`, `a-${h.secretIdx}`, `a-${h.secretIdx}`]
        : null,
  }),
  reached: (h) => [h.caseKind],
  driver: async (h, observe) => {
    const obs = await withFreshDb(async ({ db, dbNoAudit }) => {
      const otherOrg = pickOtherOrg(h.org, "orgB")
      let errorCode: string | null = null
      let sideEffectFree = true
      let auditOk = true
      let auditRowIds: (string | null)[] | null = null

      switch (h.caseKind) {
        case "empty-org-id":
          errorCode = await captureDbError(() => scoped(db, { orgId: "" }))
          break
        case "empty-user-id":
          errorCode = await captureDbError(() => scoped(db, { userId: "" }))
          break
        case "empty-member-user-id":
          errorCode = await captureDbError(() => scoped(db, { orgId: h.org, userId: "" }))
          break
        case "org-scope-non-tenant-table": {
          const ops = scoped(db, { orgId: h.org })
          const c1 = await captureDbError(() => ops.select(globalConfig))
          const c2 = await captureDbError(() => ops.select(userTags))
          const c3 = await captureDbError(() =>
            ops.insert(globalConfig, { id: "g1", key: "k", val: "v" }),
          )
          errorCode = c1 === c2 && c2 === c3 ? c1 : `${c1}|${c2}|${c3}`
          sideEffectFree = (await db.orm.select().from(globalConfig)).length === 0
          break
        }
        case "member-scope-non-tenant-table": {
          const ops = scoped(db, { orgId: h.org, userId: "u1" })
          errorCode = await captureDbError(() => ops.select(globalConfig))
          break
        }
        case "cross-org-insert": {
          const ops = scoped(db, { orgId: h.org })
          errorCode = await captureDbError(() =>
            ops.insert(orgItems, { id: "x1", title: "forged", orgId: otherOrg } as never),
          )
          sideEffectFree = (await db.orm.select().from(orgItems)).length === 0
          break
        }
        case "cross-org-update": {
          const ops = scoped(db, { orgId: h.org })
          await ops.insert(orgItems, { id: "x2", title: "orig" })
          errorCode = await captureDbError(() =>
            ops.update(orgItems, { orgId: otherOrg } as never, eq(orgItems.id, "x2")),
          )
          const [row] = await db.orm.select().from(orgItems).where(eq(orgItems.id, "x2"))
          sideEffectFree = row?.orgId === h.org
          break
        }
        case "cross-user-insert": {
          const ops = scoped(db, { userId: "u1" })
          errorCode = await captureDbError(() =>
            ops.insert(userTags, { id: "t1", label: "x", userId: "u2" } as never),
          )
          sideEffectFree = (await db.orm.select().from(userTags)).length === 0
          break
        }
        case "cross-user-update": {
          const ops = scoped(db, { userId: "u1" })
          await ops.insert(userTags, { id: "t2", label: "orig" })
          errorCode = await captureDbError(() =>
            ops.update(userTags, { userId: "u2" } as never, eq(userTags.id, "t2")),
          )
          const [row] = await db.orm.select().from(userTags).where(eq(userTags.id, "t2"))
          sideEffectFree = row?.userId === "u1"
          break
        }
        case "unscoped-write-no-where": {
          const admin = audited(db, { actor: { type: "system", id: "cleanup" } })
          await db.orm.insert(globalConfig).values({ id: "g1", key: "k", val: "v" })
          const c1 = await captureDbError(() => admin.update(globalConfig, { val: "bad" }))
          const c2 = await captureDbError(() => admin.delete(globalConfig))
          errorCode = c1 === c2 ? c1 : `${c1}|${c2}`
          const rows = await db.orm.select().from(globalConfig)
          sideEffectFree = rows.length === 1 && rows[0]?.val === "v"
          break
        }
        case "audited-no-table":
          errorCode = await captureDbError(() => audited(scoped(dbNoAudit, { userId: "u1" })))
          break
        case "audited-no-actor": {
          const c1 = await captureDbError(() => audited(db, {} as never))
          const c2 = await captureDbError(() => audited(scoped(db, { orgId: h.org })))
          errorCode = c1 === c2 ? c1 : `${c1}|${c2}`
          break
        }
        case "audited-trail-ciphertext": {
          const targetId = `a-${h.secretIdx}`
          const plain = `TOP-SECRET-${h.secretIdx}`
          const ops = audited(scoped(db, { orgId: h.org, userId: "u-audit" }))
          await ops.insert(orgItems, { id: targetId, title: "v1", secret: plain })
          await ops.update(orgItems, { title: "v2" }, eq(orgItems.id, targetId))
          await ops.delete(orgItems, eq(orgItems.id, targetId))
          await ops.delete(orgItems, eq(orgItems.id, targetId), {
            hard: true,
            withDeleted: true,
          })
          const logs = await db.orm.select().from(auditTable).orderBy(auditTable.id)
          const actions = logs.map((l) => l.action)
          const actorsOk = logs.every((l) => l.actorType === "user" && l.actorId === "u-audit")
          const tablesOk = logs.every((l) => l.tableName === "org_items")
          const rowIdsOk = logs.every((l) => typeof l.rowId === "string" && l.rowId === targetId)
          const noPlaintext = !JSON.stringify(logs).includes(plain)
          const [ins, upd, softDel, hardDel] = logs
          const snapshotsOk =
            ins?.before === null &&
            (ins?.after as Record<string, unknown> | null)?.title === "v1" &&
            (upd?.before as Record<string, unknown> | null)?.title === "v1" &&
            (upd?.after as Record<string, unknown> | null)?.title === "v2" &&
            (softDel?.before as Record<string, unknown> | null)?.title === "v2" &&
            (softDel?.after as Record<string, unknown> | null)?.deletedAt != null &&
            (hardDel?.before as Record<string, unknown> | null)?.title === "v2" &&
            hardDel?.after === null
          auditRowIds = logs.map((l) => l.rowId)
          auditOk =
            JSON.stringify(actions) === JSON.stringify(["insert", "update", "delete", "delete"]) &&
            actorsOk &&
            tablesOk &&
            rowIdsOk &&
            snapshotsOk &&
            noPlaintext
          break
        }
      }

      return { errorCode, sideEffectFree, auditOk, auditRowIds }
    })

    observe("guard", obs)
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "guard")?.value as GuardObs | undefined
    if (!actual) {
      return violation("guard", "missing guard observation", "scope guards and audited trail")
    }
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation("guard", "scope guard mismatch", "scope guards and audited trail", {
        actual,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "org scope silently allows reading non-tenant table",
      law: "scope guards and audited trail",
      history: { constructed: "guard: org-scope-non-tenant-table" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "guard"
            ? { ...o, value: { ...(o.value as GuardObs), errorCode: null } }
            : o,
        ),
    },
    {
      name: "audit log missing rowId target is detected",
      law: "scope guards and audited trail",
      history: { constructed: "guard: audited-trail-ciphertext" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "guard"
            ? { ...o, value: { ...(o.value as GuardObs), auditRowIds: [null, null, null, null] } }
            : o,
        ),
    },
  ],
})
