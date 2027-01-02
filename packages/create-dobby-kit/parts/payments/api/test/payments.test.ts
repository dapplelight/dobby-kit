import { expect, test } from "bun:test"
import { defineGateway, PaymentsError } from "@dobbykit/payments"
import { envSchema } from "../api/env.ts"
import { createServices, startPaymentInbox } from "../api/services.ts"
import { app, createApp, openDb, post, signIn, sqlKv } from "./helpers.ts"

test("sign in, see the plan, upgrade", async () => {
  const cookie = await signIn("+919000000002")
  const me = (await (await app.request("/api/account/me", { headers: { cookie } })).json()) as {
    user: { role: string }
    plan: string
  }
  expect(me).toMatchObject({ user: { role: "user" }, plan: "free" })

  expect((await post("/api/billing/checkout", { plan: "pro" }, cookie)).status).toBe(200)
  const billing = (await (await app.request("/api/billing", { headers: { cookie } })).json()) as {
    plans: { pro: { prices?: { month?: { amount: number; currency: string } } } }
    subscription: { plan: string }
  }
  expect(billing.subscription.plan).toBe("pro")
  expect(billing.plans.pro.prices?.month).toEqual({ amount: 49900, currency: "INR" })
  // notifications:begin

  // Sends are deferred; the welcome and plan notices land in the inbox shortly.
  await Bun.sleep(100)
  const inbox = (await (
    await app.request("/api/notifications", { headers: { cookie } })
  ).json()) as {
    items: { event: string }[]
  }
  expect(inbox.items.map((i) => i.event).sort()).toEqual([
    "account.welcome",
    "billing.plan_changed",
  ])
  // notifications:end
})

test("live billing env requires a real BILLING_PRO_MONTHLY_ID", () => {
  const base = {
    SESSION_SECRET: "test-session-secret-0123456789abcdef",
    OTP_SECRET: "test-otp-secret-0123456789abcdef0123",
  }
  expect(envSchema.safeParse({ ...base, BILLING: "fake" }).success).toBe(true)
  expect(envSchema.safeParse({ ...base, BILLING: "stripe" }).success).toBe(false)
  expect(envSchema.safeParse({ ...base, BILLING: "razorpay" }).success).toBe(false)
  expect(
    envSchema.safeParse({
      ...base,
      BILLING: "stripe",
      BILLING_PRO_MONTHLY_ID: "price_pro_live_monthly",
    }).success,
  ).toBe(true)
})

