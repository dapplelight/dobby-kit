import { createExtractor, fakeProvider } from "@dobbykit/ai" // @ai
// admin:begin
import { type AdminContext, type Authorize, defineAdmin, roles } from "@dobbykit/db/admin"
// admin:end
import { createAiSpend } from "@dobbykit/db/ai-spend" // @ai
// payments:begin
import { createEntitlements } from "@dobbykit/db/entitlements"
// payments:end
import { createGrowth } from "@dobbykit/db/growth" // @growth
import { createOfferings } from "@dobbykit/db/offerings" // @paywalls
// orgs:begin
import { createOrgs } from "@dobbykit/db/orgs"
// orgs:end
// privacy:begin
import { createPrivacy } from "@dobbykit/db/privacy"
// privacy:end
// payments:begin
import { createPayments, type PaymentGateway, sqlStore } from "@dobbykit/payments"
import { razorpay } from "@dobbykit/payments/razorpay"
import { stripe } from "@dobbykit/payments/stripe"
// payments:end
import type { KeyValue } from "@dobbykit/server/adapters"
// auth:begin
import { kvRateLimitStore } from "@dobbykit/server/adapters"
// auth:end
// account:begin
import { kvApiKeyStore } from "@dobbykit/server/auth/api-keys"
// account:end
import type { ClientLoginOptions } from "@dobbykit/server/auth/client-login" // @mobile
// auth:begin
import { devSmsSender, type SmsSender } from "@dobbykit/server/auth/otp"
import { kvSessionStore } from "@dobbykit/server/auth/sessions"
// auth:end
import { expoPushSender } from "@dobbykit/server/notify/channels" // @mobile
// notifications:begin
import {
  CHANNELS,
  type Channel,
  createNotifier,
  defineTemplates,
  kvNotifyStore,
  type Senders,
  type Templates,
} from "@dobbykit/server/notify/notifier"
// notifications:end
import type { LevelSetting } from "@dobbykit/server/observability/logger"
// notifications:begin
import { eq } from "drizzle-orm"
import { z } from "zod"
// notifications:end
import type { Db } from "./db/index.ts"
import * as schema from "./db/schema.ts" // @notifications|payments|privacy|growth|orgs|admin|ai
import { env } from "./env.ts" // @auth
import { PLAN_DISPLAY, type PlanDisplay, type PlanId, plans } from "./plans.ts" // @payments
import { createAppWorkflows } from "./workflows.ts" // @workflows
// payments:begin

export { PLAN_DISPLAY, type PlanDisplay, type PlanId, plans } from "./plans.ts"
// payments:end
// privacy:begin

/** DPDP consent purposes the privacy screen lists. Bump NOTICE_VERSION when the notice text changes. */
export const PURPOSES = [
  {
    id: "product-email",
    label: "Product updates by email",
    description: "New features, once a month",
  },
  {
    id: "analytics",
    label: "Usage analytics",
    description: "Which screens you use, to improve them",
  },
] as const
export const NOTICE_VERSION = "2026-01-01"
// privacy:end
// notifications:begin

/**
 * In-app notification templates. To send an event by email, SMS or WhatsApp too,
 * give it that variant here and add that sender to `senders` below; the settings
 * screen then shows the switch.
 */
export const templates = defineTemplates({
  "account.welcome": {
    category: "account",
    data: z.object({ name: z.string() }),
    en: {
      inApp: {
        title: () => "Welcome",
        body: (d) => `Hi ${d.name}, your account is ready. Add your name in Account.`,
        link: () => "/account",
      },
    },
  },
  // payments:begin
  "billing.plan_changed": {
    category: "billing",
    data: z.object({ plan: z.string() }),
    en: {
      inApp: {
        title: () => "Plan changed",
        body: (d) => `You are now on ${d.plan}.`,
        link: () => "/billing",
      },
    },
  },
  // payments:end
})

/**
 * The preference switches each category may offer: a channel needs a sender
 * (in-app needs none) and a message in one of the category's templates. Any
 * other switch would promise a message that never arrives.
 * ponytail: reads the `en` variants; add the user's locale if `recipients` returns one.
 */
