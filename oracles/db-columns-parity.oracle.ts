/**
 * This oracle owns `@dobbykit/db`'s SQLite and Postgres column/table helpers (`columns/sqlite.ts`
 * and `columns/pg.ts`): both modules export the exact same helpers and table factories with
 * identical table names, JS keys, SQL column names, nullability, primary keys, defaults, hooks,
 * and indexes; column codecs round-trip edge values faithfully on both dialects; and `encrypted()`
 * refuses plaintext or malformed ciphertext with `PLAINTEXT_WRITE` on both dialects.
 * Owns: packages/db/src/columns/sqlite.ts, packages/db/src/columns/pg.ts
 *
 * ```ts
 * Object.keys(sqliteColumns).sort() // === Object.keys(pgColumns).sort()
 * sqc.money("unitPrice", { currency: "INR" }) // same JS keys, SQL names, defaults as pgc.money(...)
 * col.mapFromDriverValue(col.mapToDriverValue(value)) // exact round-trip across dates, bools, JSON, bigints
 * sqc.encrypted("secret") // mapToDriverValue("plaintext") → throws PLAINTEXT_WRITE (SQLite & PG)
 * ```
 *
 * The obvious drift between `columns/sqlite.ts` and `columns/pg.ts` is adding a table, column,
 * index, or default to one dialect and forgetting the other, or misconfiguring a timestamp/boolean/
 * json/bigint mode so values silently coerce differently across SQLite and Postgres.
 *
 * Laws. `schema and export parity`: `columns/sqlite.ts` and `columns/pg.ts` export identical
 * helper names, and every single-table factory, multi-table bundle factory, and column helper
 * produces matching table names, column names, nullability, primary keys, defaults, runtime hooks,
 * semantic data types, and indexes across dialects. `codec driver round-trip`: timestamp, boolean,
 * JSON, bigint/money, text, and encrypted columns round-trip edge values identically through
 * `mapToDriverValue` → `mapFromDriverValue` on both dialects. `encrypted invalid input rejection`:
 * `encrypted()` accepts valid `enc:v1:...` ciphertexts and rejects plaintext or malformed strings
 * with `PLAINTEXT_WRITE` on both SQLite and PG.
 *
 * Authority: `packages/db/src/columns/sqlite.ts` and `packages/db/src/columns/pg.ts` JSDoc.
 *
 * Limits: tests Drizzle column metadata and codec methods directly without a live SQL engine;
 * full SQL execution on PGlite is covered by `oracles/db-scoped.oracle.ts`.
 */

import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import {
  type Column,
  getTableColumns,
  getTableName,
  type Table,
} from "../packages/db/node_modules/drizzle-orm/index.js"
import {
  getTableConfig as getPgConfig,
  type PgTable,
  pgTable,
} from "../packages/db/node_modules/drizzle-orm/pg-core/index.js"
import {
  getTableConfig as getSqliteConfig,
  type SQLiteTable,
  sqliteTable,
} from "../packages/db/node_modules/drizzle-orm/sqlite-core/index.js"
import { createCipher, generateKey } from "../packages/db/src/cipher.ts"
import * as pgc from "../packages/db/src/columns/pg.ts"
import * as sqc from "../packages/db/src/columns/sqlite.ts"
import { isEncrypted } from "../packages/db/src/db.ts"
import { DobbyKitDbError } from "../packages/db/src/errors.ts"

const SINGLE_TABLE_FACTORIES = [
  { name: "auditLog", sq: sqc.auditLog, pg: pgc.auditLog },
  { name: "outbox", sq: sqc.outbox, pg: pgc.outbox },
  { name: "aiCache", sq: sqc.aiCache, pg: pgc.aiCache },
  { name: "aiSpendCaps", sq: sqc.aiSpendCaps, pg: pgc.aiSpendCaps },
  { name: "aiSpendLedger", sq: sqc.aiSpendLedger, pg: pgc.aiSpendLedger },
  { name: "idempotencyKeys", sq: sqc.idempotencyKeys, pg: pgc.idempotencyKeys },
  { name: "flagOverrides", sq: sqc.flagOverrides, pg: pgc.flagOverrides },
  { name: "analyticsEvents", sq: sqc.analyticsEvents, pg: pgc.analyticsEvents },
  { name: "sequences", sq: sqc.sequences, pg: pgc.sequences },
] as const

