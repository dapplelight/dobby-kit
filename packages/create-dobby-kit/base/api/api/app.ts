// auth:begin
import { sessionRoutes } from "@dobbykit/server/auth/hono"
// auth:end
// orgs:begin
import { maskPhone } from "@dobbykit/server/auth/otp"
// orgs:end
import { errorHandler } from "@dobbykit/server/http"
import { adminRoutes } from "@dobbykit/server/http/admin" // @admin
// ai:begin
import { aiSpendAdminRoutes, requireAiSpend } from "@dobbykit/server/http/ai-spend" // @admin
import { requireAiSpend } from "@dobbykit/server/http/ai-spend" // @!admin
// ai:end
import { ApiException } from "@dobbykit/server/http/errors" // @admin
// orgs:begin
import { orgRoutes, tenant } from "@dobbykit/server/http/orgs"
// orgs:end
import { workflowRoutes } from "@dobbykit/server/http/workflows" // @workflows
// mcp:begin
import { appTools } from "@dobbykit/server/mcp"
import { mountMcp } from "@dobbykit/server/mcp/hono"
// mcp:end
import { csrfMiddleware } from "@dobbykit/server/middleware/csrf"
import { memoryStore, rateLimit } from "@dobbykit/server/middleware/rate-limit"
import { requestId } from "@dobbykit/server/middleware/request-id"
import { healthRoutes } from "@dobbykit/server/observability/health"
import { createLogger } from "@dobbykit/server/observability/logger"
import { requestLog } from "@dobbykit/server/observability/request-log"
import { traceMiddleware } from "@dobbykit/server/observability/trace"
// orgs:begin
import { inArray } from "drizzle-orm"
// orgs:end
import { Hono } from "hono"
// auth:begin
import { type User, users } from "./db/schema.ts" // @orgs
import type { User } from "./db/schema.ts" // @!orgs
// auth:end
import { env } from "./env.ts"
import { accountRoutes } from "./routes/account.ts" // @auth
import { aiRoutes } from "./routes/ai.ts" // @ai
import { authRoutes, requireUser } from "./routes/auth.ts" // @auth
// payments:begin
import { billingRoutes, billingWebhooks } from "./routes/billing.ts"
// payments:end
import { mobileRoutes } from "./routes/mobile.ts" // @mobile
// notifications:begin
import { notificationRoutes } from "./routes/notifications.ts"
// notifications:end
// paywalls:begin
import { paywallAdminRoutes, paywallRoutes } from "./routes/paywall.ts" // @admin
import { paywallRoutes } from "./routes/paywall.ts" // @!admin
// paywalls:end
// privacy:begin
import { privacyRoutes } from "./routes/privacy.ts"
// privacy:end
// auth:begin
import { createServices, type Deps, type Services, TRUST } from "./services.ts" // @payments
import { createServices, type Deps, TRUST } from "./services.ts" // @!payments
// auth:end
import { approvalRequest } from "./workflows.ts" // @workflows
import { type Deps, TRUST } from "./services.ts" // @!auth

export type AppEnv = { Variables: { reqId: string; user: User } } // @auth
export type AppEnv = { Variables: { reqId: string } } // @!auth

// auth:begin
/** Paths that need a signed-in user. Everything else under /api is public. */
const SIGNED_IN = [
  "/api/account", // the user, profile and API keys
  "/api/notifications", // the inbox // @notifications
  "/api/privacy", // consent and data requests // @privacy
  "/api/billing", // plan and checkout // @payments
  "/api/admin", // the operator's admin API // @admin
  "/api/ai", // AI calls, within the spend caps // @ai
  "/api/paywall", // the paywall for a placement // @paywalls
  "/api/workflows", // workflow runs and approvals // @workflows
  "/api/mobile/push", // the phone's push token, a test push // @mobile
]
// auth:end

/** Probes stay out of spans and logs. */
const HEALTH_PATHS = ["/health/live", "/health/ready"]

