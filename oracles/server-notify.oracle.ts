/**
 * This oracle owns `@dobbykit/server`'s durable notification creation invariants:
 * `kvNotifyStore.createDelivery` must not burn a claim or orphan a delivery record if a KV write
 * fails mid-flight, and `createNotifier.notify` must not leave a delivery stuck in `"queued"` with
 * no payload if `store.putPayload` fails.
 * Owns: packages/server/src/notify/notifier.ts#kvNotifyStore, packages/server/src/notify/notifier.ts#createNotifier
 *
 * ```ts
 * // When KV set fails on the delivery record or user index, a retry still succeeds:
 * await store.createDelivery(d) // → throws KV_WRITE_FAILED; claim and record rolled back
 * await store.createDelivery(d) // → true; delivery persisted and listed
 * // When store.putPayload fails after createDelivery:
 * await notifier.notify(u, "evt", data) // → throws; delivery status is "failed", never stuck in "queued"
 * ```
 *
 * The obvious KV store increments a claim key, writes the delivery, and updates the user's index
 * without rolling back on error. If either write fails, the claim is permanently burned and retries
 * return `false`. Likewise, if `putPayload` fails after `createDelivery`, the delivery stays
 * `"queued"` forever with no payload to send.
 *
 * Laws. `kv claim atomicity`: for every delivery id and failure point (`"record"` or `"index"`), a
 * failed `createDelivery` leaves no stored delivery and no burned claim, so the subsequent retry
 * with healthy KV returns `true` and makes `getDelivery` and `listDeliveries` consistent.
 * `payload failure no orphan`: whenever `store.putPayload` throws during `notify`, `notify` rejects
 * and the created delivery is never left in `"queued"` status with a missing payload.
 *
 * Authority: tickets #3011 and #3015; `packages/server/src/notify/notifier.ts` durable delivery contract.
 *
 * Limits: exercises `kvNotifyStore` over an in-memory `KeyValue` with fault injection and a single
 * email channel in `createNotifier`.
 */

import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { z } from "zod"
import type { KeyValue } from "../packages/server/src/adapters/index.ts"
import {
  createNotifier,
  type Delivery,
  defineTemplates,
  kvNotifyStore,
} from "../packages/server/src/notify/notifier.ts"

function faultyKv(failPrefix: string | null) {
  const map = new Map<string, string>()
  const counters = new Map<string, number>()
  let shouldFail = failPrefix !== null

  const kv: KeyValue = {
    async get(key) {
      return map.get(key) ?? null
    },
    async set(key, value) {
      if (shouldFail && failPrefix && key.includes(failPrefix)) {
        throw new Error(`injected KV set failure on ${key}`)
      }
      map.set(key, value)
    },
    async delete(key) {
      map.delete(key)
      counters.delete(key)
    },
    async incr(key) {
      const n = (counters.get(key) ?? 0) + 1
      counters.set(key, n)
      map.set(key, String(n))
      return n
    },
  }
  return {
    kv,
    heal() {
      shouldFail = false
    },
  }
}

type KvHistory = {
  id: string
  userId: string
  failAt: "none" | "record" | "index"
}

type KvObs = {
  firstThrew: boolean
  afterFailExists: boolean
  retryCreated: boolean
  finalExists: boolean
  finalListed: boolean
}

const makeDelivery = (id: string, userId: string): Delivery => ({
  id,
  userId,
  event: "order.shipped",
  category: "orders",
  channel: "email",
  to: "a***@example.com",
  status: "queued",
  attempts: 0,
  createdAt: "2026-12-06T00:00:00.000Z",
  updatedAt: "2026-12-06T00:00:00.000Z",
})

