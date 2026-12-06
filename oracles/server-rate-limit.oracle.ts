/**
 * This oracle owns `@dobbykit/server`'s rate-limit IP trust and fixed-window counter rules:
 * `clientIp(c, trust)` extracts a normalized IP only from trusted proxy headers, and `memoryStore()`
 * enforces per-(scope, key) fixed-window counts.
 * Owns: packages/server/src/middleware/rate-limit.ts#clientIp, packages/server/src/middleware/rate-limit.ts#memoryStore
 *
 * ```ts
 * clientIp(c, "none") // → null even when x-forwarded-for or cf-connecting-ip are present
 * clientIp(c, { forwardedHops: 1 }) // → rightmost x-forwarded-for entry; spoofed left entries ignored
 * clientIp(c, { cloudflare: { originLocked: true } }) // → IPv6 grouped to /64; ::ffff:a.b.c.d unmapped to a.b.c.d
 * await store.hit("login", "1.2.3.4", 3, 60) // → ok: true for hits 1..3, ok: false from hit 4
 * ```
 *
 * The obvious IP parser reads the leftmost `x-forwarded-for` entry or trusts `cf-connecting-ip` on
 * Node/Bun without an origin lock, letting any caller spoof a fresh bucket on every request.
 *
 * Laws. `ip trust and normalization`: under `"none"` or `"cloudflare"` off Workers, `clientIp`
 * returns `null`; under `{ forwardedHops: n }`, prepending arbitrary spoofed IPs to the left of
 * `x-forwarded-for` never changes the returned key; IPv6 addresses in the same `/64` collapse to the
 * same key; IPv4-mapped IPv6 (`::ffff:a.b.c.d`) unmaps to plain `a.b.c.d`. `fixed window budget`:
 * within a single window, hits `1..max` return `ok: true` with `remaining === max - i`, hits above
 * `max` return `ok: false` with `remaining === 0`, and distinct `(scope, key)` pairs never collide.
 *
 * Authority: `packages/server/src/middleware/rate-limit.ts` JSDoc (`ClientIpTrust`, `clientIp`,
 * `memoryStore`).
 *
 * Limits: tests `clientIp` off Cloudflare Workers (Node/Vitest runtime) and `memoryStore` within a
 * single active window (no clock expiry jump).
 */

import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import type { Context } from "hono"
import {
  type ClientIpTrust,
  clientIp,
  memoryStore,
} from "../packages/server/src/middleware/rate-limit.ts"

function fakeContext(headers: Record<string, string | undefined>): Context {
  const lower = new Map<string, string>()
  for (const [k, v] of Object.entries(headers)) {
    if (v !== undefined) lower.set(k.toLowerCase(), v)
  }
  return {
    req: {
      header: (name: string) => lower.get(name.toLowerCase()),
    },
  } as unknown as Context
}

const octet = fc.integer({ min: 0, max: 255 })
const ipv4Arb = fc.tuple(octet, octet, octet, octet).map(
  ([a, b, c, d]) => `${a}.${b}.${c}.${d}`,
  (v) => {
    if (typeof v !== "string") throw new Error("not string")
    const parts = v.split(".").map(Number)
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      throw new Error("not ipv4")
    }
    return parts as [number, number, number, number]
  },
)
const hex16 = fc.integer({ min: 0, max: 0xffff }).map(
  (n) => n.toString(16),
  (v) => {
    if (typeof v !== "string" || !/^[0-9a-f]{1,4}$/.test(v)) throw new Error("not hex16")
    return Number.parseInt(v, 16)
  },
)

type IpHistory =
  | { kind: "none"; ip: string }
  | { kind: "cf-off-workers"; ip: string }
  | { kind: "cf-locked-v4"; ip: string; xff: string }
  | { kind: "cf-locked-v4mapped"; ip: string }
  | {
      kind: "cf-locked-v6-same64"
      p1: string
      p2: string
      p3: string
      p4: string
      s1: string
      s2: string
    }
  | { kind: "xff-spoof-left"; spoofed: string[]; real: string; proxies: string[] }

type IpObs = { a: string | null; b: string | null }

