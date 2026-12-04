import { z } from "zod"
import { type KeyValue, memoryKv } from "../src/adapters/index"
import { createJobs, defineJob, type JobMessage } from "../src/jobs/index"

let pass = 0,
  fail = 0
const ok = (n: string, c: boolean, d: unknown = "") => {
  c ? (pass++, console.log("  PASS", n)) : (fail++, console.log("  FAIL", n, d))
}

/** A store without a counter, like Workers KV. */
const noIncr = (): KeyValue => {
  const { incr: _, ...kv } = memoryKv()
  return kv
}

function recordingQueue() {
  const sent: { message: JobMessage; delaySeconds?: number }[] = []
  return {
    sent,
    async send(message: JobMessage, opts?: { delaySeconds?: number }) {
      sent.push({ message, ...(opts?.delaySeconds ? { delaySeconds: opts.delaySeconds } : {}) })
    },
  }
}

const N = 20
const message = (job: string, i: number): JobMessage => ({
  id: `${job}-${i}`,
  job,
  input: {},
  attempt: 1,
})
const all = <T>(fn: (i: number) => Promise<T>) =>
  Promise.all(Array.from({ length: N }, (_, i) => fn(i)))

for (const [label, makeStore] of [
  ["with incr", memoryKv],
  ["without incr", noIncr],
] as const) {
  console.log(`jobs races (${label}): 20 waits on one event`)
  {
    const wait = defineJob({
      name: "wait",
      input: z.object({}),
      run: async (_, { step }) => {
        await step.waitFor("paid", { event: "order.paid" })
      },
    })
    const q = recordingQueue()
    const jobs = createJobs({ jobs: [wait], queue: q, store: makeStore() })
    await all((i) => jobs.handle(message("wait", i)))
    q.sent.length = 0
    const { woken } = await jobs.emit("order.paid", { n: 1 })
    ok("all 20 wake", woken === N && q.sent.length === N, { woken, sent: q.sent.length })
  }

  console.log(`jobs races (${label}): 20 approval requests`)
  {
    const ask = defineJob({
      name: "ask",
      input: z.object({}),
      run: async (_, { step }) => {
        await step.waitForApproval("ok", "Send it?")
      },
    })
    const q = recordingQueue()
    const jobs = createJobs({ jobs: [ask], queue: q, store: makeStore() })
    await all((i) => jobs.handle(message("ask", i)))
    const listed = (await jobs.listApprovals()).length
    ok("all 20 listed", listed === N, { listed })
    q.sent.length = 0
    const answered = (await all((i) => jobs.approve(`ask-${i}`, "ok"))).filter(Boolean).length
    ok("all 20 approvals answered", answered === N, { answered })
    ok("all 20 runs woken", q.sent.length === N, { sent: q.sent.length })
    ok("none left pending", (await jobs.listApprovals()).length === 0)
  }

  console.log(`jobs races (${label}): limit of one`)
  {
    let now = 0,
      peak = 0
    const one = defineJob({
      name: "one",
      input: z.object({}),
      concurrency: { key: () => "k", limit: 1 },
      run: async () => {
        peak = Math.max(peak, ++now)
        await new Promise((r) => setTimeout(r, 10))
        now--
      },
    })
    const jobs = createJobs({ jobs: [one], queue: recordingQueue(), store: makeStore() })
    const results = await all((i) => jobs.handle(message("one", i)))
    ok("never two at once", peak === 1, { peak })
    const done = results.filter((r) => r.status === "done").length
    const throttled = results.filter((r) => r.status === "throttled").length
    ok("one runs, the rest are re-sent", done === 1 && throttled === N - 1, { done, throttled })
    ok("slot released", (await jobs.handle(message("one", 99))).status === "done")
  }
}

console.log("jobs races: two processes sharing one store with incr")
{
  const shared = memoryKv()
  const ask = defineJob({
    name: "ask",
    input: z.object({}),
    run: async (_, { step }) => {
      await step.waitForApproval("ok", "Send it?")
    },
  })
  const q = recordingQueue()
  // Separate store objects over the same data: only the `incr` lock protects them.
  const a = createJobs({ jobs: [ask], queue: q, store: { ...shared } })
  const b = createJobs({ jobs: [ask], queue: q, store: { ...shared } })
  await all((i) => (i % 2 ? a : b).handle(message("ask", i)))
  const listed = (await a.listApprovals()).length
  ok("all 20 listed", listed === N, { listed })
  q.sent.length = 0
  await all((i) => (i % 2 ? b : a).approve(`ask-${i}`, "ok"))
  ok("all 20 runs woken", q.sent.length === N, { sent: q.sent.length })
}

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