const BUNDLE_FACTORIES = [
  { name: "webhookTables", sq: sqc.webhookTables, pg: pgc.webhookTables },
  { name: "entitlementTables", sq: sqc.entitlementTables, pg: pgc.entitlementTables },
  { name: "growthTables", sq: sqc.growthTables, pg: pgc.growthTables },
  { name: "privacyTables", sq: sqc.privacyTables, pg: pgc.privacyTables },
  { name: "orgTables", sq: sqc.orgTables, pg: pgc.orgTables },
  { name: "workflowTables", sq: sqc.workflowTables, pg: pgc.workflowTables },
  { name: "collabTables", sq: sqc.collabTables, pg: pgc.collabTables },
  { name: "monetisationTables", sq: sqc.monetisationTables, pg: pgc.monetisationTables },
  { name: "funnelTables", sq: sqc.funnelTables, pg: pgc.funnelTables },
  { name: "experimentTables", sq: sqc.experimentTables, pg: pgc.experimentTables },
  { name: "statusTables", sq: sqc.statusTables, pg: pgc.statusTables },
] as const

type TableSignature = {
  tableName: string
  columns: Array<{
    jsKey: string
    sqlName: string
    dataType: string
    notNull: boolean
    primary: boolean
    hasDefault: boolean
    hasDefaultFn: boolean
    hasOnUpdateFn: boolean
    encrypted: boolean
  }>
  compositePk: string[]
  indexes: Array<{
    name: string
    unique: boolean
    columns: string[]
  }>
}

function tableSignature(table: Table, dialect: "sqlite" | "pg"): TableSignature {
  const cols = getTableColumns(table) as Record<string, Column>
  const columns = Object.entries(cols).map(([jsKey, col]) => ({
    jsKey,
    sqlName: col.name,
    dataType: col.dataType,
    notNull: col.notNull,
    primary: col.primary,
    hasDefault: col.hasDefault,
    hasDefaultFn: typeof col.defaultFn === "function",
    hasOnUpdateFn: typeof col.onUpdateFn === "function",
    encrypted: isEncrypted(col),
  }))

  if (dialect === "pg") {
    const cfg = getPgConfig(table as PgTable)
    const compositePk = (cfg.primaryKeys[0]?.columns ?? []).map((c) => c.name)
    const indexes = cfg.indexes
      .map((ix) => ({
        name: ix.config.name ?? "",
        unique: Boolean(ix.config.unique),
        columns: ix.config.columns.map((c) => ("name" in c ? c.name : String(c))),
      }))
      .sort((a, b) => a.name.localeCompare(b.name))
    return { tableName: getTableName(table), columns, compositePk, indexes }
  }

  const cfg = getSqliteConfig(table as SQLiteTable)
  const compositePk = (cfg.primaryKeys[0]?.columns ?? []).map((c) => c.name)
  const indexes = cfg.indexes
    .map((ix) => ({
      name: ix.config.name,
      unique: Boolean(ix.config.unique),
      columns: ix.config.columns.map((c) => ("name" in c ? c.name : String(c))),
    }))
    .sort((a, b) => a.name.localeCompare(b.name))
  return { tableName: getTableName(table), columns, compositePk, indexes }
}

function diffTableSignatures(sq: TableSignature, pg: TableSignature, label: string): string[] {
  const diffs: string[] = []
  if (sq.tableName !== pg.tableName) {
    diffs.push(`${label}: tableName sqlite=${sq.tableName} pg=${pg.tableName}`)
  }
  const sqKeys = sq.columns.map((c) => c.jsKey)
  const pgKeys = pg.columns.map((c) => c.jsKey)
  if (JSON.stringify(sqKeys) !== JSON.stringify(pgKeys)) {
    diffs.push(`${label}: column keys sqlite=${sqKeys.join(",")} pg=${pgKeys.join(",")}`)
    return diffs
  }
  for (let i = 0; i < sq.columns.length; i++) {
    const a = sq.columns[i]
    const b = pg.columns[i]
    if (!a || !b) continue
    if (a.sqlName !== b.sqlName) {
      diffs.push(`${label}.${a.jsKey}: sqlName sqlite=${a.sqlName} pg=${b.sqlName}`)
    }
    if (a.dataType !== b.dataType) {
      diffs.push(`${label}.${a.jsKey}: dataType sqlite=${a.dataType} pg=${b.dataType}`)
    }
    if (a.notNull !== b.notNull) {
      diffs.push(`${label}.${a.jsKey}: notNull sqlite=${a.notNull} pg=${b.notNull}`)
    }
    if (a.primary !== b.primary) {
      diffs.push(`${label}.${a.jsKey}: primary sqlite=${a.primary} pg=${b.primary}`)
    }
    if (a.hasDefault !== b.hasDefault) {
      diffs.push(`${label}.${a.jsKey}: hasDefault sqlite=${a.hasDefault} pg=${b.hasDefault}`)
    }
    if (a.hasDefaultFn !== b.hasDefaultFn) {
      diffs.push(`${label}.${a.jsKey}: hasDefaultFn sqlite=${a.hasDefaultFn} pg=${b.hasDefaultFn}`)
    }
    if (a.hasOnUpdateFn !== b.hasOnUpdateFn) {
      diffs.push(
        `${label}.${a.jsKey}: hasOnUpdateFn sqlite=${a.hasOnUpdateFn} pg=${b.hasOnUpdateFn}`,
      )
    }
    if (a.encrypted !== b.encrypted) {
      diffs.push(`${label}.${a.jsKey}: encrypted sqlite=${a.encrypted} pg=${b.encrypted}`)
    }
  }
  if (JSON.stringify(sq.compositePk) !== JSON.stringify(pg.compositePk)) {
    diffs.push(
      `${label}: compositePk sqlite=${JSON.stringify(sq.compositePk)} pg=${JSON.stringify(pg.compositePk)}`,
    )
  }
  if (JSON.stringify(sq.indexes) !== JSON.stringify(pg.indexes)) {
    diffs.push(
      `${label}: indexes sqlite=${JSON.stringify(sq.indexes)} pg=${JSON.stringify(pg.indexes)}`,
    )
  }
  return diffs
}

