import { ApiError } from "@dobbykit/lib/api"
import { z } from "zod"
import {
  type BudgetStore,
  costOf,
  createBudgetLedger,
  kvBudgetStore,
  memoryBudgetStore,
} from "../src/budget"
import { BudgetCounter, durableObjectBudgetStore } from "../src/budget-do"
import { cacheKey, fingerprintSchema, kvCache, memoryCache } from "../src/cache"
import {
  AiError,
  ALL_PROVIDERS_FAILED,
  BUDGET_EXCEEDED,
  BUDGET_STORE_FAILED,
  isTransient,
  NO_PROVIDERS,
  SCHEMA_INVALID,
  UNPRICED_PROVIDER,
} from "../src/errors"
import { createExtractor } from "../src/extract"
import { fakeProvider } from "../src/fake"
import type { Provider } from "../src/types"
import type { UsageReport } from "../src/usage"

let pass = 0,
  fail = 0
const ok = (n: string, c: boolean, d = "") => {
  c ? (pass++, console.log("  PASS", n)) : (fail++, console.log("  FAIL", n, d))
}

const schema = z.object({ budget: z.number(), category: z.string() })
const good = { budget: 8000, category: "snowboard" }
const base = {
  schema,
  input: "8000 se kam ka snowboard",
  instructions: "Pull budget and category.",
}

// --- happy path ---
let r = await createExtractor({ providers: [fakeProvider(good)] }).extract(base)
ok("returns the typed value", r.value.budget === 8000 && r.value.category === "snowboard")
ok("meta names the provider", r.meta.provider === "fake" && r.meta.model === "fake-1")
ok("meta counts attempts", r.meta.attempts === 1)
ok("meta reports no cache hit", r.meta.cacheHit === false)

// --- schema validation is enforced even if the provider claims success ---
let caught: unknown
try {
  await createExtractor({ providers: [fakeProvider({ budget: "not a number" })] }).extract(base)
} catch (e) {
  caught = e
}
ok(
  "rejects output that fails the schema",
  caught instanceof AiError && (caught as AiError).code === ALL_PROVIDERS_FAILED,
)

// a schema failure must NOT be retried — it fails identically every time
let calls = 0
const alwaysBad = {
  name: "bad",
  model: "m",
  async generate() {
    calls++
    return { value: { budget: "x" } }
  },
}
try {
  await createExtractor({ providers: [alwaysBad as never], maxRetriesPerProvider: 3 }).extract(base)
} catch {}
ok("schema failure is NOT retried", calls === 1, `called ${calls}x`)

// --- retry only transient ---
calls = 0
r = await createExtractor({
  providers: [fakeProvider(good, { failTimes: 1 })],
  maxRetriesPerProvider: 2,
}).extract(base)
ok("retries a transient failure", r.value.budget === 8000 && r.meta.attempts === 2)

let attempts = 0
const counting = {
  name: "c",
  model: "m",
  async generate(): Promise<never> {
    attempts++
    throw Object.assign(new Error("unauthorized"), { status: 401 })
  },
}
try {
  await createExtractor({ providers: [counting as never], maxRetriesPerProvider: 3 }).extract(base)
} catch {}
ok("401 is NOT retried", attempts === 1, `attempts=${attempts}`)

ok("isTransient: 429 yes", isTransient({ status: 429 }))
ok("isTransient: 503 yes", isTransient({ status: 503 }))
ok("isTransient: 401 no", !isTransient({ status: 401 }))
ok(
  "isTransient: Workers AI 3036 yes",
  isTransient(new Error("Error 3036: free allocation exhausted")),
)
ok("isTransient: AbortError yes", isTransient({ name: "AbortError" }))
ok("isTransient: unknown shape treated as permanent", !isTransient(new Error("who knows")))

// --- failover ---
const failing = fakeProvider(good, { name: "first", failTimes: 99 })
r = await createExtractor({
  providers: [failing, fakeProvider(good, { name: "second" })],
  maxRetriesPerProvider: 0,
}).extract(base)
ok("fails over to the next provider", r.meta.provider === "second")
ok("attempts counts across providers", r.meta.attempts === 2)

try {
  await createExtractor({ providers: [] }).extract(base)
} catch (e) {
  caught = e
}
ok("no providers is a clear error", (caught as AiError).code === NO_PROVIDERS)

// --- fallback value ---
r = await createExtractor({
  providers: [fakeProvider(good, { failTimes: 99 })],
  maxRetriesPerProvider: 0,
}).extract({ ...base, fallback: { value: { budget: 0, category: "unknown" } } })
ok("fallback value returned when all fail", r.value.category === "unknown")
ok("fallback meta marked", r.meta.provider === "fallback" && r.meta.costUsd === 0)

// --- budget ---
ok(
  "costOf computes from usage",
  costOf(
    { inputTokens: 1_000_000, outputTokens: 0 },
    { inputPerMTokens: 2, outputPerMTokens: 6 },
  ) === 2,
)
ok("costOf without pricing is free", costOf({ inputTokens: 999, outputTokens: 9 }, undefined) === 0)

const pricey = {
  ...fakeProvider(good, { usage: { inputTokens: 1_000_000, outputTokens: 0 } }),
  pricing: { inputPerMTokens: 10, outputPerMTokens: 10 },
}
try {
  await createExtractor({ providers: [pricey] }).extract({ ...base, budget: { maxCostUsd: 0.002 } })
  caught = null
} catch (e) {
  caught = e
}
ok("per-call cap enforced", (caught as AiError)?.code === BUDGET_EXCEEDED)
ok("budget error is a 429", (caught as AiError)?.status === 429)