oracleProperty({
  id: "server-rate-limit/ip trust and normalization",
  owns: ["packages/server/src/middleware/rate-limit.ts#clientIp"],
  law: {
    statement:
      "clientIp returns null for trust 'none' and for 'cloudflare' off Workers; ignores left-prepended spoofed x-forwarded-for entries; collapses IPv6 addresses in the same /64; and unmaps ::ffff:a.b.c.d to a.b.c.d.",
    authority: "packages/server/src/middleware/rate-limit.ts JSDoc for ClientIpTrust and clientIp.",
    limits: "Runs in Node/Vitest (not Cloudflare-Workers navigator.userAgent).",
  },
  histories: {
    arbitrary: fc.oneof<IpHistory>(
      fc.record({ kind: fc.constant("none" as const), ip: ipv4Arb }),
      fc.record({ kind: fc.constant("cf-off-workers" as const), ip: ipv4Arb }),
      fc.record({ kind: fc.constant("cf-locked-v4" as const), ip: ipv4Arb, xff: ipv4Arb }),
      fc.record({ kind: fc.constant("cf-locked-v4mapped" as const), ip: ipv4Arb }),
      fc.record({
        kind: fc.constant("cf-locked-v6-same64" as const),
        p1: fc.constantFrom("2001", "2606", "2a00"),
        p2: hex16,
        p3: hex16,
        p4: hex16,
        s1: hex16,
        s2: hex16,
      }),
      fc.record({
        kind: fc.constant("xff-spoof-left" as const),
        spoofed: fc.array(ipv4Arb, { minLength: 1, maxLength: 3 }),
        real: ipv4Arb,
        proxies: fc.array(ipv4Arb, { minLength: 0, maxLength: 2 }),
      }),
    ),
    states: [
      "none",
      "cf-off-workers",
      "cf-locked-v4",
      "cf-locked-v4mapped",
      "cf-locked-v6-same64",
      "xff-spoof-left",
    ],
    measured: [],
    runs: 300,
    fixedSeeds: [20261206],
    constructed: [
      {
        name: "trust none ignores headers",
        enters: ["none"],
        build: (): IpHistory => ({ kind: "none", ip: "1.2.3.4" }),
      },
      {
        name: "cloudflare off workers returns null",
        enters: ["cf-off-workers"],
        build: (): IpHistory => ({ kind: "cf-off-workers", ip: "1.2.3.4" }),
      },
      {
        name: "originLocked reads cf-connecting-ip",
        enters: ["cf-locked-v4"],
        build: (): IpHistory => ({ kind: "cf-locked-v4", ip: "1.2.3.4", xff: "9.9.9.9" }),
      },
      {
        name: "ipv4-mapped unmaps to ipv4",
        enters: ["cf-locked-v4mapped"],
        build: (): IpHistory => ({ kind: "cf-locked-v4mapped", ip: "203.0.113.7" }),
      },
      {
        name: "same /64 collapses",
        enters: ["cf-locked-v6-same64"],
        build: (): IpHistory => ({
          kind: "cf-locked-v6-same64",
          p1: "2001",
          p2: "db8",
          p3: "0",
          p4: "1",
          s1: "aa",
          s2: "bb",
        }),
      },
      {
        name: "spoofed left xff ignored",
        enters: ["xff-spoof-left"],
        build: (): IpHistory => ({
          kind: "xff-spoof-left",
          spoofed: ["8.8.8.8"],
          real: "198.51.100.4",
          proxies: ["10.0.0.1"],
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h): { expectedA: string | null; equalAB: boolean } => {
    switch (h.kind) {
      case "none":
      case "cf-off-workers":
        return { expectedA: null, equalAB: true }
      case "cf-locked-v4":
      case "cf-locked-v4mapped":
        return { expectedA: h.ip, equalAB: true }
      case "cf-locked-v6-same64": {
        const prefix = [h.p1, h.p2, h.p3, h.p4]
          .map((g) => Number.parseInt(g, 16).toString(16))
          .join(":")
        return { expectedA: `${prefix}::/64`, equalAB: true }
      }
      case "xff-spoof-left":
        return { expectedA: h.real, equalAB: true }
    }
  },
  reached: (h) => [h.kind],
  driver: (h, observe) => {
    const locked: ClientIpTrust = { cloudflare: { originLocked: true } }
    let a: string | null = null
    let b: string | null = null
    switch (h.kind) {
      case "none":
        a = clientIp(fakeContext({ "cf-connecting-ip": h.ip, "x-forwarded-for": h.ip }), "none")
        b = a
        break
      case "cf-off-workers":
        a = clientIp(fakeContext({ "cf-connecting-ip": h.ip }), "cloudflare")
        b = a
        break
      case "cf-locked-v4":
        a = clientIp(fakeContext({ "cf-connecting-ip": h.ip, "x-forwarded-for": h.xff }), locked)
        b = clientIp(fakeContext({ "cf-connecting-ip": h.ip }), locked)
        break
      case "cf-locked-v4mapped":
        a = clientIp(fakeContext({ "cf-connecting-ip": `::ffff:${h.ip}` }), locked)
        b = clientIp(fakeContext({ "cf-connecting-ip": h.ip }), locked)
        break
      case "cf-locked-v6-same64":
        a = clientIp(
          fakeContext({ "cf-connecting-ip": `${h.p1}:${h.p2}:${h.p3}:${h.p4}::${h.s1}` }),
          locked,
        )
        b = clientIp(
          fakeContext({ "cf-connecting-ip": `${h.p1}:${h.p2}:${h.p3}:${h.p4}:1:2:3:${h.s2}` }),
          locked,
        )
        break
      case "xff-spoof-left": {
        const hops = h.proxies.length + 1
        const trust: ClientIpTrust = { forwardedHops: hops }
        a = clientIp(
          fakeContext({ "x-forwarded-for": [...h.spoofed, h.real, ...h.proxies].join(", ") }),
          trust,
        )
        b = clientIp(fakeContext({ "x-forwarded-for": [h.real, ...h.proxies].join(", ") }), trust)
        break
      }
    }
    observe("ip", { a, b })
  },
  check: (_h, obs, expected) => {
    const val = obs.find((o) => o.checkpoint === "ip")?.value as IpObs | undefined
    if (!val) return violation("ip", "missing ip observation", "ip trust and normalization")
    const { a, b } = val
    if (a !== expected.expectedA) {
      return violation(
        "ip",
        `clientIp returned ${String(a)}, expected ${String(expected.expectedA)}`,
        "ip trust and normalization",
        {
          actual: { a, b },
          expected,
        },
      )
    }
    if (expected.equalAB && a !== b) {
      return violation(
        "ip",
        `equivalent inputs diverged: ${String(a)} vs ${String(b)}`,
        "ip trust and normalization",
        {
          actual: { a, b },
          expected,
        },
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "trusts spoofed left entry",
      law: "ip trust and normalization",
      history: { constructed: "spoofed left xff ignored" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "ip" ? { ...o, value: { a: "8.8.8.8", b: "198.51.100.4" } } : o,
        ),
    },
    {
      name: "leaks cf-connecting-ip off Workers",
      law: "ip trust and normalization",
      history: { constructed: "cloudflare off workers returns null" },
      corrupt: (t) =>
        t.map((o) => (o.checkpoint === "ip" ? { ...o, value: { a: "1.2.3.4", b: "1.2.3.4" } } : o)),
    },
  ],
})

// ---- law: fixed window budget -----------------------------------------------------------------------

type HitOp = { scope: "login" | "api"; key: "k1" | "k2" }
type WindowHistory = { max: number; ops: HitOp[] }
type HitOutcome = { ok: boolean; remaining: number }

oracleProperty({
  id: "server-rate-limit/fixed window budget",
  owns: ["packages/server/src/middleware/rate-limit.ts#memoryStore"],
  law: {
    statement:
      "Within a window, the first max hits per (scope, key) return ok: true with remaining = max - count, later hits return ok: false with remaining = 0, and distinct (scope, key) buckets never interfere.",
    authority: "packages/server/src/middleware/rate-limit.ts#memoryStore JSDoc.",
    limits: "Single active 60s window; does not advance wall clock across window expiry.",
  },
  histories: {
    arbitrary: fc.record({
      max: fc.integer({ min: 1, max: 5 }),
      ops: fc.array(
        fc.record({
          scope: fc.constantFrom("login" as const, "api" as const),
          key: fc.constantFrom("k1" as const, "k2" as const),
        }),
        { minLength: 1, maxLength: 15 },
      ),
    }),
    states: ["under limit", "at limit", "over limit", "isolated scopes"],
    measured: [],
    runs: 250,
    fixedSeeds: [20261206],
    constructed: [
      {
        name: "crosses limit then stays blocked",
        enters: ["under limit", "at limit", "over limit"],
        build: (): WindowHistory => ({
          max: 2,
          ops: [
            { scope: "login", key: "k1" },
            { scope: "login", key: "k1" },
            { scope: "login", key: "k1" },
          ],
        }),
      },
      {
        name: "scopes do not share counters",
        enters: ["isolated scopes", "at limit"],
        build: (): WindowHistory => ({
          max: 1,
          ops: [
            { scope: "login", key: "k1" },
            { scope: "api", key: "k1" },
          ],
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h): HitOutcome[] => {
    const counts = new Map<string, number>()
    return h.ops.map((op) => {
      const id = `${op.scope}:${op.key}`
      const n = (counts.get(id) ?? 0) + 1
      counts.set(id, n)
      return { ok: n <= h.max, remaining: Math.max(0, h.max - n) }
    })
  },
  reached: (h) => {
    const out = new Set<string>()
    const counts = new Map<string, number>()
    const scopes = new Set<string>()
    for (const op of h.ops) {
      scopes.add(op.scope)
      const id = `${op.scope}:${op.key}`
      const n = (counts.get(id) ?? 0) + 1
      counts.set(id, n)
      if (n < h.max) out.add("under limit")
      if (n === h.max) out.add("at limit")
      if (n > h.max) out.add("over limit")
    }
    if (scopes.size >= 2) out.add("isolated scopes")
    return [...out]
  },
  driver: async (h, observe) => {
    const store = memoryStore()
    const out: HitOutcome[] = []
    for (const op of h.ops) {
      const r = await store.hit(op.scope, op.key, h.max, 60)
      out.push({ ok: r.ok, remaining: r.remaining })
    }
    observe("hits", out)
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "hits")?.value as HitOutcome[]
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation(
        "hits",
        "rate limit outcomes differed from fixed-window model",
        "fixed window budget",
        {
          actual,
          expected,
        },
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "allows hit over max",
      law: "fixed window budget",
      history: { constructed: "crosses limit then stays blocked" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "hits"
            ? {
                ...o,
                value: [
                  { ok: true, remaining: 1 },
                  { ok: true, remaining: 0 },
                  { ok: true, remaining: 0 },
                ],
              }
            : o,
        ),
    },
  ],
})
