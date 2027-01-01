import type { z } from "zod"
import { type BudgetLedger, costOf, type Reservation } from "./budget.js"
import { cacheKey, fingerprintSchema } from "./cache.js"
import {
  AiError,
  ALL_PROVIDERS_FAILED,
  BUDGET_EXCEEDED,
  BUDGET_STORE_FAILED,
  isTransient,
  NO_PROVIDERS,
  SCHEMA_INVALID,
  UNPRICED_PROVIDER,
} from "./errors.js"
import type { BudgetOptions, Cache, ExtractResult, Provider } from "./types.js"
import { type OnUsage, reportUsage } from "./usage.js"

export type ExtractLedger = Pick<BudgetLedger, "canSpend" | "record" | "spentUsd"> &
  Partial<Pick<BudgetLedger, "reserve">>

export type ExtractConfig = {
  /**
   * Tried in order. Failover to the next entry is a config change, not a code
   * change — which is the point of the array.
   */
  providers: Provider[]
  cache?: Cache
  cacheTtlSeconds?: number
  /**
   * `createBudgetLedger(...)`, or any ledger with `canSpend`/`record`/`spentUsd`
   * (kit-db's `createAiSpend().ledger`). Without `reserve` it checks with
   * `canSpend` before the call and records after, so parallel calls are best-effort.
   */
  ledger?: ExtractLedger
  /**
   * With a ledger, every provider must have `pricing`: an unpriced one costs $0
   * to the ledger, so the cap never fills. Set true only when a provider really
   * is free at the point of use.
   */
  allowUnpriced?: boolean
  /** Per-attempt timeout. Default 20s. */
  timeoutMs?: number
  /** Retries of the SAME provider before failing over. Default 1. */
  maxRetriesPerProvider?: number
  onEvent?: (event: string, data: Record<string, unknown>) => void
  /**
   * Token usage and cost of every provider call that returned, including one
   * then refused by the per-call cap. A cache hit is reported too, with
   * `costUsd: 0`, `cacheHit: true` and `savedUsd`, the original call's cost.
   * Fallbacks spend nothing and are not reported. Wrap an analytics sink with
   * `analyticsUsage(sink)`.
   */
  onUsage?: OnUsage
  now?: () => number
}

export type ExtractArgs<S extends z.ZodType> = {
  /**
   * Any Zod schema. The result type is INFERRED from it — do not pass an
   * explicit type argument.
   *
   * This was `z.ZodType<T>` with `T` on the function, which under zod 4 does
   * not infer from a concrete schema: `T` collapsed to `unknown`, so `value`
   * was `unknown` and every field access was a type error. Internal tests did
   * not catch it because they annotate the expected type first; only a
   * consumer using the inferred value sees it.
   */
  schema: S
  input: string
  instructions: string
  budget?: BudgetOptions
  /**
   * "throw" (default), or a value returned when every provider fails.
   * A default value does NOT bypass a budget refusal — running out of money is
   * a configuration problem the caller must see, not a soft failure.
   */
  fallback?: "throw" | { value: z.infer<S> }
  cache?: boolean
}

/**
 * A store failure must not look like a provider failure: that would fail over
 * and pay another provider, or return the fallback without recording the spend.
 */