// a fallback must NOT mask a budget refusal — that hides a config problem
try {
  await createExtractor({ providers: [pricey] }).extract({
    ...base,
    budget: { maxCostUsd: 0.002 },
    fallback: { value: good },
  })
  caught = null
} catch (e) {
  caught = e
}
ok("fallback does NOT swallow a budget refusal", (caught as AiError)?.code === BUDGET_EXCEEDED)

// a call over its cap was still paid for: the value is cached, so a repeat costs no second model call
{
  let calls = 0
  const counting: Provider = {
    ...pricey,
    generate: (a) => {
      calls++
      return pricey.generate(a)
    },
  }
  const x = createExtractor({ providers: [counting], cache: memoryCache() })
  const codes: unknown[] = []
  for (let i = 0; i < 2; i++) {
    try {
      await x.extract({ ...base, budget: { maxCostUsd: 0.002 } })
      codes.push("returned")
    } catch (e) {
      codes.push((e as AiError).code)
    }
  }
  ok("over-cap call refused the first time", codes[0] === BUDGET_EXCEEDED, String(codes[0]))
  ok("over-cap repeat is served from cache, one model call", calls === 1, `calls=${calls}`)
  const hit = await x.extract({ ...base, budget: { maxCostUsd: 1000 } })
  ok(
    "a caller with a higher cap gets the paid-for value from cache",
    hit.meta.cacheHit && calls === 1,
  )
}

// output that fails the schema was still billed: it must count toward the ledger and onUsage
{
  const badLedger = createBudgetLedger(100, 3600)
  const reports: UsageReport[] = []
  const billedBad = {
    ...fakeProvider(
      { budget: "not a number" },
      { usage: { inputTokens: 1_000_000, outputTokens: 0 } },
    ),
    pricing: { inputPerMTokens: 10, outputPerMTokens: 10 },
  }
  try {
    await createExtractor({
      providers: [billedBad],
      ledger: badLedger,
      onUsage: (u) => void reports.push(u),
    }).extract(base)
    caught = null
  } catch (e) {
    caught = e
  }
  ok("invalid output still fails", caught instanceof AiError)
  ok("invalid output spend is on the ledger", (await badLedger.spentUsd()) > 0)
  ok("invalid output reports usage", reports.length === 1 && (reports[0]?.costUsd ?? 0) > 0)
}

// the ledger sits one call below the cap: a bad-output call fills it, so the next call is refused
{
  const capLedger = createBudgetLedger(1.0, 3600)
  await capLedger.record(0.5) // one call ($0.5) below the $1 cap
  const badPriced = { ...fakeProvider({ budget: "not a number" }), pricing: { perCallUsd: 0.5 } }
  const ex = createExtractor({ providers: [badPriced], ledger: capLedger })
  let first: unknown
  let second: unknown
  try {
    await ex.extract(base)
  } catch (e) {
    first = e
  }
  try {
    await ex.extract(base)
  } catch (e) {
    second = e
  }
  ok("bad-output call passes the cap check, then fails validation", first instanceof AiError)
  ok(
    "bad-output call adds its cost to the ledger",
    Math.abs((await capLedger.spentUsd()) - 1.0) < 1e-9,
  )
  ok(
    "next call is refused: the cap is full",
    second instanceof AiError && (second as AiError).code === BUDGET_EXCEEDED,
  )
}

ok(
  "costOf adds a flat per-call price, even with no usage",
  costOf(undefined, { perCallUsd: 0.01 }) === 0.01 &&
    costOf({ inputTokens: 1_000_000, outputTokens: 0 }, { inputPerMTokens: 2, perCallUsd: 1 }) ===
      3,
)

const ledger = createBudgetLedger(1.0, 3600)
await ledger.record(0.6)
ok("ledger tracks spend", Math.abs((await ledger.spentUsd()) - 0.6) < 1e-9)
ok("ledger reports remaining", Math.abs((await ledger.remainingUsd()) - 0.4) < 1e-9)
ok("ledger allows within window", (await ledger.canSpend(0.3)).ok)
ok("ledger refuses beyond window", !(await ledger.canSpend(0.5)).ok)
ok("zero estimate allowed below the cap", (await ledger.canSpend(0)).ok)
ok("estimate that exactly fills the window is allowed", (await ledger.canSpend(0.4)).ok)
await ledger.record(0.4)
ok("full window refuses a zero estimate", !(await ledger.canSpend(0)).ok)
const fullKey = createBudgetLedger(10, 3600, { perKeyUsd: 0.5 })
await fullKey.record(0.5, Date.now(), "u1")
ok("full key window refuses a zero estimate", !(await fullKey.canSpend(0, Date.now(), "u1")).ok)
await ledger.record(0.1)
try {
  await createExtractor({ providers: [fakeProvider(good)], ledger }).extract({
    ...base,
    budget: { maxCostUsd: 0.01 },
  })
  caught = null
} catch (e) {
  caught = e
}
ok("window exhaustion fails CLOSED", (caught as AiError)?.code === BUDGET_EXCEEDED)
try {
  await createExtractor({ providers: [fakeProvider(good)], ledger }).extract(base)
  caught = null
} catch (e) {
  caught = e
}
ok(
  "ledger refuses even when the call passes no budget",
  (caught as AiError)?.code === BUDGET_EXCEEDED,
)
const old = createBudgetLedger(1.0, 60)
await old.record(0.9, Date.now() - 120_000)
ok("ledger prunes outside the window", (await old.spentUsd()) === 0)

// two isolates (two extractors) sharing one store hit the cap together
const shared = memoryBudgetStore()
const dollar = {
  ...fakeProvider(good, { usage: { inputTokens: 1_000_000, outputTokens: 0 } }),
  pricing: { inputPerMTokens: 0.6 },
}
const a = createExtractor({
  providers: [dollar],
  ledger: createBudgetLedger(1, 3600, { store: shared }),
})
const b = createExtractor({
  providers: [dollar],
  ledger: createBudgetLedger(1, 3600, { store: shared }),
})
await a.extract(base)
try {
  await b.extract({ ...base, cache: false })
  await b.extract({ ...base, cache: false })
  caught = null
} catch (e) {
  caught = e
}
ok("a shared store caps across extractors", (caught as AiError)?.code === BUDGET_EXCEEDED)

