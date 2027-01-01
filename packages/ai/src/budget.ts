import type { KeyValueLike, Pricing, Usage } from "./types.js"

export function costOf(usage: Usage | undefined, pricing: Pricing | undefined): number {
  if (!pricing) return 0
  const tokens = usage
    ? (usage.inputTokens / 1_000_000) * (pricing.inputPerMTokens ?? 0) +
      (usage.outputTokens / 1_000_000) * (pricing.outputPerMTokens ?? 0)
    : 0
  return tokens + (pricing.perCallUsd ?? 0)
}

/**
 * Where spend is kept. The default, `memoryBudgetStore`, lives in one isolate:
 * on Workers every isolate has its own and a cold start empties it, so the real
 * cap is `windowUsd × isolates`. Share a cap across isolates with
 * `durableObjectBudgetStore` (exact, from `@dobbykit/ai/budget-do`)
 * or `kvBudgetStore` (approximate, cheap).
 */
export type BudgetStore = {
  /** USD recorded for `key` within the last `windowSeconds`. */
  spent(key: string, windowSeconds: number, now: number): number | Promise<number>
  /** `usd` may be negative: that releases part of an earlier `reserve`. */
  record(key: string, usd: number, windowSeconds: number, now: number): void | Promise<void>
  /**
   * Atomically add `usd` to `key` only if the total then stays within `capUsd`;
   * false (and nothing added) when it would not. This is what makes a cap hold
   * under parallel calls. Optional: without it the ledger checks, then records
   * later, and concurrent calls can all pass the check (best-effort).
   */
  reserve?(
    key: string,
    usd: number,
    capUsd: number,
    windowSeconds: number,
    now: number,
  ): boolean | Promise<boolean>
  /**
   * When (ms) the oldest spend still in the window counts from, so `canSpend`
   * can say when room opens. Optional: without it a refusal says to wait a
   * whole window, which is an upper bound.
   */
  oldestAt?(
    key: string,
    windowSeconds: number,
    now: number,
  ): number | undefined | Promise<number | undefined>
}

export function memoryBudgetStore(): BudgetStore {
  const spends = new Map<string, Array<{ at: number; usd: number }>>()
  const spent = (key: string, windowSeconds: number, now: number) => {
    const cutoff = now - windowSeconds * 1000
    const kept = (spends.get(key) ?? []).filter((s) => s.at > cutoff)
    spends.set(key, kept)
    return Math.max(
      0,
      kept.reduce((n, s) => n + s.usd, 0),
    )
  }
  const record = (key: string, usd: number, now: number) =>
    spends.set(key, [...(spends.get(key) ?? []), { at: now, usd }])
  return {
    spent,
    // Synchronous, so the check and the add cannot interleave with another call.
    // Enforce zero/negative caps strictly; 1e-12 relative tolerance prevents IEEE-754
    // drift (e.g. 0.4 + 0.74 === 1.1400000000000001 > 1.14) on positive caps.
    reserve(key, usd, capUsd, windowSeconds, now) {
      if (capUsd <= 0) return false
      const eps = Math.max(1, Math.abs(capUsd)) * 1e-12
      if (spent(key, windowSeconds, now) + usd > capUsd + eps) return false
      record(key, usd, now)
      return true
    },
    oldestAt(key, windowSeconds, now) {
      const cutoff = now - windowSeconds * 1000
      return (spends.get(key) ?? []).find((s) => s.at > cutoff)?.at
    },
    record(key, usd, _windowSeconds, now) {
      record(key, usd, now)
    },
  }
}

/** The subset of a Workers KV namespace this uses. Structural, so no workers-types dependency. */
export type BudgetKv = {
  get(key: string): Promise<string | null>
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>
}

/**
 * Spend in Workers KV, shared across isolates. APPROXIMATE, in two ways:
 * the window is fixed (it resets on the boundary, so up to 2× the cap can pass
 * across one), and concurrent records read-modify-write the same key, so one can
 * be lost. Use it as a cheap backstop; use `durableObjectBudgetStore` when the
 * cap must hold. Takes a raw KV namespace or a `KeyValueLike` (`upstashKv`).
 */
