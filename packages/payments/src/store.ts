/**
 * Where the webhook inbox, payment records and ledger live. `memoryStore()` for
 * tests; `sqlStore(client, { dialect })` for SQLite, Cloudflare D1 or Postgres
 * (including a kit-db database), with tables from `paymentsSchema(dialect)`.
 *
 * The SQL client is structural, one function, so any driver fits:
 *
 * ```ts
 * sqlStore({ query: (s, p) => sqlite.query(s).all(...p) }, { dialect: "sqlite" })      // bun:sqlite
 * sqlStore({ query: async (s, p) => (await env.DB.prepare(s).bind(...p).all()).results }, { dialect: "sqlite" }) // D1
 * sqlStore({ query: (s, p) => sql.unsafe(s, p) }, { dialect: "pg" })                    // postgres-js
 * ```
 *
 * Amounts are integer columns; dates are epoch milliseconds, so both dialects
 * read the same. Every multi-row write is one statement, so it is atomic
 * without a transaction (D1 has none).
 */

import { PaymentsError } from "./errors.js"
import type { Event, PaymentStatus } from "./types.js"

export type Actor = { type: "user" | "agent" | "system"; id: string }

export type StoredEvent = Event & {
  status: "pending" | "processed" | "failed"
  attempts: number
  error?: string
  receivedAt: Date
  actor?: Actor
}

/** Which existing statuses a write may replace: all of `lower`, and `same` unless a newer event was applied. */
export type StatusGuard = { lower: PaymentStatus[]; same: PaymentStatus[] }

function canOverwrite(
  status: PaymentStatus,
  lastEventAt: Date | undefined,
  at: Date | undefined,
  when: StatusGuard,
): boolean {
  if (when.lower.includes(status)) return true
  return (
    when.same.includes(status) && (!lastEventAt || lastEventAt.getTime() <= (at?.getTime() ?? 0))
  )
}

export type PaymentRecord = {
  gateway: string
  gatewayId: string
  status: PaymentStatus
  amount: number
  currency: string
  amountRefunded: number
  fee?: number
  customerId?: string
  /** Your user the payment belongs to: agent tools scope on it. */
  userId?: string
  reference?: string
  orderId?: string
  /** occurredAt of the newest event applied, so an older one never wins. */
  lastEventAt?: Date
  createdAt: Date
  updatedAt: Date
}

/** One leg of a ledger transaction. Debits are positive, credits negative. */
export type LedgerEntry = {
  txId: string
  seq: number
  account: string
  amount: number
  currency: string
  kind: string
  gateway?: string
  /** The payment (gatewayId) the entry is about. */
  ref?: string
  at: Date
}

export type PaymentQuery = {
  gateway?: string
  userId?: string
  status?: PaymentStatus
  /** Payments linked to one order, subscription or store purchase (`PaymentRecord.orderId`). */
  orderId?: string
  limit: number
  offset?: number
}

