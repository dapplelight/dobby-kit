/**
 * This oracle owns `@dobbykit/server`'s background jobs retry, dead-letter, and idempotency-key
 * contract in `createJobs`: a keyed enqueue runs at most once per key, a failing job retries up to
 * `attempts` times and dead-letters cleanly on exhaustion, and a succeeding retry stops immediately.
 * Owns: packages/server/src/jobs/jobs.ts#createJobs
 *
 * ```ts
 * await job.enqueue({ id: "1" }, { key: "k1" }) // → { enqueued: true }
 * await job.enqueue({ id: "1" }, { key: "k1" }) // → { enqueued: false }
 * // With attempts = 3 and failCount = 2: runs 3 times and succeeds; failCount >= 3: runs 3 times then dead-letters
 * ```
 *
 * The obvious worker loop either retries one time too many (confusing `attempts` with `retries`),
 * fails to record dead letters, or allows duplicate keyed enqueues to execute twice.
 *
 * Laws. `retry, dead-letter, and key dedupe`: for every `attempts` in `[1..4]`, `failCount` in
 * `[0..5]`, and `enqueues` in `[1..3]` with the same key, only the first enqueue returns
 * `enqueued: true`; draining the queue runs the handler `min(failCount + 1, attempts)` times;
 * if `failCount < attempts` the final state is `"ok"` with 0 dead letters, otherwise `"dead"` with
 * 1 dead letter.
 *
 * Authority: `packages/server/src/jobs/jobs.ts` JSDoc (`RetryPolicy.attempts`, `EnqueueOptions.key`).
 *
 * Limits: synchronous in-memory `Queue` + `memoryKv()` with zero backoff delay (`baseSeconds: 0`).
 */

import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { z } from "zod"
import { memoryKv, type Queue } from "../packages/server/src/adapters/index.ts"
import { createJobs, defineJob, type JobMessage } from "../packages/server/src/jobs/jobs.ts"

type JobsHistory = {
  attempts: number
  failCount: number
  enqueues: number
}

type JobsObs = {
  enqueuedCount: number
  runs: number
  finalStatus: string
  deadCount: number
}

oracleProperty({
  id: "server-jobs/retry, dead-letter, and key dedupe",
  owns: ["packages/server/src/jobs/jobs.ts#createJobs"],
  law: {
    statement:
      "For a keyed job with RetryPolicy.attempts, duplicate enqueues return enqueued: false, draining runs the handler min(failCount + 1, attempts) times, succeeding when failCount < attempts and dead-lettering once when failCount >= attempts.",
    authority: "packages/server/src/jobs/jobs.ts JSDoc.",
    limits: "In-memory queue drained sequentially with baseSeconds: 0.",
  },
  histories: {
    arbitrary: fc.record({
      attempts: fc.integer({ min: 1, max: 4 }),
      failCount: fc.integer({ min: 0, max: 5 }),
      enqueues: fc.integer({ min: 1, max: 3 }),
    }),
    states: ["first-try-ok", "retry-then-ok", "dead-lettered", "key-deduped"],
    measured: [],
    runs: 150,
    fixedSeeds: [20261206],
    constructed: [
      {
        name: "succeeds on first attempt",
        enters: ["first-try-ok"],
        build: (): JobsHistory => ({ attempts: 3, failCount: 0, enqueues: 1 }),
      },
      {
        name: "retries twice then succeeds",
        enters: ["retry-then-ok"],
        build: (): JobsHistory => ({ attempts: 3, failCount: 2, enqueues: 1 }),
      },
      {
        name: "exhausts attempts and dead-letters",
        enters: ["dead-lettered"],
        build: (): JobsHistory => ({ attempts: 2, failCount: 3, enqueues: 1 }),
      },
      {
        name: "duplicate keyed enqueue skipped",
        enters: ["key-deduped", "first-try-ok"],
        build: (): JobsHistory => ({ attempts: 2, failCount: 0, enqueues: 3 }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h): JobsObs => ({
    enqueuedCount: 1,
    runs: Math.min(h.failCount + 1, h.attempts),
    finalStatus: h.failCount < h.attempts ? "done" : "dead",
    deadCount: h.failCount < h.attempts ? 0 : 1,
  }),
  reached: (h) => [
    ...(h.failCount === 0
      ? ["first-try-ok"]
      : h.failCount < h.attempts
        ? ["retry-then-ok"]
        : ["dead-lettered"]),
    ...(h.enqueues > 1 ? ["key-deduped"] : []),
  ],
  driver: async (h, observe) => {
    const q: JobMessage[] = []
    const queue: Queue<JobMessage> = {
      async send(msg) {
        q.push(msg)
      },
    }
    let runs = 0
    const work = defineJob({
      name: "oracle-work",
      input: z.object({ n: z.number() }),
      retry: { attempts: h.attempts, backoff: "fixed", baseSeconds: 0 },
      async run() {
        runs++
        if (runs <= h.failCount) throw new Error("transient failure")
      },
    })
    const jobs = createJobs({ jobs: [work], queue, store: memoryKv() })
    let enqueuedCount = 0
    for (let i = 0; i < h.enqueues; i++) {
      const res = await work.enqueue({ n: 1 }, { key: "same-key" })
      if (res.enqueued) enqueuedCount++
    }
    let finalStatus = "none"
    let guard = 0
    while (q.length > 0 && guard++ < 20) {
      const msg = q.shift()
      if (!msg) break
      const res = await jobs.handle(msg)
      finalStatus = res.status
    }
    const dead = await jobs.listDead()
    observe("jobs", { enqueuedCount, runs, finalStatus, deadCount: dead.length })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "jobs")?.value as JobsObs | undefined
    if (!actual)
      return violation("jobs", "missing jobs observation", "retry, dead-letter, and key dedupe")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation(
        "jobs",
        "job execution diverged from model",
        "retry, dead-letter, and key dedupe",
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
      name: "retries one extra time past attempts",
      law: "retry, dead-letter, and key dedupe",
      history: { constructed: "exhausts attempts and dead-letters" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "jobs" ? { ...o, value: { ...(o.value as JobsObs), runs: 3 } } : o,
        ),
    },
  ],
})
