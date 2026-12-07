/**
 * This oracle owns `@dobbykit/ai`'s caching, SDK adapter helper, error classification, and
 * usage-telemetry swallow-sink invariants: `cacheKey`, `fingerprintSchema`, `memoryCache`,
 * `kvCache`, `modelIdOf`, `toUsage`, `isTransient`, `reportUsage`, `analyticsUsage`, `otelUsage`,
 * `onUsageAll`, and `spendUsage`.
 * Owns: packages/ai/src/cache.ts#cacheKey, packages/ai/src/cache.ts#fingerprintSchema, packages/ai/src/cache.ts#memoryCache, packages/ai/src/cache.ts#kvCache, packages/ai/src/providers/ai-sdk.ts#modelIdOf, packages/ai/src/providers/ai-sdk.ts#toUsage, packages/ai/src/errors.ts#isTransient, packages/ai/src/usage.ts#reportUsage, packages/ai/src/usage.ts#analyticsUsage, packages/ai/src/otel.ts#otelUsage, packages/ai/src/otel.ts#onUsageAll, packages/ai/src/otel.ts#spendUsage
 *
 * ```ts
 * fingerprintSchema(z.array(z.string())) !== fingerprintSchema(z.array(z.number()))
 * fingerprintSchema(z.object({ a: z.string(), b: z.number() })) === fingerprintSchema(z.object({ b: z.number(), a: z.string() }))
 * await kvCache(kv).get("corrupt") // -> undefined (never throws)
 * isTransient(new AiError("bad", SCHEMA_INVALID, 502)) // -> false
 * analyticsUsage(throwingSink)(report) // -> swallowed (sync throw or async rejection)
 * ```
 *
 * Laws.
 * `cacheKey determinism and fingerprintSchema sensitivity`: `cacheKey` is deterministic 64-hex
 * SHA-256 and changes when schema, instructions, input, or model changes; `fingerprintSchema` is
 * invariant to object key order and enum value order while distinguishing changed array elements,
 * union branches, and enum sets.
 * `memoryCache and kvCache TTL expiry, eviction, and corruption safety`: `memoryCache` evicts
 * oldest entries past `maxEntries` and expires entries past TTL; `kvCache` clamps Workers KV
 * `expirationTtl` to >=60s while still enforcing sub-60s expiry on read and returning `undefined`
 * on corrupted JSON.
 * `ai-sdk helpers and isTransient classification`: `modelIdOf` extracts string/object IDs with
 * `"unknown"` fallback; `toUsage` defaults missing counts to 0; `isTransient` treats
 * `SCHEMA_INVALID` and unknown errors as permanent and 408/429/5xx/AbortError/TimeoutError/3036
 * as transient.
 * `usage telemetry and swallow-sink invariants`: `reportUsage`, `analyticsUsage`, `spendUsage`,
 * `otelUsage`, and `onUsageAll` never let synchronous throws or async rejections escape, isolate
 * failing hooks, and redact `dobbykit.key` from OTel spans unless `includeKey: true`.
 *
 * Authority: `packages/ai/src/cache.ts`, `packages/ai/src/providers/ai-sdk.ts`,
 * `packages/ai/src/errors.ts`, `packages/ai/src/usage.ts`, and `packages/ai/src/otel.ts` JSDoc.
 *
 * Limits: uses deterministic in-memory stores, fake OTel API, and temporary `Date.now` override
 * restored in `finally`.
 */

import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { z } from "zod"
import { cacheKey, fingerprintSchema, kvCache, memoryCache } from "../packages/ai/src/cache.ts"
import { AiError, isTransient, SCHEMA_INVALID } from "../packages/ai/src/errors.ts"
import { type OtelApiLike, onUsageAll, otelUsage, spendUsage } from "../packages/ai/src/otel.ts"
import { modelIdOf, toUsage } from "../packages/ai/src/providers/ai-sdk.ts"
import type { CacheEntry, KvNamespaceLike } from "../packages/ai/src/types.ts"
import { analyticsUsage, reportUsage, type UsageReport } from "../packages/ai/src/usage.ts"

// ---- law 1: cacheKey determinism and fingerprintSchema sensitivity ----------------------------------

type SchemaCaseKind =
  | "object-key-order"
  | "enum-order"
  | "array-element-diff"
  | "union-branch-diff"
  | "model-diff"