test("razorpay subscription checkout deduplicates tabs, recognizes legacy price ids, and cancels all active subscriptions on free downgrade", async () => {
  const rawCalls: { method: string; path: string; body: unknown }[] = []
  const cancellations: { id: string; atPeriodEnd?: boolean }[] = []
  const periodEnd1 = new Date("2027-01-01T00:00:00.000Z")
  const periodEnd2 = new Date("2027-02-01T00:00:00.000Z")
  const gateway = defineGateway(
    "razorpay",
    { methods: ["card", "upi"], features: ["subscriptions", "webhooks"], currencies: ["INR"] },
    {
      async raw(method, path, body) {
        rawCalls.push({ method, path, body })
        return {
          id: `sub_test_${rawCalls.length}`,
          short_url: `https://rzp.io/i/sub_test_${rawCalls.length}`,
        }
      },
      async cancelSubscription(id, opts) {
        cancellations.push({ id, ...opts })
        return {
          gateway: "razorpay",
          gatewayId: id,
          status: "active",
          currentPeriodEnd: id === "sub_legacy_456" ? periodEnd2 : periodEnd1,
          createdAt: new Date(),
          raw: { id },
        }
      },
      async verifyWebhook(req) {
        if (req.headers.get("x-test-sig") !== "valid")
          throw new PaymentsError("BAD_SIGNATURE", "Invalid webhook signature", {
            gateway: "razorpay",
          })
        const body = (await req.json()) as {
          id: string
          userId: string
          subscriptionId?: string
          productId?: string
        }
        const productId = body.productId ?? "plan_pro_monthly_v2"
        const subscriptionId = body.subscriptionId ?? "sub_test_1"
        return {
          id: body.id,
          gateway: "razorpay",
          type: "subscription.activated",
          gatewayType: "subscription.activated",
          occurredAt: new Date(),
          subscriptionId,
          productId,
          raw: {
            payload: {
              subscription: {
                entity: { plan_id: productId, notes: { userId: body.userId } },
              },
            },
          },
        }
      },
    },
  )

  const codes = new Map<string, string>()
  const { db, query } = openDb(":memory:")
  const kv = sqlKv(db.orm)
  const services = createServices({
    db,
    query,
    kv,
    sms: { send: async (to, msg) => void codes.set(to, msg.match(/\d{6}/)?.[0] ?? "") },
    gateways: [gateway],
    billing: {
      currency: "INR",
      proMonthlyId: "plan_pro_monthly_v2",
      proMonthlyAmount: 59900,
      proLegacyIds: ["plan_pro_monthly_v1"],
    },
  })
  const liveApp = createApp({ db, query, kv }, services)
  const send = (path: string, body: unknown, cookie = "") =>
    liveApp.request(path, {
      method: "POST",
      headers: { "content-type": "application/json", cookie, "x-forwarded-for": "10.1.0.1" },
      body: JSON.stringify(body),
    })

  expect((await send("/api/auth/otp", { phone: "+919000000099" })).status).toBe(200)
  const verifyRes = await send("/api/auth/verify", {
    phone: "+919000000099",
    code: codes.get("+919000000099"),
  })
  const cookie = (verifyRes.headers.get("set-cookie") ?? "").split(";")[0] ?? ""
  const me = (await (await liveApp.request("/api/account/me", { headers: { cookie } })).json()) as {
    user: { id: string }
  }

  // Opening checkout concurrently from two tabs reuses a single pending gateway subscription.
  const [tabA, tabB] = await Promise.all([
    send("/api/billing/checkout", { plan: "pro", interval: "month" }, cookie),
    send("/api/billing/checkout", { plan: "pro", interval: "month" }, cookie),
  ])
  expect(tabA.status).toBe(200)
  expect(tabB.status).toBe(200)
  const checkoutA = (await tabA.json()) as {
    plan: string
    checkout: { gateway: string; gatewayId: string; url: string }
  }
  const checkoutB = (await tabB.json()) as {
    plan: string
    checkout: { gateway: string; gatewayId: string; url: string }
  }
  expect(checkoutA).toMatchObject({
    plan: "pro",
    checkout: {
      gateway: "razorpay",
      gatewayId: "sub_test_1",
      url: "https://rzp.io/i/sub_test_1",
    },
  })
  expect(checkoutB).toEqual(checkoutA)
  expect(rawCalls).toHaveLength(1)
  expect(rawCalls[0]).toMatchObject({
    method: "POST",
    path: "/subscriptions",
    body: {
      plan_id: "plan_pro_monthly_v2",
      notes: { userId: me.user.id, plan: "pro", interval: "month" },
    },
  })

  // Bad signature is rejected with 400.
  const badWebhook = await liveApp.request("/api/webhooks/razorpay", {
    method: "POST",
    headers: { "content-type": "application/json", "x-test-sig": "nope" },
    body: JSON.stringify({ id: "evt_bad", userId: me.user.id }),
  })
  expect(badWebhook.status).toBe(400)

  // Valid signature applies the subscription event and upgrades the plan.
  const okWebhook = await liveApp.request("/api/webhooks/razorpay", {
    method: "POST",
    headers: { "content-type": "application/json", "x-test-sig": "valid" },
    body: JSON.stringify({ id: "evt_ok", userId: me.user.id, subscriptionId: "sub_test_1" }),
  })
  expect(okWebhook.status).toBe(200)
  expect(await kv.get(`billing:checkout:${me.user.id}:razorpay`)).toBeNull()

  // Renewals from a rotated/legacy gateway plan id remain recognized as Pro.
  const legacyWebhook = await liveApp.request("/api/webhooks/razorpay", {
    method: "POST",
    headers: { "content-type": "application/json", "x-test-sig": "valid" },
    body: JSON.stringify({
      id: "evt_legacy",
      userId: me.user.id,
      subscriptionId: "sub_legacy_456",
      productId: "plan_pro_monthly_v1",
    }),
  })
  expect(legacyWebhook.status).toBe(200)

  const billing = (await (
    await liveApp.request("/api/billing", { headers: { cookie } })
  ).json()) as {
    plans: { pro: { prices?: { month?: { amount: number; currency: string } } } }
    subscription: { plan: string }
  }
  expect(billing.subscription.plan).toBe("pro")
  expect(billing.plans.pro.prices?.month).toEqual({ amount: 59900, currency: "INR" })

  // Starting another paid checkout while already subscribed is rejected with 409.
  const duplicateCheckout = await send(
    "/api/billing/checkout",
    { plan: "pro", interval: "month" },
    cookie,
  )
  expect(duplicateCheckout.status).toBe(409)

  // Selecting Free cancels ALL active gateway subscriptions for the account (reconciling duplicates).
  const downgradeRes = await send("/api/billing/checkout", { plan: "free" }, cookie)
  expect(downgradeRes.status).toBe(200)
  expect(await downgradeRes.json()).toMatchObject({
    plan: "pro",
    checkout: null,
    cancelAtPeriodEnd: true,
    effectiveAt: periodEnd2.toISOString(),
  })
  expect(cancellations.map((c) => c.id).sort()).toEqual(["sub_legacy_456", "sub_test_1"])
  expect(cancellations.every((c) => c.atPeriodEnd === true)).toBe(true)
})

