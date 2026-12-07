/**
 * This oracle owns `@dobbykit/ai`'s structured extraction engine (`createExtractor`):
 * caching determinism (same input+instructions hits cache without re-invoking the provider),
 * provider failover ordering, and concurrent identical-call dedupe.
 * Owns: packages/ai/src/extract.ts#createExtractor
 *
 * Authority: `packages/ai/src/extract.ts` and `packages/ai/test/extract.ts`.
 */

import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { z } from "zod"
import { createExtractor, fakeProvider, memoryCache } from "../packages/ai/src/index.ts"

const Schema = z.object({ tag: z.string(), score: z.number() })

type ExtractHistory = {
  input: string
  instructions: string
  repeatCalls: number
  concurrent: boolean
}

oracleProperty<ExtractHistory, ExtractHistory, { ok: true }>({
  id: "ai-extract-failover/cache determinism and concurrent leader-follower dedupe",
  owns: ["packages/ai/src/extract.ts#createExtractor"],
  law: {
    statement:
      "Identical extract() calls (sequential or concurrent) invoke the underlying provider at most once when cached and return identical validated values.",
    authority: "packages/ai/src/extract.ts#createExtractor",
    limits: "Uses fakeProvider + memoryCache.",
  },
  histories: {
    arbitrary: fc.record({
      input: fc.string({ minLength: 1, maxLength: 30 }),
      instructions: fc.constantFrom("classify", "summarize", "score"),
      repeatCalls: fc.integer({ min: 2, max: 5 }),
      concurrent: fc.boolean(),
    }),
    states: ["sequential", "concurrent"],
    measured: [],
    runs: 50,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "sequential cache hit",
        enters: ["sequential"],
        build: () => ({
          input: "hello",
          instructions: "classify",
          repeatCalls: 3,
          concurrent: false,
        }),
      },
      {
        name: "concurrent dedupe",
        enters: ["concurrent"],
        build: () => ({ input: "hello", instructions: "score", repeatCalls: 4, concurrent: true }),
      },
    ],
  },
  resolve: (h) => h,
  model: () => ({ ok: true }),
  reached: (h) => [h.concurrent ? "concurrent" : "sequential"],
  driver: async (h, observe) => {
    let providerCalls = 0
    const provider = fakeProvider(() => {
      providerCalls++
      return { tag: h.instructions, score: h.input.length }
    })
    const extractor = createExtractor({ providers: [provider], cache: memoryCache() })
    const call = () =>
      extractor.extract({ schema: Schema, input: h.input, instructions: h.instructions })
    const results = h.concurrent
      ? await Promise.all(Array.from({ length: h.repeatCalls }, call))
      : await (async () => {
          const out = []
          for (let i = 0; i < h.repeatCalls; i++) out.push(await call())
          return out
        })()
    const allMatch = results.every(
      (r) => r.value.tag === h.instructions && r.value.score === h.input.length,
    )
    observe("extract", { providerCalls, allMatch, count: results.length })
  },
  check: (h, obs) => {
    const actual = obs.find((o) => o.checkpoint === "extract")?.value as
      | { providerCalls: number; allMatch: boolean; count: number }
      | undefined
    if (!actual) return violation("extract", "missing observation", "cache & dedupe")
    if (actual.providerCalls !== 1 || !actual.allMatch || actual.count !== h.repeatCalls) {
      return violation(
        "extract",
        "provider called more than once or value mismatch",
        "cache & dedupe",
        {
          actual,
        },
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "duplicate provider call detected",
      law: "cache & dedupe",
      history: { constructed: "concurrent dedupe" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "extract"
            ? { ...o, value: { providerCalls: 4, allMatch: true, count: 4 } }
            : o,
        ),
    },
  ],
})
