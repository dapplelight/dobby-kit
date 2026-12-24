/**
 * The mailbox against callers who should get nothing: forged, replayed, uninvited, removed, oversized.
 * Then the same handler as a Durable Object and as a home server over real HTTP.
 */
import assert from "node:assert/strict"
import { DatabaseSync } from "node:sqlite"
import { bunDb, bunMailbox } from "../src/mailbox/bun.js"
import { mailboxObject, routeMailbox } from "../src/mailbox/cloudflare.js"
import { handleMailbox, type MailboxOptions, mailboxLastSeen } from "../src/mailbox/index.js"
import { homeAddresses, tailscaleState } from "../src/net/tailscale.js"

/** node:sqlite with bun:sqlite's shape, so the types of Bun stay out of this package. */
class Database {
  #db: DatabaseSync
  constructor(path: string) {
    this.#db = new DatabaseSync(path)
  }
  query(sql: string) {
    const s = this.#db.prepare(sql)
    return { all: (...p: any[]) => s.all(...p) as any[] }
  }
  transaction<T>(run: () => T) {
    return () => {
      this.#db.exec("BEGIN")
      try {
        const out = run()
        this.#db.exec("COMMIT")
        return out
      } catch (e) {
        this.#db.exec("ROLLBACK")
        throw e
      }
    }
  }
  close() {
    this.#db.close()
  }
}

const b64 = (b: ArrayBuffer | Uint8Array) =>
  Buffer.from(b as Uint8Array<ArrayBuffer>).toString("base64url")
const sha = async (s: string) => b64(await crypto.subtle.digest("SHA-256", Buffer.from(s)))
const GROUP = "group-aaaaaaaaaaaa"
const DAY = 86_400_000
let clock = 1_800_000_000_000

type Dev = { id: string; sign: string; key: CryptoKey }
async function dev(id: string): Promise<Dev> {
  const k = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair
  return {
    id: id.padEnd(16, "-"),
    key: k.privateKey,
    sign: b64(await crypto.subtle.exportKey("raw", k.publicKey)),
  }
}
type Extra = { at?: number; as?: string; base?: string; signedPath?: string }
async function req(d: Dev, method: string, path: string, body?: unknown, x: Extra = {}) {
  const raw = body === undefined ? "" : JSON.stringify(body)
  const at = x.at ?? clock
  const full = `/v1/${GROUP}/${path}`
  const message = `dk1\n${method}\n${x.signedPath ?? full}\n${at}\n${await sha(raw)}`
  const signature = b64(await crypto.subtle.sign({ name: "Ed25519" }, d.key, Buffer.from(message)))
  return new Request((x.base ?? "http://box.test") + full, {
    method,
    headers: { "x-device": x.as ?? d.id, "x-at": String(at), "x-signature": signature },
    ...(raw && { body: raw }),
  })
}

function box(options: Partial<MailboxOptions> = {}) {
  const db = bunDb(new Database(":memory:"))
  const raw = (r: Request) =>
    handleMailbox(db, r, { group: GROUP, now: () => clock, allowCreate: true, ...options })
  const call = async (d: Dev, method: string, path: string, body?: unknown, x?: Extra) => {
    const res = await raw(await req(d, method, path, body, x))
    return { ...((await res.json()) as any), http: res.status } as any
  }
  return { db, raw, call }
}
const msg = (n: number | string, body = "sealed", to?: Dev) => ({
  id: `message-${n}`.padEnd(16, "-"),
  kid: "k",
  body,
  ...(to && { to: to.id }),
})
const invite = async (n: string, token = "token") => ({
  id: `invite-${n}`.padEnd(16, "-"),
  token: await sha(token),
  expires: clock + DAY,
})

const a = await dev("a")
const b = await dev("b")
const x = await dev("x")

