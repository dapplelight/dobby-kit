/**
 * This oracle owns what `createReplica` promises about an app's rows, run on three devices through the
 * real group and mailbox.
 * Owns: packages/lib/src/devices/replica.ts#createReplica
 *
 * ```ts
 * phone: amount 500 → 450   (offline)
 * pc:    amount 500 → 400   (offline)
 * // → both show the later edit, and both keep the other as an open conflict
 * ```
 *
 * The obvious sync sends whole rows and lets the last one win, which silently drops the other
 * person's edit of a different field, and one of two amounts.
 *
 * Laws. `same rows everywhere`: when all devices have synced, they hold the same rows; every plain
 * field holds the last edit made to it on any device; a row is gone only if nothing edited it after it
 * was deleted; an amount somebody typed and nobody has seen since is still offered as a conflict; two
 * rows made separately for one thing are one row; nothing is left waiting.
 *
 * Authority: the JSDoc of `packages/lib/src/devices/replica.ts` and `packages/lib/src/sync/index.ts`.
 *
 * Limits: three devices, two mailboxes, clocks that agree; edits happen at distinct times.
 */
import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { admit, mailbox, peer, settle, world } from "./support/devices.ts"

const TABLES = [
  { name: "cat", fields: ["slug", "name"] },
  { name: "txn", fields: ["amount", "note", "cat"], guarded: ["amount"], refs: { cat: "cat" } },
] as const

type Who = 0 | 1 | 2
type Step =
  | { k: "add"; who: Who }
  | { k: "edit"; who: Who; row: number; field: "amount" | "note" | "cat" }
  | { k: "category"; who: Who; slug: "x" | "y" }
  | { k: "delete"; who: Who; row: number }
  | { k: "sync"; who: Who; cloud: boolean; home: boolean; drop: boolean }
type History = { steps: Step[] }

const who = fc.constantFrom<Who>(0, 1, 2)
const row = fc.integer({ min: 0, max: 3 })
const step = fc.oneof(
  { weight: 2, arbitrary: fc.record({ k: fc.constant("add" as const), who }) },
  {
    weight: 5,
    arbitrary: fc.record({
      k: fc.constant("edit" as const),
      who,
      row,
      field: fc.constantFrom("amount" as const, "note" as const, "cat" as const),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      k: fc.constant("category" as const),
      who,
      slug: fc.constantFrom("x" as const, "y" as const),
    }),
  },
  { weight: 1, arbitrary: fc.record({ k: fc.constant("delete" as const), who, row }) },
  {
    weight: 6,
    arbitrary: fc.record({
      k: fc.constant("sync" as const),
      who,
      cloud: fc.boolean(),
      home: fc.boolean(),
      drop: fc.boolean(),
    }),
  },
)
const sync = (w: Who, cloud = true, home = true, drop = false): Step => ({
  k: "sync",
  who: w,
  cloud,
  home,
  drop,
})
const everyone: Step[] = [sync(0), sync(1), sync(2), sync(0), sync(1), sync(2)]

/** What really happened, in order: the check works the answer out from this, not from the replica. */
type Did =
  | { k: "set"; row: string; field: string; value: string | null; was: string | null }
  | { k: "gone"; row: string }
type Final = {
  did: Did[]
  /** Per device: row → fields, with categories as their slug. */
  devices: Record<string, Record<string, string | null>>[]
  conflicts: Record<string, string[]>[]
  slugs: string[][]
  waiting: number
}

