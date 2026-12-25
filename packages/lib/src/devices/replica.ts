/**
 * Keeps an app's own tables the same on every device of a group, without the app
 * recording its writes: each scan compares rows with what was last synced and
 * sends the fields that differ. Conflicts follow `@dobbykit/lib/sync`.
 *
 * The app describes its tables and gives a `RowStore`; rules about what the data
 * means stay there.
 *
 * - Rows two devices made separately for the same thing (both seeded a "Food"
 *   category) are joined with `store.match`: each device keeps its own id and
 *   remembers the other's.
 * - A row that points at one that has not arrived yet waits for it.
 */

import {
  apply,
  type Conflict,
  compareHlc,
  conflictOf,
  type GuardedEdit,
  type Hlc,
  type Row,
  tick,
  type Value,
} from "../sync/index.js"
import type { SyncDb } from "./db.js"
import { packRow, unpackRow } from "./rows.js"

export type Fields = Record<string, Value>

export type ReplicaTable = {
  name: string
  fields: readonly string[]
  /** Fields a person settles when two devices disagree. Not for tables that use `match`. */
  guarded?: readonly string[]
  /** Fields that hold another row's id, and its table. */
  refs?: Readonly<Record<string, string>>
}

export type ScannedRow = {
  table: string
  id: string
  fields: Fields
  /** When the row last changed (ms); 0 for untouched defaults, which lose to anybody's edit. */
  at: number
  /** A person's pick on a conflict made on this device since the last scan. */
  resolved?: { field: string; values: Value[] }[]
}

export type RowStore = {
  /** Rows changed since `cursor` (null: all) and rows deleted. Returning unchanged rows is harmless. */
  scan(cursor: string | null): Promise<{
    rows: ScannedRow[]
    deleted: { table: string; id: string; at: number }[]
    cursor: string
  }>
  /** This device's own row for the same thing, for tables that must not hold it twice. */
  match?(table: string, fields: Fields): Promise<string | null>
  /** Clean a row from another device, or null to refuse it. */
  check(table: string, fields: Fields): Fields | null
  /**
   * Write `fields` (only what changed; all of them when `isNew`). `was` is what this device last knew:
   * return false, writing nothing, when the row no longer holds that, and the change is tried again
   * after the next scan.
   */
  put(
    table: string,
    id: string,
    fields: Fields,
    was: Fields | null,
    isNew: boolean,
  ): Promise<boolean>
  remove(table: string, id: string): Promise<void>
  /** A guarded field's open conflict, or null once it is settled. */
  conflict?(
    table: string,
    id: string,
    field: string,
    conflict: Conflict | null,
    edits: GuardedEdit[],
  ): Promise<void>
}

/** One row's changes. Applying it twice, or in any order with others, ends the same. */
export type RowOp = {
  t: string
  id: string
  f?: Record<string, [Value, Hlc]>
  g?: Record<string, GuardedEdit[]>
  d?: Hlc
  /** Other ids this row goes by. */
  a?: string[]
}

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS dk_rows (tbl TEXT NOT NULL, id TEXT NOT NULL, row TEXT NOT NULL, PRIMARY KEY (tbl, id))",
  "CREATE TABLE IF NOT EXISTS dk_alias (tbl TEXT NOT NULL, id TEXT NOT NULL, local TEXT NOT NULL, PRIMARY KEY (tbl, id))",
  "CREATE TABLE IF NOT EXISTS dk_ops (key TEXT PRIMARY KEY, op TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS dk_replica (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
]
/** Characters of ops in one message. */
const BATCH = 120_000