// ---- who may call
{
  const { call, raw, db } = box()
  assert.equal((await call(a, "GET", "messages")).http, 404, "no group yet")
  assert.equal(mailboxLastSeen(db), null, "asking leaves nothing behind")
  assert.equal((await call(a, "PUT", "group", { sign: a.sign })).http, 200)
  assert.equal((await call(a, "PUT", "group", { sign: a.sign })).http, 200, "a retry is fine")
  assert.equal((await call(x, "PUT", "group", { sign: x.sign })).error, "exists", "no takeover")
  assert.equal((await call(x, "PUT", "group", { sign: x.sign }, { as: a.id })).error, "exists")
  assert.equal((await call(x, "GET", "messages")).error, "unknown_device")
  assert.equal((await call(x, "GET", "messages", undefined, { as: a.id })).error, "bad_signature")
  // A signature for one call does not fit another.
  const other = `/v1/${GROUP}/joins`
  assert.equal(
    (await call(a, "GET", "messages", undefined, { signedPath: other })).error,
    "bad_signature",
  )
  const signed = await req(a, "POST", "messages", { messages: [msg(1)] })
  const changed = new Request(signed.url, {
    method: "POST",
    headers: signed.headers,
    body: JSON.stringify({ messages: [msg(2)] }),
  })
  assert.equal((await raw(changed)).status, 401, "body is covered")
  const late = await call(a, "GET", "messages", undefined, { at: clock - 6 * 60_000 })
  assert.equal(late.error, "clock")
  assert.equal(late.now, clock, "says the right time, so a wrong clock can be corrected")
  assert.equal((await call(a, "GET", "messages", undefined, { at: Number.NaN })).http, 401)
  const bare = await raw(new Request(`http://box.test/v1/${GROUP}/messages`))
  assert.equal(bare.status, 400)
}

// ---- joining
{
  const { call } = box()
  await call(a, "PUT", "group", { sign: a.sign })
  const i = await invite("1")
  assert.equal((await call(a, "POST", "invites", i)).http, 200)
  const ask = { sign: b.sign, token: "token", invite: i.id, sealed: "s" }
  assert.equal((await call(b, "POST", "joins", { ...ask, token: "guess" })).error, "invite_gone")
  assert.equal((await call(b, "POST", "joins", ask)).http, 200)
  assert.equal((await call(b, "POST", "joins", ask)).http, 200, "a lost reply can be retried")
  const again = { ...ask, sign: x.sign }
  assert.equal((await call(x, "POST", "joins", again)).error, "invite_gone", "one use")
  assert.equal((await call(b, "GET", "messages")).error, "unknown_device", "outside until approved")
  assert.equal((await call(b, "POST", `joins/${b.id}`, { approve: true, answer: "k" })).http, 401)
  assert.equal((await call(b, "GET", `joins/${b.id}`)).status, "pending")
  assert.equal((await call(x, "GET", `joins/${b.id}`)).error, "unknown_device")
  await call(a, "POST", `joins/${b.id}`, { approve: true, answer: "sealed key" })
  assert.equal((await call(b, "GET", `joins/${b.id}`)).answer, "sealed key")
  assert.deepEqual((await call(b, "GET", "messages")).messages, [])

  // Collected, so the sealed key does not stay on the server.
  assert.equal((await call(b, "GET", `joins/${b.id}`)).http, 404)

  // Approved, then not opened for weeks: the way in is still there.
  const slow = await dev("slow")
  const s = await invite("slow")
  await call(a, "POST", "invites", s)
  const slowAsk = { sign: slow.sign, token: "token", invite: s.id, sealed: "s" }
  await call(slow, "POST", "joins", slowAsk)
  await call(a, "POST", `joins/${slow.id}`, { approve: true, answer: "still here" })
  clock += 20 * DAY
  await call(a, "GET", "messages")
  assert.equal((await call(slow, "GET", `joins/${slow.id}`)).answer, "still here")

  const j = await invite("2")
  await call(a, "POST", "invites", j)
  clock += DAY + 1
  const lateAsk = { sign: x.sign, token: "token", invite: j.id, sealed: "s" }
  assert.equal((await call(x, "POST", "joins", lateAsk)).error, "invite_gone", "expired")
  const k = await invite("3")
  await call(a, "POST", "invites", k)
  await call(a, "DELETE", `invites/${k.id}`)
  const cancelled = { ...lateAsk, invite: k.id }
  assert.equal((await call(x, "POST", "joins", cancelled)).error, "invite_gone", "cancelled")
  const r = await invite("4")
  await call(a, "POST", "invites", r)
  await call(x, "POST", "joins", { ...lateAsk, invite: r.id })
  await call(a, "POST", `joins/${x.id}`, { approve: false })
  assert.equal((await call(x, "GET", `joins/${x.id}`)).status, "rejected")
  assert.equal(
    (await call(a, "POST", `joins/${x.id}`, { approve: true, answer: "k" })).error,
    "answered",
  )
}

