/**
 * SQLite driver on bun:sqlite (Bun runtime, e.g. a Docker or self-hosted
 * box): `createDb("data.db", config)`, or pass a `Database`. Omit the path
 * for an in-memory database. For better-sqlite3 on Node, use
 * `fromDrizzle(drizzle(client), { dialect: "sqlite", atomicity: "sync-transaction" })`.
 */

import { Database } from "bun:sqlite"
import { type BunSQLiteDatabase, drizzle } from "drizzle-orm/bun-sqlite"
import { type DbConfig, type DobbyKitDb, fromDrizzle } from "./db.js"
import { DobbyKitDbError } from "./errors.js"

export function createDb<TSchema extends Record<string, unknown> = Record<string, never>>(
  file: string | Database = ":memory:",
  config: DbConfig & { schema?: TSchema } = {},
): DobbyKitDb<BunSQLiteDatabase<TSchema>> {
  const { schema, ...rest } = config
  const client = typeof file === "string" ? new Database(file) : file
  return fromDrizzle(drizzle(client, { schema }), {
    dialect: "sqlite",
    atomicity: "sync-transaction",
    ...rest,
  })
}

/**
 * Apply append-only SQL scripts, one immediate transaction per version.
 * This owns PRAGMA user_version. Scripts must leave transaction control to
 * the runner. A failed step rolls back and can be retried on the next open.
 */
export function migrateSqlite(client: Database, scripts: readonly string[]): void {
  const version = client.query<{ user_version: number }, []>("PRAGMA user_version")
  const readVersion = () => Number(version.get()?.user_version)
  // An up-to-date reader should never queue behind a writer.
  if (readVersion() === scripts.length) return
  const step = client.transaction(() => {
    // Another process may have advanced the schema while we waited for the lock.
    const done = readVersion()
    if (!Number.isSafeInteger(done) || done < 0 || done > scripts.length) {
      throw new DobbyKitDbError(
        "BAD_CONFIG",
        `Unexpected SQLite user_version ${done}. Supply the complete migration history.`,
      )
    }
    if (done === scripts.length) return done
    client.exec(scripts[done])
    client.exec(`PRAGMA user_version = ${done + 1}`)
    return done + 1
  })
  while (step.immediate() < scripts.length) {
    // Release the write lock between versions.
  }
}

export interface SqliteRetryOptions {
  /** Total attempts, including the first. Defaults to six. */
  attempts?: number
  /** Synchronous wait between attempts, in milliseconds. Defaults to 1s, 2s, ... up to 30s. */
  delayMs?: (failedAttempt: number) => number
}

/**
 * Retry a synchronous, replay-safe write or a whole rolled-back transaction
 * on SQLITE_BUSY (including extended codes). Blocks the calling thread.
 */
export function retrySqliteBusy<T>(
  write: () => T,
  { attempts = 6, delayMs = (n) => Math.min(30_000, 1000 * 2 ** (n - 1)) }: SqliteRetryOptions = {},
): T {
  if (!Number.isSafeInteger(attempts) || attempts < 1) {
    throw new DobbyKitDbError("BAD_CONFIG", "Use a positive integer for SQLite retry attempts.")
  }
  for (let attempt = 1; ; attempt++) {
    try {
      return write()
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code
      if (attempt >= attempts || typeof code !== "string" || !/^SQLITE_BUSY(?:_|$)/.test(code))
        throw error
      const delay = delayMs(attempt)
      if (!Number.isFinite(delay) || delay < 0) {
        throw new DobbyKitDbError("BAD_CONFIG", "Use a finite non-negative SQLite retry delay.")
      }
      if (delay > 0) Bun.sleepSync(delay)
    }
  }
}