test("stripe catalog exposes configured yearly plan and currency to both billing page and checkout", async () => {
  const rawCalls: { method: string; path: string; body: Record<string, unknown> }[] = []
  const gateway = defineGateway(
    "stripe",
    { methods: ["card"], features: ["subscriptions", "webhooks"] },
    {
      async raw(method, path, body) {
        rawCalls.push({ method, path, body: (body ?? {}) as Record<string, unknown> })
        return {
          id: `cs_test_${rawCalls.length}`,
          url: `https://checkout.stripe.com/c/pay/cs_test_${rawCalls.length}`,
        }
      },
    },
  )

  const codes = new Map<string, string>()
  const { db, query } = openDb(":memory:")
  const kv = sqlKv(db.orm)
  const services = createServices({
    db,
    query,
    kv,
    sms: { send: async (to, msg) => void codes.set(to, msg.match(/\d{6}/)?.[0] ?? "") },
    gateways: [gateway],
    billing: {
      currency: "USD",
      proMonthlyId: "price_pro_usd_monthly",
      proMonthlyAmount: 1900,
      proYearlyId: "price_pro_usd_yearly",
      proYearlyAmount: 19000,
    },
  })
  const liveApp = createApp({ db, query, kv }, services)
  const send = (path: string, body: unknown, cookie = "") =>
    liveApp.request(path, {
      method: "POST",
      headers: { "content-type": "application/json", cookie, "x-forwarded-for": "10.1.0.2" },
      body: JSON.stringify(body),
    })

  expect((await send("/api/auth/otp", { phone: "+919000000098" })).status).toBe(200)
  const verifyRes = await send("/api/auth/verify", {
    phone: "+919000000098",
    code: codes.get("+919000000098"),
  })
  const cookie = (verifyRes.headers.get("set-cookie") ?? "").split(";")[0] ?? ""
  const me = (await (await liveApp.request("/api/account/me", { headers: { cookie } })).json()) as {
    user: { id: string }
  }

  // GET /api/billing serves the same currency, amounts, and yearly interval used by checkout.
  const billing = (await (
    await liveApp.request("/api/billing", { headers: { cookie } })
  ).json()) as {
    plans: {
      pro: {
        prices?: {
          month?: { amount: number; currency: string }
          year?: { amount: number; currency: string }
        }
      }
    }
  }
  expect(billing.plans.pro.prices).toEqual({
    month: { amount: 1900, currency: "USD" },
    year: { amount: 19000, currency: "USD" },
  })

  const res = await send("/api/billing/checkout", { plan: "pro", interval: "year" }, cookie)
  expect(res.status).toBe(200)
  expect(await res.json()).toMatchObject({
    plan: "pro",
    checkout: {
      gateway: "stripe",
      gatewayId: "cs_test_1",
      url: "https://checkout.stripe.com/c/pay/cs_test_1",
    },
  })
  expect(rawCalls[0]?.path).toBe("/checkout/sessions")
  expect(rawCalls[0]?.body.mode).toBe("subscription")
  expect(rawCalls[0]?.body.line_items).toEqual([{ price: "price_pro_usd_yearly", quantity: 1 }])
  expect(rawCalls[0]?.body.customer).toBeUndefined()
  expect(rawCalls[0]?.body.subscription_data).toEqual({
    metadata: { userId: me.user.id, plan: "pro", interval: "year" },
  })
})