export function offeredChannels(all: Templates, senders: Senders): Record<string, Channel[]> {
  const list = Object.values(all)
  // In app first: the screen's columns follow this order.
  const order: Channel[] = ["inApp", ...CHANNELS.filter((c) => c !== "inApp")]
  return Object.fromEntries(
    list.map(({ category }) => [
      category,
      order.filter(
        (c) =>
          (c === "inApp" || senders[c]) && list.some((t) => t.category === category && t.en[c]),
      ),
    ]),
  )
}
// notifications:end

/**
 * Where the client IP comes from: server.ts overwrites x-forwarded-for with the
 * socket's address, so one hop. Behind your own proxy, see server.ts. Behind
 * Cloudflare with the origin firewalled to Cloudflare's IP ranges, use
 * `{ cloudflare: { originLocked: true } }`; plain `"cloudflare"` is believed only
 * on Workers, because anywhere else a client can send `cf-connecting-ip` itself.
 */
export const TRUST = { forwardedHops: 1 } as const
// admin:begin

/** Users' columns only an admin may set: who someone is, and what they may do. */
const ADMIN_ONLY_USER_COLUMNS = ["role", "phone"]
const byRole = roles()

/**
 * kit-db's DEFAULT_ROLES (admin: all; staff: all but delete; readonly:
 * look), except that only an admin writes a user's role or phone, so staff
 * cannot promote themselves or take over an account.
 */
const adminAuthorize: Authorize<AdminContext> = (ctx, check) =>
  check.table === "users" &&
  ctx.role !== "admin" &&
  Object.keys(check.input ?? {}).some((k) => ADMIN_ONLY_USER_COLUMNS.includes(k))
    ? false
    : byRole(ctx, check)
// admin:end

export type Deps = {
  db: Db
  /** Raw SQL with `?` placeholders, for kit-payments' store. */
  query: (sql: string, params: unknown[]) => Record<string, unknown>[]
  kv: KeyValue
  // auth:begin
  /** Sends one-time codes. Default: printed to the console, development only. */
  sms?: SmsSender
  // auth:end
  // payments:begin
  /** Payment gateways override (e.g. a stub in tests). Default: from BILLING env vars. */
  gateways?: PaymentGateway[]
  /** Billing catalog config override (e.g. in tests). Default: from BILLING_* env vars. */
  billing?: {
    currency?: string
    proMonthlyId?: string
    proMonthlyAmount?: number
    proYearlyId?: string
    proYearlyAmount?: number
    proLegacyIds?: string[]
  }
  // payments:end
  /** Request logs, spans and health routes. Absent: none of them, and no /health. */
  observability?: ObservabilityConfig
}

export type ObservabilityConfig = {
  /** Set on every log line and span as the service name. */
  serviceName: string
  /** Log level. Default "info". */
  level?: LevelSetting
  /**
   * Fields added to every log line, e.g. the trace id of the active span:
   * `() => ({ traceId: trace.getActiveSpan()?.spanContext().traceId })` with
   * `trace` from `@opentelemetry/api`. Default: none.
   */
  mixin?: () => Record<string, unknown>
}