export function kvBudgetStore(
  kv: BudgetKv | KeyValueLike,
  prefix = "dobbykit-ai-budget",
): BudgetStore {
  const bucket = (key: string, windowSeconds: number, now: number) =>
    `${prefix}:${key}:${Math.floor(now / (windowSeconds * 1000))}`
  return {
    async spent(key, windowSeconds, now) {
      return Number((await kv.get(bucket(key, windowSeconds, now))) ?? 0)
    },
    // Fixed window: everything clears when the bucket ends.
    async oldestAt(key, windowSeconds, now) {
      const w = windowSeconds * 1000
      return (await kv.get(bucket(key, windowSeconds, now))) === null
        ? undefined
        : Math.floor(now / w) * w
    },
    async record(key, usd, windowSeconds, now) {
      const k = bucket(key, windowSeconds, now)
      const total = Number((await kv.get(k)) ?? 0) + usd
      // KV's minimum TTL is 60s.
      const ttl = Math.max(60, windowSeconds * 2)
      if ("put" in kv) await kv.put(k, String(total), { expirationTtl: ttl })
      else await kv.set(k, String(total), { ttlSeconds: ttl })
    },
  }
}

export type BudgetLedgerOptions = {
  /** Default: `memoryBudgetStore()`, which is per isolate. */
  store?: BudgetStore
  /** Cap per `budget.key` (per user, per API key) within the same window. */
  perKeyUsd?: number
}

const GLOBAL = "global"

let warned = false
/** One warning per process: a ledger with no `store` forgets its spend on every restart. */
function warnMemoryStore() {
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process
  if (warned || proc?.env?.NODE_ENV !== "production") return
  warned = true
  console.warn(
    "createBudgetLedger: no `store` in production. Spend is kept in memory, so the limit resets on every restart and is per isolate. Pass kvBudgetStore(...) or durableObjectBudgetStore(...).",
  )
}

/**
 * What `canSpend` answers. A refusal says which limit fired (`global` or the
 * `key`'s own cap) and the seconds until the oldest spend leaves the window,
 * which is what a `Retry-After` header carries.
 */
export type SpendVerdict =
  | { ok: true }
  | { ok: false; limit: "global" | "key"; retryAfterSeconds: number }

/** What `reserve` answers: a refusal like `canSpend`'s, or a hold to `settle`. */
export type Reservation =
  | { ok: true; settle(actualUsd: number): Promise<void> }
  | { ok: false; limit: "global" | "key"; retryAfterSeconds: number }

/**
 * Rolling-window spend ledger.
 *
 * Fails CLOSED: once the window is exhausted, calls are refused rather than
 * allowed through. A product must not be able to run up an unbounded bill
 * through this package, and "allow on doubt" is how that happens. A store that
 * cannot be reached throws, and the call is refused.
 *
 * `canSpend` then `record` is a check followed by a later write, so parallel
 * calls can all pass the check and overshoot the cap by their combined cost.
 * `reserve` closes that: it holds the estimate against the cap atomically, and
 * `settle` swaps the hold for the real cost. That is exact on
 * `memoryBudgetStore` and `durableObjectBudgetStore`; on a store without
 * `reserve` (`kvBudgetStore`) it degrades to `canSpend` and stays best-effort.
 * The hold is only as large as the estimate: a call with an estimate of 0 holds
 * nothing, so pass `budget.maxCostUsd` to `extract` to bound the overshoot.
 * A window that is exactly full refuses even a 0 estimate.
 */