// orgs:begin
/** An invite link can be looked at before signing in; everything else under /api/orgs needs a user. */
const INVITE_PREVIEW = /^\/api\/orgs\/invites\/[^/]+$/
// orgs:end

/**
 * The API. server.ts serves it (and the built web app) under Bun; tests call
 * `createApp(deps).request(...)` with an in-memory database.
 */
// payments:begin
export function createApp(deps: Deps, services?: Services) {
  const s = services ?? createServices(deps)
  // payments:end
  // !payments:begin
export function createApp(deps: Deps) {
  const s = createServices(deps) // @auth
  // !payments:end
  const base = new Hono<AppEnv>().use("*", requestId())
  // Off unless server.ts passes `observability` (OBSERVABILITY=on): then a span
  // and a JSON log line pair per request, both carrying the trace id, and
  // /health/live and /health/ready below. Without an OpenTelemetry SDK the
  // spans are no-ops; Dobby Kit adds no exporter (see the observability guide).
  const obs = deps.observability
  if (obs) {
    const log = createLogger({
      level: obs.level ?? "info",
      base: { service: obs.serviceName },
      mixin: obs.mixin,
    })
    base.use("*", traceMiddleware({ serviceName: obs.serviceName, skipPaths: HEALTH_PATHS }))
    base.use("*", requestLog({ logger: log, skipPaths: HEALTH_PATHS, slowMs: 1000 }))
  }
  // Blocks cross-site form posts riding the session cookie. The web app is
  // served from this same origin, so nothing else needs trusting.
  base.use("/api/*", csrfMiddleware()) // @!mobile|payments
  // mobile|payments:begin
  // Skip CSRF on routes that never read the session cookie.
  const csrf = csrfMiddleware()
  base.use("/api/*", (c, next) => {
    if (c.req.path === "/api/mobile/token" || c.req.path === "/api/mobile/revoke") return next() // @mobile
    if (c.req.path.startsWith("/api/webhooks/")) return next() // @payments
    return csrf(c, next)
  })
  // mobile|payments:end
  base.use("/api/*", rateLimit<AppEnv>({ store: memoryStore(), trust: TRUST, max: 300 }))
  // auth:begin
  for (const path of SIGNED_IN) base.use(`${path}/*`, requireUser(s))
  // auth:end
  // ai:begin
  // Over the caller's or the app's AI spend cap: 429 with Retry-After, before
  // the route runs (caps in api/env.ts and the ai_spend_caps table).
  base.use(
    "/api/ai/*",
    requireAiSpend({
      spend: s.aiSpend,
      subject: (c) => ({ userId: (c.get("user" as never) as User).id }),
    }),
  )
  // ai:end
  // orgs:begin
  const gate = requireUser(s)
  base.use("/api/orgs/*", (c, next) =>
    c.req.method === "GET" && INVITE_PREVIEW.test(c.req.path) ? next() : gate(c, next),
  )
  // Which org a request is for: the custom domain, a subdomain of
  // ORG_ROOT_DOMAIN, the x-org header, or the cookie the switcher sets. It
  // grants nothing: /api/orgs checks membership on every call.
  base.use("/api/*", tenant({ orgs: s.orgs, rootDomain: env.ORG_ROOT_DOMAIN }))
  // orgs:end

  const app = base
    .get("/api/health", (c) => c.json({ ok: true }))
    // auth:begin
    .route("/api/auth", authRoutes(s))
    .route("/api/sessions", sessionRoutes(s.sessions))
    .route("/api/account", accountRoutes(s))
    // auth:end
    .route("/api/mobile", mobileRoutes(s)) // @mobile
    // notifications:begin
    .route("/api/notifications", notificationRoutes(s))
    // notifications:end
    // privacy:begin
    .route("/api/privacy", privacyRoutes(s))
    // privacy:end
    // payments:begin
    .route("/api/billing", billingRoutes(s))
    .route("/api/webhooks", billingWebhooks(s))
    // payments:end
    .route("/api/ai", aiRoutes(s)) // @ai
    .route("/api/paywall", paywallRoutes(s)) // @paywalls
    // workflows:begin
    // Durable workflows (api/workflows.ts): anyone signed in may start an
    // approval request and decide the ones waiting on them; admins see every run.
    .route(
      "/api/workflows",
      workflowRoutes({
        workflows: s.workflows,
        subject: (c) => (c.get("user" as never) as User).id,
        isAdmin: (c) => (c.get("user" as never) as User).role === "admin",
        canStart: (_c, workflow) => workflow === approvalRequest.name,
      }),
    )
    // workflows:end
    // orgs:begin
    // Orgs: switch, settings, members, invites (kit-server orgRoutes).
    // Guard your own org routes the same way: orgGuards({ orgs: s.orgs, userId })
    // .requirePermission("projects:write"), then scoped(s.db, { orgId: currentTenant(c).id }).
    .route(
      "/api/orgs",
      orgRoutes({
        orgs: s.orgs,
        userId: (c) => (c.get("user" as never) as User | undefined)?.id,
        cookieOptions: s.orgCookie,
        // Members are shown by name, else a masked phone.
        users: async (ids) =>
          Object.fromEntries(
            s.orm
              .select()
              .from(users)
              .where(inArray(users.id, ids))
              .all()
              .map((u) => [u.id, { name: u.name ?? maskPhone(u.phone) }]),
          ),
      }),
    )
    // orgs:end
    // admin:begin
    // ai:begin
    // AI spend for admins: usage, top spenders, and caps per user or for the app.
    .route(
      "/api/admin/ai-spend",
      aiSpendAdminRoutes({
        spend: s.aiSpend,
        authorize: (c) => (c.get("user" as never) as User).role === "admin",
        actor: (c) => ({ type: "user", id: (c.get("user" as never) as User).id }),
      }),
    )
    // ai:end
    // Publishing offerings and pointing placements at them. // @paywalls
    .route("/api/admin/paywalls", paywallAdminRoutes(s)) // @paywalls
    // The operator's admin API over every org (kit-db defineAdmin, config
    // in services.ts): platform roles readonly, staff and admin (ADMIN_PHONES)
    // only; everyone else gets 403. Org owners manage their org under /org.
    .route(
      "/api/admin",
      adminRoutes(s.admin, {
        db: () => s.db,
        ctx: (c) => {
          const user = c.get("user" as never) as User
          if (user.role === "user") throw new ApiException(403, "Admins only.", "FORBIDDEN")
          return { actor: { type: "user" as const, id: user.id }, role: user.role }
        },
      }),
    )
    // admin:end
    .onError(errorHandler({ isProduction }))

  if (obs) {
    // Ready means the database answers. Add a check per dependency you add.
    app.route(
      "/health",
      healthRoutes({
        checks: {
          db: async () => {
            deps.query("select 1", [])
            return true
          },
        },
      }),
    )
  }

  // mcp:begin
  // MCP: every route validated with zValidator is a tool at /mcp that runs
  // as the caller (their cookie or API key goes with it). GET routes are read
  // tools; anything else asks the person first. Turn it off with MCP=off.
  mountMcp(app, "/mcp", {
    name: "__APP_NAME__",
    version: "0.1.0",
    middleware: [async (c, next) => (env.MCP === "off" ? c.notFound() : next())],
    tools: appTools(app),
  })
  // mcp:end
  return app
}

/** For the typed client in src/lib/api.ts: import it with `import type`. */
export type AppType = ReturnType<typeof createApp>

// Fails closed: an env that does not validate counts as production, so a 500
// hides its message instead of leaking it.
function isProduction(): boolean {
  try {
    return env.APP_ENV === "production"
  } catch {
    return true
  }
}
