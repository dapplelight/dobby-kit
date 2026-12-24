/**
 * The little a device group needs from SQLite, synchronous so a group of
 * statements can commit together. Bun, op-sqlite and Durable Objects all fit.
 */
export type SqlValue = string | number | null
export type SyncDb = {
  // biome-ignore lint/suspicious/noExplicitAny: rows are whatever the query selects
  exec(query: string, ...params: SqlValue[]): any[]
  transaction<T>(run: () => T): T
}