// ---- mail
{
  const { call, db } = box({
    limits: { messageSize: 100, messagesPerCall: 3, waiting: 250, devices: 3 },
  })
  const left = () => db.exec("SELECT COUNT(*) AS n FROM mb_messages")[0].n
  await call(a, "PUT", "group", { sign: a.sign })
  await call(a, "PUT", `devices/${b.id}`, { sign: b.sign })
  await call(a, "PUT", `devices/${x.id}`, { sign: x.sign })
  const full = await dev("full")
  assert.equal(
    (await call(a, "PUT", `devices/${full.id}`, { sign: full.sign })).error,
    "too_many_devices",
  )
  await call(a, "POST", "messages", { messages: [msg(1), msg(2, "for x", x)] })
  await call(a, "POST", "messages", { messages: [msg(1)] })
  const got = await call(b, "GET", "messages?after=0")
  assert.deepEqual(
    got.messages.map((m: any) => m.body),
    ["sealed"],
    "once, and only its own",
  )
  assert.ok(got.next >= 2, "skips past mail for others")
  assert.equal((await call(a, "GET", "messages")).messages.length, 0, "not its own back")
  await call(b, "GET", `messages?after=${got.next}`)
  assert.equal(left(), 2, "kept until x has it")
  const mine = await call(x, "GET", "messages?after=0")
  assert.equal(mine.messages.length, 2)
  await call(x, "GET", `messages?after=${mine.next}`)
  assert.equal(left(), 0, "gone once everyone has it")

  const big = "z".repeat(100)
  assert.equal((await call(a, "POST", "messages", { messages: [msg(3, `${big}z`)] })).http, 400)
  assert.equal(
    (await call(a, "POST", "messages", { messages: [msg(4), msg(5), msg(6), msg(7)] })).http,
    400,
  )
  await call(a, "POST", "messages", { messages: [msg(8, big), msg(9, big)] })
  assert.equal((await call(a, "POST", "messages", { messages: [msg(10, big)] })).error, "full")
  assert.equal((await call(a, "GET", "messages?after=-1")).http, 400)
  // Claiming to have read the future must not lose mail that has not been sent yet.
  await call(b, "GET", "messages?after=9999")
  const seenAll = (await call(x, "GET", `messages?after=${mine.next}`)).next
  await call(x, "GET", `messages?after=${seenAll}`)
  await call(a, "POST", "messages", { messages: [msg(11)] })
  assert.equal((await call(b, "GET", `messages?after=${seenAll}`)).messages.length, 1)

  clock += 31 * DAY
  const missed = await call(b, "GET", "messages?after=0")
  assert.equal(missed.missed, true)
  assert.equal((await call(b, "GET", `messages?after=${missed.next}`)).missed, false)

  await call(a, "DELETE", `devices/${x.id}`)
  assert.equal((await call(x, "GET", "messages")).error, "removed")
  assert.equal(
    (await call(b, "PUT", `devices/${x.id}`, { sign: x.sign })).error,
    "removed",
    "a member that has not heard cannot add it back",
  )
}