oracleProperty({
  id: "server-notify/kv claim atomicity",
  owns: ["packages/server/src/notify/notifier.ts#kvNotifyStore"],
  law: {
    statement:
      "If kvNotifyStore.createDelivery fails while writing the delivery record or user delivery list, it rolls back the claim and delivery record so a retry with the same id succeeds and lists the delivery.",
    authority:
      "Ticket #3015: kvNotifyStore.createDelivery must not burn the claim or leave partial state on write failure.",
    limits: "Fault injection on KeyValue.set for record (:d:) and user list (:dl:) keys.",
  },
  histories: {
    arbitrary: fc.record({
      id: fc.constantFrom("d1", "d2", "d3", "d4"),
      userId: fc.constantFrom("u1", "u2"),
      failAt: fc.constantFrom("none" as const, "record" as const, "index" as const),
    }),
    states: ["healthy", "fail-record", "fail-index"],
    measured: [],
    runs: 150,
    fixedSeeds: [20261206],
    constructed: [
      {
        name: "healthy create",
        enters: ["healthy"],
        build: (): KvHistory => ({ id: "d1", userId: "u1", failAt: "none" }),
      },
      {
        name: "record write fails then recovers",
        enters: ["fail-record"],
        build: (): KvHistory => ({ id: "d2", userId: "u1", failAt: "record" }),
      },
      {
        name: "index write fails then recovers",
        enters: ["fail-index"],
        build: (): KvHistory => ({ id: "d3", userId: "u2", failAt: "index" }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h): KvObs =>
    h.failAt === "none"
      ? {
          firstThrew: false,
          afterFailExists: true,
          retryCreated: false,
          finalExists: true,
          finalListed: true,
        }
      : {
          firstThrew: true,
          afterFailExists: false,
          retryCreated: true,
          finalExists: true,
          finalListed: true,
        },
  reached: (h) => [
    h.failAt === "none" ? "healthy" : h.failAt === "record" ? "fail-record" : "fail-index",
  ],
  driver: async (h, observe) => {
    const prefix = h.failAt === "record" ? ":d:" : h.failAt === "index" ? ":dl:" : null
    const env = faultyKv(prefix)
    const store = kvNotifyStore(env.kv, { prefix: "test-notify" })
    const d = makeDelivery(h.id, h.userId)

    let firstThrew = false
    try {
      await store.createDelivery(d)
    } catch {
      firstThrew = true
    }
    const afterFailExists = (await store.getDelivery(h.id)) !== null
    env.heal()
    const retryCreated = await store.createDelivery(d)
    const finalExists = (await store.getDelivery(h.id)) !== null
    const finalListed = (await store.listDeliveries(h.userId)).some((x) => x.id === h.id)
    observe("kv", { firstThrew, afterFailExists, retryCreated, finalExists, finalListed })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "kv")?.value as KvObs | undefined
    if (!actual) return violation("kv", "missing kv observation", "kv claim atomicity")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation(
        "kv",
        "createDelivery left burned claim or partial state",
        "kv claim atomicity",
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
      name: "burned claim blocks retry",
      law: "kv claim atomicity",
      history: { constructed: "index write fails then recovers" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "kv"
            ? { ...o, value: { ...(o.value as KvObs), afterFailExists: true, retryCreated: false } }
            : o,
        ),
    },
  ],
})

// ---- law: payload failure leaves no queued orphan (#3011) -------------------------------------------

type PayloadHistory = {
  userId: string
  key: string
  failPayload: boolean
}

type PayloadObs = {
  threw: boolean
  status: string | null
  hasPayload: boolean
  reason: string | null
}

const templates = defineTemplates({
  "order.shipped": {
    category: "orders",
    data: z.object({ orderId: z.string() }),
    en: {
      email: {
        subject: (d) => `Order ${d.orderId}`,
        html: (d) => `<p>${d.orderId}</p>`,
      },
    },
  },
})

oracleProperty({
  id: "server-notify/payload failure no orphan",
  owns: ["packages/server/src/notify/notifier.ts#createNotifier"],
  law: {
    statement:
      "When store.putPayload throws after createDelivery, notify rejects and never leaves the delivery stuck in status 'queued' without a payload (it marks the delivery 'failed' with reason PAYLOAD_STORE_FAILED).",
    authority:
      "Ticket #3011: storing payload failure must not leave delivery stuck in 'queued' with no payload.",
    limits: "Single email channel with enqueue callback.",
  },
  histories: {
    arbitrary: fc.record({
      userId: fc.constantFrom("u1", "u2"),
      key: fc.constantFrom("k1", "k2", "k3"),
      failPayload: fc.boolean(),
    }),
    states: ["payload-ok", "payload-fail"],
    measured: [],
    runs: 100,
    fixedSeeds: [20261206],
    constructed: [
      {
        name: "payload succeeds",
        enters: ["payload-ok"],
        build: (): PayloadHistory => ({ userId: "u1", key: "k1", failPayload: false }),
      },
      {
        name: "payload fails",
        enters: ["payload-fail"],
        build: (): PayloadHistory => ({ userId: "u1", key: "k2", failPayload: true }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h): PayloadObs =>
    h.failPayload
      ? { threw: true, status: "failed", hasPayload: false, reason: "PAYLOAD_STORE_FAILED" }
      : { threw: false, status: "queued", hasPayload: true, reason: null },
  reached: (h) => [h.failPayload ? "payload-fail" : "payload-ok"],
  driver: async (h, observe) => {
    const env = faultyKv(null)
    const baseStore = kvNotifyStore(env.kv, { prefix: "test-notify-pl" })
    let lastCreatedId: string | null = null
    const store = {
      ...baseStore,
      async createDelivery(d: Delivery) {
        lastCreatedId = d.id
        return baseStore.createDelivery(d)
      },
      async putPayload(
        id: string,
        payload: Parameters<typeof baseStore.putPayload>[1],
        ttl: number,
      ) {
        if (h.failPayload) throw new Error("payload store down")
        return baseStore.putPayload(id, payload, ttl)
      },
    }
    const notifier = createNotifier({
      channels: {
        email: {
          provider: "fake",
          async send() {
            return { id: "m1", status: "sent" }
          },
        },
      },
      templates,
      store,
      recipients: async (uid) => ({ email: `${uid}@example.com`, locale: "en" }),
      enqueue: async () => {},
      defer: (p) => {
        void p
      },
    })

    let threw = false
    try {
      await notifier.notify(h.userId, "order.shipped", { orderId: h.key }, { key: h.key })
    } catch {
      threw = true
    }
    const del = lastCreatedId ? await baseStore.getDelivery(lastCreatedId) : null
    const pl = lastCreatedId ? await baseStore.getPayload(lastCreatedId) : null
    observe("payload", {
      threw,
      status: del?.status ?? null,
      hasPayload: pl !== null,
      reason: del?.reason ?? null,
    })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "payload")?.value as PayloadObs | undefined
    if (!actual)
      return violation("payload", "missing payload observation", "payload failure no orphan")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation(
        "payload",
        "delivery stuck in queued or inconsistent after putPayload failure",
        "payload failure no orphan",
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
      name: "orphaned queued delivery",
      law: "payload failure no orphan",
      history: { constructed: "payload fails" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "payload"
            ? {
                ...o,
                value: { threw: true, status: "queued", hasPayload: false, reason: null },
              }
            : o,
        ),
    },
  ],
})