export type PaymentsStore = {
  /** Insert unless (gateway, id) exists. Returns false for a duplicate. */
  addEvent(event: Event, extra?: { actor?: Actor }): Promise<boolean>
  getEvent(gateway: string, id: string): Promise<StoredEvent | undefined>
  /**
   * Events still to apply: pending and failed ones. Fewest attempts first, then
   * oldest occurredAt, so events that keep failing never crowd out new ones.
   */
  pendingEvents(limit: number): Promise<StoredEvent[]>
  setEventStatus(
    gateway: string,
    id: string,
    status: StoredEvent["status"],
    error?: string,
  ): Promise<void>
  eventsFor(gateway: string, paymentId: string): Promise<StoredEvent[]>
  /**
   * Upsert. With `when`, an existing row is only overwritten if its status is in `lower`,
   * or is in `same` and its lastEventAt is not newer than `p.lastEventAt`. The check must
   * happen atomically in the store, so concurrent webhooks cannot downgrade a status.
   */
  savePayment(p: PaymentRecord, when?: StatusGuard): Promise<void>
  getPayment(gateway: string, gatewayId: string): Promise<PaymentRecord | undefined>
  /** A record created at checkout under an order id or your reference. */
  findLinked(
    gateway: string,
    link: { orderId?: string; reference?: string },
  ): Promise<PaymentRecord | undefined>
  renamePayment(gateway: string, from: string, to: string): Promise<void>
  listPayments(q: PaymentQuery): Promise<PaymentRecord[]>
  /**
   * Insert all entries of one transaction atomically. Returns false if txId exists.
   * With `floors`, nothing is written if any of those accounts would end below its
   * `min`; that throws INSUFFICIENT_BALANCE, and holds under concurrent posts.
   */
  post(entries: LedgerEntry[], floors?: Floor[]): Promise<boolean>
  entries(q: {
    ref?: string
    account?: string
    gateway?: string
    from?: Date
    to?: Date
  }): Promise<LedgerEntry[]>
  balance(account: string, currency: string): Promise<number>
  /**
   * Move every payment of user `from` to user `to` (an anonymous app user
   * signing in). Returns how many moved. Optional, so a custom store without
   * it still type-checks; kit-db's `customers.merge` calls it when present.
   */
  reassignUser?(from: string, to: string): Promise<number>
}

// ---------------------------------------------------------------- memory

export function memoryStore(): PaymentsStore {
  const events = new Map<string, StoredEvent>()
  const payments = new Map<string, PaymentRecord>()
  const ledger: LedgerEntry[] = []
  const k = (g: string, id: string) => `${g}\u0000${id}`
  const clone = <T>(v: T): T => structuredClone(v)
  return {
    async addEvent(e, extra = {}) {
      if (events.has(k(e.gateway, e.id))) return false
      events.set(k(e.gateway, e.id), {
        ...clone(e),
        status: "pending",
        attempts: 0,
        receivedAt: new Date(),
        ...(extra.actor ? { actor: extra.actor } : {}),
      })
      return true
    },
    async getEvent(g, id) {
      const e = events.get(k(g, id))
      return e && clone(e)
    },
    async pendingEvents(limit) {
      return [...events.values()]
        .filter((e) => e.status !== "processed")
        .sort((a, b) => a.attempts - b.attempts || a.occurredAt.getTime() - b.occurredAt.getTime())
        .slice(0, limit)
        .map(clone)
    },
    async setEventStatus(g, id, status, error) {
      const e = events.get(k(g, id))
      if (!e) return
      e.status = status
      e.error = error
      if (status !== "pending") e.attempts++
    },
    async eventsFor(g, pid) {
      return [...events.values()]
        .filter((e) => e.gateway === g && e.paymentId === pid)
        .sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime())
        .map(clone)
    },
    async savePayment(p, when) {
      const cur = payments.get(k(p.gateway, p.gatewayId))
      if (cur && when && !canOverwrite(cur.status, cur.lastEventAt, p.lastEventAt, when)) return
      payments.set(k(p.gateway, p.gatewayId), clone(p))
    },
    async getPayment(g, id) {
      const p = payments.get(k(g, id))
      return p && clone(p)
    },
    async findLinked(g, { orderId, reference }) {
      const p = [...payments.values()].find(
        (p) =>
          p.gateway === g &&
          ((orderId && p.orderId === orderId) || (reference && p.reference === reference)),
      )
      return p && clone(p)
    },
    async renamePayment(g, from, to) {
      const p = payments.get(k(g, from))
      if (!p) return
      payments.delete(k(g, from))
      payments.set(k(g, to), { ...p, gatewayId: to })
    },
    async listPayments(q) {
      return [...payments.values()]
        .filter(
          (p) =>
            (!q.gateway || p.gateway === q.gateway) &&
            (!q.userId || p.userId === q.userId) &&
            (!q.status || p.status === q.status) &&
            (!q.orderId || p.orderId === q.orderId),
        )
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .slice(q.offset ?? 0, (q.offset ?? 0) + q.limit)
        .map(clone)
    },
    async post(entries, floors = []) {
      // No await before the push: check and write happen in one turn of the event loop.
      const tx = entries[0]?.txId
      if (!tx || ledger.some((e) => e.txId === tx)) return false
      for (const f of floors) {
        const now = ledger
          .filter((e) => e.account === f.account && e.currency === f.currency)
          .reduce((s, e) => s + e.amount, 0)
        if (now + delta(entries, f) < f.min) throw insufficient(f)
      }
      ledger.push(...entries.map(clone))
      return true
    },
    async entries(q) {
      return ledger
        .filter(
          (e) =>
            (!q.ref || e.ref === q.ref) &&
            (!q.account || e.account === q.account) &&
            (!q.gateway || e.gateway === q.gateway) &&
            (!q.from || e.at >= q.from) &&
            (!q.to || e.at < q.to),
        )
        .map(clone)
    },
    async balance(account, currency) {
      return ledger
        .filter((e) => e.account === account && e.currency === currency)
        .reduce((s, e) => s + e.amount, 0)
    },
    async reassignUser(from, to) {
      let n = 0
      for (const p of payments.values())
        if (p.userId === from) {
          p.userId = to
          n++
        }
      return n
    },
  }
}

