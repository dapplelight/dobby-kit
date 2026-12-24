/**
 * This oracle owns what a device group promises about messages and keys, run through the real client
 * (`@dobbykit/lib/devices`) and the real mailbox (`@dobbykit/server/mailbox`).
 * Owns: packages/lib/src/devices/group.ts#createDeviceGroup, packages/server/src/mailbox/index.ts#handleMailbox
 *
 * ```ts
 * await c.say("m"); await c.sync({ up: ["home"] }) // → a and b still get "m" later through "home"
 * await a.remove(c); await a.say("s")              // → c never gets "s", nor the key it was sent under
 * ```
 *
 * The obvious client marks a message sent once any mailbox takes it, or treats a lost reply as a
 * failed send; one loses mail, the other repeats it.
 *
 * Laws. `delivery and removal`: once everyone can reach everything, the devices still in the group
 * hold the same messages, among them every message one of them ever sent; a removed device never holds
 * a message its remover sent after removing it, nor the group's newest key; and no mailbox was ever
 * handed a readable message.
 *
 * Authority: the JSDoc of `packages/lib/src/devices/group.ts` ("What holds").
 *
 * Limits: four devices, two mailboxes, one JavaScript thread. Real sockets are the e2e test's job.
 */
import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { admit, listener, mailbox, settle, world } from "./support/devices.ts"

type Name = "a" | "b" | "c" | "d"
type Step =
  | { k: "say"; who: Name }
  | { k: "sync"; who: Name; cloud: boolean; home: boolean; drop: boolean }
  | { k: "remove"; by: "a" | "b" }
  | { k: "wait" }
  | { k: "join" }
  | { k: "open" }
type History = { steps: Step[] }

const name = fc.constantFrom<Name>("a", "b", "c", "d")
const step = fc.oneof(
  { weight: 4, arbitrary: fc.record({ k: fc.constant("say" as const), who: name }) },
  {
    weight: 7,
    arbitrary: fc.record({
      k: fc.constant("sync" as const),
      who: name,
      cloud: fc.boolean(),
      home: fc.boolean(),
      drop: fc.boolean(),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      k: fc.constant("remove" as const),
      by: fc.constantFrom("a" as const, "b" as const),
    }),
  },
  { weight: 1, arbitrary: fc.record({ k: fc.constant("wait" as const) }) },
  { weight: 1, arbitrary: fc.record({ k: fc.constant("join" as const) }) },
  { weight: 1, arbitrary: fc.record({ k: fc.constant("open" as const) }) },
)

/** `a` puts out `c`, `b` puts out `d`: different members, so both can happen at once. */
const TARGET = { a: "c", b: "d" } as const
const sync = (who: Name, cloud = true, home = true, drop = false): Step => ({
  k: "sync",
  who,
  cloud,
  home,
  drop,
})

type Final = {
  members: Record<string, string[]>
  outside: Record<string, string[]>
  /** How many different keys members think is newest. */
  newestKeys: number
  /** Removed devices that hold it. Counts, not ids: ids are random and a replay must match. */
  leaks: number
  readable: number
  parked: number
}

