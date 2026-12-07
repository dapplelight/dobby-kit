/**
 * This oracle owns `dobby-kit`'s parallel cached build runner (`scripts/build-all.ts`):
 * topological wave scheduling (every package builds strictly after its dependencies,
 * cycles are rejected) and transitive content-hash cache invalidation (changing a
 * package invalidates itself and all transitive dependents, never unrelated packages).
 */

import { differs, oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { combinePackageHash, computeWaves, type PkgSpec } from "../scripts/build-all.ts"

type DagHistory = {
  size: number
  edges: [number, number][]
  hasCycle: boolean
}

const dagArb: fc.Arbitrary<DagHistory> = fc.record({
  size: fc.integer({ min: 2, max: 7 }),
  edges: fc.array(fc.tuple(fc.integer({ min: 0, max: 6 }), fc.integer({ min: 0, max: 6 })), {
    maxLength: 10,
  }),
  hasCycle: fc.boolean(),
})

oracleProperty<DagHistory, DagHistory, { ok: true }>({
  id: "build-all-cache/topological-waves",
  owns: ["scripts/build-all.ts#computeWaves"],
  law: {
    statement:
      "computeWaves schedules every acyclic package graph so each package runs in a strictly later wave than all its dependencies (exact partition, no duplicates), and throws on any cycle.",
    authority: "scripts/build-all.ts#computeWaves",
    limits: "Directed graphs of 2..7 packages.",
  },
  histories: {
    arbitrary: dagArb,
    states: ["acyclic", "cyclic"],
    measured: [],
    runs: 60,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "diamond DAG",
        enters: ["acyclic"],
        build: () => ({
          size: 4,
          edges: [
            [0, 1],
            [0, 2],
            [1, 3],
            [2, 3],
          ],
          hasCycle: false,
        }),
      },
      {
        name: "two-node cycle",
        enters: ["cyclic"],
        build: () => ({ size: 2, edges: [[0, 1]], hasCycle: true }),
      },
    ],
  },
  resolve: (h) => h,
  model: () => ({ ok: true }),
  reached: (h) => [h.hasCycle ? "cyclic" : "acyclic"],
  driver: ({ size, edges, hasCycle }, observe) => {
    const depSets = Array.from({ length: size }, () => new Set<string>())
    for (const [a, b] of edges) {
      const u = Math.min(a, b)
      const v = Math.max(a, b)
      if (u < v && v < size) depSets[v]?.add(`p${u}`)
    }
    if (hasCycle) {
      depSets[0]?.add("p1")
      depSets[1]?.add("p0")
    }
    const specs: PkgSpec[] = depSets.map((set, i) => ({ name: `p${i}`, deps: [...set].sort() }))

    let threw = false
    let validOrder = false
    let exactCount = false
    try {
      const waves = computeWaves(specs)
      const waveOf = new Map<string, number>()
      let count = 0
      waves.forEach((w, idx) => {
        for (const s of w) {
          waveOf.set(s.name, idx)
          count++
        }
      })
      exactCount = count === size && waveOf.size === size
      validOrder = specs.every((s) =>
        s.deps.every(
          (d) => (waveOf.get(d) ?? Number.POSITIVE_INFINITY) < (waveOf.get(s.name) ?? -1),
        ),
      )
    } catch {
      threw = true
    }
    observe("waves", { threw, validOrder, exactCount })
  },
  check: (h, obs) => {
    const actual = obs.find((o) => o.checkpoint === "waves")?.value as
      | { threw: boolean; validOrder: boolean; exactCount: boolean }
      | undefined
    if (!actual) return violation("waves", "missing observation", "topological-waves")
    if (h.hasCycle) {
      return actual.threw
        ? pass
        : violation("waves", "cycle was not rejected", "topological-waves", actual)
    }
    return actual.threw || !actual.validOrder || !actual.exactCount
      ? violation("waves", "invalid topological wave schedule", "topological-waves", actual)
      : pass
  },
  calibrations: [
    {
      name: "cycle silently ignored",
      law: "topological-waves",
      history: { constructed: "two-node cycle" },
      corrupt: (t) =>
        t.map((o) => ({ ...o, value: { threw: false, validOrder: true, exactCount: true } })),
    },
  ],
})

type CacheHistory = {
  changedPkg: "tokens" | "ui" | "lib"
  newContent: string
}

oracleProperty<CacheHistory, CacheHistory, { invalidated: string[] }>({
  id: "build-all-cache/transitive-invalidation",
  owns: ["scripts/build-all.ts#combinePackageHash"],
  law: {
    statement:
      "Changing one package's own content hash invalidates exactly that package and its transitive dependents, leaving unrelated packages' hashes unchanged.",
    authority: "scripts/build-all.ts#combinePackageHash",
    limits: "Fixed 5-package subgraph: tokens -> ui -> native, lib -> ai.",
  },
  histories: {
    arbitrary: fc.record({
      changedPkg: fc.constantFrom("tokens" as const, "ui" as const, "lib" as const),
      newContent: fc.string({ minLength: 1, maxLength: 20 }).filter((s) => s !== "initial"),
    }),
    states: ["root change", "mid change", "isolated branch change"],
    measured: [],
    runs: 40,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "tokens change ripples to ui and native only",
        enters: ["root change"],
        build: () => ({ changedPkg: "tokens" as const, newContent: "v2" }),
      },
      {
        name: "ui change ripples to native only",
        enters: ["mid change"],
        build: () => ({ changedPkg: "ui" as const, newContent: "v2" }),
      },
      {
        name: "lib change ripples to ai only",
        enters: ["isolated branch change"],
        build: () => ({ changedPkg: "lib" as const, newContent: "v2" }),
      },
    ],
  },
  resolve: (h) => h,
  model: ({ changedPkg }) => {
    if (changedPkg === "tokens") return { invalidated: ["native", "tokens", "ui"] }
    if (changedPkg === "ui") return { invalidated: ["native", "ui"] }
    return { invalidated: ["ai", "lib"] }
  },
  reached: ({ changedPkg }) => [
    changedPkg === "tokens"
      ? "root change"
      : changedPkg === "ui"
        ? "mid change"
        : "isolated branch change",
  ],
  driver: ({ changedPkg, newContent }, observe) => {
    const graph: PkgSpec[] = [
      { name: "tokens", deps: [] },
      { name: "lib", deps: [] },
      { name: "ui", deps: ["tokens"] },
      { name: "ai", deps: ["lib"] },
      { name: "native", deps: ["tokens", "ui"] },
    ]
    const computeAll = (overrides: Record<string, string>) => {
      const hashes = new Map<string, string>()
      for (const wave of computeWaves(graph)) {
        for (const spec of wave) {
          hashes.set(
            spec.name,
            combinePackageHash(overrides[spec.name] ?? "initial", spec.deps, hashes),
          )
        }
      }
      return hashes
    }
    const before = computeAll({})
    const after = computeAll({ [changedPkg]: newContent })
    const invalidated = graph
      .map((s) => s.name)
      .filter((n) => before.get(n) !== after.get(n))
      .sort()
    observe("invalidation", { invalidated })
  },
  check: (_h, obs, expected) =>
    differs(
      "invalidation",
      "transitive-invalidation",
      obs.find((o) => o.checkpoint === "invalidation")?.value,
      expected,
    ) ?? pass,
  calibrations: [
    {
      name: "stale downstream cache detected",
      law: "transitive-invalidation",
      history: { constructed: "tokens change ripples to ui and native only" },
      corrupt: (t) => t.map((o) => ({ ...o, value: { invalidated: ["tokens"] } })),
    },
  ],
})