// per-key cap: one user runs out, another still has room
const perUser = createBudgetLedger(10, 3600, { perKeyUsd: 1 })
await perUser.record(0.9, Date.now(), "u1")
ok("per-key cap refuses the spent key", !(await perUser.canSpend(0.2, Date.now(), "u1")).ok)
ok("per-key cap leaves other keys alone", (await perUser.canSpend(0.2, Date.now(), "u2")).ok)
ok("per-key spend also counts globally", Math.abs((await perUser.spentUsd()) - 0.9) < 1e-9)

// a refusal names the limit that fired and when room opens: the oldest spend leaves the window
{
  const t0 = 1_000_000_000_000
  const l = createBudgetLedger(10, 3600, { perKeyUsd: 1 })
  await l.record(0.6, t0, "u1") // oldest: leaves at t0 + 1h
  await l.record(0.3, t0 + 600_000, "u1")
  const keyHit = await l.canSpend(0.2, t0 + 1_200_000, "u1")
  ok(
    "per-key refusal says `key` and the seconds until the oldest spend leaves",
    !keyHit.ok && keyHit.limit === "key" && keyHit.retryAfterSeconds === 2400,
    JSON.stringify(keyHit),
  )
  const globalHit = await l.canSpend(10, t0 + 1_200_000, "u2")
  ok(
    "global refusal says `global`",
    !globalHit.ok && globalHit.limit === "global" && globalHit.retryAfterSeconds === 2400,
    JSON.stringify(globalHit),
  )
  let hit: unknown = null
  try {
    await createExtractor({
      providers: [fakeProvider(good)],
      ledger: l,
      now: () => t0 + 1_200_000,
    }).extract({
      ...base,
      budget: { key: "u1", maxCostUsd: 0.2 },
    })
  } catch (e) {
    hit = e
  }
  const he = hit as AiError
  ok(
    "extract error names the per-key limit, not the global total, and carries Retry-After",
    he?.code === BUDGET_EXCEEDED && /per-key/.test(he.message) && he.retryAfter === 2400,
    he?.message,
  )
}

// an unpriced provider with a ledger would count as $0 forever
try {
  createExtractor({
    providers: [{ ...fakeProvider(good), pricing: undefined }],
    ledger: createBudgetLedger(1),
  })
  caught = null
} catch (e) {
  caught = e
}
ok("unpriced provider with a ledger throws", (caught as AiError)?.code === UNPRICED_PROVIDER)
let built = true
try {
  createExtractor({
    providers: [{ ...fakeProvider(good), pricing: undefined }],
    ledger: createBudgetLedger(1),
    allowUnpriced: true,
  })
} catch {
  built = false
}
ok("allowUnpriced opts out", built)

// KV store: shared through the namespace, fixed window
const kvData = new Map<string, string>()
const kv = {
  get: async (k: string) => kvData.get(k) ?? null,
  put: async (k: string, v: string) => void kvData.set(k, v),
}
const k1 = createBudgetLedger(1, 3600, { store: kvBudgetStore(kv) })
const k2 = createBudgetLedger(1, 3600, { store: kvBudgetStore(kv) })
await k1.record(0.7)
ok("kv store shares spend across ledgers", !(await k2.canSpend(0.5)).ok)

// The same store over a KeyValue (set + ttlSeconds), e.g. upstashKv
const kvSets: Array<[string, string, number | undefined]> = []
const keyValue = {
  get: async (k: string) => kvData.get(k) ?? null,
  set: async (k: string, v: string, o?: { ttlSeconds?: number }) => {
    kvSets.push([k, v, o?.ttlSeconds])
    kvData.set(k, v)
  },
}
await createBudgetLedger(1, 3600, { store: kvBudgetStore(keyValue) }).record(0.2)
ok(
  "kv store accepts a KeyValue (set with ttlSeconds)",
  Math.abs(Number(kvSets[0]?.[1]) - 0.9) < 1e-9 && kvSets[0]?.[2] === 7200,
)

// Durable Object store: one counter per key, reached through a fake namespace
const objects = new Map<string, BudgetCounter>()
const storage = () => {
  const m = new Map<string, unknown>()
  return {
    get: async <T>(k: string) => m.get(k) as T | undefined,
    put: async <T>(k: string, v: T) => void m.set(k, v),
    deleteAll: async () => m.clear(),
    setAlarm: async () => {},
  }
}
const ns = {
  idFromName: (name: string) => name,
  get: (id: never) => {
    const name = id as unknown as string
    if (!objects.has(name)) objects.set(name, new BudgetCounter({ storage: storage() }))
    const obj = objects.get(name) as BudgetCounter
    return { fetch: (url: string, init?: RequestInit) => obj.fetch(new Request(url, init)) }
  },
}
const d1 = createBudgetLedger(1, 3600, { store: durableObjectBudgetStore(ns), perKeyUsd: 0.5 })
const d2 = createBudgetLedger(1, 3600, { store: durableObjectBudgetStore(ns), perKeyUsd: 0.5 })
await d1.record(0.4, Date.now(), "u1")
ok("durable object store shares spend", Math.abs((await d2.spentUsd()) - 0.4) < 1e-9)
ok("durable object store keeps a counter per key", !(await d2.canSpend(0.2, Date.now(), "u1")).ok)
{
  const v = await d2.canSpend(0.2, Date.now(), "u1")
  ok(
    "durable object store gives a Retry-After within the window",
    !v.ok && v.retryAfterSeconds > 3500 && v.retryAfterSeconds <= 3660,
    JSON.stringify(v),
  )
  const kv2 = await k2.canSpend(0.5)
  ok(
    "kv store gives a Retry-After to the end of the fixed window",
    !kv2.ok && kv2.retryAfterSeconds >= 1 && kv2.retryAfterSeconds <= 3600,
    JSON.stringify(kv2),
  )
}
await d1.record(0.5, Date.now() - 7_200_000)
ok("durable object store prunes outside the window", Math.abs((await d2.spentUsd()) - 0.4) < 1e-9)
const busy = createBudgetLedger(1000, 86_400, { store: durableObjectBudgetStore(ns) })
const t0 = Date.now()
for (let i = 0; i < 500; i++) await busy.record(0.001, t0 + i * 1000)
const stored =
  (await (
    objects.get("global") as unknown as {
      state: { storage: { get: (k: string) => Promise<object> } }
    }
  ).state.storage.get("buckets")) ?? {}
