import { ApiException } from "@dobbykit/server/http"
import { zValidator } from "@dobbykit/server/http/validate"
import { Hono } from "hono"
import { z } from "zod"
import type { AppEnv } from "../app.ts"
import { type PlanId, plans, type Services } from "../services.ts"

const PLAN_IDS = Object.keys(plans) as [PlanId, ...PlanId[]]
const PENDING_CHECKOUT_TTL_SECONDS = 30 * 60

const checkoutBody = z.object({
  plan: z.enum(PLAN_IDS),
  interval: z.enum(["month", "year"]).default("month"),
  idempotencyKey: z.string().min(1).max(128).optional(),
  returnUrl: z.string().url().optional(),
})

type PendingCheckout = {
  plan: PlanId
  interval: "month" | "year"
  gatewayPlanId: string
  gateway: string
  gatewayId: string
  url: string
}

const activeGatewaySources = (current: Awaited<ReturnType<Services["entitlements"]["get"]>>) => {
  const seen = new Set<string>()
  return current.entitlements
    .flatMap((e) => e.sources)
    .filter((src) => {
      if (!src.active || src.gateway === "manual") return false
      const key = `${src.gateway}:${src.subscriptionId}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
}

const parsePendingCheckout = (raw: string | null): PendingCheckout | null => {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as Partial<PendingCheckout>
    if (
      parsed.plan &&
      (parsed.interval === "month" || parsed.interval === "year") &&
      parsed.gatewayPlanId &&
      parsed.gateway &&
      parsed.gatewayId &&
      parsed.url
    ) {
      return parsed as PendingCheckout
    }
  } catch {
    // Ignore malformed cache entries.
  }
  return null
}

/**
 * Plans and the signed-in user's entitlement (kit-db entitlements).
 *
 *   GET  /            { plans, subscription, usage }
 *   POST /checkout    { plan, interval?, idempotencyKey?, returnUrl? }
 *                     BILLING=fake (or free plan): switches now.
 *                     BILLING=razorpay|stripe: creates a gateway checkout session.
 */
export const billingRoutes = (s: Services) => {
  const locks = new Map<string, Promise<unknown>>()
  const withLock = async <T>(key: string, fn: () => Promise<T>): Promise<T> => {
    const prev = locks.get(key) ?? Promise.resolve()
    let release!: () => void
    const gate = new Promise<void>((r) => {
      release = r
    })
    const tail = prev.then(() => gate)
    locks.set(key, tail)
    await prev
    try {
      return await fn()
    } finally {
      release()
      if (locks.get(key) === tail) locks.delete(key)
    }
  }

  return new Hono<AppEnv>()
    .get("/", async (c) => {
      const id = c.get("user").id
      const { plan, status, currentPeriodEnd, graceUntil, source } = await s.entitlements.get(id)
      return c.json({
        plans: s.billingCatalog.publicPlans,
        subscription: { plan, status, currentPeriodEnd, graceUntil, source },
        usage: await s.entitlements.usage(id),
      })
    })
    .post("/checkout", zValidator("json", checkoutBody), async (c) => {
      const user = c.get("user")
      const { plan, interval, idempotencyKey, returnUrl } = c.req.valid("json")
      const catalogPlan = s.billingCatalog.plans[plan]
      const isFree = !catalogPlan.prices || Object.keys(catalogPlan.prices).length === 0
      if (s.billingMode === "fake") {
        await s.entitlements.setPlan(user.id, plan, { actor: { type: "user", id: user.id } })
        await s.notifier.notify(user.id, "billing.plan_changed", { plan: catalogPlan.name }) // @notifications
        return c.json({ plan, checkout: null, cancelAtPeriodEnd: false, effectiveAt: null })
      }
      if (isFree) {
        const current = await s.entitlements.get(user.id)
        const activeSources = activeGatewaySources(current)
        if (activeSources.length > 0) {
          const toCancel = activeSources.filter(
            (src) => src.status !== "cancelled" && src.status !== "expired",
          )
          let latestPeriodEnd: Date | null = current.currentPeriodEnd
          for (const src of toCancel) {
            const gw = s.payments.gateway(src.gateway)
            const sub = await gw.cancelSubscription(src.subscriptionId, { atPeriodEnd: true })
            const end = sub.currentPeriodEnd ?? src.currentPeriodEnd
            if (end && (!latestPeriodEnd || end > latestPeriodEnd)) latestPeriodEnd = end
          }
          await s.kv.delete(`billing:checkout:${user.id}:${s.billingMode}`)
          return c.json({
            plan: current.plan,
            checkout: null,
            cancelAtPeriodEnd: true,
            effectiveAt: latestPeriodEnd?.toISOString() ?? null,
          })
        }
        await s.entitlements.setPlan(user.id, plan, { actor: { type: "user", id: user.id } })
        await s.notifier.notify(user.id, "billing.plan_changed", { plan: catalogPlan.name }) // @notifications
        return c.json({ plan, checkout: null, cancelAtPeriodEnd: false, effectiveAt: null })
      }
      const price = catalogPlan.prices?.[interval]
      if (!price)
        throw new ApiException(400, `Plan "${plan}" has no ${interval} price.`, "BAD_REQUEST")
      const gatewayPlanId = price.gatewayPlanId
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
      const pendingKey = `billing:checkout:${user.id}:${gw.name}`
      const checkout = await withLock(pendingKey, async () => {
        const current = await s.entitlements.get(user.id)
        const recurringSources = activeGatewaySources(current).filter(
          (src) => src.status !== "cancelled" && src.status !== "expired",
        )
        if (recurringSources.length > 0)
          throw new ApiException(
            409,
            "You already have an active subscription. Cancel it before starting a new checkout.",
            "ALREADY_SUBSCRIBED",
          )

        const existing = parsePendingCheckout(await s.kv.get(pendingKey))
        if (
          existing &&
          existing.plan === plan &&
          existing.interval === interval &&
          existing.gatewayPlanId === gatewayPlanId
        ) {
          return {
            gateway: existing.gateway,
            gatewayId: existing.gatewayId,
            url: existing.url,
          }
        }
        if (existing) {
          if (gw.name === "stripe") {
            await gw
              .raw("POST", `/checkout/sessions/${encodeURIComponent(existing.gatewayId)}/expire`)
              .catch(() => {})
          } else if (gw.name === "razorpay") {
            await gw.cancelSubscription(existing.gatewayId).catch(() => {})
          }
          await s.kv.delete(pendingKey)
        }

        let created: { gateway: string; gatewayId: string; url: string }
        if (gw.name === "razorpay") {
          const sub = (await gw.raw("POST", "/subscriptions", {
            plan_id: gatewayPlanId,
            total_count: interval === "year" ? 10 : 120,
            customer_notify: 1,
            notes: { userId: user.id, plan, interval },
          })) as { id?: string; short_url?: string }
          if (!sub.id || !sub.short_url)
            throw new ApiException(502, "Gateway did not return a subscription checkout URL.")
          created = { gateway: gw.name, gatewayId: sub.id, url: sub.short_url }
        } else if (gw.name === "stripe") {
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
          created = { gateway: gw.name, gatewayId: session.id, url: session.url }
        } else {
          const session = await s.payments.checkout({
            amount: price.amount,
            currency: price.currency,
            idempotencyKey:
              idempotencyKey ?? `checkout:${user.id}:${plan}:${interval}:${crypto.randomUUID()}`,
            userId: user.id,
            reference: `${user.id}:${plan}`,
            description: `${catalogPlan.name} (${interval})`,
            customer: {
              phone: user.phone,
              ...(user.email ? { email: user.email } : {}),
              ...(user.name ? { name: user.name } : {}),
            },
            ...(returnUrl ? { returnUrl } : {}),
            metadata: { userId: user.id, plan, interval },
          })
          if (!session.url) throw new ApiException(502, "Gateway did not return a checkout URL.")
          created = { gateway: session.gateway, gatewayId: session.gatewayId, url: session.url }
        }

        const pending: PendingCheckout = {
          plan,
          interval,
          gatewayPlanId,
          ...created,
        }
        await s.kv.set(pendingKey, JSON.stringify(pending), {
          ttlSeconds: PENDING_CHECKOUT_TTL_SECONDS,
        })
        return created
      })

      return c.json({
        plan,
        checkout,
        cancelAtPeriodEnd: false,
        effectiveAt: null,
      })
    })
}

/** Gateway webhooks: verified, deduped and applied by kit-payments. No session. */
export const billingWebhooks = (s: Services) =>
  new Hono<AppEnv>().post("/:gateway", (c) =>
    s.payments.handleWebhook(c.req.param("gateway"), c.req.raw),
  )
