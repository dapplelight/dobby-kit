/** Test rig for device groups: real mailbox code and real client code on in-memory SQLite, with a switchable network. */
import { DatabaseSync } from "node:sqlite"
import {
  createDeviceGroup,
  createReplica,
  type DeviceGroup,
  type Fields,
  type Replica,
  type ReplicaTable,
  type RowOp,
  type RowStore,
  type SyncDb,
} from "../../packages/lib/src/devices/index.ts"
import { handleMailbox, type MailboxLimits } from "../../packages/server/src/mailbox/index.ts"

export function memoryDb(): SyncDb {
  const db = new DatabaseSync(":memory:")
  const prepared = new Map<string, ReturnType<typeof db.prepare>>()
  return {
    exec(q, ...p) {
      const s = prepared.get(q) ?? db.prepare(q)
      prepared.set(q, s)
      return s.all(...p) as never[]
    },
    transaction(run) {
      if (db.isTransaction) return run()
      db.exec("BEGIN")
      try {
        const out = run()
        db.exec("COMMIT")
        return out
      } catch (e) {
        db.exec("ROLLBACK")
        throw e
      }
    },
  }
}

export type World = ReturnType<typeof world>

export function world(limits?: Partial<MailboxLimits>) {
  let clock = 1_800_000_000_000
  const boxes = new Map<string, SyncDb>()
  const seen: string[] = []
  return {
    now: () => clock,
    pass: (ms: number) => {
      clock += ms
    },
    /** Every body a mailbox was given, for looking for leaks. */
    seen,
    box: (id: string) => boxes.get(id) as SyncDb,
    /** The network as one device has it: `up` says which mailboxes it reaches now. */
    network:
      (up: (mailbox: string) => boolean, dropReply: () => boolean = () => false) =>
      async (request: Request): Promise<Response> => {
        const id = new URL(request.url).hostname.split(".")[0] as string
        if (!up(id)) throw new Error("offline")
        seen.push(await request.clone().text())
        const db = boxes.get(id) ?? boxes.set(id, memoryDb()).get(id)
        const group = new URL(request.url).pathname.split("/")[2] as string
        const res = await handleMailbox(db as SyncDb, request, {
          group,
          now: () => clock,
          allowCreate: true,
          limits,
        })
        // The mailbox did the work and the answer was lost on the way back.
        if (dropReply()) throw new Error("reply lost")
        return res
      },
  }
}

export const mailbox = (id: string) => ({ id, urls: [`https://${id}.test`] })

/** A device that keeps the messages it gets. */
export async function listener(w: World, up = (_: string) => true, drop = () => false) {
  const log = new Set<string>()
  const db = memoryDb()
  const group: DeviceGroup = await createDeviceGroup({
    db,
    now: w.now,
    fetch: w.network(up, drop),
    onMessage: (p) => {
      for (const m of p as string[]) log.add(m)
    },
    snapshot: () => (log.size ? [[...log]] : []),
  })
  return {
    group,
    log,
    db,
    say: async (m: string) => {
      log.add(m)
      await group.send([m])
    },
  }
}

/** Sync everyone until a whole round moves nothing. Fails if they never settle. */
export async function settle(
  w: World,
  all: { sync: () => Promise<{ received: number; sent: number }> }[],
) {
  // Two quiet rounds: a device tidies a mailbox's member list on one call and delivers on the next.
  for (let round = 0, quiet = 0; quiet < 2; round++) {
    if (round > 20) throw new Error("devices never settle")
    w.pass(1000)
    let moved = 0
    for (const x of all) {
      const r = await x.sync()
      moved += r.received + r.sent
    }
    quiet = moved ? 0 : quiet + 1
  }
}

export async function admit(host: DeviceGroup, guest: DeviceGroup, name: string) {
  const { link } = await host.invite()
  const { code } = await guest.join(link, { name })
  const [ask] = await host.pendingJoins()
  if (!ask || ask.code !== code) throw new Error("codes differ")
  await host.approve(ask.device)
  if ((await guest.checkJoin()) !== "approved") throw new Error("not approved")
  return ask.device
}

/** An app database in memory: rows, unique slugs and foreign keys, like a real one. */
export function appTable(w: World, tables: readonly ReplicaTable[]) {
  type Rec = { fields: Fields; at: number }
  const rows = new Map<string, Rec>()
  const deleted: { table: string; id: string; at: number }[] = []
  const picks = new Map<string, { field: string; values: (string | number | boolean | null)[] }>()
  const conflicts = new Map<string, unknown>()
  const key = (t: string, id: string) => `${t}/${id}`
  const store: RowStore = {
    async scan() {
      return {
        rows: [...rows].map(([k, r]) => {
          const [table = "", id = ""] = k.split("/")
          const pick = picks.get(k)
          return { table, id, fields: r.fields, at: r.at, ...(pick && { resolved: [pick] }) }
        }),
        deleted,
        cursor: String(w.now()),
      }
    },
    async match(table, fields) {
      if (!("slug" in fields)) return null
      for (const [k, r] of rows)
        if (k.startsWith(`${table}/`) && r.fields.slug === fields.slug)
          return k.split("/")[1] as string
      return null
    },
    check: (_t, f) => f,
    async put(table, id, fields, was, isNew) {
      const spec = tables.find((t) => t.name === table)
      const cur = rows.get(key(table, id))
      if (isNew && cur) return false
      if (!isNew && (!cur || Object.keys(fields).some((f) => cur.fields[f] !== was?.[f])))
        return false
      const next = { ...cur?.fields, ...fields }
      for (const [f, target] of Object.entries(spec?.refs ?? {}))
        if (next[f] && !rows.has(key(target, String(next[f])))) next[f] = null
      if ("slug" in next)
        for (const [k, r] of rows)
          if (k !== key(table, id) && k.startsWith(`${table}/`) && r.fields.slug === next.slug)
            throw new Error("unique slug")
      rows.set(key(table, id), { fields: next, at: w.now() })
      return true
    },
    async remove(table, id) {
      rows.delete(key(table, id))
      deleted.push({ table, id, at: w.now() })
      for (const t of tables)
        for (const [f, target] of Object.entries(t.refs ?? {}))
          if (target === table)
            for (const [k, r] of rows)
              if (k.startsWith(`${t.name}/`) && r.fields[f] === id)
                rows.set(k, { fields: { ...r.fields, [f]: null }, at: w.now() })
    },
    async conflict(table, id, field, c) {
      if (c) conflicts.set(`${key(table, id)}/${field}`, c)
      else conflicts.delete(`${key(table, id)}/${field}`)
    },
  }
  return { rows, deleted, picks, conflicts, store, key }
}

/** A device with an app database kept in sync. */
export async function peer(
  w: World,
  tables: readonly ReplicaTable[],
  up = (_: string) => true,
  drop = () => false,
) {
  const app = appTable(w, tables)
  const db = memoryDb()
  let replica: Replica
  const group: DeviceGroup = await createDeviceGroup({
    db,
    now: w.now,
    fetch: w.network(up, drop),
    onMessage: (ops) => replica.merge(ops as RowOp[]),
    snapshot: () => replica.snapshot(),
  })
  replica = createReplica({ db, tables, store: app.store, node: () => group.id() ?? "" })
  const sync = async () => {
    for (const ops of await replica.collect()) await group.send(ops)
    await replica.retry()
    return group.sync()
  }
  return { app, group, replica, sync, db }
}