// ---------------------------------------------------------------------------
// Property 1: Schema & export parity across SQLite and Postgres
// ---------------------------------------------------------------------------

type ParityHistory = {
  kind: "single-table" | "bundle" | "money" | "core-helpers"
  singleIdx: number
  bundleIdx: number
  customTableName: string
  customPrefix: string
  moneyField: string
  moneyCurrency: string
  idName: string
  encName: string
}

type ParityObs = {
  exportsMatch: boolean
  mismatches: string[]
  idLengthOk: boolean
}

oracleProperty({
  id: "db-columns-parity/schema and export parity",
  owns: ["packages/db/src/columns/sqlite.ts", "packages/db/src/columns/pg.ts"],
  law: {
    statement:
      "columns/sqlite.ts and columns/pg.ts export identical helper names, and every table factory, bundle factory, and column helper produces matching table names, column names, types, constraints, defaults, hooks, composite PKs, and indexes.",
    authority: "packages/db/src/columns/sqlite.ts and packages/db/src/columns/pg.ts JSDoc.",
    limits: "Inspects Drizzle table/column metadata for all 25 exported helpers.",
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom("single-table", "bundle", "money", "core-helpers"),
      singleIdx: fc.integer({ min: 0, max: SINGLE_TABLE_FACTORIES.length - 1 }),
      bundleIdx: fc.integer({ min: 0, max: BUNDLE_FACTORIES.length - 1 }),
      customTableName: fc.constantFrom("", "custom_tbl", "v2_archive"),
      customPrefix: fc.constantFrom("", "app_", "tenant_v2_"),
      moneyField: fc.constantFrom("price", "unitPrice", "taxAmount", "totalGrossAmount"),
      moneyCurrency: fc.constantFrom("", "INR", "USD", "JPY", "KWD"),
      idName: fc.constantFrom("id", "record_id", "custom_pk"),
      encName: fc.constantFrom("secret", "pan_number", "api_token"),
    }),
    states: [
      "single-table-default",
      "single-table-custom",
      "bundle-default",
      "bundle-prefixed",
      "money-default-currency",
      "money-no-currency",
      "core-helpers",
    ],
    measured: [],
    runs: 250,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "single table default name",
        enters: ["single-table-default"],
        build: (): ParityHistory => ({
          kind: "single-table",
          singleIdx: 0,
          bundleIdx: 0,
          customTableName: "",
          customPrefix: "",
          moneyField: "price",
          moneyCurrency: "",
          idName: "id",
          encName: "secret",
        }),
      },
      {
        name: "single table custom name",
        enters: ["single-table-custom"],
        build: (): ParityHistory => ({
          kind: "single-table",
          singleIdx: 1,
          bundleIdx: 0,
          customTableName: "custom_tbl",
          customPrefix: "",
          moneyField: "price",
          moneyCurrency: "",
          idName: "id",
          encName: "secret",
        }),
      },
      {
        name: "bundle default prefix",
        enters: ["bundle-default"],
        build: (): ParityHistory => ({
          kind: "bundle",
          singleIdx: 0,
          bundleIdx: 4,
          customTableName: "",
          customPrefix: "",
          moneyField: "price",
          moneyCurrency: "",
          idName: "id",
          encName: "secret",
        }),
      },
      {
        name: "bundle custom prefix",
        enters: ["bundle-prefixed"],
        build: (): ParityHistory => ({
          kind: "bundle",
          singleIdx: 0,
          bundleIdx: 7,
          customTableName: "",
          customPrefix: "app_",
          moneyField: "price",
          moneyCurrency: "",
          idName: "id",
          encName: "secret",
        }),
      },
      {
        name: "money with default currency",
        enters: ["money-default-currency"],
        build: (): ParityHistory => ({
          kind: "money",
          singleIdx: 0,
          bundleIdx: 0,
          customTableName: "",
          customPrefix: "",
          moneyField: "unitPrice",
          moneyCurrency: "INR",
          idName: "id",
          encName: "secret",
        }),
      },
      {
        name: "money without default currency",
        enters: ["money-no-currency"],
        build: (): ParityHistory => ({
          kind: "money",
          singleIdx: 0,
          bundleIdx: 0,
          customTableName: "",
          customPrefix: "",
          moneyField: "taxAmount",
          moneyCurrency: "",
          idName: "id",
          encName: "secret",
        }),
      },
      {
        name: "core column helpers",
        enters: ["core-helpers"],
        build: (): ParityHistory => ({
          kind: "core-helpers",
          singleIdx: 0,
          bundleIdx: 0,
          customTableName: "",
          customPrefix: "",
          moneyField: "price",
          moneyCurrency: "",
          idName: "record_id",
          encName: "pan_number",
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: (): ParityObs => ({
    exportsMatch: true,
    mismatches: [],
    idLengthOk: true,
  }),
  reached: (h) => {
    if (h.kind === "single-table") {
      return [h.customTableName === "" ? "single-table-default" : "single-table-custom"]
    }
    if (h.kind === "bundle") {
      return [h.customPrefix === "" ? "bundle-default" : "bundle-prefixed"]
    }
    if (h.kind === "money") {
      return [h.moneyCurrency === "" ? "money-no-currency" : "money-default-currency"]
    }
    return ["core-helpers"]
  },
  driver: (h, observe) => {
    const sqExports = Object.keys(sqc).sort()
    const pgExports = Object.keys(pgc).sort()
    const exportsMatch = JSON.stringify(sqExports) === JSON.stringify(pgExports)
    const mismatches: string[] = []
    let idLengthOk = true

    if (h.kind === "single-table") {
      const entry = SINGLE_TABLE_FACTORIES[h.singleIdx] ?? SINGLE_TABLE_FACTORIES[0]
      const sqTbl = h.customTableName === "" ? entry.sq() : entry.sq(h.customTableName)
      const pgTbl = h.customTableName === "" ? entry.pg() : entry.pg(h.customTableName)
      mismatches.push(
        ...diffTableSignatures(
          tableSignature(sqTbl, "sqlite"),
          tableSignature(pgTbl, "pg"),
          entry.name,
        ),
      )
    } else if (h.kind === "bundle") {
      const entry = BUNDLE_FACTORIES[h.bundleIdx] ?? BUNDLE_FACTORIES[0]
      const sqBundle = (h.customPrefix === "" ? entry.sq() : entry.sq(h.customPrefix)) as Record<
        string,
        Table
      >
      const pgBundle = (h.customPrefix === "" ? entry.pg() : entry.pg(h.customPrefix)) as Record<
        string,
        Table
      >
      const sqKeys = Object.keys(sqBundle).sort()
      const pgKeys = Object.keys(pgBundle).sort()
      if (JSON.stringify(sqKeys) !== JSON.stringify(pgKeys)) {
        mismatches.push(
          `${entry.name}: bundle keys sqlite=${sqKeys.join(",")} pg=${pgKeys.join(",")}`,
        )
      } else {
        for (const key of sqKeys) {
          const sqTbl = sqBundle[key]
          const pgTbl = pgBundle[key]
          if (!sqTbl || !pgTbl) continue
          mismatches.push(
            ...diffTableSignatures(
              tableSignature(sqTbl, "sqlite"),
              tableSignature(pgTbl, "pg"),
              `${entry.name}.${key}`,
            ),
          )
        }
      }
    } else if (h.kind === "money") {
      const opts = h.moneyCurrency === "" ? undefined : { currency: h.moneyCurrency }
      const sqTbl = sqliteTable("money_test", {
        ...sqc.money(h.moneyField, opts),
      })
      const pgTbl = pgTable("money_test", {
        ...pgc.money(h.moneyField, opts),
      })
      mismatches.push(
        ...diffTableSignatures(
          tableSignature(sqTbl, "sqlite"),
          tableSignature(pgTbl, "pg"),
          `money(${h.moneyField})`,
        ),
      )
      const sqCols = getTableColumns(sqTbl) as Record<string, Column>
      const pgCols = getTableColumns(pgTbl) as Record<string, Column>
      const curKey = `${h.moneyField}Currency`
      const sqDef = sqCols[curKey]?.default
      const pgDef = pgCols[curKey]?.default
      if (sqDef !== pgDef) {
        mismatches.push(
          `money(${h.moneyField}): currency default sqlite=${String(sqDef)} pg=${String(pgDef)}`,
        )
      }
    } else {
      const sqTbl = sqliteTable("core_test", {
        id: sqc.id(h.idName),
        secret: sqc.encrypted(h.encName),
        ...sqc.timestamps(),
        ...sqc.softDelete(),
      })
      const pgTbl = pgTable("core_test", {
        id: pgc.id(h.idName),
        secret: pgc.encrypted(h.encName),
        ...pgc.timestamps(),
        ...pgc.softDelete(),
      })
      mismatches.push(
        ...diffTableSignatures(
          tableSignature(sqTbl, "sqlite"),
          tableSignature(pgTbl, "pg"),
          "core-helpers",
        ),
      )
      const sqId = (getTableColumns(sqTbl) as Record<string, Column>).id?.defaultFn?.()
      const pgId = (getTableColumns(pgTbl) as Record<string, Column>).id?.defaultFn?.()
      idLengthOk =
        typeof sqId === "string" &&
        sqId.length === 26 &&
        typeof pgId === "string" &&
        pgId.length === 26 &&
        sqId !== pgId
    }

    observe("parity", { exportsMatch, mismatches, idLengthOk })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "parity")?.value as ParityObs | undefined
    if (!actual)
      return violation("parity", "missing parity observation", "schema and export parity")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation("parity", "SQLite/PG schema parity mismatch", "schema and export parity", {
        actual,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "detects missing PG column or constraint drift",
      law: "schema and export parity",
      history: { constructed: "bundle custom prefix" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "parity"
            ? {
                ...o,
                value: {
                  ...(o.value as ParityObs),
                  mismatches: [
                    "monetisationTables.offerings.version: notNull sqlite=true pg=false",
                  ],
                },
              }
            : o,
        ),
    },
  ],
})

// ---------------------------------------------------------------------------
// Property 2: Codec / driver round-trip across edge values on SQLite & PG
// ---------------------------------------------------------------------------

const TEST_CIPHER = createCipher({ keys: { k1: generateKey() }, current: "k1" })

const SQ_CODEC_TBL = sqliteTable("codec_test", {
  id: sqc.id(),
  secret: sqc.encrypted("secret"),
  ...sqc.money("price", { currency: "INR" }),
  ...sqc.timestamps(),
  ...sqc.softDelete(),
})

const PG_CODEC_TBL = pgTable("codec_test", {
  id: pgc.id(),
  secret: pgc.encrypted("secret"),
  ...pgc.money("price", { currency: "INR" }),
  ...pgc.timestamps(),
  ...pgc.softDelete(),
})

const SQ_ORG_TBL = sqc.orgTables().organizations
const PG_ORG_TBL = pgc.orgTables().organizations
const SQ_OUTBOX_TBL = sqc.outbox()
const PG_OUTBOX_TBL = pgc.outbox()

const TEXT_SAMPLES = {
  empty: "",
  ascii: "hello-world_123",
  unicode: "नमस्ते 世界 🚀 café\u0301",
  "quotes-escapes": `line1\n"quoted"\\slash\t'single'`,
  multiline: "a\nb\rc\r\nd",
} as const

type TextKind = keyof typeof TEXT_SAMPLES

type CodecRawHistory = {
  epochMs: number
  flag: boolean
  amount: number
  textKind: TextKind
  textSuffix: number
  nestedDepth: number
  nullablePresent: boolean
  listLen: number
}

type CodecResolved = CodecRawHistory & {
  textVal: string
  jsonPayload: Record<string, unknown>
}

type CodecObs = {
  sqDateOk: boolean
  pgDateOk: boolean
  sqBoolOk: boolean
  pgBoolOk: boolean
  sqAmountOk: boolean
  pgAmountOk: boolean
  sqJsonOk: boolean
  pgJsonOk: boolean
  sqEncOk: boolean
  pgEncOk: boolean
  sqTextOk: boolean
  pgTextOk: boolean
}

function buildNestedJson(
  textVal: string,
  amount: number,
  flag: boolean,
  depth: number,
  nullablePresent: boolean,
  listLen: number,
): Record<string, unknown> {
  let leaf: Record<string, unknown> = {
    text: textVal,
    amount,
    flag,
    nullable: nullablePresent ? textVal : null,
    items: Array.from({ length: listLen }, (_, i) => ({ idx: i, tag: `${textVal}#${i}` })),
  }
  for (let d = 0; d < depth; d++) {
    leaf = { level: d + 1, child: leaf }
  }
  return leaf
}

oracleProperty({
  id: "db-columns-parity/codec driver round-trip",
  owns: [
    "packages/db/src/columns/sqlite.ts#timestamps",
    "packages/db/src/columns/pg.ts#timestamps",
    "packages/db/src/columns/sqlite.ts#softDelete",
    "packages/db/src/columns/pg.ts#softDelete",
    "packages/db/src/columns/sqlite.ts#money",
    "packages/db/src/columns/pg.ts#money",
    "packages/db/src/columns/sqlite.ts#encrypted",
    "packages/db/src/columns/pg.ts#encrypted",
  ],
  law: {
    statement:
      "Timestamps, booleans, JSON payloads, safe-integer amounts/bigints, text, and encrypted ciphertexts round-trip through mapToDriverValue -> mapFromDriverValue without loss on both SQLite and Postgres.",
    authority:
      "packages/db/src/columns/sqlite.ts and packages/db/src/columns/pg.ts column definitions.",
    limits: "Safe integers within [-9e12, 9e12], dates within [-8.64e10, 4.1e12] ms.",
  },
  histories: {
    arbitrary: fc.record({
      epochMs: fc.integer({ min: -86_400_000_000, max: 4_102_444_800_000 }),
      flag: fc.boolean(),
      amount: fc.integer({ min: -9_007_199_254_740, max: 9_007_199_254_740 }),
      textKind: fc.constantFrom<TextKind>(
        "empty",
        "ascii",
        "unicode",
        "quotes-escapes",
        "multiline",
      ),
      textSuffix: fc.integer({ min: 0, max: 999 }),
      nestedDepth: fc.integer({ min: 0, max: 3 }),
      nullablePresent: fc.boolean(),
      listLen: fc.integer({ min: 0, max: 4 }),
    }),
    states: [
      "epoch-negative",
      "epoch-nonnegative",
      "bool-true",
      "bool-false",
      "text-empty",
      "text-unicode",
      "amount-negative",
      "amount-large",
      "nullable-null",
      "nullable-present",
    ],
    measured: [],
    runs: 200,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "pre-1970 negative amount empty text null",
        enters: ["epoch-negative", "bool-false", "text-empty", "amount-negative", "nullable-null"],
        build: (): CodecRawHistory => ({
          epochMs: -123456789,
          flag: false,
          amount: -99999999999,
          textKind: "empty",
          textSuffix: 0,
          nestedDepth: 2,
          nullablePresent: false,
          listLen: 0,
        }),
      },
      {
        name: "future date large amount unicode present",
        enters: [
          "epoch-nonnegative",
          "bool-true",
          "text-unicode",
          "amount-large",
          "nullable-present",
        ],
        build: (): CodecRawHistory => ({
          epochMs: 4_102_444_799_999,
          flag: true,
          amount: 5_000_000_000_000,
          textKind: "unicode",
          textSuffix: 42,
          nestedDepth: 3,
          nullablePresent: true,
          listLen: 3,
        }),
      },
    ],
  },
  resolve: (h): CodecResolved => {
    const base = TEXT_SAMPLES[h.textKind]
    const textVal = h.textKind === "empty" ? "" : `${base}:${h.textSuffix}`
    const jsonPayload = buildNestedJson(
      textVal,
      h.amount,
      h.flag,
      h.nestedDepth,
      h.nullablePresent,
      h.listLen,
    )
    return { ...h, textVal, jsonPayload }
  },
  model: (): CodecObs => ({
    sqDateOk: true,
    pgDateOk: true,
    sqBoolOk: true,
    pgBoolOk: true,
    sqAmountOk: true,
    pgAmountOk: true,
    sqJsonOk: true,
    pgJsonOk: true,
    sqEncOk: true,
    pgEncOk: true,
    sqTextOk: true,
    pgTextOk: true,
  }),
  reached: (h) => [
    h.epochMs < 0 ? "epoch-negative" : "epoch-nonnegative",
    h.flag ? "bool-true" : "bool-false",
    ...(h.textKind === "empty" ? ["text-empty"] : []),
    ...(h.textKind === "unicode" ? ["text-unicode"] : []),
    ...(h.amount < 0 ? ["amount-negative"] : []),
    ...(Math.abs(h.amount) > 2_147_483_647 ? ["amount-large"] : []),
    h.nullablePresent ? "nullable-present" : "nullable-null",
  ],
  driver: async (h, observe) => {
    const date = new Date(h.epochMs)

    // Timestamps
    const sqDateDriver = SQ_CODEC_TBL.createdAt.mapToDriverValue(date)
    const sqDateBack = SQ_CODEC_TBL.createdAt.mapFromDriverValue(sqDateDriver)
    const sqDateOk = sqDateBack instanceof Date && sqDateBack.getTime() === date.getTime()

    const pgDateDriver = PG_CODEC_TBL.createdAt.mapToDriverValue(date)
    const pgDateBack = PG_CODEC_TBL.createdAt.mapFromDriverValue(pgDateDriver)
    const pgDateOk = pgDateBack instanceof Date && pgDateBack.getTime() === date.getTime()

    // Booleans
    const sqBoolDriver = SQ_ORG_TBL.personal.mapToDriverValue(h.flag)
    const sqBoolBack = SQ_ORG_TBL.personal.mapFromDriverValue(sqBoolDriver)
    const sqBoolOk = sqBoolBack === h.flag && (sqBoolDriver === 0 || sqBoolDriver === 1)

    const pgBoolDriver = PG_ORG_TBL.personal.mapToDriverValue(h.flag)
    const pgBoolBack = PG_ORG_TBL.personal.mapFromDriverValue(pgBoolDriver)
    const pgBoolOk = pgBoolBack === h.flag

    // Bigint / Money amounts (PG drivers return bigint wire values as strings)
    const sqAmtDriver = SQ_CODEC_TBL.price.mapToDriverValue(h.amount)
    const sqAmtBack = SQ_CODEC_TBL.price.mapFromDriverValue(sqAmtDriver)
    const sqAmountOk = sqAmtBack === h.amount

    const pgAmtDriver = PG_CODEC_TBL.price.mapToDriverValue(h.amount)
    const pgAmtBack = PG_CODEC_TBL.price.mapFromDriverValue(String(pgAmtDriver))
    const pgAmountOk = pgAmtBack === h.amount

    // JSON
    const sqJsonDriver = SQ_OUTBOX_TBL.payload.mapToDriverValue(h.jsonPayload)
    const sqJsonBack = SQ_OUTBOX_TBL.payload.mapFromDriverValue(sqJsonDriver)
    const sqJsonOk = JSON.stringify(sqJsonBack) === JSON.stringify(h.jsonPayload)

    const pgJsonDriver = PG_OUTBOX_TBL.payload.mapToDriverValue(h.jsonPayload)
    const pgJsonParsed = typeof pgJsonDriver === "string" ? JSON.parse(pgJsonDriver) : pgJsonDriver
    const pgJsonBack = PG_OUTBOX_TBL.payload.mapFromDriverValue(pgJsonParsed)
    const pgJsonOk = JSON.stringify(pgJsonBack) === JSON.stringify(h.jsonPayload)

    // Encrypted ciphertext round-trip
    const ct = await TEST_CIPHER.encrypt(h.textVal)
    const sqEncDriver = SQ_CODEC_TBL.secret.mapToDriverValue(ct)
    const sqEncBack = SQ_CODEC_TBL.secret.mapFromDriverValue(sqEncDriver)
    const sqEncOk = sqEncBack === ct && (await TEST_CIPHER.decrypt(sqEncBack)) === h.textVal

    const pgEncDriver = PG_CODEC_TBL.secret.mapToDriverValue(ct)
    const pgEncBack = PG_CODEC_TBL.secret.mapFromDriverValue(pgEncDriver)
    const pgEncOk = pgEncBack === ct && (await TEST_CIPHER.decrypt(pgEncBack)) === h.textVal

    // Text
    const sqTextDriver = SQ_CODEC_TBL.priceCurrency.mapToDriverValue(h.textVal)
    const sqTextBack = SQ_CODEC_TBL.priceCurrency.mapFromDriverValue(sqTextDriver)
    const sqTextOk = sqTextBack === h.textVal

    const pgTextDriver = PG_CODEC_TBL.priceCurrency.mapToDriverValue(h.textVal)
    const pgTextBack = PG_CODEC_TBL.priceCurrency.mapFromDriverValue(pgTextDriver)
    const pgTextOk = pgTextBack === h.textVal

    observe("codec", {
      sqDateOk,
      pgDateOk,
      sqBoolOk,
      pgBoolOk,
      sqAmountOk,
      pgAmountOk,
      sqJsonOk,
      pgJsonOk,
      sqEncOk,
      pgEncOk,
      sqTextOk,
      pgTextOk,
    })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "codec")?.value as CodecObs | undefined
    if (!actual) return violation("codec", "missing codec observation", "codec driver round-trip")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation("codec", "codec round-trip mismatch", "codec driver round-trip", {
        actual,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "drops PG bigint precision",
      law: "codec driver round-trip",
      history: { constructed: "future date large amount unicode present" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "codec"
            ? { ...o, value: { ...(o.value as CodecObs), pgAmountOk: false } }
            : o,
        ),
    },
  ],
})

