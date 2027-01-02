/**
 * The mailbox as a Durable Object, one per group, on its own SQLite storage
 * (which the Workers Free plan includes).
 *
 * ```ts
 * export const Mailbox = mailboxObject()
 * export default { fetch: (req, env) => routeMailbox(env.MAILBOX, req) }
 *
 * // wrangler.toml
 * // [[durable_objects.bindings]] name = "MAILBOX", class_name = "Mailbox"
 * // [[migrations]] tag = "v1", new_sqlite_classes = ["Mailbox"]
 * ```
 *
 * A daily alarm deletes what is no longer needed, and the whole mailbox once no
 * device has called for `idleMs`. No `cloudflare:workers` import, so this loads
 * and tests under Bun and Node.
 */
import {
  handleMailbox,
  MAILBOX_ID,
  type MailboxDb,
  type MailboxLimits,
  mailboxLastSeen,
  sweepMailbox,
} from "./index.js"

/** The subset of DurableObjectState this uses. */
export type MailboxState = {
  storage: {
    sql: {
      exec(query: string, ...params: (string | number | null)[]): { toArray(): unknown[] }
    }
    transactionSync<T>(run: () => T): T
    getAlarm(): Promise<number | null>
    setAlarm(at: number): Promise<void>
    deleteAlarm(): Promise<void>
    deleteAll(): Promise<void>
  }
}

/** The subset of DurableObjectNamespace this uses. */
export type MailboxNamespace = {
  idFromName(name: string): unknown
  get(id: never): { fetch(request: Request): Promise<Response> }
}

const DAY = 86_400_000

export function mailboxObject(
  options: { limits?: Partial<MailboxLimits>; idleMs?: number; now?: () => number } = {},
) {
  const now = options.now ?? Date.now
  return class Mailbox {
    readonly db: MailboxDb
    constructor(readonly state: MailboxState) {
      this.db = {
        exec: (query, ...params) => state.storage.sql.exec(query, ...params).toArray(),
        transaction: (run) => state.storage.transactionSync(run),
      }
    }

    async fetch(request: Request): Promise<Response> {
      const group = new URL(request.url).pathname.split("/")[2] ?? ""
      const res = await handleMailbox(this.db, request, {
        group,
        now,
        allowCreate: true,
        limits: options.limits,
      })
      // Only a real group gets an alarm: a stray request must not leave storage behind.
      if (res.ok && (await this.state.storage.getAlarm()) === null)
        await this.state.storage.setAlarm(now() + DAY)
      return res
    }

    async alarm(): Promise<void> {
      const seen = mailboxLastSeen(this.db)
      if (seen === null || now() - seen > (options.idleMs ?? 180 * DAY)) {
        await this.state.storage.deleteAlarm()
        await this.state.storage.deleteAll()
        return
      }
      sweepMailbox(this.db, now(), options.limits?.keepMs)
      await this.state.storage.setAlarm(now() + DAY)
    }
  }
}

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, PUT, POST, DELETE",
  "access-control-allow-headers": "content-type, x-device, x-at, x-signature",
  "access-control-max-age": "86400",
}

/**
 * Send a request to its group's object. Any origin may call: requests carry a
 * signature, never a cookie. `limit` guards the one call that costs storage
 * (starting a group); pass a Workers rate-limit binding keyed by IP.
 */
export async function routeMailbox(
  ns: MailboxNamespace,
  request: Request,
  limit?: (ip: string) => Promise<boolean>,
): Promise<Response> {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS })
  const [, version, group = "", what] = new URL(request.url).pathname.split("/")
  let res: Response
  if (version !== "v1" || !MAILBOX_ID.test(group))
    res = Response.json({ error: "not_found" }, { status: 404 })
  else if (
    request.method === "PUT" &&
    what === "group" &&
    limit &&
    !(await limit(request.headers.get("cf-connecting-ip") ?? "none"))
  )
    res = Response.json({ error: "slow_down" }, { status: 429 })
  else res = await ns.get(ns.idFromName(group) as never).fetch(request)
  const out = new Response(res.body, res)
  for (const [k, v] of Object.entries(CORS)) out.headers.set(k, v)
  return out
}