test("startPaymentInbox schedules periodic processInbox retries", async () => {
  let calls = 0
  const stop = startPaymentInbox(
    {
      processInbox: async () => {
        calls++
        return { processed: 1, failed: 0 }
      },
    },
    { intervalMs: 25 },
  )
  try {
    await Bun.sleep(90)
    expect(calls).toBeGreaterThanOrEqual(2)
  } finally {
    stop()
  }
  const afterStop = calls
  await Bun.sleep(60)
  expect(calls).toBe(afterStop)
})

test("replaying a legacy cancellation preserves a newer pending checkout", async () => {
  const userId = "test-user"
  const legacyPlan = "plan_pro_monthly_v1"
  const currentPlan = "plan_pro_monthly_v2"
  const gateway = defineGateway(
    "razorpay",
    { methods: ["card"], features: ["subscriptions", "webhooks"], currencies: ["INR"] },
    {
      async raw() {
        throw new Error("Unexpected Razorpay API call")
      },
      async verifyWebhook() {
        return {
          id: "evt_legacy_cancelled",
          gateway: "razorpay",
          type: "subscription.cancelled",
          gatewayType: "subscription.cancelled",
          occurredAt: new Date("2026-12-08T12:00:00.000Z"),
          subscriptionId: "sub_legacy",
          productId: legacyPlan,
          raw: {
            payload: { subscription: { entity: { plan_id: legacyPlan, notes: { userId } } } },
          },
        }
      },
    },
  )
  const { db, query } = openDb(":memory:")
  const kv = sqlKv(db.orm)
  const deps = { db, query, kv, gateways: [gateway] }
  const billing = { currency: "INR", proMonthlyId: currentPlan, proMonthlyAmount: 59900 }
  const { payments } = createServices({ ...deps, billing })
  const response = await payments.handleWebhook(
    "razorpay",
    new Request("http://localhost/api/webhooks/razorpay", { method: "POST" }),
  )
  expect(response.status).toBe(200)
  expect((await payments.db?.getEvent("razorpay", "evt_legacy_cancelled"))?.status).toBe("failed")

  const key = `billing:checkout:${userId}:razorpay`
  const checkout = JSON.stringify({
    plan: "pro",
    interval: "month",
    gatewayPlanId: currentPlan,
    gateway: "razorpay",
    gatewayId: "sub_new",
    url: "https://rzp.io/i/sub_new",
  })
  await kv.set(key, checkout, { ttlSeconds: 30 * 60 })

  const services = createServices({ ...deps, billing: { ...billing, proLegacyIds: [legacyPlan] } })
  expect(await services.payments.processInbox()).toEqual({ processed: 1, failed: 0 })
  expect(await kv.get(key)).toBe(checkout)
})

