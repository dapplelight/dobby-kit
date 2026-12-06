import { createEnv } from "@dobbykit/server/env"
import { z } from "zod"

// Every var and secret the API reads, declared once. Read them as `env.KEY`,
// never from process.env directly. Bun loads the env file on its own;
// create-dobby-kit wrote one with fresh secrets. It is gitignored, so set
// these on your host too.
const baseEnvSchema = z.object({ // @payments
export const envSchema = z.object({ // @!payments
  APP_ENV: z.enum(["development", "staging", "production"]).default("development"),
  PORT: z.coerce.number().default(3000),
  /** The SQLite file. ":memory:" for a throwaway database. */
  DATABASE_PATH: z.string().default("data/app.db"),
  // auth:begin
  /** Signs session cookies. 32+ random characters, different per environment. */
  SESSION_SECRET: z.string().min(32),
  /** Keys the stored one-time-code hashes. 32+ random characters. */
  OTP_SECRET: z.string().min(32),
  /** Comma-separated phone numbers (E.164) that get the admin role on sign-in. */
  ADMIN_PHONES: z.string().default(""),
  // auth:end
  // mobile:begin
  /** Expo push access token, needed once push security is on in the Expo project. */
  EXPO_ACCESS_TOKEN: z.string().optional(),
  // mobile:end
  // payments:begin
  /**
   * "fake": Upgrade switches the plan at once and no money moves. Refused in
   * staging and production. "razorpay" or "stripe": real checkout and webhooks
   * through kit-payments (see README).
   */
  BILLING: z.enum(["fake", "razorpay", "stripe"]).default("fake"),
  // payments:end
  // orgs:begin
  /**
   * Your app's own domain, e.g. "app.example.com": then acme.app.example.com
   * opens the org with slug "acme". Hosts outside it are looked up as an
   * org's custom domain (Org settings). Unset, the org comes from the
   * x-org header or the switch cookie, which is all local development needs.
   */
  ORG_ROOT_DOMAIN: z.string().optional(),
  // orgs:end
  /**
   * "on": JSON request logs, a span per request and /health/live and
   * /health/ready (server.ts). Off by default. See observability in app.ts.
   */
  OBSERVABILITY: z.enum(["on", "off"]).default("off"),
  // payments:begin
  RAZORPAY_KEY_ID: z.string().optional(),
  RAZORPAY_KEY_SECRET: z.string().optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional(),
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  /**
   * Active gateway plan/price id for Pro monthly checkout (e.g. Stripe
   * `price_...` or Razorpay `plan_...`). Required when BILLING is "razorpay"
   * or "stripe".
   */
  BILLING_PRO_MONTHLY_ID: z.string().optional(),
  /**
   * Optional active gateway plan/price id for Pro yearly checkout. When set,
   * yearly billing is exposed in the billing catalog and checkout route.
   */
  BILLING_PRO_YEARLY_ID: z.string().optional(),
  /**
   * Comma-separated historical gateway plan/price ids that still map to Pro
   * in billing.plans so existing subscribers' renewals remain recognized
   * after rotating BILLING_PRO_MONTHLY_ID or BILLING_PRO_YEARLY_ID.
   */
  BILLING_PRO_LEGACY_IDS: z.string().default(""),
  /**
   * Catalog currency (ISO 4217) and Pro prices in minor units (paise/cents)
   * served by GET /api/billing and used by checkout. Keep these aligned with
   * the gateway plan/price ids above.
   */
  BILLING_CURRENCY: z.string().min(3).max(3).default("INR"),
  BILLING_PRO_MONTHLY_AMOUNT: z.coerce.number().int().positive().default(49900),
  BILLING_PRO_YEARLY_AMOUNT: z.coerce.number().int().positive().default(499000),
  // payments:end
  // ai:begin
  /**
   * AI spend caps in cost units (1,000,000 = one US dollar): per user per UTC
   * day, and for the whole app per month. A cap stored in ai_spend_caps wins.
   */
  AI_CAP_USER_DAY: z.coerce.number().int().min(0).default(200_000),
  AI_CAP_GLOBAL_MONTH: z.coerce.number().int().min(0).default(50_000_000),
  // ai:end
  // mcp:begin
  /** The MCP endpoint at /mcp (api/app.ts). "off" answers it with a 404. */
  MCP: z.enum(["on", "off"]).default("on"),
  // mcp:end
})
// payments:begin

export const envSchema = baseEnvSchema.superRefine((data, ctx) => {
  if (
    (data.BILLING === "razorpay" || data.BILLING === "stripe") &&
    !data.BILLING_PRO_MONTHLY_ID?.trim()
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["BILLING_PRO_MONTHLY_ID"],
      message: `BILLING=${data.BILLING} requires BILLING_PRO_MONTHLY_ID (a real gateway plan or price id).`,
    })
  }
})
// payments:end

export type Env = z.infer<typeof envSchema>

/** Validated on first read, not at import. */
export const env = createEnv(envSchema)