export function createBudgetLedger(
  windowUsd: number,
  windowSeconds = 3600,
  options: BudgetLedgerOptions = {},
) {
  if (!options.store) warnMemoryStore()
  const store = options.store ?? memoryBudgetStore()
  const perKey = (key: string) => `key:${key}`

  const refuse = async (
    limit: "global" | "key",
    storeKey: string,
    now: number,
  ): Promise<SpendVerdict & { ok: false }> => {
    const since = (await store.oldestAt?.(storeKey, windowSeconds, now)) ?? now
    const ms = since + windowSeconds * 1000 - now
    return { ok: false, limit, retryAfterSeconds: Math.max(1, Math.ceil(ms / 1000)) }
  }
  const canSpend = async (
    estimateUsd: number,
    now: number,
    key?: string,
  ): Promise<SpendVerdict> => {
    // A full window refuses even with no estimate (`>=`), else a call without
    // `maxCostUsd` would slip through at exactly the cap. Enforce zero caps strictly.
    const over = (spent: number, cap: number) => {
      if (cap <= 0) return true
      const eps = Math.max(1, Math.abs(cap)) * 1e-12
      return spent >= cap - eps || spent + estimateUsd > cap + eps
    }
    if (over(await store.spent(GLOBAL, windowSeconds, now), windowUsd))
      return refuse("global", GLOBAL, now)
    if (key === undefined || options.perKeyUsd === undefined) return { ok: true }
    if (over(await store.spent(perKey(key), windowSeconds, now), options.perKeyUsd))
      return refuse("key", perKey(key), now)
    return { ok: true }
  }
  const record = async (usd: number, now: number, key?: string): Promise<void> => {
    if (usd <= 0) return
    await store.record(GLOBAL, usd, windowSeconds, now)
    if (key !== undefined) await store.record(perKey(key), usd, windowSeconds, now)
  }

  return {
    windowUsd,
    async spentUsd(now = Date.now(), key?: string): Promise<number> {
      return store.spent(key === undefined ? GLOBAL : perKey(key), windowSeconds, now)
    },
    async remainingUsd(now = Date.now()): Promise<number> {
      return Math.max(0, windowUsd - (await store.spent(GLOBAL, windowSeconds, now)))
    },
    /**
     * `{ ok: false, limit, retryAfterSeconds }` when the global window, or
     * `key`'s window, has no room for this estimate; `limit` names which.
     */
    canSpend: (estimateUsd: number, now = Date.now(), key?: string) =>
      canSpend(estimateUsd, now, key),
    record: (usd: number, now = Date.now(), key?: string) => record(usd, now, key),
    /**
     * Check and hold `estimateUsd` in one step, so parallel calls cannot all
     * pass the check. Call `settle(actualUsd)` once the call is billed (it
     * replaces the hold with the real cost; `settle(0)` releases it). A hold
     * that is never settled counts against the cap until it leaves the window.
     * Later `settle` calls just record more spend.
     */
    async reserve(estimateUsd: number, now = Date.now(), key?: string): Promise<Reservation> {
      if (!store.reserve || estimateUsd <= 0) {
        const verdict = await canSpend(estimateUsd, now, key)
        if (!verdict.ok) return verdict
        return { ok: true, settle: (usd) => record(usd, now, key) }
      }
      if (!(await store.reserve(GLOBAL, estimateUsd, windowUsd, windowSeconds, now)))
        return refuse("global", GLOBAL, now)
      const release = () => store.record(GLOBAL, -estimateUsd, windowSeconds, now)
      const keyed = key !== undefined && options.perKeyUsd !== undefined
      if (keyed) {
        let got = false
        try {
          got = await store.reserve(
            perKey(key),
            estimateUsd,
            options.perKeyUsd as number,
            windowSeconds,
            now,
          )
        } finally {
          if (!got) await release()
        }
        if (!got) return refuse("key", perKey(key), now)
      }
      let held = estimateUsd
      return {
        ok: true,
        async settle(usd) {
          const hold = held
          held = 0
          if (usd !== hold) await store.record(GLOBAL, usd - hold, windowSeconds, now)
          if (key === undefined) return
          const keyDelta = usd - (keyed ? hold : 0)
          if (keyDelta !== 0) await store.record(perKey(key), keyDelta, windowSeconds, now)
        },
      }
    },
  }
}

export type BudgetLedger = ReturnType<typeof createBudgetLedger>