ok(
  "durable object storage stays bounded by the window",
  Object.keys(stored).length <= 61,
  `${Object.keys(stored).length} buckets`,
)

// A `spent` read writes nothing; a record, or a read that prunes, writes once.
{
  let puts = 0
  const mem = new Map<string, unknown>()
  const counter = new BudgetCounter({
    storage: {
      get: async <T>(k: string) => mem.get(k) as T | undefined,
      put: async <T>(k: string, v: T) => {
        puts++
        mem.set(k, v)
      },
      deleteAll: async () => mem.clear(),
      setAlarm: async () => {},
    },
  })
  const putStore = durableObjectBudgetStore({
    idFromName: (n: string) => n,
    get: () => ({
      fetch: (url: string, init?: RequestInit) => counter.fetch(new Request(url, init)),
    }),
  })
  const T = 1_000_000_000_000
  await putStore.spent("k", 3600, T)
  ok("durable object: spent read on an empty object writes nothing", puts === 0, `${puts} puts`)
  await putStore.record("k", 0.1, 3600, T)
  ok("durable object: record writes once", puts === 1, `${puts} puts`)
  await putStore.spent("k", 3600, T + 1000)
  await putStore.oldestAt?.("k", 3600, T + 2000)
  ok("durable object: spent read with spend in window writes nothing", puts === 1, `${puts} puts`)
  await putStore.spent("k", 3600, T + 2 * 3600_000)
  ok("durable object: spent read that prunes writes once", puts === 2, `${puts} puts`)
}

// 20 calls fired at once at a ledger one call short of its cap. Each costs CALL.
// A cap that holds lets one through; the overshoot is what the others cost.
const CALL = 0.1
async function burst(store: BudgetStore) {
  const l = createBudgetLedger(1, 3600, { store })
  await l.record(1 - CALL)
  const slow = {
    name: "slow",
    model: "m",
    pricing: { perCallUsd: CALL },
    async generate() {
      await new Promise((r) => setTimeout(r, 5))
      return { value: good, usage: { inputTokens: 0, outputTokens: 0 } }
    },
  }
  const x = createExtractor({ providers: [slow as never], ledger: l })
  const results = await Promise.allSettled(
    Array.from({ length: 20 }, () =>
      x.extract({ ...base, cache: false, budget: { maxCostUsd: CALL } }),
    ),
  )
  const through = results.filter((s) => s.status === "fulfilled").length
  const refused = results.filter(
    (s) => s.status === "rejected" && (s.reason as AiError).code === BUDGET_EXCEEDED,
  ).length
  return { through, refused, overshoot: Math.max(0, (await l.spentUsd()) - 1), l }
}
// A real Durable Object runs one request at a time through its storage
// operations (the input gate), so this fake queues requests per object.
const freshNs = () => {
  const objs = new Map<string, { obj: BudgetCounter; tail: Promise<unknown> }>()
  return {
    idFromName: (name: string) => name,
    get: (id: never) => {
      const name = id as unknown as string
      if (!objs.has(name))
        objs.set(name, { obj: new BudgetCounter({ storage: storage() }), tail: Promise.resolve() })
      const o = objs.get(name) as { obj: BudgetCounter; tail: Promise<unknown> }
      return {
        fetch: (url: string, init?: RequestInit) => {
          const run = o.tail.then(() => o.obj.fetch(new Request(url, init)))
          o.tail = run.catch(() => {})
          return run
        },
      }
    },
  }
}
for (const [name, store] of [
  ["memory", memoryBudgetStore()],
  ["durable object", durableObjectBudgetStore(freshNs())],
] as const) {
  const m = await burst(store)
  console.log(`  ${name}: ${m.through}/20 through, overshoot ${m.overshoot.toFixed(2)} USD`)
  ok(
    `${name} store: 20 parallel calls overshoot by at most one call`,
    m.overshoot <= CALL + 1e-9,
    `overshoot ${m.overshoot}`,
  )
  ok(
    `${name} store: exactly one of 20 parallel calls gets through`,
    m.through === 1 && m.refused === 19,
  )
  ok(
    `${name} store: a refused hold is not billed`,
    Math.abs((await store.spent("global", 3600, Date.now())) - 1) < 1e-9,
  )
}
{
  // KV is best-effort: report the overshoot, assert nothing
  const kvm = new Map<string, string>()
  const m = await burst(
    kvBudgetStore({
      get: async (k) => kvm.get(k) ?? null,
      put: async (k, v) => void kvm.set(k, v),
    }),
  )
  console.log(
    `  kv: ${m.through}/20 through, overshoot ${m.overshoot.toFixed(2)} USD (best-effort)`,
  )
}
{
  // a hold is released when the call fails, and a cheaper call frees the difference
  const l = createBudgetLedger(1, 3600)
  const h = await l.reserve(0.6)
  ok("reserve holds the estimate", h.ok && Math.abs((await l.spentUsd()) - 0.6) < 1e-9)
  ok("a second hold past the cap is refused", !(await l.reserve(0.6)).ok)
  if (h.ok) await h.settle(0.2)
  ok("settle replaces the hold with the actual cost", Math.abs((await l.spentUsd()) - 0.2) < 1e-9)
  const h2 = await l.reserve(0.5, Date.now(), "u1")
  if (h2.ok) await h2.settle(0)
  ok("settle(0) releases a hold", Math.abs((await l.spentUsd()) - 0.2) < 1e-9)
  const pk = createBudgetLedger(10, 3600, { perKeyUsd: 1 })
  await pk.record(0.9, Date.now(), "u1")
  const refusedKey = await pk.reserve(0.5, Date.now(), "u1")
  ok(
    "a per-key refusal releases the global hold",
    !refusedKey.ok && refusedKey.limit === "key" && Math.abs((await pk.spentUsd()) - 0.9) < 1e-9,
  )
  let failed = 0
  const failing = createExtractor({
    providers: [{ ...slowFail(), pricing: { perCallUsd: 0.5 } } as never],
    ledger: l,
    maxRetriesPerProvider: 0,
  })
  try {
    await failing.extract({ ...base, cache: false, budget: { maxCostUsd: 0.5 } })
  } catch {
    failed++
  }
  ok(
    "a call that fails before billing releases its hold",
    failed === 1 && Math.abs((await l.spentUsd()) - 0.2) < 1e-9,
  )
  function slowFail() {
    return {
      name: "down",
      model: "m",
      async generate(): Promise<never> {
        throw new Error("boom")
      },
    }
  }
}