test("unmapped plans stay failed in the payment inbox until retried", async () => {
  const gateway = defineGateway(
    "razorpay",
    { methods: ["card"], features: ["subscriptions", "webhooks"], currencies: ["INR"] },
    {
      async raw() {
        return {}
      },
      async verifyWebhook(req) {
        const body = (await req.json()) as {
          id: string
          type?: "subscription.activated" | "payment.captured"
          userId?: string
          subscriptionId?: string
          productId?: string
          occurredAt?: string
        }
        const type = body.type ?? "subscription.activated"
        return {
          id: body.id,
          gateway: "razorpay",
          type,
          gatewayType: type,
          occurredAt: new Date(body.occurredAt ?? "2026-12-08T12:00:00.000Z"),
          ...(body.subscriptionId ? { subscriptionId: body.subscriptionId } : {}),
          ...(body.productId ? { productId: body.productId } : {}),
          raw: {
            payload: {
              subscription: {
                entity: {
                  ...(body.productId ? { plan_id: body.productId } : {}),
                  ...(body.userId ? { notes: { userId: body.userId } } : {}),
                },
              },
            },
          },
        }
      },
    },
  )

  const codes = new Map<string, string>()
  const { db, query } = openDb(":memory:")
  const kv = sqlKv(db.orm)
  const sms = {
    send: async (to: string, msg: string) => void codes.set(to, msg.match(/\d{6}/)?.[0] ?? ""),
  }
  const services = createServices({
    db,
    query,
    kv,
    sms,
    gateways: [gateway],
    billing: {
      currency: "INR",
      proMonthlyId: "plan_pro_monthly_v2",
      proMonthlyAmount: 59900,
    },
  })
  const liveApp = createApp({ db, query, kv }, services)
  const send = (path: string, body: unknown, cookie = "") =>
    liveApp.request(path, {
      method: "POST",
      headers: { "content-type": "application/json", cookie, "x-forwarded-for": "10.1.0.3" },
      body: JSON.stringify(body),
    })

  expect((await send("/api/auth/otp", { phone: "+919000000097" })).status).toBe(200)
  const verifyRes = await send("/api/auth/verify", {
    phone: "+919000000097",
    code: codes.get("+919000000097"),
  })
  const cookie = (verifyRes.headers.get("set-cookie") ?? "").split(";")[0] ?? ""
  const me = (await (await liveApp.request("/api/account/me", { headers: { cookie } })).json()) as {
    user: { id: string }
  }

  // An unknown gateway plan ID stays failed in the inbox.
  const unknownPlanWebhook = await send("/api/webhooks/razorpay", {
    id: "evt_unknown_plan",
    userId: me.user.id,
    subscriptionId: "sub_unmapped_1",
    productId: "plan_pro_unmapped",
  })
  expect(unknownPlanWebhook.status).toBe(200)
  const unknownPlanEvent = await services.payments.db?.getEvent("razorpay", "evt_unknown_plan")
  expect(unknownPlanEvent?.status).toBe("failed")
  expect(unknownPlanEvent?.error).toContain("unknown_plan")
  expect((await services.entitlements.get(me.user.id)).plan).toBe("free")

  // Events without a billing subject complete without an inbox retry.
  const noSubjectWebhook = await send("/api/webhooks/razorpay", {
    id: "evt_no_subject",
    subscriptionId: "sub_orphan_1",
    productId: "plan_pro_monthly_v2",
    occurredAt: "2026-12-08T12:05:00.000Z",
  })
  expect(noSubjectWebhook.status).toBe(200)
  const noSubjectEvent = await services.payments.db?.getEvent("razorpay", "evt_no_subject")
  expect(noSubjectEvent?.status).toBe("processed")

  // Non-subscription events also complete as processed.
  const nonSubWebhook = await send("/api/webhooks/razorpay", {
    id: "evt_payment_only",
    type: "payment.captured",
  })
  expect(nonSubWebhook.status).toBe(200)
  const nonSubEvent = await services.payments.db?.getEvent("razorpay", "evt_payment_only")
  expect(nonSubEvent?.status).toBe("processed")

  // Once the operator adds the missing plan mapping, processInbox retries and applies the upgrade.
  const servicesWithMapping = createServices({
    db,
    query,
    kv,
    sms,
    gateways: [gateway],
    billing: {
      currency: "INR",
      proMonthlyId: "plan_pro_monthly_v2",
      proMonthlyAmount: 59900,
      proLegacyIds: ["plan_pro_unmapped"],
    },
  })
  expect(await servicesWithMapping.payments.processInbox()).toEqual({ processed: 1, failed: 0 })
  expect(
    (await servicesWithMapping.payments.db?.getEvent("razorpay", "evt_unknown_plan"))?.status,
  ).toBe("processed")
  expect((await servicesWithMapping.entitlements.get(me.user.id)).plan).toBe("pro")
})
