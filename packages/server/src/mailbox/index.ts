/**
 * A mailbox for a group of devices that sync with each other: it holds sealed
 * messages until every device has them, then deletes them. It never has a key,
 * so all it learns is which devices exist, when they call and how much they send.
 *
 * One database per group. The same handler runs in a Durable Object
 * (`./mailbox/cloudflare`) and on a computer at home (`./mailbox/bun`).
 * `@dobbykit/lib/devices` is the client.
 *
 * - Every call but `join` is signed by a device's Ed25519 key.
 * - A device joins with a single-use, expiring invite and stays outside until a
 *   member approves it.
 * - A removed device id is refused for good, so a member that has not heard of
 *   the removal cannot add it back.
 */

export type MailboxDb = {
  // biome-ignore lint/suspicious/noExplicitAny: rows are whatever the query selects
  exec(query: string, ...params: (string | number | null)[]): any[]
  transaction<T>(run: () => T): T
}

export type MailboxLimits = {
  devices: number
  pendingJoins: number
  openInvites: number
  /** Characters in one sealed message. */
  messageSize: number
  messagesPerCall: number
  /** Characters waiting for one group, all messages together. */
  waiting: number
  /** How long an uncollected message is kept. */
  keepMs: number
  inviteMs: number
}

export const MAILBOX_LIMITS: MailboxLimits = {
  devices: 10,
  pendingJoins: 5,
  openInvites: 5,
  messageSize: 256_000,
  messagesPerCall: 50,
  waiting: 50_000_000,
  keepMs: 30 * 86_400_000,
  inviteMs: 7 * 86_400_000,
}

export type MailboxOptions = {
  group: string
  now?: () => number
  /** May a request start a new group? A home mailbox says no to the network. */
  allowCreate?: boolean
  limits?: Partial<MailboxLimits>
  /** Called after new messages are stored (wake a local reader). */
  onMessages?: () => void
}

export const MAILBOX_ID = /^[A-Za-z0-9_-]{16,64}$/
const KEY = /^[A-Za-z0-9_-]{43}$/
const CLOCK_MS = 5 * 60_000

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS mb_meta (key TEXT PRIMARY KEY, value INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS mb_devices (id TEXT PRIMARY KEY, sign TEXT NOT NULL, cursor INTEGER NOT NULL, seen INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS mb_removed (id TEXT PRIMARY KEY)",
  "CREATE TABLE IF NOT EXISTS mb_invites (id TEXT PRIMARY KEY, token TEXT NOT NULL, expires INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS mb_joins (id TEXT PRIMARY KEY, sign TEXT NOT NULL, invite TEXT NOT NULL, sealed TEXT NOT NULL, status TEXT NOT NULL, answer TEXT, expires INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS mb_messages (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, sender TEXT NOT NULL, recipient TEXT, kid TEXT NOT NULL, body TEXT NOT NULL, at INTEGER NOT NULL)",
]

class Refusal extends Error {
  constructor(
    readonly status: 400 | 401 | 403 | 404 | 409 | 410 | 413,
    readonly code: string,
  ) {
    super(code)
  }
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  })

const bytes = (s: string) =>
  Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0))
const b64 = (b: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(b)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "")
const digest = async (s: string) =>
  b64(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))

async function verify(sign: string, signature: string, message: string): Promise<boolean> {
  try {
    const key = await crypto.subtle.importKey("raw", bytes(sign), { name: "Ed25519" }, false, [
      "verify",
    ])
    const data = new TextEncoder().encode(message)
    return await crypto.subtle.verify({ name: "Ed25519" }, key, bytes(signature), data)
  } catch {
    return false
  }
}

const exists = (db: MailboxDb) =>
  db.exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'mb_devices'").length > 0

const meta = (db: MailboxDb, key: string): number =>
  db.exec("SELECT value FROM mb_meta WHERE key = ?", key)[0]?.value ?? 0
const setMeta = (db: MailboxDb, key: string, value: number) =>
  db.exec(
    "INSERT INTO mb_meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
    key,
    value,
  )
const top = (db: MailboxDb): number =>
  db.exec("SELECT seq FROM sqlite_sequence WHERE name = 'mb_messages'")[0]?.seq ?? 0