// a store that fails on record must not fail over, pay again, or use the fallback
let paid = 0
const payOnce = {
  name: "p",
  model: "m",
  pricing: { inputPerMTokens: 1 },
  async generate() {
    paid++
    return { value: good, usage: { inputTokens: 1000, outputTokens: 0 } }
  },
}
const brokenStore = {
  spent: () => 0,
  record: () => {
    throw new Error("store down")
  },
}
try {
  await createExtractor({
    providers: [payOnce as never, payOnce as never],
    ledger: createBudgetLedger(1, 3600, { store: brokenStore }),
  }).extract({ ...base, fallback: { value: good } })
  caught = null
} catch (e) {
  caught = e
}
ok("store failure fails closed", (caught as AiError)?.code === BUDGET_STORE_FAILED)
ok("store failure does not pay a second provider", paid === 1, `paid=${paid}`)
{
  const seen: [string, Record<string, unknown>][] = []
  const onEvent = (e: string, d: Record<string, unknown>) => seen.push([e, d])
  const down = {
    spent: () => {
      throw new Error("store down")
    },
    record: () => {},
  }
  await createExtractor({
    providers: [fakeProvider(good)],
    ledger: createBudgetLedger(1, 3600, { store: down }),
    onEvent,
  })
    .extract({ ...base, fallback: { value: good } })
    .catch(() => {})
  ok(
    "store outage emits ai.budget_refused",
    seen.some(([e, d]) => e === "ai.budget_refused" && d.limit === "store"),
    JSON.stringify(seen),
  )
  const seen2: typeof seen = []
  const full = createBudgetLedger(0.5, 3600, { store: memoryBudgetStore() })
  await full.record(1, Date.now())
  await createExtractor({
    providers: [fakeProvider(good)],
    ledger: full,
    onEvent: (e, d) => seen2.push([e, d]),
  })
    .extract({ ...base, fallback: { value: good } })
    .catch(() => {})
  const ev = seen2.find(([e]) => e === "ai.budget_refused")?.[1]
  ok(
    "refusal emits ai.budget_refused with limit and retry seconds",
    ev?.limit === "global" && typeof ev.retryAfterSeconds === "number" && ev.retryAfterSeconds > 0,
    JSON.stringify(seen2),
  )
}

// --- cache ---
{
  const lru = memoryCache(500)
  const entry = { value: "hot" } as never
  lru.set("hot", entry, 3600)
  for (let i = 0; i < 600; i++) {
    lru.set(`k${i}`, entry, 3600)
    await lru.get("hot")
  }
  ok("a steadily re-read entry survives 600 inserts", (await lru.get("hot")) !== undefined)
}
const cache = memoryCache()
let generated = 0
const counted = {
  name: "c",
  model: "m",
  pricing: { inputPerMTokens: 0, outputPerMTokens: 0 },
  async generate() {
    generated++
    return { value: good }
  },
}
const cx = createExtractor({ providers: [counted as never], cache })
await cx.extract(base)
const second = await cx.extract(base)
ok("identical input does not pay twice", generated === 1, `generated=${generated}`)
ok("cache hit flagged in meta", second.meta.cacheHit === true)
await cx.extract({ ...base, input: "different question" })
ok("different input misses the cache", generated === 2)
await cx.extract({ ...base, cache: false })
ok("cache can be bypassed per call", generated === 3)

// the schema is part of the key: same prompt, changed schema is a new question
const other = z.object({ budget: z.number(), category: z.string(), size: z.string() })
ok("schema fingerprint changes with shape", fingerprintSchema(schema) !== fingerprintSchema(other))
ok(
  "schema fingerprint is stable",
  fingerprintSchema(schema) ===
    fingerprintSchema(z.object({ budget: z.number(), category: z.string() })),
)
ok(
  "cache key differs by schema",
  (await cacheKey(fingerprintSchema(schema), "i", "x")) !==
    (await cacheKey(fingerprintSchema(other), "i", "x")),
)