type SchemaHistory = {
  kind: SchemaCaseKind
  instructions: "extract invoice" | "classify ticket"
  input: "hello" | "world"
}

type SchemaObs = {
  is64Hex: boolean
  deterministic: boolean
  pairMatchesExpected: boolean
}

oracleProperty({
  id: "ai-cache-sdk/cacheKey determinism and fingerprintSchema sensitivity",
  owns: ["packages/ai/src/cache.ts#cacheKey", "packages/ai/src/cache.ts#fingerprintSchema"],
  law: {
    statement:
      "cacheKey produces deterministic 64-char hex SHA-256 digests that vary with schema, instructions, input, and model; fingerprintSchema ignores object key order and enum value order while distinguishing changed array element types and union branches.",
    authority: "packages/ai/src/cache.ts#cacheKey and #fingerprintSchema JSDoc.",
    limits: "Tests Zod 4 schemas (object, enum, array, union).",
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom<SchemaCaseKind>(
        "object-key-order",
        "enum-order",
        "array-element-diff",
        "union-branch-diff",
        "model-diff",
      ),
      instructions: fc.constantFrom("extract invoice" as const, "classify ticket" as const),
      input: fc.constantFrom("hello" as const, "world" as const),
    }),
    states: [
      "object-key-order-invariant",
      "enum-order-invariant",
      "array-element-distinct",
      "union-distinct",
      "model-distinct",
    ],
    measured: [],
    runs: 150,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "object key order produces identical fingerprint and cacheKey",
        enters: ["object-key-order-invariant"],
        build: (): SchemaHistory => ({
          kind: "object-key-order",
          instructions: "extract invoice",
          input: "hello",
        }),
      },
      {
        name: "enum value order produces identical fingerprint and cacheKey",
        enters: ["enum-order-invariant"],
        build: (): SchemaHistory => ({
          kind: "enum-order",
          instructions: "classify ticket",
          input: "hello",
        }),
      },
      {
        name: "array element schema change changes fingerprint and cacheKey",
        enters: ["array-element-distinct"],
        build: (): SchemaHistory => ({
          kind: "array-element-diff",
          instructions: "extract invoice",
          input: "world",
        }),
      },
      {
        name: "union branch change changes fingerprint and cacheKey",
        enters: ["union-distinct"],
        build: (): SchemaHistory => ({
          kind: "union-branch-diff",
          instructions: "classify ticket",
          input: "world",
        }),
      },
      {
        name: "different model produces different cacheKey",
        enters: ["model-distinct"],
        build: (): SchemaHistory => ({
          kind: "model-diff",
          instructions: "extract invoice",
          input: "hello",
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: (): SchemaObs => ({
    is64Hex: true,
    deterministic: true,
    pairMatchesExpected: true,
  }),
  reached: (h) => {
    switch (h.kind) {
      case "object-key-order":
        return ["object-key-order-invariant"]
      case "enum-order":
        return ["enum-order-invariant"]
      case "array-element-diff":
        return ["array-element-distinct"]
      case "union-branch-diff":
        return ["union-distinct"]
      case "model-diff":
        return ["model-distinct"]
    }
  },
  driver: async (h, observe) => {
    let s1: unknown
    let s2: unknown
    let expectEqual: boolean
    let m1 = "openai/gpt-4o-mini"
    let m2 = "openai/gpt-4o-mini"

    switch (h.kind) {
      case "object-key-order":
        s1 = z.object({ a: z.string(), b: z.number() })
        s2 = z.object({ b: z.number(), a: z.string() })
        expectEqual = true
        break
      case "enum-order":
        s1 = z.enum(["low", "medium", "high"])
        s2 = z.enum(["high", "low", "medium"])
        expectEqual = true
        break
      case "array-element-diff":
        s1 = z.object({ items: z.array(z.string()) })
        s2 = z.object({ items: z.array(z.number()) })
        expectEqual = false
        break
      case "union-branch-diff":
        s1 = z.union([z.string(), z.number()])
        s2 = z.union([z.string(), z.boolean()])
        expectEqual = false
        break
      case "model-diff":
        s1 = z.object({ ok: z.boolean() })
        s2 = z.object({ ok: z.boolean() })
        m1 = "openai/gpt-4o-mini"
        m2 = "anthropic/claude-sonnet"
        expectEqual = false
        break
    }

    const fp1 = fingerprintSchema(s1)
    const fp2 = fingerprintSchema(s2)
    const k1a = await cacheKey(fp1, h.instructions, h.input, m1)
    const k1b = await cacheKey(fp1, h.instructions, h.input, m1)
    const k2 = await cacheKey(fp2, h.instructions, h.input, m2)

    observe("cache-key", {
      is64Hex: /^[0-9a-f]{64}$/.test(k1a),
      deterministic: k1a === k1b,
      pairMatchesExpected: expectEqual ? k1a === k2 : k1a !== k2,
    })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "cache-key")?.value as SchemaObs | undefined
    if (!actual) return violation("cache-key", "missing observation", "cacheKey/fingerprintSchema")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation(
        "cache-key",
        "cacheKey/fingerprintSchema diverged from model",
        "cacheKey/fingerprintSchema",
        { actual, expected },
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "collides z.array(z.string()) with z.array(z.number())",
      law: "cacheKey/fingerprintSchema",
      history: { constructed: "array element schema change changes fingerprint and cacheKey" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "cache-key"
            ? { ...o, value: { ...(o.value as SchemaObs), pairMatchesExpected: false } }
            : o,
        ),
    },
  ],
})

