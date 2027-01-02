/** Device groups: what one client does with bad input, wrong clocks and tampered mail. Laws over many devices are in oracles/devices-*. */
import assert from "node:assert/strict"
import { DatabaseSync } from "node:sqlite"
import {
  generateDeviceKeys,
  open,
  openBox,
  randomBytes,
  seal,
  sealTo,
} from "../src/devices/crypto.js"
import {
  checkUrl,
  createDeviceGroup,
  createReplica,
  packRows,
  type RowOp,
  type RowStore,
  type SyncDb,
  unpackRows,
} from "../src/devices/index.js"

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

const memory = (): SyncDb => {
  const db = new Database(":memory:")
  return {
    exec: (q, ...p) => db.query(q).all(...p),
    transaction: (run) => db.transaction(run)(),
  }
}
const rejects = (p: Promise<unknown>, code: string) =>
  assert.rejects(p, (e: { code?: string }) => e.code === code)

// ---- sealing
{
  const key = randomBytes(32)
  const sealed = await seal(key, "₹500", "ctx")
  assert.equal(await open(key, sealed, "ctx"), "₹500")
  await assert.rejects(open(key, sealed, "other"))
  await assert.rejects(open(randomBytes(32), sealed, "ctx"))
  const [a, b, mallory] = await Promise.all([
    generateDeviceKeys(),
    generateDeviceKeys(),
    generateDeviceKeys(),
  ])
  const box = await sealTo(b.agree, { device: a.agreePrivate }, "key", "ctx")
  assert.equal(await openBox(b.agreePrivate, { device: a.agree }, box, "ctx"), "key")
  // Made by someone else and passed off as a's: this is what stops a mailbox handing out its own key.
  const fake = await sealTo(b.agree, { device: mallory.agreePrivate }, "key", "ctx")
  await assert.rejects(openBox(b.agreePrivate, { device: a.agree }, fake, "ctx"))
  await assert.rejects(openBox(mallory.agreePrivate, { device: a.agree }, box, "ctx"))
}

// ---- addresses
for (const ok of [
  "https://sync.example.com",
  "http://192.168.1.4:3002",
  "http://100.80.1.2:3002",
  "http://mini.local:3002",
])
  assert.equal(checkUrl(ok), ok)
for (const bad of [
  "http://sync.example.com",
  "http://100.200.0.1",
  "http://172.32.0.1",
  "ftp://10.0.0.1",
  "http://10.evil.com",
])
  assert.throws(() => checkUrl(bad), bad)

// ---- one client
{
  const calls: Request[] = []
  let reply = (_: Request): Response => Response.json({ ok: true })
  let now = 1_800_000_000_000
  const group = await createDeviceGroup({
    db: memory(),
    now: () => now,
    onMessage: () => {},
    snapshot: () => [],
    fetch: async (r) => {
      calls.push(r.clone())
      return reply(r)
    },
  })
  await rejects(group.sync(), "no_group")
  await rejects(group.join("not a link", { name: "x" }), "bad_link")
  assert.equal(group.status().state, "none")
  reply = () => {
    throw new Error("offline")
  }
  const start = {
    name: "a",
    mailboxes: [{ id: "cloud", urls: ["https://a.test", "https://b.test"] }],
  }
  await rejects(group.create(start), "unreachable")
  assert.equal(group.id(), null, "a failed start leaves nothing")
  assert.deepEqual(
    calls.map((c) => new URL(c.url).host),
    ["a.test", "b.test"],
    "tries each address",
  )

  // The mailbox says this clock is wrong: sign with its time instead.
  calls.length = 0
  const right = now + 3_600_000
  reply = (r) =>
    Number(r.headers.get("x-at")) === right
      ? Response.json({ ok: true })
      : Response.json({ error: "clock", now: right }, { status: 401 })
  await group.create({ name: "a", mailboxes: [{ id: "cloud", urls: ["https://a.test"] }] })
  assert.equal(calls.length, 2)
  now += 1
  await rejects(group.create(start), "already_in_group")
  await rejects(group.send("z".repeat(200_000)), "too_large")
  await group.send("hello")
  assert.equal(group.status().unsent, 1)
  await rejects(group.remove(group.id() as string), "refused")
  await rejects(group.dropMailbox("cloud"), "refused")
  // Somebody else's server on this address: not our mailbox, and the mail stays.
  reply = () => Response.json({ error: "not_found" }, { status: 404 })
  assert.deepEqual((await group.sync()).unreachable, ["cloud"])
  reply = () => new Response("<html>login to wifi</html>")
  assert.deepEqual((await group.sync()).unreachable, ["cloud"])
  assert.equal(group.status().unsent, 1)
  group.leave()
  assert.equal(group.status().state, "none")
  assert.equal(group.id(), null)
}