{
  // Changing an enum's allowed values is a new question: an old cached 'b' must miss.
  const ab = z.object({ kind: z.enum(["a", "b"]) })
  const ac = z.object({ kind: z.enum(["a", "c"]) })
  ok("enum fingerprint changes with values", fingerprintSchema(ab) !== fingerprintSchema(ac))
  ok(
    "enum fingerprint ignores value order",
    fingerprintSchema(ab) === fingerprintSchema(z.object({ kind: z.enum(["b", "a"]) })),
  )
  const shared = memoryCache()
  let calls = 0
  const provider = fakeProvider(() => {
    calls++
    return { kind: "a" }
  })
  const ex = createExtractor({ providers: [provider], cache: shared })
  const ask = { input: "which kind?", instructions: "Pick a kind." }
  await ex.extract({ ...ask, schema: ab })
  await ex.extract({ ...ask, schema: ac })
  ok("changed enum values miss the cache", calls === 2, `calls=${calls}`)
}

ok(
  "cache key differs by model",
  (await cacheKey("s", "i", "x", "a/m1")) !== (await cacheKey("s", "i", "x", "a/m2")),
)
ok(
  "cache key without a model is unchanged",
  (await cacheKey("s", "i", "x")) === (await cacheKey("s", "i", "x", "")),
)
{
  // Same prompt and schema, a different provider chain: a new question.
  let paidB = 0
  const shared = memoryCache()
  const pA = { ...counted, name: "c", model: "m1" }
  const pB = {
    ...counted,
    model: "m2",
    async generate() {
      paidB++
      return { value: good }
    },
  }
  await createExtractor({ providers: [pA as never], cache: shared }).extract(base)
  await createExtractor({ providers: [pB as never], cache: shared }).extract(base)
  ok("a different model misses the cache", paidB === 1, `paidB=${paidB}`)
}

// cost saved: a hit is reported through onUsage with what it saved
{
  const reports: UsageReport[] = []
  const priced = {
    name: "p",
    model: "pm",
    pricing: { perCallUsd: 0.02 },
    async generate() {
      return { value: good, usage: { inputTokens: 10, outputTokens: 5 } }
    },
  }
  const px = createExtractor({
    providers: [priced as never],
    cache: memoryCache(),
    onUsage: (u) => reports.push(u),
  })
  await px.extract(base)
  await px.extract({ ...base, budget: { key: "user-1" } })
  const [paidCall, hit] = reports
  ok("first call reported as spend", paidCall?.costUsd === 0.02 && !paidCall?.cacheHit)
  ok(
    "hit reported: cacheHit, costUsd 0, savedUsd = original cost",
    hit?.cacheHit === true && hit.costUsd === 0 && hit.savedUsd === 0.02,
    JSON.stringify(hit),
  )
  ok(
    "hit report names the original provider and the budget key",
    hit?.provider === "p" && hit.model === "pm" && hit.key === "user-1" && hit.usage === undefined,
    JSON.stringify(hit),
  )
}

// a broken persistent cache never fails or double-pays a call
{
  let paid = 0
  const events: string[] = []
  const broken = {
    get() {
      throw new Error("db down")
    },
    async set() {
      throw new Error("db down")
    },
  }
  const bx = createExtractor({
    providers: [
      {
        ...counted,
        async generate() {
          paid++
          return { value: good }
        },
      } as never,
    ],
    cache: broken,
    onEvent: (e) => events.push(e),
  })
  const res = await bx.extract(base)
  ok("cache read/write failure: answer still returned", res.value.budget === 8000)
  ok("cache write failure: paid once, no failover", paid === 1, `paid=${paid}`)
  ok(
    "cache failures surface as ai.cache_error",
    events.filter((e) => e === "ai.cache_error").length === 2,
    events.join(),
  )
}

// --- errors flow through the kit's envelope ---
ok("AiError IS an ApiError", new AiError("x", "CODE") instanceof ApiError)
ok("AiError carries its code", new AiError("x", SCHEMA_INVALID).code === SCHEMA_INVALID)

// --- packaging: the barrel must stay dependency-free ---
// aiSdkProvider is deliberately NOT re-exported here. ESM `export *` resolves
// eagerly, so barrelling it would make `ai` a hard requirement for everyone who
// imports createExtractor — including consumers who only use fakeProvider.
// The README documented the barrel import, which did not exist; this asserts the
// intended shape so the docs and the code cannot drift apart again.
const barrel = await import("../src/index")
ok("barrel does NOT export aiSdkProvider", !("aiSdkProvider" in barrel))
ok(
  "barrel exports the core API",
  ["createExtractor", "fakeProvider", "memoryCache", "createBudgetLedger", "AiError"].every(
    (k) => k in barrel,
  ),
)
// kvCache: JSON round trip through a string store, expiry checked on read
{
  const store = new Map<string, string>()
  const kc = kvCache({
    get: async (k) => store.get(k) ?? null,
    set: async (k, v) => void store.set(k, v),
  })
  const entry = { value: { a: 1 }, meta: { cacheHit: false } as never }
  await kc.set("k", entry, 60)
  ok("kvCache round trip", JSON.stringify(await kc.get("k")) === JSON.stringify(entry))
  ok("kvCache miss", (await kc.get("absent")) === undefined)
  await kc.set("short", entry, 0.01)
  await Bun.sleep(20)
  ok(
    "kvCache entry expires even if the store keeps it",
    (await kc.get("short")) === undefined && store.size === 2,
  )
  store.set("dobbykit-ai-cache:bad", "{not json")
  ok("kvCache unreadable entry is a miss", (await kc.get("bad")) === undefined)
}

