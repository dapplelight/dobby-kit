import { expect, test } from "bun:test"
import { type CheckoutInput, defineGateway, PaymentsError } from "@dobbykit/payments"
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
    subscription: { plan: string }
  }
  expect(billing.subscription.plan).toBe("pro")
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

test("real gateway checkout creates a session and webhooks apply the plan", async () => {
  const seen: CheckoutInput[] = []
  const gateway = defineGateway(
    "razorpay",
    { methods: ["card", "upi"], features: ["subscriptions", "webhooks"], currencies: ["INR"] },
    {
      raw: async () => ({}),
      async createCheckout(input) {
        seen.push(input)
        return {
          gateway: "razorpay",
          gatewayId: "order_test_123",
          amount: input.amount,
          currency: input.currency,
          url: "https://checkout.example.test/order_test_123",
          raw: { id: "order_test_123" },
        }
      },
      async verifyWebhook(req) {
        if (req.headers.get("x-test-sig") !== "valid")
          throw new PaymentsError("BAD_SIGNATURE", "Invalid webhook signature", {
            gateway: "razorpay",
          })
        const body = (await req.json()) as { id: string; userId: string }
        return {
          id: body.id,
          gateway: "razorpay",
          type: "subscription.activated",
          gatewayType: "subscription.activated",
          occurredAt: new Date(),
          subscriptionId: "sub_test_123",
          productId: "plan_pro_monthly",
          raw: {
            payload: {
              subscription: {
                entity: { plan_id: "plan_pro_monthly", notes: { userId: body.userId } },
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

  const checkoutRes = await send("/api/billing/checkout", { plan: "pro" }, cookie)
  expect(checkoutRes.status).toBe(200)
  const checkoutBody = (await checkoutRes.json()) as {
    plan: string
    checkout: { gateway: string; gatewayId: string; amount: number; currency: string; url: string }
  }
  expect(checkoutBody).toMatchObject({
    plan: "pro",
    checkout: {
      gateway: "razorpay",
      gatewayId: "order_test_123",
      amount: 49900,
      currency: "INR",
      url: "https://checkout.example.test/order_test_123",
    },
  })
  expect(seen[0]?.metadata).toMatchObject({ userId: me.user.id, plan: "pro" })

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
    body: JSON.stringify({ id: "evt_ok", userId: me.user.id }),
  })
  expect(okWebhook.status).toBe(200)
  const billing = (await (
    await liveApp.request("/api/billing", { headers: { cookie } })
  ).json()) as { subscription: { plan: string } }
  expect(billing.subscription.plan).toBe("pro")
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
