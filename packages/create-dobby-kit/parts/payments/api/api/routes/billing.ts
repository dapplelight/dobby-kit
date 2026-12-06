import { ApiException } from "@dobbykit/server/http"
import { zValidator } from "@dobbykit/server/http/validate"
import { Hono } from "hono"
import { z } from "zod"
import type { AppEnv } from "../app.ts"
import { PLAN_DISPLAY, type PlanDisplay, type PlanId, plans, type Services } from "../services.ts"

const PLAN_IDS = Object.keys(plans) as [PlanId, ...PlanId[]]

const checkoutBody = z.object({
  plan: z.enum(PLAN_IDS),
  interval: z.enum(["month", "year"]).default("month"),
  idempotencyKey: z.string().min(1).max(128).optional(),
  returnUrl: z.string().url().optional(),
})

/**
 * Plans and the signed-in user's entitlement (kit-db entitlements).
 *
 *   GET  /            { subscription, usage }  (the plans themselves are in api/plans.ts)
 *   POST /checkout    { plan, interval?, idempotencyKey?, returnUrl? }
 *                     BILLING=fake (or free plan): switches now.
 *                     BILLING=razorpay|stripe: creates a gateway checkout session.
 */
export const billingRoutes = (s: Services) =>
  new Hono<AppEnv>()
    .get("/", async (c) => {
      const id = c.get("user").id
      const { plan, status, currentPeriodEnd, graceUntil, source } = await s.entitlements.get(id)
      return c.json({
        subscription: { plan, status, currentPeriodEnd, graceUntil, source },
        usage: await s.entitlements.usage(id),
      })
    })
    .post("/checkout", zValidator("json", checkoutBody), async (c) => {
      const user = c.get("user")
      const { plan, interval, idempotencyKey, returnUrl } = c.req.valid("json")
      const display: PlanDisplay = PLAN_DISPLAY[plan]
      const isFree = !display.prices || Object.keys(display.prices).length === 0
      if (s.billingMode === "fake") {
        await s.entitlements.setPlan(user.id, plan, { actor: { type: "user", id: user.id } })
        await s.notifier.notify(user.id, "billing.plan_changed", { plan: display.name }) // @notifications
        return c.json({ plan, checkout: null, cancelAtPeriodEnd: false, effectiveAt: null })
      }
      if (isFree) {
        const current = await s.entitlements.get(user.id)
        if (current.source && current.source.gateway !== "manual") {
          const gw = s.payments.gateway(current.source.gateway)
          const sub = await gw.cancelSubscription(current.source.subscriptionId, {
            atPeriodEnd: true,
          })
          return c.json({
            plan: current.plan,
            checkout: null,
            cancelAtPeriodEnd: true,
            effectiveAt: (sub.currentPeriodEnd ?? current.currentPeriodEnd)?.toISOString() ?? null,
          })
        }
        await s.entitlements.setPlan(user.id, plan, { actor: { type: "user", id: user.id } })
        await s.notifier.notify(user.id, "billing.plan_changed", { plan: display.name }) // @notifications
        return c.json({ plan, checkout: null, cancelAtPeriodEnd: false, effectiveAt: null })
      }
      const price = display.prices?.[interval]
      if (!price)
        throw new ApiException(400, `Plan "${plan}" has no ${interval} price.`, "BAD_REQUEST")
      const gatewayPlanId = s.gatewayPlans[plan]?.[interval]
      if (!gatewayPlanId)
        throw new ApiException(
          400,
          `Plan "${plan}" (${interval}) has no gateway plan id configured.`,
          "BAD_REQUEST",
        )
      if (!s.payments.gateways.length)
        throw new ApiException(
          503,
          `BILLING=${s.billingMode} is enabled, but its gateway credentials are not configured.`,
          "BILLING_NOT_CONFIGURED",
        )
      const gw = s.payments.gateway(s.billingMode)
      if (gw.name === "razorpay") {
        const sub = (await gw.raw("POST", "/subscriptions", {
          plan_id: gatewayPlanId,
          total_count: interval === "year" ? 10 : 120,
          customer_notify: 1,
          notes: { userId: user.id, plan, interval },
        })) as { id?: string; short_url?: string }
        if (!sub.id || !sub.short_url)
          throw new ApiException(502, "Gateway did not return a subscription checkout URL.")
        return c.json({
          plan,
          checkout: { gateway: gw.name, gatewayId: sub.id, url: sub.short_url },
          cancelAtPeriodEnd: false,
          effectiveAt: null,
        })
      }
      if (gw.name === "stripe") {
        const origin = new URL(c.req.url).origin
        const session = (await gw.raw(
          "POST",
          "/checkout/sessions",
          {
            mode: "subscription",
            line_items: [{ price: gatewayPlanId, quantity: 1 }],
            success_url: returnUrl ?? `${origin}/billing?checkout=success`,
            cancel_url: returnUrl ?? `${origin}/billing?checkout=cancelled`,
            client_reference_id: user.id,
            ...(user.email ? { customer_email: user.email } : {}),
            metadata: { userId: user.id, plan, interval },
            subscription_data: { metadata: { userId: user.id, plan, interval } },
          },
          idempotencyKey ? { idempotencyKey } : undefined,
        )) as { id?: string; url?: string }
        if (!session.id || !session.url)
          throw new ApiException(502, "Gateway did not return a checkout session URL.")
        return c.json({
          plan,
          checkout: { gateway: gw.name, gatewayId: session.id, url: session.url },
          cancelAtPeriodEnd: false,
          effectiveAt: null,
        })
      }
      const checkout = await s.payments.checkout({
        amount: price.amount,
        currency: price.currency,
        idempotencyKey:
          idempotencyKey ?? `checkout:${user.id}:${plan}:${interval}:${crypto.randomUUID()}`,
        userId: user.id,
        reference: `${user.id}:${plan}`,
        description: `${display.name} (${interval})`,
        customer: {
          phone: user.phone,
          ...(user.email ? { email: user.email } : {}),
          ...(user.name ? { name: user.name } : {}),
        },
        ...(returnUrl ? { returnUrl } : {}),
        metadata: { userId: user.id, plan, interval },
      })
      if (!checkout.url) throw new ApiException(502, "Gateway did not return a checkout URL.")
      return c.json({
        plan,
        checkout: { gateway: checkout.gateway, gatewayId: checkout.gatewayId, url: checkout.url },
        cancelAtPeriodEnd: false,
        effectiveAt: null,
      })
    })

/** Gateway webhooks: verified, deduped and applied by kit-payments. No session. */
export const billingWebhooks = (s: Services) =>
  new Hono<AppEnv>().post("/:gateway", (c) =>
    s.payments.handleWebhook(c.req.param("gateway"), c.req.raw),
  )