// kvCache over a Workers KV namespace (put + expirationTtl, minimum 60s)
{
  const store = new Map<string, { v: string; ttl?: number }>()
  const ns = {
    get: async (k: string) => store.get(k)?.v ?? null,
    put: async (k: string, v: string, o?: { expirationTtl?: number }) =>
      void store.set(k, { v, ttl: o?.expirationTtl }),
  }
  const kc = kvCache(ns, "p")
  const entry = { value: { a: 1 }, meta: { cacheHit: false } as never }
  await kc.set("k", entry, 3600)
  ok("KV namespace round trip", JSON.stringify(await kc.get("k")) === JSON.stringify(entry))
  ok("KV namespace gets expirationTtl", store.get("p:k")?.ttl === 3600)
  await kc.set("short", entry, 0.01)
  ok("KV namespace TTL floored at 60s", store.get("p:short")?.ttl === 60)
  await Bun.sleep(20)
  ok("KV namespace short entry still expires on read", (await kc.get("short")) === undefined)
}

{
  // a ledger without reserve (kit-db's ai-spend ledger) still works: canSpend before, record after
  const inner = createBudgetLedger(1, 3600)
  const calls: string[] = []
  const plain = {
    spentUsd: inner.spentUsd,
    canSpend: (...a: Parameters<typeof inner.canSpend>) => (
      calls.push("canSpend"), inner.canSpend(...a)
    ),
    record: (...a: Parameters<typeof inner.record>) => (calls.push("record"), inner.record(...a)),
  }
  const priced = { ...fakeProvider(good), pricing: { perCallUsd: 0.3 } }
  const r = await createExtractor({ providers: [priced as never], ledger: plain }).extract({
    ...base,
    cache: false,
  })
  ok("ledger without reserve: call succeeds", r.value !== undefined)
  ok(
    "ledger without reserve: canSpend then one record",
    calls.join() === "canSpend,record",
    calls.join(),
  )
  ok("ledger without reserve: spend recorded", Math.abs((await inner.spentUsd()) - 0.3) < 1e-9)
  await inner.record(0.8)
  let caught: unknown
  try {
    await createExtractor({ providers: [priced as never], ledger: plain }).extract({
      ...base,
      cache: false,
    })
  } catch (e) {
    caught = e
  }
  ok("ledger without reserve: refuses past the cap", (caught as AiError)?.code === BUDGET_EXCEEDED)
}

// --- overlapping identical calls share one provider call ---
{
  let calls = 0
  const inner = fakeProvider(good)
  const counting: Provider = {
    ...inner,
    async generate(a) {
      calls++
      await new Promise((r) => setTimeout(r, 20))
      return inner.generate(a)
    },
  }
  const ex = createExtractor({ providers: [counting], cache: memoryCache() })
  const results = await Promise.all(Array.from({ length: 10 }, () => ex.extract(base)))
  ok("10 identical concurrent calls make 1 provider call", calls === 1, `calls=${calls}`)
  ok(
    "every caller gets the value",
    results.every((r) => r.value.budget === 8000),
  )
  ok("followers read as cache hits", results.filter((r) => r.meta.cacheHit).length === 9)

  await ex.extract({ ...base, input: "other" })
  ok("a different input is not shared", calls === 2, `calls=${calls}`)

  await Promise.all([ex.extract({ ...base, cache: false }), ex.extract({ ...base, cache: false })])
  ok("cache:false calls are not shared", calls === 4, `calls=${calls}`)

  // a failing leader fails every waiter, and each applies its own fallback
  const dead = createExtractor({
    providers: [
      fakeProvider(good, { failTimes: 99, error: Object.assign(new Error("x"), { status: 401 }) }),
    ],
    cache: memoryCache(),
  })
  const [a, b] = await Promise.allSettled([
    dead.extract({ ...base, fallback: { value: { budget: 0, category: "fb" } } }),
    dead.extract(base),
  ])
  ok(
    "waiter without fallback still throws when the leader had one",
    a.status === "fulfilled" &&
      a.value.meta.provider === "fallback" &&
      b.status === "rejected" &&
      (b.reason as AiError).code === ALL_PROVIDERS_FAILED,
  )

  // the leader's exhausted budget key must not fail a follower with its own room
  const keyed = createBudgetLedger(10, 3600, { perKeyUsd: 0.5 })
  await keyed.record(0.5, Date.now(), "broke")
  let leaderInReserve!: () => void
  const waitForLeader = new Promise<void>((r) => {
    leaderInReserve = r
  })
  const kex = createExtractor({
    providers: [counting],
    cache: memoryCache(),
    // slow reserve keeps the leader in flight while the follower arrives
    ledger: {
      ...keyed,
      reserve: async (...a: Parameters<typeof keyed.reserve>) => {
        if (a[2] === "broke") leaderInReserve()
        await new Promise((r) => setTimeout(r, 20))
        return keyed.reserve(...a)
      },
    },
  })
  const leadP = kex.extract({ ...base, budget: { key: "broke" } })
  await waitForLeader
  const followP = kex.extract({ ...base, budget: { key: "fine" } })
  const [lead, follow] = await Promise.allSettled([leadP, followP])
  ok(
    "leader with an exhausted key fails alone; follower with its own room succeeds",
    lead.status === "rejected" &&
      (lead.reason as AiError).code === BUDGET_EXCEEDED &&
      follow.status === "fulfilled" &&
      follow.value.value.budget === 8000,
    JSON.stringify([lead.status, follow.status]),
  )
}

