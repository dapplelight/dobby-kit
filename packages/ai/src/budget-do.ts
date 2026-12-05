/**
 * An exact, global AI budget on Cloudflare Workers, backed by a Durable Object.
 *
 * `memoryBudgetStore` is per isolate, so "$5/day" is $5 per isolate per cold
 * start. Every request for one budget key reaches the same single-threaded
 * Durable Object, so the total it keeps is the real one.
 *
 * No `cloudflare:workers` import: the class uses the classic `fetch` interface,
 * so this module loads (and is testable) under Bun and Node.
 *
 *   // worker entry: export the class so the binding can find it
 *   export { BudgetCounter } from "@dobbykit/kit-ai/budget-do"
 *
 *   // wrangler.jsonc
 *   "durable_objects": { "bindings": [{ "name": "AI_BUDGET", "class_name": "BudgetCounter" }] },
 *   "migrations": [{ "tag": "v1", "new_sqlite_classes": ["BudgetCounter"] }]
 *
 *   createBudgetLedger(5, 86_400, { store: durableObjectBudgetStore(env.AI_BUDGET) })
 */

import type { BudgetStore } from "./budget.js"

/** The subset of DurableObjectState this uses. */
export type BudgetCounterState = {
  storage: {
    get<T>(key: string): Promise<T | undefined>
    put<T>(key: string, value: T): Promise<void>
    deleteAll(): Promise<void>
    setAlarm(scheduledTime: number): Promise<void>
  }
}

/** The subset of DurableObjectNamespace this uses. */
export type BudgetNamespace = {
  idFromName(name: string): unknown
  get(id: never): { fetch(input: string, init?: RequestInit): Promise<Response> }
}

/** Bucket start (ms) to USD. Stored size is bounded by the window, not by call volume. */
type Buckets = Record<string, number>
type Body = {
  op: "spent" | "record" | "reserve"
  windowSeconds: number
  usd?: number
  /** `reserve` only: the cap the total must stay within. */
  capUsd?: number
  now: number
}
type Reply = { spent: number; oldestAt?: number; reserved?: boolean }

export class BudgetCounter {
  constructor(private readonly state: BudgetCounterState) {}

  async fetch(request: Request): Promise<Response> {
    const { op, windowSeconds, usd, capUsd, now } = (await request.json()) as Body
    // 60 buckets per window: the rolling window is exact to 1/60th of its length.
    const bucketMs = Math.max(1000, Math.floor((windowSeconds * 1000) / 60))
    const cutoff = now - windowSeconds * 1000
    const all = (await this.state.storage.get<Buckets>("buckets")) ?? {}
    const buckets: Buckets = {}
    for (const [start, total] of Object.entries(all)) {
      if (Number(start) + bucketMs > cutoff) buckets[start] = total
    }
    // Write back only on a change: every budget check calls here, most spend nothing.
    let dirty = Object.keys(buckets).length !== Object.keys(all).length
    const total = () => Object.values(buckets).reduce((n, v) => n + v, 0)
    let reserved: boolean | undefined
    if (op === "reserve") reserved = total() + (usd ?? 0) <= (capUsd ?? 0)
    // `record` takes a negative usd too: it releases part of an earlier reserve.
    if ((op === "record" || reserved) && usd) {
      const start = String(Math.floor(now / bucketMs) * bucketMs)
      buckets[start] = (buckets[start] ?? 0) + usd
      dirty = true
      // Empty the object once its newest spend leaves the window.
      await this.state.storage.setAlarm(now + windowSeconds * 1000 + bucketMs)
    }
    if (dirty) await this.state.storage.put("buckets", buckets)
    // A bucket leaves the window at its start + bucketMs, so that is when its spend "began".
    const starts = Object.keys(buckets).map(Number)
    const reply: Reply = { spent: Math.max(0, total()), reserved }
    if (starts.length) reply.oldestAt = Math.min(...starts) + bucketMs
    return Response.json(reply)
  }

  async alarm(): Promise<void> {
    await this.state.storage.deleteAll()
  }
}

/** A BudgetStore over a BudgetCounter namespace. Throws when the object cannot be reached. */
export function durableObjectBudgetStore(namespace: BudgetNamespace): BudgetStore {
  const call = async (key: string, body: Body) => {
    const stub = namespace.get(namespace.idFromName(key) as never)
    const res = await stub.fetch("https://ai-budget/", {
      method: "POST",
      body: JSON.stringify(body),
    })
    if (!res.ok) throw new Error(`AI budget store returned ${res.status}`)
    return (await res.json()) as Reply
  }
  return {
    spent: async (key, windowSeconds, now) =>
      (await call(key, { op: "spent", windowSeconds, now })).spent,
    oldestAt: async (key, windowSeconds, now) =>
      (await call(key, { op: "spent", windowSeconds, now })).oldestAt,
    async record(key, usd, windowSeconds, now) {
      await call(key, { op: "record", windowSeconds, usd, now })
    },
    // The object is single-threaded, so check-and-add here cannot interleave.
    async reserve(key, usd, capUsd, windowSeconds, now) {
      return (await call(key, { op: "reserve", windowSeconds, usd, capUsd, now })).reserved === true
    },
  }
}