/** Everything the routes use, built once per process. */
// auth:begin
export function createServices({ db, query, kv, sms, gateways, billing }: Deps) { // @payments
export function createServices({ db, kv, sms }: Deps) { // @!payments
// auth:end
export function createServices({ db, kv }: Deps) { // @!auth
  const orm = db.orm
  // auth:begin
  const sessions = {
    cookieName: "session",
    secret: env.SESSION_SECRET,
    store: kvSessionStore(kv),
    // The mobile app sends `Authorization: Bearer`; the web app's cookie still works. // @mobile
    bearer: true, // @mobile
  }
  const rateLimit = kvRateLimitStore(kv)
  const otp = {
    kv,
    secret: env.OTP_SECRET,
    // devSmsSender throws in staging and production: plug in a real sender
    // there, e.g. smsSenderFor(msg91Sms({ ... }), { ... }) from notify/channels.
    sender: sms ?? devSmsSender({ appEnv: env.APP_ENV }),
    rateLimit,
  }
  // auth:end
  // mobile:begin
  // The mobile app signs in with a phone code too, then holds a token pair
  // instead of the cookie (routes/auth.ts, routes/mobile.ts). No device or
  // browser flow is mounted, so the verification page is never shown.
  const clientLogin: ClientLoginOptions = {
    sessions,
    kv,
    rateLimit,
    clients: { mobile: {} },
    verificationUri: "",
  }
  // Each user's Expo push tokens, newest last, in the kv table.
  // ponytail: read-modify-write per user; a table with a unique token column at scale.
  // A token belongs to one user at a time (push-owner:<token>): when another
  // account turns push on from the same phone, the previous owner loses it,
  // even if their sign-out never reached the server.
  const pushKey = (userId: string) => `push-tokens:${userId}`
  const ownerKey = (token: string) => `push-owner:${token}`
  const dropFrom = async (userId: string, token: string) => {
    const kept = (await pushTokens.list(userId)).filter((t) => t !== token)
    await kv.set(pushKey(userId), JSON.stringify(kept))
  }
  const pushTokens = {
    async list(userId: string): Promise<string[]> {
      return JSON.parse((await kv.get(pushKey(userId))) ?? "[]") as string[]
    },
    async add(userId: string, token: string) {
      const previous = await kv.get(ownerKey(token))
      if (previous && previous !== userId) await dropFrom(previous, token)
      await kv.set(ownerKey(token), userId)
      const kept = (await pushTokens.list(userId)).filter((t) => t !== token)
      await kv.set(pushKey(userId), JSON.stringify([...kept, token].slice(-10)))
    },
    async remove(token: string, userId: string) {
      await dropFrom(userId, token)
      if ((await kv.get(ownerKey(token))) === userId) await kv.delete(ownerKey(token))
    },
  }
  const push = expoPushSender({
    tokens: pushTokens.list,
    removeToken: pushTokens.remove,
    ...(env.EXPO_ACCESS_TOKEN ? { accessToken: env.EXPO_ACCESS_TOKEN } : {}),
  })
  // mobile:end
  // notifications:begin
  const senders: Senders = { push } // a template with a push variant reaches the phone // @mobile
  const senders: Senders = {} // @!mobile
  const notifier = createNotifier({
    channels: senders,
    templates,
    store: kvNotifyStore(kv),
    recipients: async (id) => {
      const u = orm.select().from(schema.users).where(eq(schema.users.id, id)).get()
      return u ? { phone: u.phone, ...(u.email ? { email: u.email } : {}) } : null
    },
  })
  // notifications:end
  // payments:begin
  const billingMode = gateways ? (gateways[0]?.name ?? "fake") : env.BILLING
  const proMonthlyId = (billing?.proMonthlyId ?? env.BILLING_PRO_MONTHLY_ID)?.trim() || undefined
  const proYearlyId = (billing?.proYearlyId ?? env.BILLING_PRO_YEARLY_ID)?.trim() || undefined
  const proLegacyIds = (
    billing?.proLegacyIds ??
    env.BILLING_PRO_LEGACY_IDS.split(",")
      .map((id) => id.trim())
      .filter(Boolean)
  )
    .map((id) => id.trim())
    .filter(Boolean)
  const billingCurrency = (billing?.currency ?? env.BILLING_CURRENCY).toUpperCase()
  const proMonthlyAmount = billing?.proMonthlyAmount ?? env.BILLING_PRO_MONTHLY_AMOUNT
  const proYearlyAmount = billing?.proYearlyAmount ?? env.BILLING_PRO_YEARLY_AMOUNT

  if (billingMode === "fake" && (env.APP_ENV === "production" || env.APP_ENV === "staging"))
    throw new Error(`BILLING=fake switches plans for free; not allowed in ${env.APP_ENV}.`)
  if (billingMode !== "fake" && !proMonthlyId)
    throw new Error(
      `BILLING=${billingMode} requires BILLING_PRO_MONTHLY_ID (a real gateway plan or price id).`,
    )

  type CatalogPrice = { amount: number; currency: string; gatewayPlanId?: string }
  type CatalogPlan = Omit<PlanDisplay, "prices"> & {
    prices?: Partial<Record<"month" | "year", CatalogPrice>>
  }
  const proPrices: Partial<Record<"month" | "year", CatalogPrice>> = {
    month: {
      amount: proMonthlyAmount,
      currency: billingCurrency,
      ...(proMonthlyId ? { gatewayPlanId: proMonthlyId } : {}),
    },
    ...(proYearlyId
      ? {
          year: {
            amount: proYearlyAmount,
            currency: billingCurrency,
            gatewayPlanId: proYearlyId,
          },
        }
      : {}),
  }
  const catalogPlans: Record<PlanId, CatalogPlan> = {
    free: { name: PLAN_DISPLAY.free.name, description: PLAN_DISPLAY.free.description },
    pro: {
      name: PLAN_DISPLAY.pro.name,
      description: PLAN_DISPLAY.pro.description,
      prices: proPrices,
    },
  }
  const publicPlans: Record<PlanId, PlanDisplay> = {
    free: { name: catalogPlans.free.name, description: catalogPlans.free.description },
    pro: {
      name: catalogPlans.pro.name,
      description: catalogPlans.pro.description,
      prices: {
        ...(proPrices.month
          ? { month: { amount: proPrices.month.amount, currency: proPrices.month.currency } }
          : {}),
        ...(proPrices.year
          ? { year: { amount: proPrices.year.amount, currency: proPrices.year.currency } }
          : {}),
      },
    },
  }
  const billingCatalog = { plans: catalogPlans, publicPlans }
  // Historical gateway plan/price ids stay mapped to Pro independently of the
  // active checkout ids so existing subscribers' renewals remain recognized.
  const billingPlans: Record<string, PlanId> = {
    ...Object.fromEntries(proLegacyIds.map((id) => [id, "pro" as const])),
    ...(proMonthlyId ? { [proMonthlyId]: "pro" } : {}),
    ...(proYearlyId ? { [proYearlyId]: "pro" } : {}),
  }
  const billingSubjectOf = (event: { raw?: unknown }) => {
    const raw = event.raw as
      | {
          payload?: { subscription?: { entity?: { notes?: { userId?: string } } } }
          data?: { object?: { metadata?: { userId?: string } } }
        }
      | undefined
    return raw?.payload?.subscription?.entity?.notes?.userId ?? raw?.data?.object?.metadata?.userId
  }
  const entitlements = createEntitlements(db, {
    plans,
    default: "free",
    tables: schema,
    // Gateway plan/price ids → your plans, shared with checkout below.
    billing: {
      plans: billingPlans,
      subjectOf: billingSubjectOf,
    },
  })
  let configuredGateways: PaymentGateway[]
  if (gateways) {
    configuredGateways = gateways
  } else if (env.BILLING === "razorpay") {
    if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET || !env.RAZORPAY_WEBHOOK_SECRET)
      throw new Error(
        "BILLING=razorpay requires RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET and RAZORPAY_WEBHOOK_SECRET.",
      )
    configuredGateways = [
      razorpay({
        keyId: env.RAZORPAY_KEY_ID,
        keySecret: env.RAZORPAY_KEY_SECRET,
        webhookSecret: env.RAZORPAY_WEBHOOK_SECRET,
      }),
    ]
  } else if (env.BILLING === "stripe") {
    if (!env.STRIPE_SECRET_KEY || !env.STRIPE_WEBHOOK_SECRET)
      throw new Error("BILLING=stripe requires STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET.")
    configuredGateways = [
      stripe({
        secretKey: env.STRIPE_SECRET_KEY,
        webhookSecret: env.STRIPE_WEBHOOK_SECRET,
      }),
    ]
  } else {
    configuredGateways = []
  }
  const payments = createPayments({
    gateways: configuredGateways,
    db: sqlStore({ query: async (s, p) => query(s, p) }, { dialect: "sqlite" }),
    // Each subscription event moves the subject's plan; subscription checkout
    // attaches userId in notes/metadata so webhooks resolve the subject.
    onEvent: async (event) => {
      const result = await entitlements.applyBillingEvent(event)
      if (!result.applied && result.reason === "unknown_plan") {
        throw new Error(`Retryable billing event ${event.gateway}/${event.id}: ${result.reason}`)
      }
      const userId = billingSubjectOf(event)
      const stripeObject = (event.raw as { data?: { object?: { object?: string; id?: string } } })
        ?.data?.object
      const checkoutId =
        event.gateway === "stripe" && stripeObject?.object === "checkout.session"
          ? stripeObject.id
          : event.subscriptionId
      if (userId && checkoutId) {
        // Match the current row when deleting, in case a checkout replaced it during inbox replay.
        query(
          `DELETE FROM kv WHERE key = ?
           AND CASE WHEN json_valid(value) THEN json_extract(value, '$.gatewayId') END = ?`,
          [`billing:checkout:${userId}:${event.gateway}`, checkoutId],
        )
      }
    },
  })
  // payments:end
  // ai:begin
  // Spend per user and for the app, per UTC day and month, in cost units
  // (1,000,000 = one US dollar). A cap an admin sets wins over these.
  const aiSpend = createAiSpend(db, {
    tables: { usageCounters: schema.usageCounters, aiSpendCaps: schema.spendCaps },
    caps: { user: { day: env.AI_CAP_USER_DAY }, global: { month: env.AI_CAP_GLOBAL_MONTH } },
  })
  const ai = createExtractor({
    // A canned answer, so /api/ai runs with no key and no network. Put a real
    // provider here (see README, "AI"); its pricing is what the caps count.
    providers: [
      {
        ...fakeProvider((input: string) => ({ summary: input.slice(0, 80) })),
        pricing: { perCallUsd: 0.001 },
      },
    ],
    // Checks the caps before each call and charges its cost after.
    ledger: aiSpend.ledger,
  })
  // ai:end
  return {
    db,
    orm,
    kv,
    // auth:begin
    sessions,
    rateLimit,
    otp,
    // auth:end
    // mobile:begin
    clientLogin,
    pushTokens,
    push,
    // mobile:end
    apiKeys: kvApiKeyStore(kv), // @account
    notifier, // @notifications
    offered: offeredChannels(templates, senders), // @notifications
    // payments:begin
    billingMode,
    billingCatalog,
    entitlements,
    payments,
    // payments:end
    // privacy:begin
    privacy: createPrivacy(db, {
      tables: schema,
      // What export covers and erasure deletes, children before parents.
      userTables: [schema.feedback, [schema.users, schema.users.id]], // @growth
      userTables: [[schema.users, schema.users.id]], // @!growth
      respondWithinMs: 30 * 86_400_000,
    }),
    // privacy:end
    growth: createGrowth(db, { tables: schema }), // @growth
    // ai:begin
    aiSpend,
    ai,
    // ai:end
    // Offerings and placements: what each paywall sells (api/routes/paywall.ts). // @paywalls
    offerings: createOfferings(db, { tables: schema, plans }), // @paywalls
    workflows: createAppWorkflows(db), // @workflows
    // orgs:begin
    // Orgs, roles (owner, admin, member) and invites. Add roles with
    // `roles: defineRoles({ ...DEFAULT_ORG_ROLES, ... })`.
    orgs: createOrgs(db, { tables: schema }),
    /** The org switch cookie: Secure everywhere but local http. */
    orgCookie: { secure: env.APP_ENV !== "development" },
    // orgs:end
    // admin:begin
    admin: defineAdmin(schema, {
      authorize: adminAuthorize,
      // Per table by SQL name: search, readonly, hidden columns, row actions.
      tables: {
        kv: false,
        idempotency_keys: false,
        // These change through their own APIs, which keep them consistent: read only here. // @ai|paywalls|workflows
        ai_spend_caps: { ops: ["list", "get"] }, // @ai
        offerings: { ops: ["list", "get"] }, // @paywalls
        placements: { ops: ["list", "get"] }, // @paywalls
        workflow_runs: { ops: ["list", "get"] }, // @workflows
        workflow_steps: { ops: ["list", "get"] }, // @workflows
      },
    }),
    // admin:end
  }
}

export type Services = ReturnType<typeof createServices>
// payments:begin

/**
 * Retry failed or pending payment webhooks on a schedule. Skips a tick if the
 * previous run is still in flight; returns a stop function.
 */
export function startPaymentInbox(
  payments: Pick<Services["payments"], "processInbox">,
  options: { intervalMs?: number; onError?: (err: unknown) => void } = {},
): () => void {
  const intervalMs = options.intervalMs ?? 60_000
  const onError = options.onError ?? ((err: unknown) => console.error("payments inbox:", err))
  let running = false
  const tick = () => {
    if (running) return
    running = true
    void payments
      .processInbox()
      .catch(onError)
      .finally(() => {
        running = false
      })
  }
  tick()
  const timer = setInterval(tick, intervalMs)
  return () => clearInterval(timer)
}
// payments:end