/** Delete what every reader has, what is too old, and dead invites. */
export function sweepMailbox(db: MailboxDb, now: number, keepMs = MAILBOX_LIMITS.keepMs) {
  if (!exists(db)) return
  db.transaction(() => {
    db.exec(
      `DELETE FROM mb_messages WHERE NOT EXISTS (
         SELECT 1 FROM mb_devices d WHERE d.id != mb_messages.sender
           AND (mb_messages.recipient IS NULL OR mb_messages.recipient = d.id)
           AND d.cursor < mb_messages.seq)`,
    )
    const old = db.exec("SELECT MAX(seq) AS seq FROM mb_messages WHERE at < ?", now - keepMs)[0]
    if (old?.seq) {
      db.exec("DELETE FROM mb_messages WHERE at < ?", now - keepMs)
      setMeta(db, "expired", Math.max(meta(db, "expired"), old.seq))
    }
    db.exec("DELETE FROM mb_invites WHERE expires < ?", now)
    // An approval waits for its device however long that takes: it holds the only way in.
    db.exec("DELETE FROM mb_joins WHERE expires < ? AND status != 'approved'", now)
  })
}

/** When a device last called, for deleting mailboxes nobody uses. Null: no group here. */
export function mailboxLastSeen(db: MailboxDb): number | null {
  if (!exists(db)) return null
  return db.exec("SELECT MAX(seen) AS seen FROM mb_devices")[0]?.seen ?? null
}

const str = (v: unknown, test: RegExp | number): string => {
  if (typeof v !== "string" || (typeof test === "number" ? v.length > test || !v : !test.test(v)))
    throw new Refusal(400, "bad_request")
  return v
}

