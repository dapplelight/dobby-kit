/**
 * The mailbox on a computer at home, for its own group only: devices reach it
 * over the local network or a private one such as Tailscale. Messages are sealed
 * and calls are signed, so plain HTTP on those networks shows no content and
 * nobody else can post or collect.
 *
 * ```ts
 * const box = bunMailbox({ file: new Database("/data/mailbox.sqlite"), group })
 * Bun.serve({ port: 3002, hostname: "0.0.0.0", fetch: box.fetch })
 * ```
 */
import { handleMailbox, type MailboxDb, type MailboxLimits, sweepMailbox } from "./index.js"

/** The subset of bun:sqlite's Database this uses. */
export type BunDatabase = {
  // biome-ignore lint/suspicious/noExplicitAny: rows are whatever the query selects
  query(sql: string): { all(...params: any[]): any[] }
  transaction<T>(run: () => T): () => T
  close(): void
}

export function bunDb(file: BunDatabase): MailboxDb {
  return {
    exec: (query, ...params) => file.query(query).all(...params),
    transaction: (run) => file.transaction(run)(),
  }
}

export function bunMailbox(options: {
  file: BunDatabase
  group: string
  limits?: Partial<MailboxLimits>
  onMessages?: () => void
  now?: () => number
}) {
  const db = bunDb(options.file)
  const answer = (request: Request, allowCreate: boolean) =>
    handleMailbox(db, request, { ...options, allowCreate })
  return {
    /** For the network. It cannot start a group. */
    fetch: (request: Request) => answer(request, false),
    /** For this process: the owner of the computer may start the group. */
    local: (request: Request) => answer(request, true),
    sweep: () => sweepMailbox(db, (options.now ?? Date.now)(), options.limits?.keepMs),
    close: () => options.file.close(),
  }
}