// ---- law 2: memoryCache and kvCache TTL expiry, eviction, and corruption safety ---------------------

type CacheCaseKind =
  | "memory-hit"
  | "memory-expired"
  | "memory-evicted"
  | "kv-hit"
  | "kv-expired-under-60s"
  | "kv-corrupt-miss"

type CacheHistory = {
  kind: CacheCaseKind
  ttlSeconds: number
}

type CacheObs = {
  hitValue: unknown
  kvPutTtlClamped: boolean
}

const SAMPLE_ENTRY: CacheEntry = {
  value: { ok: true },
  provider: "fake",
  model: "m1",
  costUsd: 0.01,
}

oracleProperty({
  id: "ai-cache-sdk/memoryCache and kvCache TTL expiry, eviction, and corruption safety",
  owns: ["packages/ai/src/cache.ts#memoryCache", "packages/ai/src/cache.ts#kvCache"],
  law: {
    statement:
      "memoryCache returns unexpired entries, expires entries after TTL, and evicts the oldest key when full; kvCache clamps Workers KV expirationTtl to at least 60s, enforces exact sub-60s expiry on read, and treats corrupt JSON as a cache miss.",
    authority: "packages/ai/src/cache.ts#memoryCache and #kvCache JSDoc.",
    limits: "Uses deterministic Date.now override restored in finally.",
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom<CacheCaseKind>(
        "memory-hit",
        "memory-expired",
        "memory-evicted",
        "kv-hit",
        "kv-expired-under-60s",
        "kv-corrupt-miss",
      ),
      ttlSeconds: fc.integer({ min: 5, max: 30 }),
    }),
    states: [
      "memory-hit",
      "memory-expired",
      "memory-evicted",
      "kv-hit",
      "kv-expired-under-60s",
      "kv-corrupt-miss",
    ],
    measured: [],
    runs: 120,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "memoryCache returns entry before TTL",
        enters: ["memory-hit"],
        build: (): CacheHistory => ({ kind: "memory-hit", ttlSeconds: 10 }),
      },
      {
        name: "memoryCache expires entry after TTL",
        enters: ["memory-expired"],
        build: (): CacheHistory => ({ kind: "memory-expired", ttlSeconds: 10 }),
      },
      {
        name: "memoryCache evicts oldest key when maxEntries reached",
        enters: ["memory-evicted"],
        build: (): CacheHistory => ({ kind: "memory-evicted", ttlSeconds: 10 }),
      },
      {
        name: "kvCache returns entry before TTL and clamps put TTL to >= 60",
        enters: ["kv-hit"],
        build: (): CacheHistory => ({ kind: "kv-hit", ttlSeconds: 15 }),
      },
      {
        name: "kvCache enforces sub-60s expiry on read",
        enters: ["kv-expired-under-60s"],
        build: (): CacheHistory => ({ kind: "kv-expired-under-60s", ttlSeconds: 15 }),
      },
      {
        name: "kvCache treats corrupt JSON as miss without throwing",
        enters: ["kv-corrupt-miss"],
        build: (): CacheHistory => ({ kind: "kv-corrupt-miss", ttlSeconds: 15 }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h): CacheObs => {
    if (h.kind === "memory-hit" || h.kind === "kv-hit") {
      return { hitValue: { ok: true }, kvPutTtlClamped: true }
    }
    return { hitValue: null, kvPutTtlClamped: true }
  },
  reached: (h) => [h.kind],
  driver: async (h, observe) => {
    const realNow = Date.now
    let now = 1_700_000_000_000
    Date.now = () => now
    try {
      if (h.kind === "memory-hit" || h.kind === "memory-expired" || h.kind === "memory-evicted") {
        const cache = memoryCache(2)
        await cache.set("k1", SAMPLE_ENTRY, h.ttlSeconds)
        if (h.kind === "memory-evicted") {
          await cache.set("k2", SAMPLE_ENTRY, h.ttlSeconds)
          await cache.set("k3", SAMPLE_ENTRY, h.ttlSeconds)
          const got = await cache.get("k1")
          observe("cache", { hitValue: got?.value ?? null, kvPutTtlClamped: true })
          return
        }
        if (h.kind === "memory-expired") {
          now += h.ttlSeconds * 1000 + 1
        }
        const got = await cache.get("k1")
        observe("cache", { hitValue: got?.value ?? null, kvPutTtlClamped: true })
        return
      }

      const backing = new Map<string, string>()
      let lastExpirationTtl = 60
      const ns: KvNamespaceLike = {
        async get(k) {
          return backing.get(k) ?? null
        },
        async put(k, v, opts) {
          lastExpirationTtl = opts?.expirationTtl ?? 0
          backing.set(k, v)
        },
      }
      const cache = kvCache(ns, "test-prefix")
      if (h.kind === "kv-corrupt-miss") {
        backing.set("test-prefix:k1", "{not valid json")
        const got = await cache.get("k1")
        observe("cache", { hitValue: got?.value ?? null, kvPutTtlClamped: true })
        return
      }
      await cache.set("k1", SAMPLE_ENTRY, h.ttlSeconds)
      if (h.kind === "kv-expired-under-60s") {
        now += h.ttlSeconds * 1000 + 1
      }
      const got = await cache.get("k1")
      observe("cache", {
        hitValue: got?.value ?? null,
        kvPutTtlClamped: lastExpirationTtl >= 60,
      })
    } finally {
      Date.now = realNow
    }
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "cache")?.value as CacheObs | undefined
    if (!actual) return violation("cache", "missing observation", "cache TTL and eviction")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation("cache", "cache diverged from model", "cache TTL and eviction", {
        actual,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "returns expired entry from kvCache when TTL < 60s",
      law: "cache TTL and eviction",
      history: { constructed: "kvCache enforces sub-60s expiry on read" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "cache"
            ? { ...o, value: { hitValue: { ok: true }, kvPutTtlClamped: true } }
            : o,
        ),
    },
  ],
})