// ---------------------------------------------------------------------------
// Property 3: encrypted() invalid-input handling on SQLite & PG
// ---------------------------------------------------------------------------

type EncKind =
  | "valid-empty"
  | "valid-unicode"
  | "valid-ascii"
  | "bad-empty"
  | "bad-plaintext"
  | "bad-wrong-version"
  | "bad-too-few-parts"
  | "bad-too-many-parts"

type EncHistory = {
  kind: EncKind
  payload: string
}

type EncObs = {
  sqliteCode: string | null
  pgCode: string | null
  codesMatch: boolean
}

oracleProperty({
  id: "db-columns-parity/encrypted invalid input rejection",
  owns: ["packages/db/src/columns/sqlite.ts#encrypted", "packages/db/src/columns/pg.ts#encrypted"],
  law: {
    statement:
      "encrypted() accepts valid enc:v1 ciphertexts and rejects plaintext or malformed strings with PLAINTEXT_WRITE identically on SQLite and Postgres.",
    authority:
      "packages/db/src/columns/sqlite.ts, packages/db/src/columns/pg.ts, and packages/db/src/cipher.ts#assertCiphertext.",
    limits: "Exercises mapToDriverValue directly on encrypted() columns.",
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom<EncKind>(
        "valid-empty",
        "valid-unicode",
        "valid-ascii",
        "bad-empty",
        "bad-plaintext",
        "bad-wrong-version",
        "bad-too-few-parts",
        "bad-too-many-parts",
      ),
      payload: fc.constantFrom("", "secret", "PAN ABCDE1234F", "नमस्ते 🔐", "a:b:c", "token_99"),
    }),
    states: [
      "valid-empty",
      "valid-unicode",
      "valid-ascii",
      "bad-empty",
      "bad-plaintext",
      "bad-wrong-version",
      "bad-too-few-parts",
      "bad-too-many-parts",
    ],
    measured: [],
    runs: 200,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "valid empty ciphertext",
        enters: ["valid-empty"],
        build: (): EncHistory => ({ kind: "valid-empty", payload: "" }),
      },
      {
        name: "valid unicode ciphertext",
        enters: ["valid-unicode"],
        build: (): EncHistory => ({ kind: "valid-unicode", payload: "नमस्ते 🔐" }),
      },
      {
        name: "valid ascii ciphertext",
        enters: ["valid-ascii"],
        build: (): EncHistory => ({ kind: "valid-ascii", payload: "PAN ABCDE1234F" }),
      },
      {
        name: "empty plaintext rejected",
        enters: ["bad-empty"],
        build: (): EncHistory => ({ kind: "bad-empty", payload: "" }),
      },
      {
        name: "raw plaintext rejected",
        enters: ["bad-plaintext"],
        build: (): EncHistory => ({ kind: "bad-plaintext", payload: "PAN ABCDE1234F" }),
      },
      {
        name: "wrong version prefix rejected",
        enters: ["bad-wrong-version"],
        build: (): EncHistory => ({ kind: "bad-wrong-version", payload: "secret" }),
      },
      {
        name: "truncated enc:v1 rejected",
        enters: ["bad-too-few-parts"],
        build: (): EncHistory => ({ kind: "bad-too-few-parts", payload: "secret" }),
      },
      {
        name: "extra colon segments rejected",
        enters: ["bad-too-many-parts"],
        build: (): EncHistory => ({ kind: "bad-too-many-parts", payload: "secret" }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h): EncObs => {
    const isValid = h.kind.startsWith("valid-")
    const code = isValid ? null : "PLAINTEXT_WRITE"
    return { sqliteCode: code, pgCode: code, codesMatch: true }
  },
  reached: (h) => [h.kind],
  driver: async (h, observe) => {
    let candidate: string
    switch (h.kind) {
      case "valid-empty":
        candidate = await TEST_CIPHER.encrypt("")
        break
      case "valid-unicode":
        candidate = await TEST_CIPHER.encrypt(`नमस्ते 🔐 ${h.payload}`)
        break
      case "valid-ascii":
        candidate = await TEST_CIPHER.encrypt(h.payload)
        break
      case "bad-empty":
        candidate = ""
        break
      case "bad-plaintext":
        candidate = h.payload
        break
      case "bad-wrong-version":
        candidate = `enc:v2:k1:AAAA:${h.payload}`
        break
      case "bad-too-few-parts":
        candidate = `enc:v1:k1:${h.payload}`
        break
      case "bad-too-many-parts":
        candidate = `enc:v1:k1:iv:ct:extra:${h.payload}`
        break
    }

    const capture = (fn: () => unknown): string | null => {
      try {
        fn()
        return null
      } catch (err) {
        return err instanceof DobbyKitDbError ? err.code : String(err)
      }
    }

    const sqliteCode = capture(() => SQ_CODEC_TBL.secret.mapToDriverValue(candidate))
    const pgCode = capture(() => PG_CODEC_TBL.secret.mapToDriverValue(candidate))
    observe("enc", { sqliteCode, pgCode, codesMatch: sqliteCode === pgCode })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "enc")?.value as EncObs | undefined
    if (!actual) {
      return violation("enc", "missing enc observation", "encrypted invalid input rejection")
    }
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation(
        "enc",
        "encrypted() validation mismatch",
        "encrypted invalid input rejection",
        { actual, expected },
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "SQLite silently allows plaintext",
      law: "encrypted invalid input rejection",
      history: { constructed: "raw plaintext rejected" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "enc"
            ? { ...o, value: { ...(o.value as EncObs), sqliteCode: null, codesMatch: false } }
            : o,
        ),
    },
  ],
})
