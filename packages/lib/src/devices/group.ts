/**
 * A group of devices that share one key and sync through mailboxes that cannot
 * read what they carry (`@dobbykit/server/mailbox`). No accounts: a device joins
 * with an invite link and a member's approval.
 *
 * ```ts
 * const group = await createDeviceGroup({ db, onMessage, snapshot })
 * await group.create({ mailboxes: [{ id: "cloud", urls: ["https://sync.example.com"] }] })
 * const { link } = await group.invite()          // send it, or show it as a QR code
 * // on the other device
 * const { code } = await other.join(link, { name: "Asha's phone" })
 * // back here: the same six digits must show on both screens
 * await group.approve(deviceId)
 * await group.send({ anything: "json" })
 * await group.sync()
 * ```
 *
 * What holds, and is checked by `oracles/devices-*.oracle.ts` and
 * `models/device-group.tla.ts`:
 * - every message reaches every member that was there or joined later, whatever
 *   was offline, retried or repeated;
 * - a removed device never gets a key made after its removal;
 * - a mailbox, or anyone who sees the traffic, cannot read or alter a message.
 *
 * Several mailboxes may serve one group (a hosted one and a computer at home).
 * Each gets every message and each is read on its own; repeats are dropped by id.
 */

import {
  type DeviceKeys,
  fromB64,
  generateDeviceKeys,
  hkdf,
  open,
  openBox,
  randomBytes,
  randomId,
  requestText,
  seal,
  sealTo,
  sha256,
  signText,
  toB64,
  utf8,
} from "./crypto.js"
import type { SyncDb } from "./db.js"

/** `urls` are tried in order (home network first, then the way in from outside). */
export type MailboxInfo = { id: string; urls: string[] }

export type Device = {
  id: string
  name: string
  sign: string
  agree: string
  /** The app's own facts about the device, set by whoever approved it. */
  meta: Record<string, unknown>
  removed: boolean
}

export type PendingJoin = {
  device: string
  name: string
  code: string
  /** What the inviter attached to the invite, when this device made it. */
  meta: Record<string, unknown>
}

export type DeviceGroupOptions = {
  db: SyncDb
  /** One message from another device. Throw to have it kept and tried again on the next sync. */
  onMessage: (payload: unknown, from: string) => Promise<void> | void
  /** Everything this device holds, as messages, for a device that is new or fell too far behind. */
  snapshot: () => Promise<unknown[]> | unknown[]
  /** Answer for a mailbox without the network (the computer that hosts one). */
  local?: (mailbox: string) => ((request: Request) => Promise<Response>) | undefined
  fetch?: (request: Request) => Promise<Response>
  now?: () => number
  timeoutMs?: number
}

export type SyncResult = {
  received: number
  sent: number
  /** Mailboxes that did not answer. */
  unreachable: string[]
  /** Devices waiting for approval. */
  joins: number
  /** This device was removed from the group. */
  removed: boolean
}

export class DeviceGroupError extends Error {
  constructor(
    readonly code:
      | "no_group"
      | "already_in_group"
      | "bad_link"
      | "unreachable"
      | "invite_gone"
      | "refused"
      | "not_found"
      | "too_large",
    readonly detail = "",
  ) {
    super(detail ? `${code}: ${detail}` : code)
    this.name = "DeviceGroupError"
  }
}

type GroupKey = { kid: string; epoch: number; key: string }
type Packet =
  | { t: "app"; d: unknown }
  | { t: "devices"; devices: Device[] }
  | { t: "mailboxes"; mailboxes: MailboxRow[] }
  | { t: "copy" }