async function budgetStore<T>(op: () => Promise<T>, onFail?: () => void): Promise<T> {
  try {
    return await op()
  } catch (err) {
    onFail?.()
    throw new AiError("AI budget store unavailable", BUDGET_STORE_FAILED, 503, err)
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Deep equality of plain data, ignoring key order. Any other object only equals itself. */
function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  const plain = (v: unknown): v is Record<string, unknown> =>
    Array.isArray(v) ||
    (!!v && [Object.prototype, null].includes(Object.getPrototypeOf(v) as object | null))
  if (!plain(a) || !plain(b) || Array.isArray(a) !== Array.isArray(b)) return false
  const keys = Object.keys(a)
  return (
    keys.length === Object.keys(b).length &&
    keys.every((k) => Object.hasOwn(b, k) && same(a[k], b[k]))
  )
}

/**
 * A saved answer read by this caller's schema, or undefined when it no longer
 * fits. The cache key cannot see every rule (list items, number limits). Reads
 * `raw` first: a transform's output does not pass its own input rules. Without
 * `raw`, `value` may already be transformed, so it is served only when the
 * schema leaves it unchanged: it must never be transformed twice.
 */
function reread<S extends z.ZodType>(schema: S, saved: { value: unknown; raw?: unknown }) {
  try {
    const hasRaw = saved.raw !== undefined
    const parsed = schema.safeParse(hasRaw ? saved.raw : saved.value)
    if (!parsed.success) return undefined
    if (hasRaw) return { value: parsed.data as z.infer<S> }
    return same(parsed.data, saved.value) ? { value: saved.value as z.infer<S> } : undefined
  } catch {
    // a transform that throws on an older shape is a miss too
    return undefined
  }
}

export function createExtractor(config: ExtractConfig) {
  const timeoutMs = config.timeoutMs ?? 20_000
  const maxRetries = config.maxRetriesPerProvider ?? 1
  const ttl = config.cacheTtlSeconds ?? 3600
  const now = config.now ?? (() => Date.now())
  // Part of the cache key: a different model is a different answer.
  const chain = config.providers.map((p) => `${p.name}/${p.model}`).join(",")
  if (config.ledger && !config.allowUnpriced) {
    const unpriced = config.providers.filter((p) => !p.pricing).map((p) => p.name)
    if (unpriced.length) {
      throw new AiError(
        `Budget ledger set but provider(s) ${unpriced.join(", ")} have no pricing, so their spend counts as $0. Add pricing (perCallUsd for flat-rate) or pass allowUnpriced: true.`,
        UNPRICED_PROVIDER,
        500,
      )
    }
  }

  /**
   * A cache is an optimisation: a store that is down reads as a miss, and a
   * failed write must not throw away an answer that was already paid for (it
   * would fail over and pay again).
   */
  async function cacheOp<R>(op: "get" | "set", fn: () => R | Promise<R>): Promise<R | undefined> {
    try {
      return await fn()
    } catch (err) {
      config.onEvent?.("ai.cache_error", { op, error: String((err as Error)?.message ?? err) })
      return undefined
    }
  }

  // Calls in flight, by cache key. Identical calls that overlap share one run:
  // a cache only helps once the first call has finished and written.
  const inflight = new Map<string, Promise<ExtractResult<unknown>>>()
  // The provider's answer behind each result, for a waiter to check by its own schema.
  const raws = new WeakMap<ExtractResult<unknown>, unknown>()

  /**
   * One run per cache key at a time; an overlapping identical call waits for it
   * and reads the result like a cache hit (no provider call, no spend). Each
   * caller applies its own `fallback`, so one caller's fallback never leaks to another.
   */
  async function extract<S extends z.ZodType>(
    args: ExtractArgs<S>,
  ): Promise<ExtractResult<z.infer<S>>> {
    const started = now()
    try {
      if (args.cache === false || !config.cache || !config.providers.length) return await solo(args)
      const key = await cacheKey(
        fingerprintSchema(args.schema),
        args.instructions,
        args.input,
        chain,
      )
      // No await between this get and the set below, so two callers cannot both lead.
      const flying = inflight.get(key)
      if (flying) {
        let shared: ExtractResult<unknown>
        try {
          shared = await flying
        } catch (err) {
          // Budget errors belong to the leader's key and cap alone; this caller
          // is judged on its own, with no shared claim.
          if (
            err instanceof AiError &&
            (err.code === BUDGET_EXCEEDED || err.code === BUDGET_STORE_FAILED)
          ) {
            return await solo(args, key)
          }
          throw err
        }
        const own = reread(args.schema, { value: shared.value, raw: raws.get(shared) })
        if (!own) return await solo(args, key)
        const { meta } = shared
        config.onEvent?.("ai.cache_hit", { key, shared: true })
        reportUsage(config.onUsage, {
          operation: "extract",
          provider: meta.provider,
          model: meta.model,
          costUsd: 0,
          cacheHit: true,
          savedUsd: meta.costUsd,
          key: args.budget?.key,
          durationMs: now() - started,
        })
        return { value: own.value, meta: { ...meta, cacheHit: true, durationMs: now() - started } }
      }
      const lead = solo(args, key)
      inflight.set(key, lead)
      try {
        return await lead
      } finally {
        inflight.delete(key)
      }
    } catch (err) {
      if (args.fallback && args.fallback !== "throw" && isAllFailed(err)) {
        const attempts = (err as { attempts?: number }).attempts ?? 0
        config.onEvent?.("ai.fallback_used", { attempts })
        return {
          value: args.fallback.value,
          meta: {
            provider: "fallback",
            model: "none",
            costUsd: 0,
            cacheHit: false,
            attempts,
            durationMs: now() - started,
          },
        }
      }
      throw err
    }
  }

  const isAllFailed = (err: unknown) => err instanceof AiError && err.code === ALL_PROVIDERS_FAILED

  /** Holds the window budget for one call; whatever is still held when it ends is released. */
  async function solo<S extends z.ZodType>(
    args: ExtractArgs<S>,
    key?: string,
  ): Promise<ExtractResult<z.infer<S>>> {
    const held: { settle?: (usd: number) => Promise<void> } = {}
    try {
      return await run(args, held, key)
    } finally {
      // A failed release leaves the hold in place, which fails closed.
      await held.settle?.(0).catch(() => {})
    }
  }

  async function run<S extends z.ZodType>(
    args: ExtractArgs<S>,
    held: { settle?: (usd: number) => Promise<void> },
    sharedKey?: string,
  ): Promise<ExtractResult<z.infer<S>>> {
    type T = z.infer<S>
    const started = now()
    if (!config.providers.length) {
      throw new AiError("No providers configured", NO_PROVIDERS, 500)
    }

    const useCache = args.cache !== false && !!config.cache
    let key: string | undefined
    if (useCache) {
      key =
        sharedKey ??
        (await cacheKey(fingerprintSchema(args.schema), args.instructions, args.input, chain))
      const hit = await cacheOp("get", () => config.cache?.get(key as string))
      const fit = hit && reread(args.schema, hit)
      if (hit && fit) {
        config.onEvent?.("ai.cache_hit", { key })
        reportUsage(config.onUsage, {
          operation: "extract",
          provider: hit.meta.provider,
          model: hit.meta.model,
          costUsd: 0,
          cacheHit: true,
          savedUsd: hit.meta.costUsd,
          key: args.budget?.key,
          durationMs: now() - started,
        })
        const result = {
          value: fit.value as T,
          meta: { ...hit.meta, cacheHit: true, durationMs: now() - started },
        }
        raws.set(result, hit.raw)
        return result
      }
    }

    // Window budget is held BEFORE spending, whenever a ledger is set, so
    // parallel calls cannot all pass the check. Fails closed, including when
    // the store cannot be reached.
    const budgetKey = args.budget?.key
    if (config.ledger) {
      const ledger = config.ledger
      const store = <T>(op: () => Promise<T>) =>
        budgetStore(op, () =>
          config.onEvent?.("ai.budget_refused", { limit: "store", retryAfterSeconds: 0 }),
        )
      const estimate = args.budget?.maxCostUsd ?? 0
      const room = await store(async (): Promise<Reservation> => {
        if (ledger.reserve) return ledger.reserve(estimate, now(), budgetKey)
        // Older @dobbykit/db ledgers returned a plain boolean from canSpend; handle both shapes.
        const verdict = (await ledger.canSpend(estimate, now(), budgetKey)) as
          | { ok: true }
          | { ok: false; limit: "global" | "key"; retryAfterSeconds: number }
          | boolean
        if (typeof verdict === "boolean") {
          return verdict
            ? {
                ok: true,
                settle: async (usd) => {
                  if (usd > 0) await ledger.record(usd, now(), budgetKey)
                },
              }
            : { ok: false, limit: budgetKey ? "key" : "global", retryAfterSeconds: 60 }
        }
        return verdict.ok
          ? {
              ok: true,
              settle: async (usd) => {
                if (usd > 0) await ledger.record(usd, now(), budgetKey)
              },
            }
          : verdict
      })
      if (room.ok) held.settle = room.settle
      else {
        const isKey = room.limit === "key"
        config.onEvent?.("ai.budget_refused", {
          limit: room.limit,
          retryAfterSeconds: room.retryAfterSeconds,
        })
        const spent = await store(() => ledger.spentUsd(now(), isKey ? budgetKey : undefined))
        throw new AiError(
          `AI budget window exhausted: the ${isKey ? "per-key" : "global"} limit fired (${spent.toFixed(4)} USD spent)`,
          BUDGET_EXCEEDED,
          429,
          undefined,
          room.retryAfterSeconds,
        )
      }
    }

    let attempts = 0
    let lastError: unknown

    for (const provider of config.providers) {
      for (let retry = 0; retry <= maxRetries; retry++) {
        attempts++
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), timeoutMs)
        try {
          const { value, usage } = await provider.generate<T>({
            schema: args.schema,
            instructions: args.instructions,
            input: args.input,
            signal: controller.signal,
          })

          const costUsd = costOf(usage, provider.pricing)

          // Spend is recorded BEFORE validation: output that fails the schema
          // was still billed, and must count toward the window ledger.
          // Per-call ceiling is enforced AFTER the spend, because the true cost
          // is only known from usage. It is recorded either way — the money is
          // already gone, and hiding it would corrupt the window ledger.
          reportUsage(config.onUsage, {
            operation: "extract",
            provider: provider.name,
            model: provider.model,
            usage,
            costUsd,
            key: budgetKey,
            durationMs: now() - started,
          })
          // The first settle swaps the hold for the real cost; a retry or a
          // fallback provider's bill after it is recorded on top.
          const settle = held.settle
          if (settle) await budgetStore(() => settle(costUsd))
          // Validate even though the provider claims to have done so — a
          // provider returning an unvalidated object is the failure this
          // package exists to prevent.
          const parsed = args.schema.safeParse(value)
          const cap = args.budget?.maxCostUsd
          const overCap = cap !== undefined && costUsd > cap

          const meta = {
            provider: provider.name,
            model: provider.model,
            usage,
            costUsd,
            cacheHit: false,
            attempts,
            durationMs: now() - started,
          }
          // A valid answer is cached even when the cap refuses it below: it was
          // paid for, so the next identical call must not pay again.
          if (parsed.success && useCache && key) {
            const k = key
            await cacheOp("set", () =>
              config.cache?.set(k, { value: parsed.data, raw: value, meta }, ttl),
            )
          }
          // Per-call ceiling is checked first: it is the caller's answer and is
          // never retried or failed over, even if the output is also invalid.
          if (overCap) {
            throw new AiError(
              `Call cost ${costUsd.toFixed(6)} USD exceeded cap ${cap} USD`,
              BUDGET_EXCEEDED,
              429,
            )
          }
          if (!parsed.success) {
            throw new AiError(
              `Model output failed schema validation: ${parsed.error.issues[0]?.message ?? "unknown"}`,
              SCHEMA_INVALID,
              502,
            )
          }
          config.onEvent?.("ai.ok", { provider: provider.name, costUsd, attempts })
          const result = { value: parsed.data as T, meta }
          raws.set(result, value)
          return result
        } catch (err) {
          lastError = err
          // A budget refusal is the caller's answer, not something to retry or
          // fail over — every other provider would be refused identically.
          if (
            err instanceof AiError &&
            (err.code === BUDGET_EXCEEDED || err.code === BUDGET_STORE_FAILED)
          )
            throw err

          const transient = isTransient(err)
          config.onEvent?.("ai.attempt_failed", {
            provider: provider.name,
            retry,
            transient,
            error: String((err as Error)?.message ?? err),
          })
          if (!transient) break // next provider; retrying this one cannot help
          if (retry < maxRetries) await sleep(Math.min(250 * 2 ** retry, 2000))
        } finally {
          clearTimeout(timer)
        }
      }
    }

    // `extract` turns this into the caller's fallback value, if it set one.
    throw Object.assign(
      new AiError(
        `All ${config.providers.length} provider(s) failed after ${attempts} attempt(s)`,
        ALL_PROVIDERS_FAILED,
        502,
        lastError,
      ),
      { attempts },
    )
  }

  return { extract }
}

export type Extractor = ReturnType<typeof createExtractor>