// ---- law 3: ai-sdk helpers and isTransient classification -------------------------------------------

type SdkErrKind =
  | "model-string"
  | "model-object"
  | "model-unknown"
  | "transient-429"
  | "transient-503"
  | "transient-abort"
  | "transient-3036"
  | "permanent-401"
  | "permanent-schema-invalid"
  | "permanent-unknown"

type SdkErrHistory = {
  kind: SdkErrKind
  inputTokens: number | null
  outputTokens: number | null
}

type SdkErrObs = {
  modelId: string
  usage: { inputTokens: number; outputTokens: number } | null
  transient: boolean
}

oracleProperty({
  id: "ai-cache-sdk/ai-sdk helpers and isTransient classification",
  owns: [
    "packages/ai/src/providers/ai-sdk.ts#modelIdOf",
    "packages/ai/src/providers/ai-sdk.ts#toUsage",
    "packages/ai/src/errors.ts#isTransient",
  ],
  law: {
    statement:
      "modelIdOf extracts string or model.modelId with 'unknown' fallback; toUsage replaces undefined counts with 0 and returns undefined for undefined input; isTransient returns false for SCHEMA_INVALID (even with 5xx status), 401, and unknown errors, and true for 408/429/5xx, AbortError, and Workers AI 3036.",
    authority: "packages/ai/src/providers/ai-sdk.ts and packages/ai/src/errors.ts JSDoc.",
    limits: "Evaluates pure helper functions directly.",
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom<SdkErrKind>(
        "model-string",
        "model-object",
        "model-unknown",
        "transient-429",
        "transient-503",
        "transient-abort",
        "transient-3036",
        "permanent-401",
        "permanent-schema-invalid",
        "permanent-unknown",
      ),
      inputTokens: fc.constantFrom(null, 0, 120),
      outputTokens: fc.constantFrom(null, 0, 45),
    }),
    states: [
      "model-string",
      "model-object",
      "model-unknown",
      "transient-status",
      "transient-message",
      "permanent-schema-invalid",
      "permanent-unknown",
    ],
    measured: [],
    runs: 150,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "modelIdOf returns string directly",
        enters: ["model-string"],
        build: (): SdkErrHistory => ({
          kind: "model-string",
          inputTokens: 120,
          outputTokens: null,
        }),
      },
      {
        name: "modelIdOf reads object modelId",
        enters: ["model-object"],
        build: (): SdkErrHistory => ({
          kind: "model-object",
          inputTokens: null,
          outputTokens: 45,
        }),
      },
      {
        name: "modelIdOf falls back to unknown",
        enters: ["model-unknown"],
        build: (): SdkErrHistory => ({
          kind: "model-unknown",
          inputTokens: null,
          outputTokens: null,
        }),
      },
      {
        name: "429 is transient",
        enters: ["transient-status"],
        build: (): SdkErrHistory => ({
          kind: "transient-429",
          inputTokens: 120,
          outputTokens: 45,
        }),
      },
      {
        name: "Workers AI 3036 message is transient",
        enters: ["transient-message"],
        build: (): SdkErrHistory => ({
          kind: "transient-3036",
          inputTokens: 0,
          outputTokens: 0,
        }),
      },
      {
        name: "SCHEMA_INVALID is never transient even with 502 status",
        enters: ["permanent-schema-invalid"],
        build: (): SdkErrHistory => ({
          kind: "permanent-schema-invalid",
          inputTokens: 120,
          outputTokens: 45,
        }),
      },
      {
        name: "unknown error shape is permanent",
        enters: ["permanent-unknown"],
        build: (): SdkErrHistory => ({
          kind: "permanent-unknown",
          inputTokens: null,
          outputTokens: null,
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h): SdkErrObs => {
    const modelId =
      h.kind === "model-string"
        ? "gpt-4o-mini"
        : h.kind === "model-object"
          ? "claude-sonnet"
          : "unknown"
    const usage =
      h.inputTokens === null && h.outputTokens === null
        ? null
        : { inputTokens: h.inputTokens ?? 0, outputTokens: h.outputTokens ?? 0 }
    const transient =
      h.kind === "transient-429" ||
      h.kind === "transient-503" ||
      h.kind === "transient-abort" ||
      h.kind === "transient-3036"
    return { modelId, usage, transient }
  },
  reached: (h) => {
    switch (h.kind) {
      case "model-string":
        return ["model-string"]
      case "model-object":
        return ["model-object"]
      case "model-unknown":
        return ["model-unknown"]
      case "transient-429":
      case "transient-503":
        return ["transient-status"]
      case "transient-abort":
      case "transient-3036":
        return ["transient-message"]
      case "permanent-schema-invalid":
        return ["permanent-schema-invalid"]
      case "permanent-401":
      case "permanent-unknown":
        return ["permanent-unknown"]
    }
  },
  driver: async (h, observe) => {
    const modelArg =
      h.kind === "model-string"
        ? "gpt-4o-mini"
        : h.kind === "model-object"
          ? { modelId: "claude-sonnet" }
          : {}
    const usageArg =
      h.inputTokens === null && h.outputTokens === null
        ? undefined
        : {
            ...(h.inputTokens !== null ? { inputTokens: h.inputTokens } : {}),
            ...(h.outputTokens !== null ? { outputTokens: h.outputTokens } : {}),
          }

    let err: unknown
    switch (h.kind) {
      case "transient-429":
        err = { status: 429 }
        break
      case "transient-503":
        err = { statusCode: 503 }
        break
      case "transient-abort":
        err = Object.assign(new Error("aborted"), { name: "AbortError" })
        break
      case "transient-3036":
        err = new Error("Workers AI error 3036 quota exhausted")
        break
      case "permanent-401":
        err = { status: 401 }
        break
      case "permanent-schema-invalid":
        err = new AiError("bad output", SCHEMA_INVALID, 502)
        break
      default:
        err = new Error("weird unclassified bug")
        break
    }

    observe("sdk", {
      modelId: modelIdOf(modelArg),
      usage: toUsage(usageArg) ?? null,
      transient: isTransient(err),
    })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "sdk")?.value as SdkErrObs | undefined
    if (!actual) return violation("sdk", "missing observation", "ai-sdk/isTransient invariants")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation(
        "sdk",
        "ai-sdk/isTransient diverged from model",
        "ai-sdk/isTransient invariants",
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
      name: "treats SCHEMA_INVALID with 502 status as transient",
      law: "ai-sdk/isTransient invariants",
      history: { constructed: "SCHEMA_INVALID is never transient even with 502 status" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "sdk"
            ? { ...o, value: { ...(o.value as SdkErrObs), transient: true } }
            : o,
        ),
    },
  ],
})