/** Answer one request for one group. Paths are `/v1/<group>/...`. */
export async function handleMailbox(
  db: MailboxDb,
  request: Request,
  options: MailboxOptions,
): Promise<Response> {
  const limits = { ...MAILBOX_LIMITS, ...options.limits }
  const now = (options.now ?? Date.now)()
  try {
    const url = new URL(request.url)
    const prefix = `/v1/${options.group}`
    if (!MAILBOX_ID.test(options.group) || !url.pathname.startsWith(`${prefix}/`))
      throw new Refusal(404, "not_found")
    const [what, target, extra] = url.pathname.slice(prefix.length + 1).split("/")
    if (extra !== undefined) throw new Refusal(404, "not_found")
    const maxBody = limits.messageSize * 8
    if (Number(request.headers.get("content-length") ?? 0) > maxBody)
      throw new Refusal(413, "too_large")
    const raw = request.method === "GET" ? "" : await request.text()
    if (raw.length > maxBody) throw new Refusal(413, "too_large")
    let body: Record<string, unknown> = {}
    if (raw) {
      try {
        body = JSON.parse(raw)
      } catch {
        throw new Refusal(400, "bad_request")
      }
      if (!body || typeof body !== "object") throw new Refusal(400, "bad_request")
    }
    const route = `${request.method} ${what}${target === undefined ? "" : "/:id"}`

    // A signature proves who is calling; `signer` is the key it must match.
    const id = str(request.headers.get("x-device"), MAILBOX_ID)
    const at = Number(request.headers.get("x-at"))
    const signed = async (signer: string) => {
      const message = `dk1\n${request.method}\n${url.pathname}${url.search}\n${at}\n${await digest(raw)}`
      if (!(await verify(signer, request.headers.get("x-signature") ?? "", message)))
        throw new Refusal(401, "bad_signature")
      if (!(Math.abs(at - now) <= CLOCK_MS)) throw new Refusal(401, "clock")
    }

    if (route === "PUT group") {
      if (!options.allowCreate) throw new Refusal(403, "closed")
      const sign = str(body.sign, KEY)
      await signed(sign)
      if (exists(db)) {
        const [mine] = db.exec("SELECT sign FROM mb_devices WHERE id = ?", id)
        if (mine?.sign !== sign) throw new Refusal(409, "exists")
        return json(200, { ok: true })
      }
      db.transaction(() => {
        for (const s of SCHEMA) db.exec(s)
        db.exec("INSERT INTO mb_devices VALUES (?, ?, 0, ?)", id, sign, now)
      })
      return json(200, { ok: true })
    }

    if (!exists(db)) throw new Refusal(404, "not_found")

    if (route === "POST joins") {
      const sign = str(body.sign, KEY)
      const token = await digest(str(body.token, 100))
      const invite = str(body.invite, MAILBOX_ID)
      const sealed = str(body.sealed, 4000)
      await signed(sign)
      return db.transaction(() => {
        const [again] = db.exec("SELECT sign FROM mb_joins WHERE id = ?", id)
        if (again?.sign === sign) return json(200, { ok: true })
        const [known] = db.exec("SELECT * FROM mb_invites WHERE id = ?", invite)
        if (!known || known.token !== token || known.expires < now)
          throw new Refusal(410, "invite_gone")
        const taken = db.exec(
          "SELECT 1 FROM mb_devices WHERE id = ? UNION SELECT 1 FROM mb_removed WHERE id = ? UNION SELECT 1 FROM mb_joins WHERE id = ?",
          id,
          id,
          id,
        )
        if (taken.length) throw new Refusal(409, "exists")
        const waiting = db.exec("SELECT COUNT(*) AS n FROM mb_joins WHERE status = 'pending'")[0].n
        if (waiting >= limits.pendingJoins) throw new Refusal(409, "too_many_joins")
        db.exec("DELETE FROM mb_invites WHERE id = ?", invite)
        db.exec(
          "INSERT INTO mb_joins VALUES (?, ?, ?, ?, 'pending', NULL, ?)",
          id,
          sign,
          invite,
          sealed,
          now + limits.inviteMs,
        )
        return json(200, { ok: true })
      })
    }

    // The joining device asking how it went. It is not a member yet, so its join row vouches for it.
    if (route === "GET joins/:id" && target === id) {
      const [mine] = db.exec("SELECT * FROM mb_joins WHERE id = ?", id)
      if (!mine) throw new Refusal(404, "not_found")
      await signed(mine.sign)
      return json(200, { status: mine.status, answer: mine.answer })
    }

    const [me] = db.exec("SELECT * FROM mb_devices WHERE id = ?", id)
    if (!me) {
      const gone = db.exec("SELECT 1 FROM mb_removed WHERE id = ?", id).length > 0
      throw gone ? new Refusal(410, "removed") : new Refusal(401, "unknown_device")
    }
    await signed(me.sign)

    const addDevice = (device: string, sign: string) => {
      if (db.exec("SELECT 1 FROM mb_removed WHERE id = ?", device).length)
        throw new Refusal(410, "removed")
      const [known] = db.exec("SELECT sign FROM mb_devices WHERE id = ?", device)
      if (known) {
        if (known.sign !== sign) throw new Refusal(409, "exists")
        return
      }
      if (db.exec("SELECT COUNT(*) AS n FROM mb_devices")[0].n >= limits.devices)
        throw new Refusal(409, "too_many_devices")
      // From 0, not from the newest message: something another member sent that the approver has not
      // read yet is missing from the approver's snapshot, and only this mailbox still has it.
      db.exec("INSERT INTO mb_devices VALUES (?, ?, 0, ?)", device, sign, now)
    }

    switch (route) {
      case "POST invites": {
        const invite = str(body.id, MAILBOX_ID)
        const token = str(body.token, KEY)
        const expires = Math.min(Number(body.expires) || 0, now + limits.inviteMs)
        if (expires <= now) throw new Refusal(400, "bad_request")
        db.exec("DELETE FROM mb_invites WHERE expires < ?", now)
        if (db.exec("SELECT COUNT(*) AS n FROM mb_invites")[0].n >= limits.openInvites)
          throw new Refusal(409, "too_many_invites")
        db.exec(
          "INSERT INTO mb_invites VALUES (?, ?, ?) ON CONFLICT DO NOTHING",
          invite,
          token,
          expires,
        )
        return json(200, { expires })
      }
      case "DELETE invites/:id":
        db.exec("DELETE FROM mb_invites WHERE id = ?", str(target, MAILBOX_ID))
        return json(200, { ok: true })
      case "GET joins":
        return json(200, {
          joins: db.exec(
            "SELECT id, sign, invite, sealed FROM mb_joins WHERE status = 'pending' AND expires >= ?",
            now,
          ),
        })
      case "POST joins/:id": {
        const joiner = str(target, MAILBOX_ID)
        const answer = body.approve === true ? str(body.answer, limits.messageSize) : null
        return db.transaction(() => {
          const [join] = db.exec("SELECT * FROM mb_joins WHERE id = ?", joiner)
          if (!join) throw new Refusal(404, "not_found")
          if (join.status !== "pending") throw new Refusal(409, "answered")
          if (answer !== null) addDevice(joiner, join.sign)
          db.exec(
            "UPDATE mb_joins SET status = ?, answer = ? WHERE id = ?",
            answer === null ? "rejected" : "approved",
            answer,
            joiner,
          )
          return json(200, { ok: true })
        })
      }
      case "PUT devices/:id":
        db.transaction(() => addDevice(str(target, MAILBOX_ID), str(body.sign, KEY)))
        return json(200, { ok: true })
      case "DELETE devices/:id": {
        const device = str(target, MAILBOX_ID)
        db.transaction(() => {
          db.exec("DELETE FROM mb_devices WHERE id = ?", device)
          db.exec("DELETE FROM mb_joins WHERE id = ?", device)
          db.exec("DELETE FROM mb_messages WHERE recipient = ?", device)
          db.exec("INSERT INTO mb_removed VALUES (?) ON CONFLICT DO NOTHING", device)
        })
        return json(200, { ok: true })
      }
      case "POST messages": {
        const list = body.messages
        if (!Array.isArray(list) || !list.length || list.length > limits.messagesPerCall)
          throw new Refusal(400, "bad_request")
        const messages = list.map((m) => ({
          id: str(m?.id, MAILBOX_ID),
          to: m.to == null ? null : str(m.to, MAILBOX_ID),
          kid: str(m.kid, 64),
          body: str(m.body, limits.messageSize),
        }))
        sweepMailbox(db, now, limits.keepMs)
        db.transaction(() => {
          const size = messages.reduce((n, m) => n + m.body.length, 0)
          const waiting = db.exec("SELECT SUM(LENGTH(body)) AS n FROM mb_messages")[0].n ?? 0
          if (waiting + size > limits.waiting) throw new Refusal(413, "full")
          for (const m of messages)
            db.exec(
              "INSERT INTO mb_messages (id, sender, recipient, kid, body, at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING",
              m.id,
              id,
              m.to,
              m.kid,
              m.body,
              now,
            )
        })
        options.onMessages?.()
        return json(200, { ok: true })
      }
      case "GET messages": {
        // A device that reads mail has its keys, so the answer that carried them can go.
        if (me.cursor === 0) db.exec("DELETE FROM mb_joins WHERE id = ?", id)
        // `after` is also the receipt: the caller has everything up to it, saved.
        const after = Number(url.searchParams.get("after") ?? 0)
        if (!Number.isSafeInteger(after) || after < 0) throw new Refusal(400, "bad_request")
        if (after > me.cursor || now - me.seen > 86_400_000)
          db.exec(
            "UPDATE mb_devices SET cursor = MAX(cursor, ?), seen = ? WHERE id = ?",
            Math.min(after, top(db)),
            now,
            id,
          )
        sweepMailbox(db, now, limits.keepMs)
        const rows = db.exec(
          "SELECT seq, id, sender, recipient, kid, body FROM mb_messages WHERE seq > ? AND sender != ? AND (recipient IS NULL OR recipient = ?) ORDER BY seq LIMIT ?",
          after,
          id,
          id,
          limits.messagesPerCall + 1,
        )
        const page: typeof rows = []
        let size = 0
        for (const r of rows.slice(0, limits.messagesPerCall)) {
          size += r.body.length
          if (page.length && size > limits.messageSize * 4) break
          page.push(r)
        }
        const more = page.length < rows.length
        return json(200, {
          messages: page,
          more,
          // Past the page's end nothing is addressed to this device, so it can skip to the newest.
          next: more ? page[page.length - 1].seq : Math.max(after, top(db)),
          // Something it never collected was thrown away: it must ask the others for a full copy. A new
          // device too: whoever let it in may not have collected that message either.
          missed: after < meta(db, "expired"),
          devices: db.exec("SELECT id FROM mb_devices").map((d) => d.id),
          joins: db.exec("SELECT COUNT(*) AS n FROM mb_joins WHERE status = 'pending'")[0].n,
        })
      }
    }
    throw new Refusal(404, "not_found")
  } catch (e) {
    if (e instanceof Refusal) return json(e.status, { error: e.code, now })
    throw e
  }
}