// ---------------------------------------------------------------- sql

type Query = (
  sql: string,
  params: unknown[],
) => Promise<Record<string, unknown>[]> | Record<string, unknown>[]

export type SqlClient = {
  /** Run one statement with positional parameters; return its rows (or [] for none). */
  query: Query
  /**
   * Run `work` in one transaction, its statements through the `query` it is
   * handed. Only Postgres needs it, for a ledger post with a floor
   * (postgres-js: `(work) => sql.begin((tx) => work((s, p) => tx.unsafe(s, p)))`).
   */
  transaction?<T>(work: (query: Query) => Promise<T>): Promise<T>
}

/** An account that must not end below `min` (minor units of `currency`) after a post. */
export type Floor = { account: string; currency: string; min: number }

/** How much `entries` change the floor's account. */
const delta = (entries: LedgerEntry[], f: Floor) =>
  entries
    .filter((e) => e.account === f.account && e.currency === f.currency)
    .reduce((s, e) => s + e.amount, 0)

const insufficient = (f: Floor) =>
  new PaymentsError(
    "INSUFFICIENT_BALANCE",
    `${f.account} would go below ${f.min} ${f.currency}; nothing was posted.`,
  )

export type Dialect = "sqlite" | "pg"

/** CREATE TABLE / INDEX statements for the three tables. Run them in a migration. */
export function paymentsSchema(dialect: Dialect): string[] {
  const big = dialect === "pg" ? "BIGINT" : "INTEGER"
  return [
    `CREATE TABLE IF NOT EXISTS pay_events (
  gateway TEXT NOT NULL, id TEXT NOT NULL, type TEXT NOT NULL, payment_id TEXT,
  occurred_at ${big} NOT NULL, received_at ${big} NOT NULL, status TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0, error TEXT, body TEXT NOT NULL,
  PRIMARY KEY (gateway, id))`,
    "CREATE INDEX IF NOT EXISTS pay_events_pending ON pay_events (status, occurred_at)",
    "CREATE INDEX IF NOT EXISTS pay_events_payment ON pay_events (gateway, payment_id)",
    `CREATE TABLE IF NOT EXISTS pay_payments (
  gateway TEXT NOT NULL, gateway_id TEXT NOT NULL, status TEXT NOT NULL,
  amount ${big} NOT NULL, currency TEXT NOT NULL, amount_refunded ${big} NOT NULL DEFAULT 0,
  fee ${big}, customer_id TEXT, user_id TEXT, reference TEXT, order_id TEXT,
  last_event_at ${big}, created_at ${big} NOT NULL, updated_at ${big} NOT NULL,
  PRIMARY KEY (gateway, gateway_id))`,
    "CREATE INDEX IF NOT EXISTS pay_payments_user ON pay_payments (user_id, created_at)",
    "CREATE INDEX IF NOT EXISTS pay_payments_link ON pay_payments (gateway, order_id)",
    `CREATE TABLE IF NOT EXISTS pay_ledger (
  tx_id TEXT NOT NULL, seq INTEGER NOT NULL, account TEXT NOT NULL, amount ${big} NOT NULL,
  currency TEXT NOT NULL, kind TEXT NOT NULL, gateway TEXT, ref TEXT, at ${big} NOT NULL,
  PRIMARY KEY (tx_id, seq))`,
    "CREATE INDEX IF NOT EXISTS pay_ledger_ref ON pay_ledger (ref)",
    "CREATE INDEX IF NOT EXISTS pay_ledger_account ON pay_ledger (account, currency)",
  ]
}

