/**
 * Payments from kit-payments: Razorpay for INR, Stripe for the rest, a
 * webhook inbox that dedupes and applies events in order, and a ledger.
 * Added by `dobby-kit add payments`.
 *
 * Gateways post to /webhooks/razorpay and /webhooks/stripe. Charge with
 * `paymentsFor(c).checkout({ amount, currency, idempotencyKey, reference, userId })`.
 * Records live in D1 (binding "DB"); create the tables from
 * `paymentsSchema("sqlite")`.
 *
 * A webhook whose apply fails still answers 200, so only `paymentsCron` retries
 * it: it is the Worker's `scheduled` handler, with a cron trigger in
 * wrangler.jsonc.
 */

import { createPayments, sqlStore } from "@dobbykit/payments"
import { razorpay } from "@dobbykit/payments/razorpay"
import { stripe } from "@dobbykit/payments/stripe"
import { initRuntimeEnv } from "@dobbykit/server/env"
import { type Context, Hono } from "hono"
import { env } from "../env.ts"

type D1 = {
  prepare(sql: string): { bind(...params: unknown[]): { all(): Promise<{ results: unknown[] }> } }
}

/** Per request: configs never read env at import. */
export const paymentsFor = (c: Pick<Context, "env">) =>
  createPayments({
    gateways: [
      razorpay({
        keyId: env.RAZORPAY_KEY_ID,
        keySecret: env.RAZORPAY_KEY_SECRET,
        webhookSecret: env.RAZORPAY_WEBHOOK_SECRET,
      }),
      stripe({ secretKey: env.STRIPE_SECRET_KEY, webhookSecret: env.STRIPE_WEBHOOK_SECRET }),
    ],
    route: (i) => (i.currency === "INR" ? "razorpay" : "stripe"),
    fallback: true, // on an outage only, never on a decline
    db: sqlStore(
      {
        query: async (sql, params) =>
          (
            await (c.env.DB as D1)
              .prepare(sql)
              .bind(...params)
              .all()
          ).results as never,
      },
      { dialect: "sqlite" },
    ),
  })

/** The cron job: apply pending webhook events and retry failed ones. */
export async function paymentsCron(_event: unknown, bindings: Record<string, unknown>) {
  initRuntimeEnv(bindings)
  await paymentsFor({ env: bindings }).processInbox()
}

/** Outside /api, so the CSRF guard and rate limit there do not refuse gateways. */
export const paymentsRoutes = () =>
  new Hono().post("/:gateway", (c) =>
    paymentsFor(c).handleWebhook(c.req.param("gateway"), c.req.raw),
  )