// ---- waiting to be let in: only a clear "no" gives up
{
  let reply = (): Response => Response.json({ ok: true })
  const guest = await createDeviceGroup({
    db: memory(),
    onMessage: () => {},
    snapshot: () => [],
    fetch: async () => reply(),
  })
  const secret = Buffer.from(randomBytes(32)).toString("base64url")
  const m = [["cloud", ["https://a.test"]]]
  const link = Buffer.from(JSON.stringify({ v: 1, g: "g", i: "i", s: secret, m }))
  await guest.join(link.toString("base64url"), { name: "phone" })
  const me = guest.id()
  const faults: [number, string][] = [
    [404, "invite_gone"],
    [401, "unreachable"],
    [403, "unreachable"],
    [500, "unreachable"],
  ]
  for (const [status, code] of faults) {
    reply = () => Response.json({ error: status === 404 ? "not_found" : "other" }, { status })
    await rejects(guest.checkJoin(), code)
    assert.equal(guest.status().state, "joining", `${status} keeps waiting`)
    assert.equal(guest.id(), me, `${status} keeps its keys`)
  }
  reply = () => Response.json({ status: "rejected" })
  assert.equal(await guest.checkJoin(), "rejected")
  assert.equal(guest.id(), null)
}

// ---- a device whose clock is an hour slow edits what it can see: its edit must still win
{
  const T = [{ name: "t", fields: ["v"] }] as const
  const make = (node: string) => {
    const row = { v: null as string | null, at: 0 }
    const store: RowStore = {
      scan: async () => ({
        rows: row.at ? [{ table: "t", id: "1", fields: { v: row.v }, at: row.at }] : [],
        deleted: [],
        cursor: "",
      }),
      check: (_t, f) => f,
      put: async (_t, _id, f) => {
        Object.assign(row, { v: f.v, at: 1 })
        return true
      },
      remove: async () => {},
    }
    return { row, replica: createReplica({ db: memory(), tables: T, store, node: () => node }) }
  }
  const fast = make("fast")
  const slow = make("slow")
  Object.assign(fast.row, { v: "first", at: 5_000_000 })
  for (const ops of await fast.replica.collect()) await slow.replica.merge(ops)
  assert.equal(slow.row.v, "first")
  Object.assign(slow.row, { v: "second", at: 1_400_000 })
  for (const ops of await slow.replica.collect()) await fast.replica.merge(ops)
  assert.equal(fast.row.v, "second")
  assert.deepEqual(await fast.replica.collect(), [], "what arrived is not sent back")
}
// ---- rows packed for a backup come back as they were
{
  const h = (wall: number, node = "a") => ({ wall, n: 0, node })
  const ops: RowOp[] = [
    { t: "x", id: "1", f: { a: ["1", h(5)], b: [null, h(5)], c: [true, h(5, "b")] }, a: ["2"] },
    {
      t: "x",
      id: "3",
      g: { m: [{ value: "1", base: null, hlc: h(0), resolve: ["1", "2"] }] },
      d: h(0),
    },
    { t: "x", id: "4" },
  ]
  const packed = packRows(ops)
  assert.equal(packed.times.length, 3)
  assert.deepEqual(unpackRows(JSON.parse(JSON.stringify(packed))), ops)
  assert.throws(() => unpackRows({ times: [], rows: packed.rows }), /damaged/)
}
console.log("devices: ok")