// --- a saved answer must still fit the current rules ---
// The fingerprint does not see inside a list or a number limit, so the key
// stays the same when they change: the hit itself has to be checked.
{
  let answer: unknown
  let calls = 0
  const provider = {
    name: "p",
    model: "m",
    async generate() {
      calls++
      return { value: answer as never, usage: { inputTokens: 1, outputTokens: 1 } }
    },
  }
  const ask = { instructions: "i", input: "x" }
  const x = createExtractor({ providers: [provider], cache: memoryCache() })

  const named = z.object({ items: z.array(z.object({ name: z.string() })) })
  const titled = z.object({ items: z.array(z.object({ title: z.string() })) })
  answer = { items: [{ name: "a" }] }
  await x.extract({ ...ask, schema: named })
  answer = { items: [{ title: "b" }] }
  const relisted = await x.extract({ ...ask, schema: titled })
  ok(
    "changed fields inside a list: the old answer is not served",
    calls === 2 && !relisted.meta.cacheHit && relisted.value.items[0]?.title === "b",
    JSON.stringify(relisted),
  )
  const again = await x.extract({ ...ask, schema: titled })
  ok("the fresh answer replaces the stale one", calls === 2 && again.meta.cacheHit)

  calls = 0
  const loose = z.object({ n: z.number().max(100) })
  const tight = z.object({ n: z.number().max(10) })
  answer = { n: 50 }
  await x.extract({ ...ask, schema: loose })
  answer = { n: 5 }
  const limited = await x.extract({ ...ask, schema: tight })
  ok(
    "tightened number limit: the old answer is not served",
    calls === 2 && !limited.meta.cacheHit && limited.value.n === 5,
    JSON.stringify(limited),
  )

  // a transform's output does not pass its own input rules; the hit must still count
  calls = 0
  const sized = z.object({ word: z.string().transform((s) => s.length) })
  answer = { word: "four" }
  const kv = new Map<string, string>()
  const y = createExtractor({
    providers: [provider],
    cache: kvCache({
      get: async (k) => kv.get(k) ?? null,
      set: async (k, v) => void kv.set(k, v),
    }),
  })
  await y.extract({ ...ask, schema: sized })
  const resized = await y.extract({ ...ask, schema: sized })
  ok(
    "a transforming schema is still served from cache",
    calls === 1 && resized.meta.cacheHit && resized.value.word === 4,
    JSON.stringify(resized),
  )
  const [one, two] = await Promise.all([
    y.extract({ ...ask, input: "z", schema: sized }),
    y.extract({ ...ask, input: "z", schema: sized }),
  ])
  ok(
    "overlapping calls with a transforming schema share one run",
    calls === 2 && one.value.word === 4 && two.value.word === 4 && two.meta.cacheHit,
    JSON.stringify([one, two]),
  )

  // entries written before the raw answer was stored are checked the same way
  calls = 0
  const old = memoryCache()
  await old.set(
    await cacheKey(fingerprintSchema(tight), ask.instructions, ask.input, "p/m"),
    {
      value: { n: 50 },
      meta: { provider: "p", model: "m", costUsd: 0, cacheHit: false, attempts: 1, durationMs: 0 },
    },
    60,
  )
  answer = { n: 5 }
  const upgraded = await createExtractor({ providers: [provider], cache: old }).extract({
    ...ask,
    schema: tight,
  })
  ok("an old-format entry that breaks the rules is a miss", calls === 1 && upgraded.value.n === 5)

  // without `raw`, `value` may already be transformed: serve it only if the
  // schema leaves it as it is, never a second transform of it
  const meta = {
    provider: "p",
    model: "m",
    costUsd: 0,
    cacheHit: false,
    attempts: 1,
    durationMs: 0,
  }
  const cents = z.object({ price: z.number().transform((n) => n * 100) })
  const rawless = async (schema: z.ZodType, value: unknown) => {
    const cache = memoryCache()
    const key = await cacheKey(fingerprintSchema(schema), ask.instructions, ask.input, "p/m")
    await cache.set(key, { value, meta }, 60)
    return createExtractor({ providers: [provider], cache })
  }
  calls = 0
  answer = { price: 7 }
  const priced = await (await rawless(cents, { price: 500 })).extract({ ...ask, schema: cents })
  ok(
    "an entry without raw is never transformed twice: the model is asked again",
    calls === 1 && !priced.meta.cacheHit && priced.value.price === 700,
    JSON.stringify(priced),
  )

  calls = 0
  const pair = z.object({ a: z.number(), b: z.array(z.object({ c: z.number(), d: z.number() })) })
  const kept = await (await rawless(pair, { b: [{ d: 3, c: 2 }], a: 1 })).extract({
    ...ask,
    schema: pair,
  })
  ok(
    "an entry without raw that the schema leaves unchanged is served, whatever the key order",
    calls === 0 && kept.meta.cacheHit && kept.value.b[0]?.d === 3,
    JSON.stringify(kept),
  )

  // same fingerprint, so the second call joins the first one's raw-less hit
  calls = 0
  answer = { price: 7 }
  const asIs = z.object({ price: z.number().transform((n) => n) })
  const joined = await rawless(asIs, { price: 500 })
  const [plain, scaled] = await Promise.all([
    joined.extract({ ...ask, schema: asIs }),
    joined.extract({ ...ask, schema: cents }),
  ])
  ok(
    "a call joining a raw-less hit does not transform it again either",
    calls === 1 && plain.value.price === 500 && scaled.value.price === 700 && !scaled.meta.cacheHit,
    JSON.stringify([plain, scaled]),
  )

  // the same rule for a call that joins one already in flight
  calls = 0
  const z1 = createExtractor({
    providers: [
      {
        ...provider,
        async generate() {
          const n = ++calls === 1 ? 50 : 5
          await new Promise((r) => setTimeout(r, 10))
          return { value: { n } as never, usage: { inputTokens: 1, outputTokens: 1 } }
        },
      },
    ],
    cache: memoryCache(),
  })
  const [wide, narrow] = await Promise.all([
    z1.extract({ ...ask, schema: loose }),
    z1.extract({ ...ask, schema: tight }),
  ])
  ok(
    "an overlapping call with tighter rules does not take an answer that breaks them",
    calls === 2 && wide.value.n === 50 && narrow.value.n === 5 && !narrow.meta.cacheHit,
    JSON.stringify([wide, narrow]),
  )
}

const src = await Bun.file(new URL("../src/index.ts", import.meta.url)).text()
ok("barrel imports no provider adapter", !/providers\//.test(src), src)

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