type Row = Record<string, unknown>
const num = (v: unknown) => (v === null || v === undefined ? undefined : Number(v))
const date = (v: unknown) => (v === null || v === undefined ? undefined : new Date(Number(v)))
const str = (v: unknown) => (v === null || v === undefined ? undefined : String(v))

const reviveEvent = (r: Row): StoredEvent => {
  const b = JSON.parse(String(r.body))
  return {
    ...b,
    occurredAt: new Date(Number(r.occurred_at)),
    receivedAt: new Date(Number(r.received_at)),
    status: r.status as StoredEvent["status"],
    attempts: Number(r.attempts),
    ...(r.error ? { error: String(r.error) } : {}),
  }
}

const revivePayment = (r: Row): PaymentRecord => {
  const p: PaymentRecord = {
    gateway: String(r.gateway),
    gatewayId: String(r.gateway_id),
    status: r.status as PaymentStatus,
    amount: Number(r.amount),
    currency: String(r.currency),
    amountRefunded: Number(r.amount_refunded),
    createdAt: new Date(Number(r.created_at)),
    updatedAt: new Date(Number(r.updated_at)),
  }
  const opt = {
    fee: num(r.fee),
    customerId: str(r.customer_id),
    userId: str(r.user_id),
    reference: str(r.reference),
    orderId: str(r.order_id),
    lastEventAt: date(r.last_event_at),
  }
  for (const [key, v] of Object.entries(opt)) if (v !== undefined) (p as Row)[key] = v
  return p
}

const reviveEntry = (r: Row): LedgerEntry => ({
  txId: String(r.tx_id),
  seq: Number(r.seq),
  account: String(r.account),
  amount: Number(r.amount),
  currency: String(r.currency),
  kind: String(r.kind),
  ...(r.gateway ? { gateway: String(r.gateway) } : {}),
  ...(r.ref ? { ref: String(r.ref) } : {}),
  at: new Date(Number(r.at)),
})