oracleProperty({
  id: "devices-group/delivery and removal",
  owns: [
    "packages/lib/src/devices/group.ts#createDeviceGroup",
    "packages/server/src/mailbox/index.ts#handleMailbox",
  ],
  law: {
    statement:
      "After every member syncs with everything reachable, members hold the same messages including all that members sent; a removed device holds nothing its remover sent later and not the newest key; mailboxes only ever saw sealed text.",
    authority: "packages/lib/src/devices/group.ts JSDoc, 'What holds'.",
    limits: "At most four devices and two mailboxes on one thread.",
  },
  histories: {
    arbitrary: fc.record({ steps: fc.array(step, { minLength: 3, maxLength: 30 }) }),
    states: [
      "offline",
      "lost reply",
      "removal",
      "two removals",
      "late join",
      "expired",
      "third mailbox",
    ],
    measured: [],
    runs: 120,
    fixedSeeds: [20261224],
    constructed: [
      {
        name: "a mailbox is added while mail is on its way",
        enters: ["third mailbox"],
        build: (): History => ({
          steps: [
            { k: "say", who: "b" },
            sync("b"),
            { k: "open" },
            { k: "say", who: "c" },
            sync("c"),
          ],
        }),
      },
      {
        name: "two members each remove a device while apart",
        enters: ["offline", "removal", "two removals"],
        build: (): History => ({
          steps: [
            { k: "remove", by: "a" },
            { k: "remove", by: "b" },
            sync("a", true, false),
            sync("b", false, true),
            { k: "say", who: "a" },
            { k: "say", who: "b" },
          ],
        }),
      },
      {
        name: "each removed device collects the other member's new key first",
        enters: ["offline", "removal", "two removals"],
        build: (): History => ({
          steps: [
            { k: "remove", by: "a" },
            { k: "remove", by: "b" },
            sync("a", true, false),
            sync("b", false, true),
            sync("c", false, true),
            sync("d", true, false),
          ],
        }),
      },
      {
        name: "everyone else collects before the newcomer does",
        enters: ["late join"],
        build: (): History => ({
          steps: [
            { k: "say", who: "b" },
            sync("b"),
            { k: "join" },
            ...(["a", "c", "d", "a", "c", "d", "a"] as const).map((n) => sync(n)),
          ],
        }),
      },
      {
        name: "joins while two members change the key",
        enters: ["removal", "two removals", "late join"],
        build: (): History => ({
          steps: [
            { k: "remove", by: "b" },
            { k: "say", who: "b" },
            { k: "remove", by: "a" },
            { k: "join" },
          ],
        }),
      },
      {
        name: "nobody collected a message or a key before they expired",
        enters: ["removal", "late join", "expired"],
        build: (): History => ({
          steps: [
            { k: "say", who: "b" },
            sync("b"),
            { k: "remove", by: "a" },
            sync("a"),
            { k: "wait" },
            { k: "join" },
          ],
        }),
      },
      {
        name: "reply lost, sent again",
        enters: ["lost reply"],
        build: (): History => ({
          steps: [{ k: "say", who: "b" }, sync("b", true, true, true), sync("a")],
        }),
      },
      {
        name: "joins while another member's message waits",
        enters: ["late join"],
        build: (): History => ({ steps: [{ k: "say", who: "b" }, sync("b"), { k: "join" }] }),
      },
      {
        name: "away longer than mail is kept",
        enters: ["expired", "offline"],
        build: (): History => ({
          steps: [
            { k: "say", who: "a" },
            sync("a"),
            { k: "wait" },
            { k: "say", who: "a" },
            sync("a", false, false),
          ],
        }),
      },
    ],
  },
  resolve: (h) => h,
  reached: (h) => {
    const out: string[] = []
    if (h.steps.some((s) => s.k === "sync" && !(s.cloud && s.home))) out.push("offline")
    if (h.steps.some((s) => s.k === "sync" && s.drop && (s.cloud || s.home))) out.push("lost reply")
    const by = new Set(h.steps.flatMap((s) => (s.k === "remove" ? [s.by] : [])))
    if (by.size) out.push("removal")
    if (by.size === 2) out.push("two removals")
    if (h.steps.some((s) => s.k === "join")) out.push("late join")
    if (h.steps.some((s) => s.k === "wait")) out.push("expired")
    if (h.steps.some((s) => s.k === "open")) out.push("third mailbox")
    return out
  },
  /** Worked out from the steps alone: who is in, what must be held, what must not. */
  model: (h) => {
    const removedAt = new Map<Name, { by: Name; step: number }>()
    const said: { who: Name; id: string; step: number }[] = []
    let joined = false
    h.steps.forEach((s, i) => {
      if (s.k === "say") said.push({ who: s.who, id: `${s.who}${i}`, step: i })
      if (s.k === "remove" && !removedAt.has(TARGET[s.by]))
        removedAt.set(TARGET[s.by], { by: s.by, step: i })
      if (s.k === "join") joined = true
    })
    const members = (["a", "b", "c", "d"] as Name[]).filter((n) => !removedAt.has(n))
    return {
      members: [...members, ...(joined ? ["e"] : [])],
      required: said.filter((m) => members.includes(m.who)).map((m) => m.id),
      forbidden: Object.fromEntries(
        [...removedAt].map(([n, r]) => [
          n,
          said.filter((m) => m.who === r.by && m.step > r.step).map((m) => m.id),
        ]),
      ) as Record<string, string[]>,
    }
  },
  driver: async (h, observe) => {
    const w = world()
    const net = { cloud: true, home: true, drop: false }
    const up = (box: string) => (box === "cloud" ? net.cloud : box === "home" ? net.home : true)
    // Every other answer is lost, so some calls succeed on the second try.
    let n = 0
    const drop = () => net.drop && n++ % 2 === 0
    const make = () => listener(w, up, drop)
    const all = { a: await make(), b: await make(), c: await make(), d: await make() }
    const ids: Record<string, string> = {}
    await all.a.group.create({ name: "a", mailboxes: [mailbox("cloud"), mailbox("home")] })
    for (const g of ["b", "c", "d"] as const) ids[g] = await admit(all.a.group, all[g].group, g)
    await settle(
      w,
      Object.values(all).map((x) => x.group),
    )
    let late: Awaited<ReturnType<typeof make>> | null = null
    const removed = new Set<Name>()

    for (const [i, s] of h.steps.entries()) {
      w.pass(1000)
      if (s.k === "say") await all[s.who].say(`${s.who}${i}`)
      else if (s.k === "sync") {
        Object.assign(net, { cloud: s.cloud, home: s.home, drop: s.drop })
        await all[s.who].group.sync()
        Object.assign(net, { cloud: true, home: true, drop: false })
      } else if (s.k === "remove" && !removed.has(TARGET[s.by])) {
        await all[s.by].group.remove(ids[TARGET[s.by]] as string)
        removed.add(TARGET[s.by])
      } else if (s.k === "open") await all.a.group.setMailbox(mailbox("extra"))
      else if (s.k === "wait") w.pass(31 * 86_400_000)
      else if (s.k === "join" && !late) {
        late = await make()
        await admit(all.a.group, late.group, "e")
      }
    }

    const everyone: Record<string, typeof all.a> = { ...all, ...(late && { e: late }) }
    await settle(
      w,
      Object.values(everyone).map((x) => x.group),
    )
    const inside = Object.entries(everyone).filter(([k]) => !removed.has(k as Name))
    const outside = Object.entries(everyone).filter(([k]) => removed.has(k as Name))
    const newest = (x: typeof all.a) =>
      x.db.exec("SELECT kid FROM dk_keys ORDER BY epoch DESC, kid DESC LIMIT 1")[0].kid as string
    const current = new Set(inside.map(([, x]) => newest(x)))
    const final: Final = {
      members: Object.fromEntries(inside.map(([k, x]) => [k, [...x.log].sort()])),
      outside: Object.fromEntries(outside.map(([k, x]) => [k, [...x.log].sort()])),
      newestKeys: current.size,
      leaks: outside.filter(([, x]) =>
        x.db.exec("SELECT kid FROM dk_keys").some((r) => current.has(r.kid)),
      ).length,
      readable: w.seen.filter((b) => /"t":"app"|\["[abcd]\d/.test(b)).length,
      parked: inside.reduce((t, [, x]) => t + x.db.exec("SELECT 1 FROM dk_parked").length, 0),
    }
    observe("final", final)
  },
  check: (_h, obs, want) => {
    const law = "delivery and removal"
    const got = obs.find((o) => o.checkpoint === "final")?.value as Final | undefined
    if (!got) return violation("final", "no final state", law)
    const bad = (why: string) => violation("final", why, law, { actual: got, expected: want })
    const logs = Object.values(got.members)
    if (Object.keys(got.members).sort().join() !== [...want.members].sort().join())
      return bad("wrong members")
    if (new Set(logs.map((l) => l.join())).size > 1) return bad("members hold different messages")
    for (const id of want.required)
      if (!logs.every((l) => l.includes(id))) return bad(`${id} was lost`)
    for (const [who, ids] of Object.entries(want.forbidden))
      for (const id of ids)
        if (got.outside[who]?.includes(id)) return bad(`${who} read ${id} after it was removed`)
    if (got.newestKeys !== 1) return bad("members disagree on the newest key")
    if (got.leaks) return bad("a removed device holds the newest key")
    if (got.readable) return bad("a mailbox saw a readable message")
    return pass
  },
  calibrations: [
    {
      name: "a message is lost",
      law: "delivery and removal",
      history: { constructed: "reply lost, sent again" },
      corrupt: (t) =>
        t.map((o) => {
          const v = o.value as Final
          return {
            ...o,
            value: {
              ...v,
              members: Object.fromEntries(Object.keys(v.members).map((k) => [k, []])),
            },
          }
        }),
    },
    {
      name: "a removed device keeps the newest key",
      law: "delivery and removal",
      history: { constructed: "two members each remove a device while apart" },
      corrupt: (t) =>
        t.map((o) => {
          const v = o.value as Final
          return { ...o, value: { ...v, leaks: 1 } }
        }),
    },
  ],
})