type MailboxRow = MailboxInfo & { at: number; by: string; gone: boolean }
type Invite = { secret: string; expires: number; meta: Record<string, unknown> }
type Joining = { group: string; invite: string; secret: string; name: string; mailbox: MailboxInfo }

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS dk_kv (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS dk_devices (id TEXT PRIMARY KEY, data TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS dk_mailboxes (id TEXT PRIMARY KEY, data TEXT NOT NULL, cursor INTEGER NOT NULL DEFAULT 0)",
  "CREATE TABLE IF NOT EXISTS dk_keys (kid TEXT PRIMARY KEY, epoch INTEGER NOT NULL, key TEXT NOT NULL, mine INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS dk_shared (kid TEXT NOT NULL, device TEXT NOT NULL, PRIMARY KEY (kid, device))",
  "CREATE TABLE IF NOT EXISTS dk_outbox (seq INTEGER PRIMARY KEY AUTOINCREMENT, mailbox TEXT NOT NULL, id TEXT NOT NULL, recipient TEXT, kid TEXT NOT NULL, body TEXT NOT NULL, at INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS dk_seen (id TEXT PRIMARY KEY, at INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS dk_parked (id TEXT PRIMARY KEY, sender TEXT NOT NULL, kid TEXT NOT NULL, body TEXT NOT NULL, at INTEGER NOT NULL)",
]
const TABLES = SCHEMA.map((s) => s.split(" ")[5] as string)

/** Below the mailbox's limit once sealed and encoded. */
export const MAX_PAYLOAD = 180_000
const DAY = 86_400_000
/** Longer than a mailbox keeps a message, so a repeat is always recognised. */
const REMEMBER_MS = 45 * DAY
/** Unsent mail older than this is replaced by one full copy. */
const OUTBOX_MS = 25 * DAY
/** The key id of a box sealed for one device; it carries a group key. */
const BOX = "box"

const encodeLink = (v: unknown) => toB64(utf8(JSON.stringify(v)))
const codeOf = async (secret: string, sign: string, agree: string) => {
  const n = await hkdf(fromB64(secret), `dk1 code ${sign} ${agree}`, 4)
  return String(new DataView(n.buffer).getUint32(0) % 1_000_000).padStart(6, "0")
}

export type DeviceGroup = Awaited<ReturnType<typeof createDeviceGroup>>

export async function createDeviceGroup(options: DeviceGroupOptions) {
  const { db } = options
  const now = options.now ?? Date.now
  for (const s of SCHEMA) db.exec(s)

  // ---- small stores -------------------------------------------------------
  const get = <T>(key: string): T | null => {
    const [row] = db.exec("SELECT value FROM dk_kv WHERE key = ?", key)
    return row ? (JSON.parse(row.value) as T) : null
  }
  const set = (key: string, value: unknown) =>
    db.exec(
      "INSERT INTO dk_kv VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
      key,
      JSON.stringify(value),
    )
  const unset = (key: string) => db.exec("DELETE FROM dk_kv WHERE key = ?", key)

  const self = (): DeviceKeys => {
    const keys = get<DeviceKeys>("self")
    if (!keys) throw new DeviceGroupError("no_group")
    return keys
  }
  const groupId = (): string => {
    const id = get<string>("group")
    if (!id) throw new DeviceGroupError("no_group")
    return id
  }
  const devices = (): Device[] =>
    db.exec("SELECT data FROM dk_devices ORDER BY id").map((r) => JSON.parse(r.data))
  const device = (id: string) => devices().find((d) => d.id === id)
  const saveDevice = (d: Device) =>
    db.exec(
      "INSERT INTO dk_devices VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET data = excluded.data",
      d.id,
      JSON.stringify(d),
    )
  const mailboxRows = (): (MailboxRow & { cursor: number })[] =>
    db
      .exec("SELECT data, cursor FROM dk_mailboxes ORDER BY id")
      .map((r) => ({ ...JSON.parse(r.data), cursor: r.cursor }))
  const mailboxes = () => mailboxRows().filter((m) => !m.gone)
  const currentKey = (): GroupKey & { mine: number } =>
    db.exec("SELECT * FROM dk_keys ORDER BY epoch DESC, kid DESC LIMIT 1")[0]

  // ---- the wire -----------------------------------------------------------
  async function call(
    mailbox: MailboxInfo,
    group: string,
    method: string,
    path: string,
    body?: unknown,
    // biome-ignore lint/suspicious/noExplicitAny: a mailbox answer, read field by field
  ): Promise<{ status: number; data: any }> {
    const keys = self()
    const raw = body === undefined ? "" : JSON.stringify(body)
    const full = `/v1/${group}/${path}`
    const send = async (url: string, handler: (r: Request) => Promise<Response>) => {
      const ask = async () => {
        const at = now() + (get<number>("skew") ?? 0)
        const signature = await signText(keys.signPrivate, await requestText(method, full, at, raw))
        const res = await handler(
          new Request(url + full, {
            method,
            headers: { "x-device": keys.id, "x-at": String(at), "x-signature": signature },
            ...(raw && { body: raw }),
            signal: AbortSignal.timeout(options.timeoutMs ?? 8000),
          }),
        )
        return { status: res.status, data: await res.json() }
      }
      const first = await ask()
      // This device's clock is wrong: use the mailbox's time for signing, once.
      if (first.status !== 401 || first.data?.error !== "clock") return first
      set("skew", Number(first.data.now) - now())
      return ask()
    }
    const local = options.local?.(mailbox.id)
    if (local) return send("http://mailbox.local", local)
    for (const url of mailbox.urls) {
      try {
        const res = await send(url.replace(/\/+$/, ""), options.fetch ?? fetch)
        // Another machine may have this address on another network: only a mailbox that knows the group counts.
        if (res.status < 500 && res.data?.error !== "not_found") return res
        if (res.data?.error === "not_found" && path.startsWith("joins/")) return res
      } catch {}
    }
    throw new DeviceGroupError("unreachable", mailbox.id)
  }

  const bindOf = (group: string, from: string, id: string, kid: string) =>
    `${group} ${from} ${id} ${kid}`

  function post(message: { id: string; to: string | null; kid: string; body: string }) {
    db.transaction(() => {
      for (const m of mailboxes())
        db.exec(
          "INSERT INTO dk_outbox (mailbox, id, recipient, kid, body, at) VALUES (?, ?, ?, ?, ?, ?)",
          m.id,
          message.id,
          message.to,
          message.kid,
          message.body,
          now(),
        )
    })
  }

  async function sealPacket(packet: Packet, to: string | null) {
    const plain = JSON.stringify(packet)
    if (plain.length > MAX_PAYLOAD) throw new DeviceGroupError("too_large", String(plain.length))
    const { kid, key } = currentKey()
    const id = randomId()
    const body = await seal(fromB64(key), plain, bindOf(groupId(), self().id, id, kid))
    return { id, to, kid, body }
  }
  const sendPacket = async (packet: Packet, to: string | null = null) =>
    post(await sealPacket(packet, to))

  async function sendCopy(to: string | null) {
    for (const d of await options.snapshot()) await sendPacket({ t: "app", d }, to)
  }

  // ---- keys ---------------------------------------------------------------
  /** Hand one device a key. It names who is out, so nobody holds the new key and still trusts them. */
  async function boxKeyFor(d: Device, k: GroupKey) {
    const me = self()
    const id = randomId()
    const removed = devices().flatMap((x) => (x.removed ? [x.id] : []))
    const plain = JSON.stringify({ kid: k.kid, epoch: k.epoch, key: k.key, removed })
    const bind = bindOf(groupId(), me.id, id, BOX)
    const body = await sealTo(d.agree, { device: me.agreePrivate }, plain, bind)
    db.transaction(() => {
      post({ id, to: d.id, kid: BOX, body })
      db.exec("INSERT INTO dk_shared VALUES (?, ?) ON CONFLICT DO NOTHING", k.kid, d.id)
    })
  }

  async function shareKey(k: GroupKey) {
    const has = new Set(
      db.exec("SELECT device FROM dk_shared WHERE kid = ?", k.kid).map((r) => r.device),
    )
    for (const d of devices())
      if (!d.removed && d.id !== self().id && !has.has(d.id)) await boxKeyFor(d, k)
  }

  /** Everything a device needs that missed mail thrown away: keys and members first, then the data. */
  async function catchUp(d: Device) {
    for (const k of db.exec("SELECT kid, epoch, key FROM dk_keys ORDER BY epoch, kid"))
      await boxKeyFor(d, k as GroupKey)
    await sendPacket({ t: "devices", devices: devices() }, d.id)
    await sendPacket({ t: "mailboxes", mailboxes: mailboxRows() }, d.id)
    await sendCopy(d.id)
  }

  async function newKey(): Promise<GroupKey> {
    const epoch = (currentKey()?.epoch ?? 0) + 1
    const k = { kid: randomId(12), epoch, key: toB64(randomBytes(32)) }
    db.exec("INSERT INTO dk_keys VALUES (?, ?, ?, 1)", k.kid, k.epoch, k.key)
    return k
  }

  /**
   * Keep keys where they belong. The device that made a key is the one that knows who has it, so it
   * alone acts; that settles two members removing two devices at the same moment. Older keys go to
   * newcomers too: mail sealed under one may still be on its way.
   */
  async function tendKeys() {
    const k = currentKey()
    const holders = db.exec("SELECT device FROM dk_shared WHERE kid = ?", k?.kid ?? "")
    if (k?.mine && holders.some((h) => device(h.device)?.removed)) await newKey()
    for (const mine of db.exec("SELECT kid, epoch, key FROM dk_keys WHERE mine = 1 ORDER BY epoch"))
      await shareKey(mine as GroupKey)
  }

  // ---- receiving ----------------------------------------------------------
  function mergeDevices(list: Device[]) {
    for (const d of list) {
      const have = device(d.id)
      // Keys never change for an id, and a removal is final.
      if (!have) saveDevice(d)
      else if (d.removed && !have.removed) saveDevice({ ...have, removed: true })
    }
  }

  function mergeMailboxes(list: MailboxRow[]) {
    for (const m of list) {
      const have = mailboxRows().find((x) => x.id === m.id)
      if (have && (have.at > m.at || (have.at === m.at && have.by >= m.by))) continue
      const { cursor: _, ...data } = m as MailboxRow & { cursor?: number }
      db.exec(
        "INSERT INTO dk_mailboxes (id, data) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET data = excluded.data",
        m.id,
        JSON.stringify(data),
      )
      if (m.gone) db.exec("DELETE FROM dk_outbox WHERE mailbox = ?", m.id)
    }
  }

  type Incoming = { id: string; sender: string; kid: string; body: string }

  /** True when the message is dealt with, false to keep it for later. */
  async function take(m: Incoming): Promise<boolean> {
    const group = groupId()
    const bind = bindOf(group, m.sender, m.id, m.kid)
    const from = device(m.sender)
    // Its introduction may still be on the way.
    if (!from) return false
    if (m.kid === BOX) {
      let plain: string
      try {
        plain = await openBox(self().agreePrivate, { device: from.agree }, m.body, bind)
      } catch {
        return true // forged or damaged: nothing will ever open it
      }
      // A removed device may not hand out keys.
      if (from.removed) return true
      const k = JSON.parse(plain) as GroupKey & { removed: string[] }
      db.transaction(() => {
        for (const id of k.removed) {
          const d = device(id)
          if (d) saveDevice({ ...d, removed: true })
        }
        db.exec(
          "INSERT INTO dk_keys VALUES (?, ?, ?, 0) ON CONFLICT DO NOTHING",
          k.kid,
          k.epoch,
          k.key,
        )
      })
      return true
    }
    const [k] = db.exec("SELECT key FROM dk_keys WHERE kid = ?", m.kid)
    if (!k) return false
    let packet: Packet
    try {
      packet = JSON.parse(await open(fromB64(k.key), m.body, bind))
    } catch {
      return true
    }
    if (packet.t === "app") {
      try {
        await options.onMessage(packet.d, m.sender)
      } catch {
        return false
      }
    } else if (packet.t === "devices") mergeDevices(packet.devices)
    else if (packet.t === "mailboxes") mergeMailboxes(packet.mailboxes)
    else if (packet.t === "copy" && !from.removed) await catchUp(from)
    return true
  }

  const seen = (id: string) => db.exec("SELECT 1 FROM dk_seen WHERE id = ?", id).length > 0
  const markSeen = (id: string) =>
    db.exec("INSERT INTO dk_seen VALUES (?, ?) ON CONFLICT DO NOTHING", id, now())

  async function retryParked(): Promise<number> {
    let done = 0
    for (let again = true; again; ) {
      again = false
      for (const m of db.exec("SELECT * FROM dk_parked ORDER BY at, rowid") as Incoming[]) {
        if (!(await take(m))) continue
        db.exec("DELETE FROM dk_parked WHERE id = ?", m.id)
        done++
        again = true // it may have been the key or the introduction others wait for
      }
    }
    return done
  }

  async function collect(box: MailboxRow & { cursor: number }, result: SyncResult) {
    let after = box.cursor
    for (;;) {
      const { status, data } = await call(box, groupId(), "GET", `messages?after=${after}`)
      if (status === 410) {
        result.removed = true
        return
      }
      if (status !== 200) {
        // Not a member of this mailbox yet: another member adds this device on its next visit.
        result.unreachable.push(box.id)
        return
      }
      for (const m of data.messages as Incoming[]) {
        if (seen(m.id)) continue
        if (await take(m)) result.received++
        else
          db.exec(
            "INSERT INTO dk_parked VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING",
            m.id,
            m.sender,
            m.kid,
            m.body,
            now(),
          )
        markSeen(m.id)
      }
      after = data.next
      // Saved before the next call reports it as received.
      db.exec("UPDATE dk_mailboxes SET cursor = ? WHERE id = ?", after, box.id)
      if (data.more) continue
      result.joins = Math.max(result.joins, data.joins)
      if (data.missed && get<number>(`asked:${box.id}`) !== after) {
        await sendPacket({ t: "copy" })
        set(`asked:${box.id}`, after)
      }
      await tendDevices(box, data.devices)
      return
    }
  }

  /** Make the mailbox's list of devices match the group's. */
  async function tendDevices(box: MailboxRow, there: string[]) {
    for (const d of devices()) {
      const known = there.includes(d.id)
      if (d.removed && known) await call(box, groupId(), "DELETE", `devices/${d.id}`)
      // 410: removed by a member this device has not heard from yet. The mailbox is right to refuse.
      else if (!d.removed && !known)
        await call(box, groupId(), "PUT", `devices/${d.id}`, { sign: d.sign })
    }
  }

  async function deliver(box: MailboxRow, result: SyncResult) {
    const stale = now() - OUTBOX_MS
    if (
      db.exec("SELECT 1 FROM dk_outbox WHERE mailbox = ? AND at < ? LIMIT 1", box.id, stale).length
    ) {
      // Out of reach for so long that this mail is worth less than one fresh copy of everything.
      // Boxes stay: they carry keys, which a copy does not.
      const packets: Packet[] = [
        { t: "devices", devices: devices() },
        { t: "mailboxes", mailboxes: mailboxRows() },
        { t: "copy" },
        ...(await options.snapshot()).map((d): Packet => ({ t: "app", d })),
      ]
      const sealed = await Promise.all(packets.map((p) => sealPacket(p, null)))
      db.transaction(() => {
        db.exec(
          "DELETE FROM dk_outbox WHERE mailbox = ? AND at < ? AND kid != ?",
          box.id,
          stale,
          BOX,
        )
        db.exec("UPDATE dk_outbox SET at = ? WHERE mailbox = ? AND at < ?", now(), box.id, stale)
        for (const m of sealed)
          db.exec(
            "INSERT INTO dk_outbox (mailbox, id, recipient, kid, body, at) VALUES (?, ?, ?, ?, ?, ?)",
            box.id,
            m.id,
            m.to,
            m.kid,
            m.body,
            now(),
          )
      })
    }
    for (;;) {
      const rows = db.exec(
        "SELECT * FROM dk_outbox WHERE mailbox = ? ORDER BY seq LIMIT 50",
        box.id,
      )
      const page: typeof rows = []
      let size = 0
      for (const r of rows) {
        size += r.body.length
        if (page.length && size > 1_000_000) break
        page.push(r)
      }
      if (!page.length) return
      const messages = page.map((r) => ({ id: r.id, to: r.recipient, kid: r.kid, body: r.body }))
      const { status } = await call(box, groupId(), "POST", "messages", { messages })
      if (status !== 200) {
        result.unreachable.push(box.id)
        return
      }
      db.exec("DELETE FROM dk_outbox WHERE mailbox = ? AND seq <= ?", box.id, page.at(-1).seq)
      result.sent += page.length
    }
  }

  async function syncOnce(): Promise<SyncResult> {
    const result: SyncResult = {
      received: 0,
      sent: 0,
      unreachable: [],
      joins: 0,
      removed: false,
    }
    groupId()
    db.exec("DELETE FROM dk_seen WHERE at < ?", now() - REMEMBER_MS)
    db.exec("DELETE FROM dk_parked WHERE at < ?", now() - REMEMBER_MS)
    const visit = async (work: (m: MailboxRow & { cursor: number }) => Promise<void>) => {
      for (const m of mailboxes()) {
        if (result.unreachable.includes(m.id)) continue
        try {
          await work(m)
        } catch (e) {
          if (!(e instanceof DeviceGroupError) || e.code !== "unreachable") throw e
          result.unreachable.push(m.id)
        }
      }
    }
    await visit((m) => collect(m, result))
    result.received += await retryParked()
    if (result.removed) return result
    await tendKeys()
    await visit((m) => deliver(m, result))
    return result
  }

  // One at a time: two syncs reading the same cursor would do everything twice.
  let running: Promise<SyncResult> | null = null
  const sync = (): Promise<SyncResult> => {
    running ??= syncOnce().finally(() => {
      running = null
    })
    return running
  }

  // ---- membership ---------------------------------------------------------
  const refuseIfInGroup = () => {
    if (get("group") || get("joining")) throw new DeviceGroupError("already_in_group")
  }

  return {
    sync,

    /** The device's own id once it is in a group or joining one. */
    id: (): string | null => get<DeviceKeys>("self")?.id ?? null,

    status(): {
      state: "none" | "joining" | "member"
      group: string | null
      devices: Device[]
      mailboxes: MailboxInfo[]
      unsent: number
    } {
      return {
        state: get("group") ? "member" : get("joining") ? "joining" : "none",
        group: get<string>("group"),
        devices: devices(),
        mailboxes: mailboxes().map(({ id, urls }) => ({ id, urls })),
        unsent: db.exec("SELECT COUNT(DISTINCT id) AS n FROM dk_outbox")[0].n,
      }
    },

    /** Start a group with this device as its first member. At least one mailbox must answer. */
    async create(input: {
      name: string
      meta?: Record<string, unknown>
      mailboxes: MailboxInfo[]
      /** Choose the id beforehand when the caller has to open a mailbox for it. */
      group?: string
    }): Promise<{ group: string }> {
      refuseIfInGroup()
      const keys = await generateDeviceKeys()
      const group = input.group ?? randomId()
      set("self", keys)
      try {
        for (const m of input.mailboxes) {
          const { status, data } = await call(m, group, "PUT", "group", { sign: keys.sign })
          if (status !== 200) throw new DeviceGroupError("refused", data?.error)
        }
      } catch (e) {
        unset("self")
        throw e
      }
      db.transaction(() => {
        saveDevice({
          id: keys.id,
          name: input.name,
          sign: keys.sign,
          agree: keys.agree,
          meta: input.meta ?? {},
          removed: false,
        })
        mergeMailboxes(input.mailboxes.map((m) => ({ ...m, at: now(), by: keys.id, gone: false })))
        set("group", group)
      })
      await newKey()
      return { group }
    },

    /**
     * Make a single-use invite. The link holds the secret, so put it after the
     * `#` of a web address: browsers do not send that part to the server.
     */
    async invite(
      input: { ttlMs?: number; meta?: Record<string, unknown> } = {},
    ): Promise<{ id: string; link: string; expires: number }> {
      const group = groupId()
      const id = randomId()
      const secret = randomBytes(32)
      const token = toB64(await sha256(utf8(toB64(await hkdf(secret, "dk1 join token")))))
      let expires = now() + (input.ttlMs ?? DAY)
      const open: MailboxInfo[] = []
      for (const { id: mailbox, urls } of mailboxes()) {
        try {
          const { status, data } = await call({ id: mailbox, urls }, group, "POST", "invites", {
            id,
            token,
            expires: expires + (get<number>("skew") ?? 0),
          })
          if (status !== 200) continue
          expires = Math.min(expires, data.expires - (get<number>("skew") ?? 0))
          open.push({ id: mailbox, urls })
        } catch {}
      }
      if (!open.length) throw new DeviceGroupError("unreachable")
      const invite: Invite = { secret: toB64(secret), expires, meta: input.meta ?? {} }
      set(`invite:${id}`, invite)
      return {
        id,
        expires,
        link: encodeLink({
          v: 1,
          g: group,
          i: id,
          s: invite.secret,
          m: open.map((m) => [m.id, m.urls]),
        }),
      }
    },

    async cancelInvite(id: string) {
      unset(`invite:${id}`)
      for (const m of mailboxes()) {
        try {
          await call(m, groupId(), "DELETE", `invites/${id}`)
        } catch {}
      }
    },

    /** Ask to join. Show `code`: the approving device must show the same one. */
    async join(link: string, input: { name: string }): Promise<{ code: string }> {
      refuseIfInGroup()
      let to: { g: string; i: string; s: string; m: MailboxInfo[] }
      try {
        const v = JSON.parse(new TextDecoder().decode(fromB64(link.trim())))
        if (v.v !== 1 || fromB64(v.s).length !== 32 || !Array.isArray(v.m)) throw 0
        to = {
          g: v.g,
          i: v.i,
          s: v.s,
          m: v.m.map(([id, urls]: [string, string[]]) => ({ id, urls: urls.map(checkUrl) })),
        }
      } catch {
        throw new DeviceGroupError("bad_link")
      }
      const keys = await generateDeviceKeys()
      set("self", keys)
      const token = toB64(await hkdf(fromB64(to.s), "dk1 join token"))
      // The public keys travel under the invite secret: a mailbox cannot swap in its own.
      const sealed = await seal(
        await hkdf(fromB64(to.s), "dk1 join"),
        JSON.stringify({ name: input.name, sign: keys.sign, agree: keys.agree }),
        `${to.g} ${to.i} ${keys.id}`,
      )
      let error = new DeviceGroupError("unreachable")
      for (const mailbox of to.m) {
        try {
          const { status, data } = await call(mailbox, to.g, "POST", "joins", {
            sign: keys.sign,
            token,
            invite: to.i,
            sealed,
          })
          if (status === 200) {
            const joining: Joining = {
              group: to.g,
              invite: to.i,
              secret: to.s,
              name: input.name,
              mailbox,
            }
            set("joining", joining)
            return { code: await codeOf(to.s, keys.sign, keys.agree) }
          }
          error = new DeviceGroupError(status === 410 ? "invite_gone" : "refused", data?.error)
        } catch (e) {
          if (!(e instanceof DeviceGroupError)) throw e
        }
      }
      unset("self")
      throw error
    },

    /**
     * Has a member answered? On "approved" this device is in; call `sync` next. Throws "unreachable"
     * to try again later, and "invite_gone" when nobody answered in time (`cancelJoin`, then a new link).
     */
    async checkJoin(): Promise<"pending" | "approved" | "rejected"> {
      const joining = get<Joining>("joining")
      if (!joining) {
        if (get("group")) return "approved"
        throw new DeviceGroupError("no_group")
      }
      const me = self()
      const { status, data } = await call(joining.mailbox, joining.group, "GET", `joins/${me.id}`)
      // Only a member's "no" ends the wait. Anything else may be a passing fault, and clearing this
      // device's keys on it would throw away an approval that is waiting.
      if (status === 404) throw new DeviceGroupError("invite_gone")
      if (status !== 200) throw new DeviceGroupError("unreachable", data?.error)
      if (data.status === "pending") return "pending"
      if (data.status !== "approved") {
        db.transaction(() => {
          unset("joining")
          unset("self")
        })
        return "rejected"
      }
      const answer = JSON.parse(
        await openBox(
          me.agreePrivate,
          { secret: fromB64(joining.secret) },
          data.answer,
          `${joining.group} ${joining.invite} ${me.id}`,
        ),
      ) as { keys: GroupKey[]; devices: Device[]; mailboxes: MailboxRow[] }
      db.transaction(() => {
        for (const k of answer.keys)
          db.exec(
            "INSERT INTO dk_keys VALUES (?, ?, ?, 0) ON CONFLICT DO NOTHING",
            k.kid,
            k.epoch,
            k.key,
          )
        mergeDevices(answer.devices)
        mergeMailboxes(answer.mailboxes)
        set("group", joining.group)
        unset("joining")
      })
      return "approved"
    },

    /** Stop waiting to be let in. */
    cancelJoin() {
      if (!get("joining")) return
      db.transaction(() => {
        unset("joining")
        unset("self")
      })
    },

    /** Devices asking to join. Only ones that hold the invite's secret are listed. */
    async pendingJoins(): Promise<PendingJoin[]> {
      const out = new Map<string, PendingJoin>()
      for (const m of mailboxes()) {
        try {
          const { status, data } = await call(m, groupId(), "GET", "joins")
          if (status !== 200) continue
          for (const j of data.joins) {
            const asked = await readJoin(j)
            if (asked)
              out.set(j.id, {
                device: j.id,
                name: asked.name,
                code: asked.code,
                meta: asked.invite.meta,
              })
          }
        } catch {}
      }
      return [...out.values()]
    },

    /** Let a device in: it gets the key, and a full copy through the mailbox. */
    async approve(id: string, meta?: Record<string, unknown>): Promise<Device> {
      const group = groupId()
      for (const m of mailboxes()) {
        const res = await call(m, group, "GET", "joins").catch(() => null)
        // biome-ignore lint/suspicious/noExplicitAny: a mailbox answer
        const j = res?.data?.joins?.find((x: any) => x.id === id)
        const asked = j && (await readJoin(j))
        if (!asked) continue
        const added: Device = {
          id,
          name: asked.name,
          sign: asked.sign,
          agree: asked.agree,
          meta: { ...asked.invite.meta, ...meta },
          removed: false,
        }
        const box = await sealTo(
          asked.agree,
          { secret: fromB64(asked.invite.secret) },
          JSON.stringify({
            keys: db.exec("SELECT kid, epoch, key FROM dk_keys"),
            devices: [...devices(), added],
            mailboxes: mailboxRows(),
          }),
          `${group} ${j.invite} ${id}`,
        )
        const { status, data } = await call(m, group, "POST", `joins/${id}`, {
          approve: true,
          answer: box,
        })
        if (status !== 200) throw new DeviceGroupError("refused", data?.error)
        db.transaction(() => {
          saveDevice(added)
          db.exec(
            "INSERT INTO dk_shared SELECT kid, ? FROM dk_keys WHERE mine = 1 ON CONFLICT DO NOTHING",
            id,
          )
          unset(`invite:${j.invite}`)
        })
        await sendPacket({ t: "devices", devices: devices() })
        // Taken after the mailbox knows the device: anything newer than this copy is kept for it there.
        await sendCopy(id)
        return added
      }
      throw new DeviceGroupError("not_found", id)
    },

    async reject(id: string) {
      for (const m of mailboxes()) {
        try {
          await call(m, groupId(), "POST", `joins/${id}`, { approve: false })
        } catch {}
      }
    },

    /** Put a device out and change the key, so it cannot read anything sent from now on. */
    async remove(id: string) {
      const gone = device(id)
      if (!gone) throw new DeviceGroupError("not_found", id)
      if (id === self().id) throw new DeviceGroupError("refused", "leave instead")
      saveDevice({ ...gone, removed: true })
      await shareKey(await newKey())
      await sendPacket({ t: "devices", devices: devices() })
    },

    /**
     * Add a mailbox for the group, or tell the others its new address. A new one is started here, so
     * this device must be able to reach it (`local`, or a mailbox that lets anyone start a group).
     */
    async setMailbox(info: MailboxInfo) {
      const group = groupId()
      const have = mailboxRows().find((m) => m.id === info.id)
      if (have && !have.gone && JSON.stringify(have.urls) === JSON.stringify(info.urls)) return
      const isNew = !have || have.gone
      if (isNew) {
        const { status, data } = await call(info, group, "PUT", "group", { sign: self().sign })
        // "exists": another member started it, and will let this device in.
        if (status !== 200 && data?.error !== "exists")
          throw new DeviceGroupError("refused", data?.error)
      }
      const at = Math.max(now(), (have?.at ?? 0) + 1)
      mergeMailboxes([{ id: info.id, urls: info.urls, at, by: self().id, gone: false }])
      await sendPacket({ t: "mailboxes", mailboxes: mailboxRows() })
      if (!isNew) return
      // It starts empty, so a device that can only reach this one needs everything.
      await sendPacket({ t: "devices", devices: devices() })
      await sendCopy(null)
    },

    async dropMailbox(id: string) {
      const have = mailboxRows().find((m) => m.id === id)
      if (!have || have.gone) return
      if (mailboxes().length === 1) throw new DeviceGroupError("refused", "last mailbox")
      const at = Math.max(now(), have.at + 1)
      mergeMailboxes([{ id, urls: have.urls, at, by: self().id, gone: true }])
      await sendPacket({ t: "mailboxes", mailboxes: mailboxRows() })
    },

    /** Queue a message for every other device. `sync` delivers it. */
    async send(payload: unknown) {
      groupId()
      await sendPacket({ t: "app", d: payload })
    },

    /** Forget the group on this device. The others keep it listed until one removes it. */
    leave() {
      db.transaction(() => {
        for (const t of TABLES) db.exec(`DELETE FROM ${t}`)
      })
    },
  }

  async function readJoin(j: { id: string; invite: string; sign: string; sealed: string }) {
    const invite = get<Invite>(`invite:${j.invite}`)
    if (!invite) return null
    try {
      const plain = await open(
        await hkdf(fromB64(invite.secret), "dk1 join"),
        j.sealed,
        `${groupId()} ${j.invite} ${j.id}`,
      )
      const { name, sign, agree } = JSON.parse(plain)
      if (sign !== j.sign) return null
      return { name, sign, agree, invite, code: await codeOf(invite.secret, sign, agree) }
    } catch {
      return null
    }
  }
}

/** Hosted mailboxes need HTTPS. Plain HTTP is for home and private networks, where HTTPS names are rare. */
export function checkUrl(url: string): string {
  const u = new URL(url)
  if (u.protocol === "https:") return url
  const h = u.hostname
  // Whole addresses only: "10.evil.com" starts like a private one and is not.
  const [p = -1, q = -1] = /^\d+\.\d+\.\d+\.\d+$/.test(h) ? h.split(".").map(Number) : []
  const isPrivate =
    p === 127 ||
    p === 10 ||
    (p === 192 && q === 168) ||
    (p === 169 && q === 254) ||
    (p === 172 && q >= 16 && q <= 31) ||
    (p === 100 && q >= 64 && q <= 127) ||
    h === "localhost" ||
    h.endsWith(".local") ||
    h.endsWith(".ts.net")
  if (u.protocol !== "http:" || !isPrivate) throw new DeviceGroupError("bad_link", "needs https")
  return url
}