// ---- Durable Object
{
  const objects = new Map<string, { obj: any; state: any; alarm: number | null; wiped: number }>()
  const Mailbox = mailboxObject({ now: () => clock })
  const ns = {
    idFromName: (n: string) => n,
    get(id: never) {
      let o = objects.get(id)
      if (!o) {
        let db = new Database(":memory:")
        const slot: any = { alarm: null, wiped: 0 }
        slot.state = {
          storage: {
            sql: { exec: (q: string, ...p: any[]) => ({ toArray: () => db.query(q).all(...p) }) },
            transactionSync: (run: () => unknown) => db.transaction(run)(),
            getAlarm: async () => slot.alarm,
            setAlarm: async (t: number) => {
              slot.alarm = t
            },
            deleteAlarm: async () => {
              slot.alarm = null
            },
            deleteAll: async () => {
              slot.wiped++
              db = new Database(":memory:")
            },
          },
        }
        slot.obj = new Mailbox(slot.state)
        o = slot
        objects.set(id, slot)
      }
      return (o as any).obj
    },
  }
  const go = async (d: Dev, method: string, path: string, body?: unknown, limit?: any) => {
    const res = await routeMailbox(ns, await req(d, method, path, body), limit)
    return { status: res.status, headers: res.headers, body: (await res.json()) as any }
  }
  assert.equal((await go(a, "GET", "messages")).status, 404)
  assert.equal(objects.get(GROUP)?.alarm, null, "a stray request schedules nothing")
  assert.equal((await go(a, "PUT", "group", { sign: a.sign }, async () => false)).status, 429)
  assert.equal((await go(a, "PUT", "group", { sign: a.sign }, async () => true)).status, 200)
  const ok = await go(a, "GET", "messages", undefined, async () => false)
  assert.equal(ok.status, 200, "only starting a group is limited")
  assert.equal(ok.headers.get("access-control-allow-origin"), "*")
  const bad = await routeMailbox(ns, new Request("http://x/v1/short/messages"))
  assert.equal(bad.status, 404)
  const o = objects.get(GROUP) as any
  assert.equal(o.alarm, clock + DAY)
  await o.obj.alarm()
  assert.equal(o.wiped, 0)
  clock += 181 * DAY
  await o.obj.alarm()
  assert.equal(o.wiped, 1, "an abandoned mailbox deletes itself")
  assert.equal(o.alarm, null)
}

// ---- at home, over HTTP
{
  let woke = 0
  const home = bunMailbox({
    file: new Database(":memory:"),
    group: GROUP,
    now: () => clock,
    onMessages: () => woke++,
  })
  const server = (globalThis as any).Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: home.fetch,
  })
  const base = `http://127.0.0.1:${server.port}`
  assert.equal((await fetch(await req(a, "PUT", "group", { sign: a.sign }, { base }))).status, 403)
  assert.equal((await home.local(await req(a, "PUT", "group", { sign: a.sign }))).status, 200)
  const sent = await fetch(await req(a, "POST", "messages", { messages: [msg(1)] }, { base }))
  assert.equal(sent.status, 200)
  assert.equal(woke, 1)
  assert.equal((await fetch(`${base}/v1/another-group-id-/messages`)).status, 404)
  await server.stop(true)
  home.close()
}

// ---- Tailscale
{
  const run =
    (status: unknown, only = "tailscale") =>
    async (cmd: string, args: string[]) => {
      if (cmd !== only) throw new Error("ENOENT")
      if (args[0] === "version") return "1.90"
      if (status instanceof Error) throw status
      return JSON.stringify(status)
    }
  const none = await tailscaleState(async () => Promise.reject(new Error("ENOENT")), "darwin")
  assert.deepEqual(none, { state: "not_installed", install: "https://tailscale.com/download/mac" })
  assert.deepEqual(await tailscaleState(run(new Error("down")), "linux"), { state: "not_running" })
  assert.deepEqual(await tailscaleState(run({ BackendState: "Stopped" }), "linux"), {
    state: "not_running",
  })
  const login = { BackendState: "NeedsLogin", AuthURL: "https://login.tailscale.com/a/1" }
  assert.deepEqual(await tailscaleState(run(login), "linux"), {
    state: "signed_out",
    signIn: login.AuthURL,
  })
  const mac = "/Applications/Tailscale.app/Contents/MacOS/Tailscale"
  const up = {
    BackendState: "Running",
    Self: { TailscaleIPs: ["fd7a::1", "100.80.1.2"], DNSName: "mini.tail1.ts.net." },
  }
  assert.deepEqual(await tailscaleState(run(up, mac), "darwin"), {
    state: "connected",
    ip: "100.80.1.2",
    name: "mini.tail1.ts.net",
  })
  const nic = (address: string, internal = false) => ({ address, family: "IPv4", internal })
  assert.deepEqual(
    homeAddresses({ lo: [nic("127.0.0.1", true)], en0: [nic("192.168.1.9"), nic("8.8.8.8")] }),
    ["192.168.1.9"],
  )
}
console.log("mailbox: ok")