export function sqlStore(client: SqlClient, options: { dialect: Dialect }): PaymentsStore {
  const pg = options.dialect === "pg"
  const q = async (sql: string, params: unknown[] = []): Promise<Row[]> => {
    let i = 0
    const text = pg ? sql.replace(/\?/g, () => `$${++i}`) : sql
    return (await client.query(text, params)) ?? []
  }
  const where = (parts: [string, unknown][]) => {
    const used = parts.filter(([, v]) => v !== undefined)
    return {
      sql: used.length ? ` WHERE ${used.map(([c]) => c).join(" AND ")}` : "",
      params: used.map(([, v]) => v),
    }
  }
  return {
    async addEvent(e, extra = {}) {
      const { occurredAt: _o, ...body } = e
      const rows = await q(
        "INSERT INTO pay_events (gateway, id, type, payment_id, occurred_at, received_at, status, attempts, body) VALUES (?, ?, ?, ?, ?, ?, 'pending', 0, ?) ON CONFLICT DO NOTHING RETURNING id",
        [
          e.gateway,
          e.id,
          e.type,
          e.paymentId ?? null,
          e.occurredAt.getTime(),
          Date.now(),
          JSON.stringify({ ...body, ...(extra.actor ? { actor: extra.actor } : {}) }),
        ],
      )
      return rows.length > 0
    },
    async getEvent(g, id) {
      const [r] = await q("SELECT * FROM pay_events WHERE gateway = ? AND id = ?", [g, id])
      return r && reviveEvent(r)
    },
    async pendingEvents(limit) {
      return (
        await q(
          "SELECT * FROM pay_events WHERE status IN ('pending', 'failed') ORDER BY attempts, occurred_at, id LIMIT ?",
          [limit],
        )
      ).map(reviveEvent)
    },
    async setEventStatus(g, id, status, error) {
      await q(
        `UPDATE pay_events SET status = ?, error = ?, attempts = attempts + ${status === "pending" ? 0 : 1} WHERE gateway = ? AND id = ?`,
        [status, error ?? null, g, id],
      )
    },
    async eventsFor(g, pid) {
      return (
        await q(
          "SELECT * FROM pay_events WHERE gateway = ? AND payment_id = ? ORDER BY occurred_at, id",
          [g, pid],
        )
      ).map(reviveEvent)
    },
    async savePayment(p, when) {
      const cols = [
        "gateway",
        "gateway_id",
        "status",
        "amount",
        "currency",
        "amount_refunded",
        "fee",
        "customer_id",
        "user_id",
        "reference",
        "order_id",
        "last_event_at",
        "created_at",
        "updated_at",
      ]
      const vals = [
        p.gateway,
        p.gatewayId,
        p.status,
        p.amount,
        p.currency,
        p.amountRefunded,
        p.fee ?? null,
        p.customerId ?? null,
        p.userId ?? null,
        p.reference ?? null,
        p.orderId ?? null,
        p.lastEventAt?.getTime() ?? null,
        p.createdAt.getTime(),
        p.updatedAt.getTime(),
      ]
      const marks = (l: string[]) => l.map(() => "?").join(", ")
      const guard = when
        ? ` WHERE pay_payments.status IN (${marks(when.lower)}) OR (pay_payments.status IN (${marks(when.same)}) AND (pay_payments.last_event_at IS NULL OR pay_payments.last_event_at <= ?))`
        : ""
      await q(
        `INSERT INTO pay_payments (${cols.join(", ")}) VALUES (${marks(cols)}) ON CONFLICT (gateway, gateway_id) DO UPDATE SET ${cols
          .slice(2)
          .map((c) => `${c} = excluded.${c}`)
          .join(", ")}${guard}`,
        when ? [...vals, ...when.lower, ...when.same, p.lastEventAt?.getTime() ?? 0] : vals,
      )
    },
    async getPayment(g, id) {
      const [r] = await q("SELECT * FROM pay_payments WHERE gateway = ? AND gateway_id = ?", [
        g,
        id,
      ])
      return r && revivePayment(r)
    },
    async findLinked(g, { orderId, reference }) {
      if (!orderId && !reference) return undefined
      const [r] = await q(
        "SELECT * FROM pay_payments WHERE gateway = ? AND (order_id = ? OR reference = ?) LIMIT 1",
        [g, orderId ?? null, reference ?? null],
      )
      return r && revivePayment(r)
    },
    async renamePayment(g, from, to) {
      await q("UPDATE pay_payments SET gateway_id = ? WHERE gateway = ? AND gateway_id = ?", [
        to,
        g,
        from,
      ])
    },
    async listPayments(f) {
      const w = where([
        ["gateway = ?", f.gateway],
        ["user_id = ?", f.userId],
        ["status = ?", f.status],
        ["order_id = ?", f.orderId],
      ])
      return (
        await q(`SELECT * FROM pay_payments${w.sql} ORDER BY created_at DESC LIMIT ? OFFSET ?`, [
          ...w.params,
          f.limit,
          f.offset ?? 0,
        ])
      ).map(revivePayment)
    },
    async post(entries, floors = []) {
      if (!entries.length) return false
      const cols = "tx_id, seq, account, amount, currency, kind, gateway, ref, at"
      const tuples = entries.map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?)").join(", ")
      const values = entries.flatMap((e) => [
        e.txId,
        e.seq,
        e.account,
        e.amount,
        e.currency,
        e.kind,
        e.gateway ?? null,
        e.ref ?? null,
        e.at.getTime(),
      ])
      const insert = `INSERT INTO pay_ledger (${cols}) VALUES ${tuples} ON CONFLICT DO NOTHING RETURNING tx_id`
      if (!floors.length) return (await q(insert, values)).length > 0
      const sum =
        "SELECT COALESCE(SUM(amount), 0) AS total FROM pay_ledger WHERE account = ? AND currency = ?"
      const posted = async (run: typeof q) =>
        (await run("SELECT 1 AS one FROM pay_ledger WHERE tx_id = ? LIMIT 1", [entries[0]?.txId]))
          .length > 0

      if (pg) {
        // Postgres runs statements concurrently, so a floor check in the same
        // statement can read a stale balance. Lock each floored account for the
        // transaction (in a fixed order, so two posts never deadlock), then read
        // and write: each statement after the lock sees every earlier commit.
        if (!client.transaction)
          throw new PaymentsError(
            "UNSUPPORTED",
            "A ledger post with a floor on Postgres needs `transaction` on the SQL client.",
          )
        return client.transaction(async (raw) => {
          const run = async (sql: string, params: unknown[] = []) => {
            let i = 0
            return (
              (await raw(
                sql.replace(/\?/g, () => `$${++i}`),
                params,
              )) ?? []
            )
          }
          const keys = [...new Set(floors.map((f) => `${f.account}\n${f.currency}`))].sort()
          for (const k of keys) await run("SELECT pg_advisory_xact_lock(hashtext(?)) AS l", [k])
          if (await posted(run)) return false
          for (const f of floors) {
            const [r] = await run(sum, [f.account, f.currency])
            if (Number(r?.total ?? 0) + delta(entries, f) < f.min) throw insufficient(f)
          }
          return (await run(insert, values)).length > 0
        })
      }

      // SQLite and D1 run one write at a time, so a check inside the insert
      // statement cannot be raced.
      const guard = floors.map(() => `(${sum}) + ? >= ?`).join(" AND ")
      const rows = await q(
        `INSERT INTO pay_ledger (${cols}) SELECT * FROM (VALUES ${tuples}) WHERE ${guard} ON CONFLICT DO NOTHING RETURNING tx_id`,
        [...values, ...floors.flatMap((f) => [f.account, f.currency, delta(entries, f), f.min])],
      )
      if (rows.length) return true
      if (await posted(q)) return false
      // Not a duplicate, so a floor refused it: name the first one that did.
      for (const f of floors) {
        const [r] = await q(sum, [f.account, f.currency])
        if (Number(r?.total ?? 0) + delta(entries, f) < f.min) throw insufficient(f)
      }
      return false
    },
    async entries(f) {
      const w = where([
        ["ref = ?", f.ref],
        ["account = ?", f.account],
        ["gateway = ?", f.gateway],
        ["at >= ?", f.from?.getTime()],
        ["at < ?", f.to?.getTime()],
      ])
      return (await q(`SELECT * FROM pay_ledger${w.sql} ORDER BY at, tx_id, seq`, w.params)).map(
        reviveEntry,
      )
    },
    async balance(account, currency) {
      const [r] = await q(
        "SELECT COALESCE(SUM(amount), 0) AS total FROM pay_ledger WHERE account = ? AND currency = ?",
        [account, currency],
      )
      const n = Number(r?.total ?? 0)
      if (!Number.isSafeInteger(n))
        throw new Error(`Balance of ${account} is past 2^53 minor units.`)
      return n
    },
    async reassignUser(from, to) {
      return (
        await q("UPDATE pay_payments SET user_id = ? WHERE user_id = ? RETURNING gateway_id", [
          to,
          from,
        ])
      ).length
    },
  }
}