// ---- law 4: usage telemetry and swallow-sink invariants ---------------------------------------------

type TelemetryKind =
  | "sync-throw"
  | "async-reject"
  | "otel-default-no-key"
  | "otel-include-key"
  | "all-hooks-isolated"

type TelemetryHistory = {
  kind: TelemetryKind
  cacheHit: boolean
  costMicroCents: number
}

type TelemetryObs = {
  escapedError: boolean
  secondHookRan: boolean
  otelHasKey: boolean
  otelCostUsd: number | null
  spendUnits: number | null
}

oracleProperty({
  id: "ai-cache-sdk/usage telemetry and swallow-sink invariants",
  owns: [
    "packages/ai/src/usage.ts#reportUsage",
    "packages/ai/src/usage.ts#analyticsUsage",
    "packages/ai/src/otel.ts#otelUsage",
    "packages/ai/src/otel.ts#onUsageAll",
    "packages/ai/src/otel.ts#spendUsage",
  ],
  law: {
    statement:
      "reportUsage, analyticsUsage, spendUsage, otelUsage, and onUsageAll swallow both synchronous throws and async rejections from sinks/recorders, isolate failing hooks in onUsageAll, record micro-USD spend units, and never emit dobbykit.key to OTel spans unless includeKey is true.",
    authority: "packages/ai/src/usage.ts and packages/ai/src/otel.ts JSDoc.",
    limits: "Uses mock sinks, recorders, and fake OtelApiLike.",
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom<TelemetryKind>(
        "sync-throw",
        "async-reject",
        "otel-default-no-key",
        "otel-include-key",
        "all-hooks-isolated",
      ),
      cacheHit: fc.boolean(),
      costMicroCents: fc.integer({ min: 0, max: 500 }),
    }),
    states: [
      "sync-throw-swallowed",
      "async-reject-swallowed",
      "otel-key-hidden",
      "otel-key-included",
      "all-hooks-isolated",
    ],
    measured: [],
    runs: 120,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "sync-throwing analytics and spend sinks are swallowed",
        enters: ["sync-throw-swallowed"],
        build: (): TelemetryHistory => ({
          kind: "sync-throw",
          cacheHit: false,
          costMicroCents: 100,
        }),
      },
      {
        name: "async-rejecting analytics and spend sinks are swallowed",
        enters: ["async-reject-swallowed"],
        build: (): TelemetryHistory => ({
          kind: "async-reject",
          cacheHit: false,
          costMicroCents: 100,
        }),
      },
      {
        name: "otelUsage hides budget key by default",
        enters: ["otel-key-hidden"],
        build: (): TelemetryHistory => ({
          kind: "otel-default-no-key",
          cacheHit: false,
          costMicroCents: 250,
        }),
      },
      {
        name: "otelUsage includes budget key when includeKey is true",
        enters: ["otel-key-included"],
        build: (): TelemetryHistory => ({
          kind: "otel-include-key",
          cacheHit: true,
          costMicroCents: 0,
        }),
      },
      {
        name: "onUsageAll isolates throwing hook so later hooks still run",
        enters: ["all-hooks-isolated"],
        build: (): TelemetryHistory => ({
          kind: "all-hooks-isolated",
          cacheHit: false,
          costMicroCents: 50,
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h): TelemetryObs => {
    const costUsd = h.cacheHit ? 0 : h.costMicroCents / 10_000
    const expectedUnits = costUsd > 0 ? Math.ceil(Math.round(costUsd * 1_000_000 * 1000) / 1000) : 0
    if (h.kind === "otel-default-no-key") {
      return {
        escapedError: false,
        secondHookRan: false,
        otelHasKey: false,
        otelCostUsd: costUsd,
        spendUnits: expectedUnits,
      }
    }
    if (h.kind === "otel-include-key") {
      return {
        escapedError: false,
        secondHookRan: false,
        otelHasKey: true,
        otelCostUsd: costUsd,
        spendUnits: expectedUnits,
      }
    }
    if (h.kind === "all-hooks-isolated") {
      return {
        escapedError: false,
        secondHookRan: true,
        otelHasKey: false,
        otelCostUsd: null,
        spendUnits: null,
      }
    }
    return {
      escapedError: false,
      secondHookRan: false,
      otelHasKey: false,
      otelCostUsd: null,
      spendUnits: null,
    }
  },
  reached: (h) => {
    switch (h.kind) {
      case "sync-throw":
        return ["sync-throw-swallowed"]
      case "async-reject":
        return ["async-reject-swallowed"]
      case "otel-default-no-key":
        return ["otel-key-hidden"]
      case "otel-include-key":
        return ["otel-key-included"]
      case "all-hooks-isolated":
        return ["all-hooks-isolated"]
    }
  },
  driver: async (h, observe) => {
    const costUsd = h.cacheHit ? 0 : h.costMicroCents / 10_000
    const report: UsageReport = {
      operation: "extract",
      provider: "openai",
      model: "gpt-4o-mini",
      usage: { inputTokens: 100, outputTokens: 20 },
      costUsd,
      ...(h.cacheHit ? { cacheHit: true, savedUsd: 0.02 } : {}),
      key: "user_secret_1",
      durationMs: 42,
    }

    let escapedError = false
    let secondHookRan = false
    const otelAttrs: Record<string, string | number | boolean> = {}
    let spendUnits: number | null = null

    if (h.kind === "sync-throw") {
      try {
        analyticsUsage({
          write() {
            throw new Error("sync sink boom")
          },
        })(report)
        spendUsage({
          spend: {
            record() {
              throw new Error("sync spend boom")
            },
          },
          subject: () => ({ userId: "u1" }),
        })(report)
        reportUsage(() => {
          throw new Error("reportUsage boom")
        }, report)
      } catch {
        escapedError = true
      }
    } else if (h.kind === "async-reject") {
      try {
        analyticsUsage({
          write() {
            return Promise.reject(new Error("async sink boom"))
          },
        })(report)
        spendUsage({
          spend: {
            record() {
              return Promise.reject(new Error("async spend boom"))
            },
          },
          subject: () => ({ userId: "u1" }),
        })(report)
        await Promise.resolve()
      } catch {
        escapedError = true
      }
    } else if (h.kind === "otel-default-no-key" || h.kind === "otel-include-key") {
      const fakeOtel: OtelApiLike = {
        trace: {
          getActiveSpan: () => ({
            setAttribute(k, v) {
              otelAttrs[k] = v
            },
          }),
        },
      }
      const otelHook = otelUsage(
        { includeKey: h.kind === "otel-include-key" },
        async () => fakeOtel,
      )
      const spendHook = spendUsage({
        spend: {
          record(_subj, units) {
            spendUnits = units
          },
        },
        subject: (r) => ({ userId: r.key }),
      })
      otelHook(report)
      spendHook(report)
      await Promise.resolve()
      await Promise.resolve()
    } else {
      const combined = onUsageAll(
        () => {
          throw new Error("first hook failed")
        },
        () => {
          secondHookRan = true
        },
      )
      try {
        combined(report)
      } catch {
        escapedError = true
      }
    }

    observe("telemetry", {
      escapedError,
      secondHookRan,
      otelHasKey: "dobbykit.key" in otelAttrs,
      otelCostUsd:
        typeof otelAttrs["dobbykit.cost_usd"] === "number"
          ? (otelAttrs["dobbykit.cost_usd"] as number)
          : null,
      spendUnits,
    })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "telemetry")?.value as TelemetryObs | undefined
    if (!actual) return violation("telemetry", "missing observation", "telemetry swallow-sink")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation(
        "telemetry",
        "telemetry hook diverged from model",
        "telemetry swallow-sink",
        { actual, expected },
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "leaks budget key onto OTel span by default",
      law: "telemetry swallow-sink",
      history: { constructed: "otelUsage hides budget key by default" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "telemetry"
            ? { ...o, value: { ...(o.value as TelemetryObs), otelHasKey: true } }
            : o,
        ),
    },
  ],
})