export function createReplica(options: {
  db: SyncDb
  tables: readonly ReplicaTable[]
  store: RowStore
  /** This device's id, for clocks. */
  node: () => string
}) {
  const { db, store } = options
  const specs = new Map(options.tables.map((t) => [t.name, t]))
  const order = new Map(options.tables.map((t, i) => [t.name, i]))
  for (const s of SCHEMA) db.exec(s)

  const get = (key: string): string | null =>
    db.exec("SELECT value FROM dk_replica WHERE key = ?", key)[0]?.value ?? null
  const set = (key: string, value: string) =>
    db.exec(
      "INSERT INTO dk_replica VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
      key,
      value,
    )
  const load = (table: string, id: string): Row | null => {
    const [r] = db.exec("SELECT row FROM dk_rows WHERE tbl = ? AND id = ?", table, id)
    return r ? unpackRow(id, r.row) : null
  }
  const save = (table: string, row: Row) =>
    db.exec(
      "INSERT INTO dk_rows VALUES (?, ?, ?) ON CONFLICT (tbl, id) DO UPDATE SET row = excluded.row",
      table,
      row.id,
      packRow(row),
    )
  const localId = (table: string, id: string): string =>
    db.exec("SELECT local FROM dk_alias WHERE tbl = ? AND id = ?", table, id)[0]?.local ?? id
  const others = (table: string, id: string): string[] =>
    db
      .exec("SELECT id FROM dk_alias WHERE tbl = ? AND local = ? ORDER BY id", table, id)
      .map((r) => r.id)

  /**
   * When an edit happened, but always after what it was made on top of. The edit's own time, not
   * the scan's: a device that scans late must not beat edits made since.
   */
  const stampOn = (seen: Hlc | null, at: number): Hlc => tick(seen, at, options.node())
  const latest = (r: Row): Hlc | null =>
    [...Object.values(r.stamps), ...(r.deleted ? [r.deleted] : [])].reduce<Hlc | null>(
      (max, h) => (!max || compareHlc(h, max) > 0 ? h : max),
      null,
    )

  const blank = (id: string): Row => ({ id, fields: {}, stamps: {}, deleted: null })
  /** An edit after the delete brings the row back. */
  const alive = (r: Row) =>
    !r.deleted || Object.values(r.stamps).some((s) => compareHlc(s, r.deleted as Hlc) > 0)

  function batches(ops: RowOp[]): RowOp[][] {
    const out: RowOp[][] = []
    let size = BATCH
    // Parents before the rows that point at them, so the other side rarely has to wait.
    ops.sort((a, b) => (order.get(a.t) ?? 0) - (order.get(b.t) ?? 0))
    for (const op of ops) {
      const n = JSON.stringify(op).length
      if (size + n > BATCH) {
        out.push([])
        size = 0
      }
      out[out.length - 1]?.push(op)
      size += n
    }
    return out
  }

  /** What changed on this device since the last scan, ready to send. */
  async function collect(): Promise<RowOp[][]> {
    const found = await store.scan(get("cursor"))
    const ops: RowOp[] = []
    const clashes: { table: string; row: Row; field: string }[] = []
    db.transaction(() => {
      for (const r of found.rows) {
        const spec = specs.get(r.table)
        if (!spec) continue
        const had = load(r.table, r.id)
        const back = had !== null && !alive(had)
        let row = had ?? blank(r.id)
        const op: RowOp = { t: r.table, id: r.id }
        const open: string[] = []
        for (const field of spec.fields) {
          const value = r.fields[field] ?? null
          const guarded = spec.guarded?.includes(field)
          const settled = r.resolved?.find((x) => x.field === field)
          const settles = settled && conflictOf(row, field) !== null
          if (had && !back && (row.fields[field] ?? null) === value && !settles) continue
          const hlc = stampOn(back && had ? latest(had) : (row.stamps[field] ?? null), r.at)
          const edit: GuardedEdit = { value, base: row.fields[field] ?? null, hlc }
          if (settles) edit.resolve = settled.values
          row = apply(
            row,
            { kind: "set", rowId: r.id, field, ...edit },
            { guarded: spec.guarded },
          ).row
          if (guarded) {
            op.g ??= {}
            op.g[field] = [edit]
            if (conflictOf(had ?? row, field)) open.push(field)
          } else {
            op.f ??= {}
            op.f[field] = [value, hlc]
          }
        }
        if (!op.f && !op.g) continue
        save(r.table, row)
        ops.push(op)
        for (const field of open) clashes.push({ table: r.table, row, field })
      }
      for (const d of found.deleted) {
        const row = load(d.table, d.id)
        if (!row || !alive(row)) continue
        // The store may report a delete it already told us about, for a row that has since come back.
        if (found.rows.some((r) => r.table === d.table && r.id === d.id)) continue
        const hlc = stampOn(latest(row), d.at)
        save(d.table, { ...row, deleted: hlc })
        ops.push({ t: d.table, id: d.id, d: hlc })
      }
      set("cursor", found.cursor)
    })
    for (const { table, row, field } of clashes)
      await store.conflict?.(table, row.id, field, conflictOf(row, field), row.edits?.[field] ?? [])
    return batches(ops)
  }

  /** True when done, false when it has to wait for another row or for the next scan. */
  async function applyOp(op: RowOp): Promise<boolean> {
    const spec = specs.get(op.t)
    if (!spec) return true // a table this version of the app does not have
    let id = localId(op.t, op.id)
    let row = load(op.t, id)

    // Point at this device's rows.
    const refs = (field: string, value: Value): Value | undefined => {
      const target = spec.refs?.[field]
      if (!target || typeof value !== "string") return value
      const to = localId(target, value)
      return to === id && target === op.t ? to : load(target, to) ? to : undefined
    }
    const f: Record<string, [Value, Hlc]> = {}
    for (const [field, [value, hlc]] of Object.entries(op.f ?? {})) {
      if (!spec.fields.includes(field) || spec.guarded?.includes(field)) continue
      const v = refs(field, value)
      if (v === undefined) return false
      f[field] = [v, hlc]
    }
    const g: Record<string, GuardedEdit[]> = {}
    for (const [field, edits] of Object.entries(op.g ?? {})) {
      if (!spec.guarded?.includes(field)) continue
      g[field] = []
      for (const e of edits) {
        const value = refs(field, e.value)
        const base = refs(field, e.base)
        const resolve = e.resolve?.map((x) => refs(field, x))
        if (value === undefined || base === undefined || resolve?.includes(undefined)) return false
        g[field].push({ value, base, hlc: e.hlc, ...(resolve && { resolve: resolve as Value[] }) })
      }
    }

    if (!row && store.match) {
      const fields = Object.fromEntries(Object.entries(f).map(([k, [v]]) => [k, v]))
      const mine = await store.match(op.t, fields)
      if (mine && mine !== id) {
        // Not scanned yet: the next scan records it, then this can be merged into it.
        if (!load(op.t, mine)) return false
        db.exec("INSERT INTO dk_alias VALUES (?, ?, ?) ON CONFLICT DO NOTHING", op.t, op.id, mine)
        id = mine
        row = load(op.t, mine)
      }
    }
    const alias = (op.a ?? []).filter((x) => x !== id && localId(op.t, x) === x && !load(op.t, x))

    const before = row
    let next = row ?? blank(id)
    for (const [field, [value, hlc]] of Object.entries(f)) {
      next = apply(next, { kind: "set", rowId: id, field, value, base: null, hlc }).row
    }
    for (const [field, edits] of Object.entries(g))
      for (const e of edits) {
        next = apply(next, { kind: "set", rowId: id, field, ...e }, { guarded: spec.guarded }).row
      }
    if (op.d) {
      next = apply(next, { kind: "delete", rowId: id, hlc: op.d }).row
    }

    // An edit can overtake the row's first message. It is kept, but the app gets the row only once it is
    // whole, so until then the app does not have it.
    const isWhole = (r: Row) => spec.fields.every((x) => x in r.fields)
    const whole = isWhole(next)
    const wasAlive = before !== null && alive(before) && isWhole(before)
    if (alive(next) && whole) {
      const clean = store.check(op.t, next.fields)
      if (!clean) return true
      next = { ...next, fields: clean }
      const was = wasAlive ? (before as Row).fields : null
      const changed = Object.fromEntries(
        spec.fields.filter((x) => !was || clean[x] !== was[x]).map((x) => [x, clean[x] as Value]),
      )
      if (Object.keys(changed).length && !(await store.put(op.t, id, changed, was, !wasAlive)))
        return false
    } else if (!alive(next) && wasAlive) await store.remove(op.t, id)

    db.transaction(() => {
      save(op.t, next)
      for (const a of alias)
        db.exec("INSERT INTO dk_alias VALUES (?, ?, ?) ON CONFLICT DO NOTHING", op.t, a, id)
    })
    if (alive(next) && whole)
      for (const field of Object.keys(g))
        await store.conflict?.(op.t, id, field, conflictOf(next, field), next.edits?.[field] ?? [])
    return true
  }

  /** Apply another device's rows. What cannot be applied yet is kept and tried again. */
  async function merge(ops: RowOp[]): Promise<void> {
    for (const op of ops)
      if (!(await applyOp(op)))
        db.exec(
          "INSERT INTO dk_ops VALUES (?, ?) ON CONFLICT DO NOTHING",
          keyOf(op),
          JSON.stringify(op),
        )
    await retry()
  }

  async function retry(): Promise<void> {
    for (let again = true; again; ) {
      again = false
      for (const { key, op } of db.exec("SELECT key, op FROM dk_ops ORDER BY rowid"))
        if (await applyOp(JSON.parse(op))) {
          db.exec("DELETE FROM dk_ops WHERE key = ?", key)
          again = true
        }
    }
  }

  return {
    collect,
    merge,
    retry,
    /** Every row with its history, for a device that starts from nothing. */
    snapshot(): RowOp[][] {
      const ops: RowOp[] = []
      for (const { tbl, id, row } of db.exec("SELECT tbl, id, row FROM dk_rows")) {
        const spec = specs.get(tbl)
        if (!spec) continue
        const r = unpackRow(id, row)
        const op: RowOp = { t: tbl, id }
        for (const [field, value] of Object.entries(r.fields)) {
          if (spec.guarded?.includes(field)) continue
          op.f ??= {}
          op.f[field] = [value, r.stamps[field] as Hlc]
        }
        if (r.edits) op.g = r.edits
        if (r.deleted) op.d = r.deleted
        const a = others(tbl, id)
        if (a.length) op.a = a
        ops.push(op)
      }
      // Ops still waiting here may be the only copy the new device can get.
      for (const { op } of db.exec("SELECT op FROM dk_ops ORDER BY rowid")) ops.push(JSON.parse(op))
      return batches(ops)
    },
    waiting: (): number => db.exec("SELECT COUNT(*) AS n FROM dk_ops")[0].n,
    reset() {
      db.transaction(() => {
        for (const t of ["dk_rows", "dk_alias", "dk_ops", "dk_replica"]) db.exec(`DELETE FROM ${t}`)
      })
    },
  }
}

export type Replica = ReturnType<typeof createReplica>

/** Same op, same key: a repeated message does not queue it twice. */
const keyOf = (op: RowOp) => JSON.stringify(op)