oracleProperty({
  id: "devices-replica/same rows everywhere",
  owns: ["packages/lib/src/devices/replica.ts#createReplica"],
  law: {
    statement:
      "After all devices sync they hold the same rows: the last edit of each plain field, no row edited after its delete lost, every unseen amount kept as a conflict, one row per slug, nothing waiting.",
    authority: "packages/lib/src/devices/replica.ts and packages/lib/src/sync/index.ts JSDoc.",
    limits: "Three devices, agreeing clocks, distinct edit times.",
  },
  histories: {
    arbitrary: fc.record({ steps: fc.array(step, { minLength: 4, maxLength: 35 }) }),
    states: [
      "out of order",
      "offline edit",
      "amount clash",
      "delete against edit",
      "same category twice",
    ],
    measured: [],
    runs: 150,
    fixedSeeds: [20261224],
    constructed: [
      {
        name: "an edit arrives before the row it edits",
        enters: ["out of order", "offline edit"],
        build: (): History => ({
          steps: [
            { k: "add", who: 2 },
            sync(2, false, true),
            sync(0, false, true),
            { k: "edit", who: 0, row: 0, field: "amount" },
            sync(0, true, false),
            sync(1, true, false),
          ],
        }),
      },
      {
        name: "a category arrives after a row that uses it",
        enters: ["out of order", "offline edit"],
        build: (): History => ({
          steps: [
            { k: "add", who: 1 },
            ...everyone,
            { k: "category", who: 0, slug: "x" },
            sync(0, false, true),
            sync(1, false, true),
            { k: "edit", who: 1, row: 0, field: "cat" },
            sync(1),
            sync(2, true, false),
          ],
        }),
      },
      {
        name: "two amounts at once",
        enters: ["amount clash"],
        build: (): History => ({
          steps: [
            { k: "add", who: 0 },
            ...everyone,
            { k: "edit", who: 0, row: 0, field: "amount" },
            { k: "edit", who: 1, row: 0, field: "amount" },
          ],
        }),
      },
      {
        name: "deleted here, edited there later",
        enters: ["delete against edit"],
        build: (): History => ({
          steps: [
            { k: "add", who: 0 },
            ...everyone,
            { k: "delete", who: 0, row: 0 },
            { k: "edit", who: 1, row: 0, field: "note" },
          ],
        }),
      },
      {
        name: "both make category x",
        enters: ["same category twice"],
        build: (): History => ({
          steps: [
            { k: "category", who: 0, slug: "x" },
            { k: "category", who: 1, slug: "x" },
            { k: "add", who: 0 },
            { k: "add", who: 1 },
            { k: "edit", who: 1, row: 1, field: "cat" },
          ],
        }),
      },
      {
        name: "edits offline",
        enters: ["offline edit"],
        build: (): History => ({
          steps: [
            { k: "add", who: 2 },
            sync(2, false, false),
            { k: "edit", who: 2, row: 0, field: "note" },
            sync(2, true, true, true),
          ],
        }),
      },
    ],
  },
  resolve: (h) => h,
  reached: (h) => {
    const out: string[] = []
    const edits = h.steps.filter((s) => s.k === "edit")
    const alone = (box: "cloud" | "home") =>
      h.steps.some((s) => s.k === "sync" && s[box] && s.cloud !== s.home)
    if (alone("cloud") && alone("home")) out.push("out of order")
    if (h.steps.some((s) => s.k === "sync" && !(s.cloud && s.home))) out.push("offline edit")
    const amounts = edits.filter((s) => s.k === "edit" && s.field === "amount")
    if (new Set(amounts.map((s) => s.who)).size > 1) out.push("amount clash")
    if (h.steps.some((s) => s.k === "delete") && edits.length) out.push("delete against edit")
    for (const slug of ["x", "y"])
      if (
        new Set(h.steps.flatMap((s) => (s.k === "category" && s.slug === slug ? [s.who] : [])))
          .size > 1
      )
        out.push("same category twice")
    return [...new Set(out)]
  },
  model: () => null,
  driver: async (h, observe) => {
    const w = world()
    const net = { cloud: true, home: true, drop: false }
    let n = 0
    const make = () =>
      peer(
        w,
        TABLES,
        (box) => (box === "cloud" ? net.cloud : net.home),
        () => net.drop && n++ % 2 === 0,
      )
    const p = [await make(), await make(), await make()] as const
    // Every device seeds the same category under its own id, as real installs do.
    p.forEach((x, i) => {
      x.app.rows.set(`cat/seed${i}`, { fields: { slug: "food", name: "Food" }, at: 0 })
    })
    await p[0].group.create({ name: "0", mailboxes: [mailbox("cloud"), mailbox("home")] })
    await p[0].sync()
    // The last one joins after the others have already matched up their categories.
    for (const i of [1, 2] as const) {
      await admit(p[0].group, p[i].group, String(i))
      await settle(w, p.slice(0, i + 1))
    }

    const did: Did[] = []
    const made: string[] = []
    const slugOf = (x: (typeof p)[number], id: unknown) =>
      id === null ? null : String(x.app.rows.get(`cat/${id}`)?.fields.slug ?? "missing")
    for (const [i, s] of h.steps.entries()) {
      w.pass(1000)
      const x = p[s.who]
      if (s.k === "add") {
        const id = `t${made.length}`
        made.push(id)
        const fields = { amount: `a${i}`, note: `n${i}`, cat: `seed${s.who}` }
        x.app.rows.set(`txn/${id}`, { fields, at: w.now() })
        did.push({ k: "set", row: id, field: "amount", value: fields.amount, was: null })
        did.push({ k: "set", row: id, field: "note", value: fields.note, was: null })
        did.push({ k: "set", row: id, field: "cat", value: "food", was: null })
      } else if (s.k === "edit") {
        const id = made[s.row]
        const rec = x.app.rows.get(`txn/${id}`)
        if (!id || !rec) continue
        let value = `${s.field[0]}${i}` as string | null
        if (s.field === "cat") {
          // Another of this device's categories, or none.
          const other = [...x.app.rows].find(
            ([k, r]) => k.startsWith("cat/") && r.fields.slug !== slugOf(x, rec.fields.cat),
          )
          value = other ? (other[0].split("/")[1] as string) : null
          if (value === rec.fields.cat) continue
        }
        const show = (v: unknown) => (s.field === "cat" ? slugOf(x, v) : (v as string | null))
        did.push({
          k: "set",
          row: id,
          field: s.field,
          value: show(value),
          was: show(rec.fields[s.field]),
        })
        x.app.rows.set(`txn/${id}`, { fields: { ...rec.fields, [s.field]: value }, at: w.now() })
      } else if (s.k === "category") {
        if ([...x.app.rows.values()].some((r) => r.fields.slug === s.slug)) continue
        x.app.rows.set(`cat/${s.slug}${s.who}`, {
          fields: { slug: s.slug, name: s.slug },
          at: w.now(),
        })
      } else if (s.k === "delete") {
        const id = made[s.row]
        if (!id || !x.app.rows.has(`txn/${id}`)) continue
        await x.app.store.remove("txn", id)
        did.push({ k: "gone", row: id })
      } else {
        Object.assign(net, { cloud: s.cloud, home: s.home, drop: s.drop })
        await x.sync()
        Object.assign(net, { cloud: true, home: true, drop: false })
      }
      // The app scans after every write; how long a device waits to talk to others is the `sync` step.
      if (s.k !== "sync") for (const ops of await x.replica.collect()) await x.group.send(ops)
    }
    await settle(w, [...p])
    const final: Final = {
      did,
      devices: p.map((x) =>
        Object.fromEntries(
          [...x.app.rows]
            .filter(([k]) => k.startsWith("txn/"))
            .map(([k, r]) => [
              k.split("/")[1],
              {
                amount: r.fields.amount as string,
                note: r.fields.note as string,
                cat: slugOf(x, r.fields.cat),
              },
            ]),
        ),
      ),
      conflicts: p.map((x) =>
        Object.fromEntries(
          [...x.app.conflicts].map(([k, c]) => [
            k.split("/")[1],
            [...(c as { others: string[] }).others].sort(),
          ]),
        ),
      ),
      slugs: p.map((x) =>
        [...x.app.rows]
          .filter(([k]) => k.startsWith("cat/"))
          .map(([, r]) => String(r.fields.slug))
          .sort(),
      ),
      waiting: p.reduce((t, x) => t + x.replica.waiting(), 0),
    }
    observe("final", final)
  },
  check: (_h, obs) => {
    const law = "same rows everywhere"
    const got = obs.find((o) => o.checkpoint === "final")?.value as Final | undefined
    if (!got) return violation("final", "no final state", law)
    // Edits are at distinct times, so "last" is simply the last one in the list.
    const rows: Record<string, Record<string, string | null>> = {}
    const conflicts: Record<string, string[]> = {}
    for (const id of new Set(got.did.map((d) => d.row))) {
      const mine = got.did.filter((d) => d.row === id)
      if (mine.at(-1)?.k === "gone") continue
      const sets = mine.filter((d) => d.k === "set")
      rows[id] = {}
      for (const d of sets) (rows[id] as Record<string, string | null>)[d.field] = d.value
      const amounts = sets.filter((d) => d.field === "amount")
      const unseen = amounts
        .slice(0, -1)
        .filter((d, i) => !amounts.slice(i + 1).some((l) => l.was === d.value))
        .map((d) => d.value as string)
      if (unseen.length) conflicts[id] = unseen.sort()
    }
    const same = (a: unknown, b: unknown) => canon(a) === canon(b)
    const bad = (why: string) =>
      violation("final", why, law, { actual: got, expected: { rows, conflicts } })
    for (const d of got.devices) if (!same(d, rows)) return bad("a device holds other rows")
    for (const c of got.conflicts) {
      const live = Object.fromEntries(Object.entries(c).filter(([id]) => rows[id]))
      if (!same(live, conflicts)) return bad("an unseen amount was dropped, or a seen one kept")
    }
    if (got.slugs.some((s) => new Set(s).size !== s.length || !same(s, got.slugs[0])))
      return bad("categories differ or repeat")
    if (got.waiting) return bad("changes are stuck waiting")
    return pass
  },
  calibrations: [
    {
      name: "an amount is dropped",
      law: "same rows everywhere",
      history: { constructed: "two amounts at once" },
      corrupt: (t) =>
        t.map((o) => ({ ...o, value: { ...(o.value as Final), conflicts: [{}, {}, {}] } })),
    },
    {
      name: "a device is missing a row",
      law: "same rows everywhere",
      history: { constructed: "deleted here, edited there later" },
      corrupt: (t) =>
        t.map((o) => {
          const v = o.value as Final
          return { ...o, value: { ...v, devices: [{}, ...v.devices.slice(1)] } }
        }),
    },
  ],
})

function canon(v: unknown): string {
  return JSON.stringify(v, (_k, x) =>
    x && typeof x === "object" && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)))
      : x,
  )
}
