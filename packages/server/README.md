# @dobbykit/server

Backend primitives. Auth first, because the audit found it was the most
duplicated concern with no shared implementation.

Docs for the installed version ship inside the package: start at
`node_modules/@dobbykit/server/docs/index.md`.

## What the audit actually found

`STARTER-KIT-AUDIT.md` §9 claimed "6 products, 6 auth implementations, zero
overlap". That was inferred from filenames. **Reading the code corrected it:**
there are **three shapes**, and the two products with a real user system had
already converged on the same library.

| Shape | Products | Answer |
|---|---|---|
| Full user system, OAuth, user table | app-a, app-b — **both already on Better Auth** | `auth/better-auth` — defaults only, not a reimplementation |
| Shared passcode, no user table | app-c, invite tier (`pin-gate`, `LoginScreen`) | `auth/session` + `auth/passcode` |
| Single bearer token for machines | app-h, app-a API tokens | `auth/bearer` |

They are three different problems, not three failed attempts at one. This
package ships all three rather than forcing them together.

## Modules

| Import | Deps | Use |
|---|---|---|
| `@dobbykit/server/auth/session` | none | Stateless HMAC cookie session. Workers and Node. |
| `@dobbykit/server/auth/passcode` | none | PBKDF2 passcode hash + constant-time verify. |
| `@dobbykit/server/auth/bearer` | none | API tokens, prefixed and stored hashed. |
| `@dobbykit/server/auth/guards` | none | Config guards that fail loudly. |
| `@dobbykit/server/auth/better-auth` | none | Opinionated Better Auth options object. |
| `@dobbykit/server/auth/sessions` | none | Stored sessions: devices list, revoke, id rotation. See [Stored sessions](#stored-sessions-devices-and-revocation). |
| `@dobbykit/server/auth/otp` | none | Phone one-time codes over a pluggable `SmsSender`. |
| `@dobbykit/server/auth/api-keys` | none | API-key manager: scoped, expiring, stored as hashes. |
| `@dobbykit/server/auth/mcp` | `@modelcontextprotocol/server`, `zod` (optional peers) | `authTools`: per-user session and API-key tools for agents. |
| `@dobbykit/server/auth/hono` | `hono` (optional peer) | `requireAuth`, `requireSession`, `requireStoredSession`, `sessionRoutes`, `requireApiKey`. |
| `@dobbykit/server/http/openapi` | `hono`, `zod` >=4.2 (optional peers) | `openApiSpec`, `serveOpenApi`, `apiDoc`, `apiDocsHtml`: OpenAPI 3.1 and HTML docs from `zValidator` routes. See [Public API](#public-api-openapi-docs-webhooks-caching). |
| `@dobbykit/server/http/query-list` | `zod` (optional peer) | `queryList`: a list field in a query schema that also takes a lone value. |
| `@dobbykit/server/http/cache` | `hono` (optional peer) | `httpCache` (Cache-Control, ETag, 304, Vary), `cachedResponse` (stale-while-revalidate on a `KeyValue`). |
| `@dobbykit/server/http/webhooks` | `hono`, `zod` (optional peers) | `webhookRoutes`: admin routes for db's outbound webhooks. |
| `@dobbykit/server/http/orgs` | `hono` (optional peer) | `tenant`, `orgGuards` (`requireMember`, `requireRole`, `requirePermission`), `orgRoutes`: multi-tenant orgs on db's `createOrgs`. See [Organisations](#organisations-and-tenants). |
| `@dobbykit/server/http/monetisation` | `hono` (optional peer) | `monetisationRoutes` (offerings, anonymous ids, merge, Customer Center) and `monetisationAdminRoutes` (offerings, placements, timelines, requests) on db's `createOfferings` and `createCustomers`. See [Monetisation routes](#monetisation-routes). |
| `@dobbykit/server/abuse/captcha` | `hono` (optional peer) | `captchaVerifier` (Cloudflare Turnstile, hCaptcha, test mode) and `requireCaptcha` middleware. See [Bot checks](#bot-checks). |
| `@dobbykit/server/abuse/email` | `hono` (optional peer) | `isDisposableEmail`, `disposableEmailChecker`, `normalizeEmail`, `blockDisposableEmail` middleware, with a bundled CC0 domain list. See [Disposable email](#disposable-email). |
| `@dobbykit/server/http/ai-spend` | `hono` (optional peer) | `requireAiSpend` middleware and `aiSpendAdminRoutes` on db's `createAiSpend`. See [AI spend routes](#ai-spend-routes). |
| `@dobbykit/server/mcp` | `@modelcontextprotocol/server` ^2.1, `zod` >=4.2 (optional peers; not `hono`) | `defineTool`, `createMcpServer`; stdio via the SDK's `serveStdio`. See [MCP servers](#mcp-servers). |
| `@dobbykit/server/jobs` | `zod` (optional peer) | `defineJob`, `createJobs`, retries, schedules, Cloudflare/QStash/Node runtimes. See [Jobs](#jobs). |
| `@dobbykit/server/http/workflows` | `hono` (optional peer) | `workflowRoutes` for db's durable workflows: start, status, events, approve/reject, cancel, admin list. See [Workflow routes](#workflow-routes). |
| `@dobbykit/server/realtime` | none | `createRealtime` hub: channels per resource scoped to the tenant, presence, live updates, shared state; `sessionAuth`, `realtimeOutbox`. `/bun`, `/node` (no dependency) and `/cloudflare` (Durable Object) connect sockets. See [Real-time](#real-time-presence-live-updates-shared-state). |
| `@dobbykit/server/storage` | none | `createUploads`: checked presigned or streamed uploads. See [Storage](#storage). |
| `@dobbykit/server/mcp/hono` | the above, plus `hono` | `mountMcp`, `mcpHandler`: streamable HTTP through the SDK's `createMcpHandler`, 2026-07-28 and 2025 clients, per request. |

Everything but the Hono middleware is dependency-free Web Crypto.

## Passcode gate

```ts
import { verifyPasscode } from "@dobbykit/server/auth/passcode"
import { issueSession, sessionCookie } from "@dobbykit/server/auth/session"

const opts = { cookieName: "rsvp_session", secret: env.SESSION_SECRET, sameSite: "none" as const }

if (!(await verifyPasscode(body.passcode, env.PASSCODE_HASH))) return c.json({ error: "Wrong passcode" }, 401)
c.header("Set-Cookie", sessionCookie(await issueSession(opts), opts))
```

Put `rateLimit({ scope: "sign-in", max: 5, windowSeconds: 900, trust: "cloudflare", failOpen: false })` in front of the route, or the passcode can be guessed without limit.

Generate the stored hash offline and put it in a secret — never the passcode:
```ts
await hashPasscode("your-passcode")  // -> "a1b2…:c3d4…"
```

## User system

```ts
import { betterAuthDefaults, socialProviders } from "@dobbykit/server/auth/better-auth"

betterAuth({
  ...betterAuthDefaults(env),
  database: drizzleAdapter(db, { provider: "pg", schema }),
  socialProviders: socialProviders(
    { google: { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET } },
    (p, reason) => logger.warn("auth.provider_skipped", { provider: p, reason }),
  ),
})
```

Returns a plain options object, so this package needs no Better Auth dependency
and no version coupling.

**Anything that changes Better Auth's behaviour is opt-in**, and the default is
Better Auth's own. An earlier version shipped app-a's settings as defaults, which
would have quietly weakened every other app. Each option says what it costs:

| Option | Effect | Cost |
|---|---|---|
| `cookieCacheSeconds` | trusts the signed cookie, skipping a DB read | a deleted account or revoked session stays signed in this long |
| `skipStateCookieCheck` | drops the OAuth state-cookie check | that check is CSRF protection on the callback |
| `sessionSeconds` | session lifetime (else `SESSION_DURATION_SECONDS`, else 7 days) | |
| `rateLimit` | Better Auth's own limiter on `/api/auth/*` | a second limiter on top of the app's |
| `baseURL`, `trustedOrigins` | override `BETTER_AUTH_URL` / `WEB_URL` and the env-built origin list | |

## Stored sessions, devices and revocation

A stateless cookie (`./auth/session`) cannot be listed or revoked before it
expires. Stored sessions are the opt-in answer: the cookie is still an
HMAC-signed token, but it carries a session id (`sid`) and is only valid while
that id is in a `SessionStore`. Nothing changes for apps that do not opt in.

```ts
import { kvSessionStore, startSession, rotateSession } from "@dobbykit/server/auth/sessions"
import { requireStoredSession, sessionRoutes } from "@dobbykit/server/auth/hono"
import { readSessionCookie, sessionCookie } from "@dobbykit/server/auth/session"
import { type ClientIpTrust, clientIp } from "@dobbykit/server/middleware/rate-limit"

// "cloudflare": on Workers · { cloudflare: { originLocked: true } }: origin accepts only Cloudflare IPs · { forwardedHops: n }: behind n proxies (Vercel: 1) · "none": no proxy, no client IP
const TRUST: ClientIpTrust = "none"

const sessions = (env: Env) => ({
  cookieName: "app_session",
  secret: env.SESSION_SECRET,
  store: kvSessionStore(cloudflareKv(env.SESSIONS)), // or memoryKv(), upstashKv(...)
  trust: TRUST,
})

// sign-in: always a new id; the cookie the request came with is revoked (no fixation)
const { token } = await startSession(sessions(env), {
  sub: user.id,
  userAgent: c.req.header("user-agent"),
  ip: clientIp(c, TRUST),
  previousToken: readSessionCookie(c.req.header("cookie"), sessions(env)),
})
c.header("Set-Cookie", sessionCookie(token, sessions(env)))

// password / passcode change: new id, old one dead
const rotated = await rotateSession(currentToken, sessions(env))

app.use("/api/*", (c, next) => requireStoredSession(sessions(c.env))(c, next))
app.route("/api/sessions", sessionRoutes(sessions(env)))
//   GET / · DELETE /:id · POST /revoke-others
```

- **Records** hold `device` ("Chrome on macOS", parsed from the user agent
  without a dependency), `ip` (from `clientIp` under your `trust` setting),
  `createdAt`, `lastSeenAt` and `expiresAt`. `lastSeenAt` is written at most
  once per `touchEverySeconds` (default 300), in its own key so a late write
  can never bring a revoked session back.
- **Reads per request.** Validation costs one store read. `cachedSessionStore(store, { seconds })`
  caches it in memory; the cost is that a session revoked through another
  isolate stays valid here for up to `seconds`. Revokes through the wrapper
  apply at once. Off unless you wrap the store.
- **The KV index is best-effort.** Each user's list of ids is
  read-modify-write, so two sign-ins in the same instant can drop one from the
  list (and from `revokeAll`). Revoking by id is always exact. Where "sign out
  everywhere" must be exact, implement `SessionStore` over SQL.
- **Stateless verify refuses stored tokens.** `verifySession` and
  `requireSession` reject a token that carries `sid`, so a route wired to the
  wrong guard fails closed instead of skipping the revocation check.
- `sessionRoutes` are cookie-authenticated writes: add `csrfMiddleware` when the
  cookie is `SameSite=None`.

### Signing-key rotation

Both cookie kinds accept `previousSecrets`. A cookie signed with an old key
still verifies, and `requireSession` / `requireStoredSession` send it back
signed with the current `secret` (same `exp`), so rotating a key signs nobody
out. Remove an old key once `ttlSeconds` has passed.

```ts
{ cookieName: "app_session", secret: env.SESSION_SECRET, previousSecrets: [env.SESSION_SECRET_OLD] }
```

## Phone one-time codes

```ts
import { requestPhoneOtp, verifyPhoneOtp, devSmsSender } from "@dobbykit/server/auth/otp"
import { upstashRateLimitStore } from "@dobbykit/server/adapters/upstash"
import { type ClientIpTrust, clientIp } from "@dobbykit/server/middleware/rate-limit"

// "cloudflare": on Workers · { cloudflare: { originLocked: true } }: origin accepts only Cloudflare IPs · { forwardedHops: n }: behind n proxies (Vercel: 1) · "none": no proxy, no client IP
const TRUST: ClientIpTrust = "none"

const otp = {
  kv,
  secret: env.OTP_SECRET,
  sender: devSmsSender({ appEnv: env.APP_ENV }), // your SMS provider in production
  rateLimit: upstashRateLimitStore(upstash), // an exact store: this is a security control
}
const sent = await requestPhoneOtp(otp, { phone: body.phone, ip: clientIp(c, TRUST) })
const checked = await verifyPhoneOtp(otp, { phone: body.phone, code: body.code, ip: clientIp(c, TRUST) })
if (checked.ok) // sign in checked.phone with startSession
```

- Codes are stored as an HMAC keyed by `secret` and the phone, with an expiry
  (default 5 minutes). Verify compares in constant time, is single use and
  destroys the code after `maxAttempts` (default 5) wrong guesses.
- Requests are limited per IP (default 10 an hour) and per phone (default 3 per
  15 minutes). A request with no known IP (`ip` null) does not share the
  per-IP bucket; all of them count against `perUnknownIp` (default 200 an hour),
  so a missing header cannot lock every user out. Only trust `ip` from
  `clientIp(c, trust)`. A new request replaces the old code.
- Verifies are limited per IP with `verifyFailuresPerIp` (default 30 an hour),
  so one address cannot spread 5 guesses across many numbers. The slot is
  taken before the code is checked and the decision comes from the store's
  atomic count, so a parallel burst is held to the limit too; the cost is that
  successful verifies use a slot as well. Past it, verify answers
  `TOO_MANY_ATTEMPTS` without checking the code or using up that phone's
  attempts. Pass `ip` to `verifyPhoneOtp`; without one this limit is skipped,
  since a shared bucket would let anyone lock every user out.
- `normalizePhone` gives E.164: Indian numbers in their national forms
  (`98765 43210`, `098765…`, `91…`), everything else with `+` or `00`.
- Results carry `INVALID_PHONE`, `RATE_LIMITED`, `INVALID_CODE`, `CODE_EXPIRED`
  and `TOO_MANY_ATTEMPTS`, all with default copy in `kit-lib/api`.
- No code is ever logged. `devSmsSender` prints the SMS for local work and
  throws when `appEnv` is production or staging. A real SMS sender is a
  `{ send(to, message) }` object.
- On Workers KV the attempt counter is read-modify-write, so concurrent guesses
  can pass the cap by a few; keep OTP state in a store with `incr`.

## API keys

```ts
import { createApiKey, kvApiKeyStore, listApiKeys, revokeApiKey } from "@dobbykit/server/auth/api-keys"
import { requireApiKey } from "@dobbykit/server/auth/hono"

const keys = kvApiKeyStore(kv)
const { token, key } = await createApiKey(keys, { sub: user.id, name: "CI", prefix: "app", scopes: ["read"], expiresInSeconds: 90 * 86400 })
// show `token` once. `key` (id, name, start, scopes, createdAt, lastUsedAt, expiresAt) is safe to list.

app.use("/api/export/*", requireApiKey({ store: keys, prefix: "app", scopes: ["read"] }))
```

Only the SHA-256 hash is stored (`createApiToken` from `./auth/bearer`). A
missing, revoked or expired key is 401; a missing scope is 403. `lastUsedAt` is
written at most once a minute per key, in its own key, and `defer` moves the
write off the response.

### For agents

`authTools({ sessions, apiKeys })` from `./auth/mcp` gives `list_my_sessions`,
`revoke_session`, `list_api_keys` and `revoke_api_key`, scoped to the caller's
token `sub`. Revokes go through `requireApproval`; no tool returns a secret, a
hash or a code.

## Carried forward deliberately

Things one product got right that the others lacked:

- **`isDevAuthEnabled` throws in production/staging** rather than returning false.
  A dev-auth flag reaching prod is a total authentication bypass; failing the boot
  is correct. From app-a, the only implementation that had this.
- **Constant-time signature compare.** app-c used `!==`, which leaks
  signature bytes through response timing. `timingSafeEqual` is from app-h,
  which was the only one doing it.
- **Half-configured social providers are skipped and logged**, not silently
  broken at redirect time. From app-b.
- **`SameSite=None; Secure`** with optional `Domain`, for Pages → Worker
  cross-origin fetches. Both user-system products needed it.
- **Tokens stored hashed** with a greppable prefix, so a database leak yields no
  live credentials.

## Not carried forward

app-a's `auth.ts` also contains households, seeded dev users, an email allowlist
with blind-index hashing, and PII encryption. Those are app-a's domain, not a
design system's — the same class of leak as the finance-green Badge default that
`@dobbykit/ui` had to strip. Expose them via Better Auth's `databaseHooks` in the
app, not here.

## Test

`bun run test` — 39 assertions covering signature tampering, expiry, wrong
secrets, constant-time compare, passcode salting, token prefixes and the
production guard.

`node test/node-smoke.mjs`, after `bun run build`, loads the built `dist`
under plain Node through the package's own exports map and exercises the
adapters, analytics sinks and jobs. CI runs it on Node 22 and 24.

## HTTP — error envelope and validation

`@dobbykit/server/http` is the server half of the contract in `@dobbykit/lib/api`.

```ts
import { errorHandler, ApiException } from "@dobbykit/server/http"
import { parseBody } from "@dobbykit/server/http/validate"

app.onError(errorHandler({
  isProduction: () => getRuntimeEnv().NODE_ENV === "production",
  onError: (err, meta) => captureException(err, meta),
}))

app.post("/things", async (c) => {
  const body = await parseBody(c, thingSchema)   // 400 + structured field errors
  if (!allowed) throw new ApiException(403, "Not allowed", "NOT_IN_HOUSEHOLD")
  return c.json(await create(body))
})
```

Unhandled error messages are replaced in production — they carry connection
strings, file paths and query text. `isProduction` is a function so it is read
per request; a module-scope `process.env` read is unreliable on Workers.

Validation failures put `flatten()` output in `details`, where the envelope has
a place for it. app-a stringified it into the message field, forcing the client
to `JSON.parse` an error string to render field errors.

### List filters in the query string

`?tag=a` reaches the schema as a string and `?tag=a&tag=b` as an array, so a
bare `z.array` rejects a one-item filter with a 400. Declare list fields with
`queryList`:

```ts
import { queryList } from "@dobbykit/server/http/query-list"

const Filter = z.object({ tag: queryList(z.string()).default([]) })
app.get("/things", (c) => c.json(list(parseQuery(c, Filter).tag)))
```

It works the same with `zValidator("query", Filter)`. Neither wraps lone values
on its own, because that means guessing from the schema which fields are lists.

### Typed routes for `hc`

`parseBody` reads inside the handler, so Hono cannot see the type. For routes a
typed client calls, use `zValidator`: the same envelope on failure, and the
schema's input becomes the client's request type.

```ts
import { zValidator } from "@dobbykit/server/http/validate"

const app = new Hono()
  .post("/api/notes", zValidator("json", NoteInput), (c) => c.json(save(c.req.valid("json")), 201))
  .get("/api/notes/:id", zValidator("param", z.object({ id: z.string() })), (c) => c.json(get(c.req.valid("param").id)))
export type AppType = typeof app
```

Query, param and header values arrive as strings, so coerce them
(`z.coerce.number()`). A JSON body needs a JSON `Content-Type`.

Dobby Kit's own route groups mount into the same chain, and their types come with
them. `SessionRoutes` (`./auth/hono`), `EntitlementRoutes` and `FlagRoutes`
(`./http/routes`) type a group on its own. Import them with `import type` so no
server code reaches a browser bundle.

```ts
import { entitlementRoutes, flagRoutes } from "@dobbykit/server/http/routes"

app
  .use("/api/me/*", requireStoredSession(sessionOpts))
  .route("/api/me/entitlements", entitlementRoutes({ entitlements, subject: (c) => c.get("session").record.sub }))
  .route("/api/me/flags", flagRoutes({ flags, subject: (c) => ({ id: c.get("session").record.sub }) }))
```

The client half is `createRpcClient` in `@dobbykit/lib/api`.
### Admin routes

`@dobbykit/server/http/admin` mounts db's `defineAdmin(...)`
as Hono routes. Typed by shape, so this package does not depend on kit-db.

```ts
import { adminRoutes } from "@dobbykit/server/http/admin"

app.onError(errorHandler({ isProduction }))
app.route("/admin", adminRoutes(admin, {
  db: (c) => createDb(c.env.DB, { audit }),
  ctx: async (c) => {
    const user = await currentUser(c)
    return user ? { actor: { type: "user", id: user.id }, role: user.role } : undefined
  },
}))
```

`GET /` metadata; `GET|POST /:table` list (`?limit&cursor&sort&order&q&withDeleted&filter=<json>`)
and create; `GET|PATCH|DELETE /:table/:id`; `POST /:table/bulk-delete` with
`{ ids }`; `POST /:table/:id/:action`. A missing context is 401; kit-db's
`AdminError` becomes an `ApiException`, so the envelope carries its status,
code, field `details` and the request id.

### Workflow routes

`@dobbykit/server/http/workflows` mounts db's
`createWorkflows(...)` (durable runs with approval steps; see kit-db's
README) over HTTP. Typed by shape, so this package does not depend on kit-db.

```ts
import { workflowRoutes } from "@dobbykit/server/http/workflows"

app.use("/api/workflows/*", requireStoredSession(sessionOpts))
app.route("/api/workflows", workflowRoutes({
  workflows: wf,                                   // createWorkflows(db, { ..., approvals, notify })
  subject: (c) => c.get("session").payload.sub,
  isAdmin: (c) => c.get("session").payload.role === "admin",   // default: nobody
  canStart: (c, workflow) => workflow === "expense",            // default: admins only
}))
```

| Route | Who |
|---|---|
| `GET /runs` (`?status&workflow&before&limit`) | admins: every run; everyone else: runs they started |
| `POST /runs` `{ workflow, input }` | `canStart` |
| `GET /runs/:id` (run plus step history) | admins, the starter, the run's approvers |
| `POST /runs/:id/cancel` | admins, the starter |
| `POST /runs/:id/steps/:step/approve` and `/reject` `{ reason? }` | a listed approver; 409 once decided or timed out |
| `POST /events` `{ name, payload?, runId? }` | admins (apps usually call `wf.sendEvent` from their own code) |
| `GET /approvals` | approval steps waiting on the caller |

A run the caller may not see is 404. Approval steps tie into the MCP approval
primitive: pass `approvals: kvApprovals(kv)` to `createWorkflows` and each
approver also gets a record in `approvalRoutes`' inbox; approving there or
here settles the step. Pass `notify: (to, r) => notifier.notify(to,
"workflow.approval", r)` with a `workflow.approval` template (data:
`{ runId, stepId, workflow, summary, approvers, expiresAt }`) to tell them.
Nothing runs until something calls `wf.tick()`: a cron trigger on Workers,
`wf.poll()` on Bun or Node.

### Organisations and tenants

`@dobbykit/server/http/orgs` puts db's `createOrgs` on Hono,
typed by shape. One app serves many orgs, each on its own domain.

```ts
import { orgGuards, orgRoutes, tenant, currentTenant } from "@dobbykit/server/http/orgs"

const userId = (c) => c.get("session")?.sub
app.use("/api/*", tenant({ orgs, rootDomain: "app.example" })) // c.get("tenant")
const { requirePermission, requireRole } = orgGuards({ orgs, userId })
app.get("/api/projects", requirePermission("projects:read"), async (c) =>
  c.json(await scoped(db, { orgId: currentTenant(c).id }).select(projects)))
app.route("/api/orgs", orgRoutes({ orgs, userId, email: (c) => c.get("session")?.email }))
// org-scoped admin: pass the tenant into the admin context
app.use("/admin/*", requirePermission("admin:access"))
app.route("/admin", adminRoutes(admin, { db, ctx: (c) => ({ actor: { type: "user", id: userId(c) }, role: "admin", orgId: currentTenant(c).id }) }))
```

- `tenant()` resolves, first match wins: custom domain, subdomain of
  `rootDomain`, a route `param`, the `x-org` header, the `dobbykit_org` cookie
  that `POST /api/orgs/switch` sets. It names the org; it grants nothing.
- Guards: 401 signed out, 404 when the caller is not a member (an outsider
  learns nothing about the org), 403 for a member without the role or
  permission. `currentMembership(c)` has the role and permissions.
- `orgRoutes`: my orgs, create, switch, current org and settings (name, slug,
  theme, brand colour; a `domain` in the body gets 400, because whoever holds
  a host decides the tenant, so set it with `orgs.update` from an operator
  or verified-DNS flow), members (change role, remove, leave), invites
  (create, list, revoke, preview, accept). Every `/current` route checks
  membership in the tenant, and kit-db refuses role escalation and
  removing the last owner. `OrgError` becomes the envelope.

### Comments, mentions, activity and history routes

`@dobbykit/server/http/collab` mounts db's `createCollab`
(comments, mentions, timeline, versions) over HTTP, typed by shape. Mount it
after `tenant()`; every route acts in the request's org.

```ts
import { collabRoutes, mentionTemplates, notifyMentions } from "@dobbykit/server/http/collab"

const templates = { ...appTemplates, ...mentionTemplates({ url: (m) => `https://app.example/${m.table}/${m.rowId}` }) }
const notifier = createNotifier({ templates, /* channels, store, recipients… */ })
const collab = createCollab(db, { tables: { comments }, records: { tasks }, orgs, notify: notifyMentions(notifier) })
app.use("/api/*", tenant({ orgs, rootDomain: "app.example" }))
app.route("/api/collab", collabRoutes({ collab, userId: (c) => c.get("session")?.sub }))
```

| Route | Who |
|---|---|
| `GET /mentions?q=` | members: org members to mention |
| `GET /:table/:id/comments` | members who can read the record |
| `POST /:table/:id/comments` `{ body, parentId? }` | the same |
| `PATCH /comments/:commentId` `{ body }` | its author |
| `DELETE /comments/:commentId` | its author, or `comments:moderate` |
| `GET /:table/:id/timeline?before&limit` | readers: `{ items, nextCursor }` |
| `GET /:table/:id/versions?before&limit` | readers |
| `GET /:table/:id/versions/diff?from&to` | readers |
| `POST /:table/:id/versions/:n/restore` | `<table>:write` |
| `POST /:table/:id/undo` `{ expected? }` | `<table>:write`; 409 when the record moved on |

Signed out is 401. Another org's record, a table not in `records`, or a
caller who is not a member is 404, whatever header or cookie names the org.
`mentionTemplates()` is a `comment.mention` template for email and the
in-app inbox in the `mentions` category, so people can turn it off per
channel in their preferences. `notifyMentions(notifier)` sends it with the
mention's `key` as the idempotency key, so a person is told once.
`hc<CollabRoutes>` types a client.

### Monetisation routes

`@dobbykit/server/http/monetisation` serves db's
`createOfferings` and `createCustomers`, typed by shape.

```ts
import { monetisationAdminRoutes, monetisationRoutes } from "@dobbykit/server/http/monetisation"

const me = (c) => c.get("session")?.sub
app.route("/api/billing", monetisationRoutes({
  offerings, customers,
  subject: (c) => me(c) ?? c.req.header("x-app-user"), // signed in, or the device's anonymous id
  userId: me,                                         // merge targets only a signed-in user
  orgId: (c) => currentTenant(c).id,                  // multi-tenant apps
}))
app.route("/api/admin/billing", monetisationAdminRoutes({
  offerings, customers,
  charts,                                               // kit-db createCharts: charts, audiences, CSV
  pricing,                                              // kit-db createPricing: pricing experiments
  authorize: (c) => c.get("session")?.role === "admin", // deny by default: anything but true is 403
  actor: (c) => ({ type: "user", id: me(c) }),
}))
```

| Route | What |
|---|---|
| `GET /offerings/:placement` | The offering and paywall for this audience (404 none). Country from `cf-ipcountry`, else `?country`; platform from `?platform`. Attributes come only from your `audience(c)`, never the query. Each product's `offers` are cut to the ones this customer may see (`customers.withOffers`; no subject is a new visitor). A placement running a pricing experiment assigns the subject sticky, records the exposure and says so in `offering.experiment`. |
| `POST /offerings/:placement/impression` | Log that the customer saw this placement's paywall, for paywall conversion (204; once per customer, offering and day). |
| `POST /offerings/:placement/redeem` | `{ offerId }`: claim an offer once, before applying it at checkout; refused is 409 `OFFER_REFUSED` with the reason (`not_eligible`, `already_used`, `no_such_offer`). |
| `POST /anonymous` | `{ anonymousId }` for a device before sign-in. |
| `POST /merge` | `{ anonymousId }` into the signed-in user; refused is 409 `MERGE_REFUSED` with the reason. |
| `GET /customer`, `GET /customer/timeline` | The Customer Center overview; the customer's own history. |
| `POST /customer/cancel` | Web: cancelled at the gateway. Store: `{ cancelled: false, reason: "store", manageUrl }`. |
| `POST /customer/retention` | Accept the retention offer. |
| `POST /customer/refund`, `POST /customer/support` | Recorded and sent to the team through `notify`. A refund for a payment that is not the caller's is 404. |
| Admin: `GET/POST /offerings/:key`, `GET /placements`, `PUT /placements/:placement`, `GET /customers/:subject[/timeline]`, `GET /requests`, `PATCH /requests/:id` | Publish versions, point placements, read any customer's timeline, close requests. |
| Admin: `POST /customers/:subject/promotional`, `DELETE /customers/:subject/promotional/:id` | `{ plan, days \| expiresAt, note? }`: grant a promotional plan that lapses on its own; end one early. |
| Admin: `GET /charts`, `GET /charts/csv` | `?from=&to=` (YYYY-MM-DD, default the last 30 days) `&store=&plan=&country=&offering=&audience=`: subscription charts, or one CSV row per day as an attachment. |
| Admin: `GET /audiences`, `POST /audiences`, `DELETE /audiences/:id` | Saved chart filters: `{ name, filter: { store?, plan?, country?, offering? } }`. |
| Admin: `PUT /placements/:placement` with `{ ..., experiment }` | Run a pricing experiment on the placement (it replaces the placement, so omit `experiment` to unlink). |
| Admin: `GET /pricing/:experiment[?alpha=]` | `{ readout }`: per variant the offering, exposures, conversion with lift and p-value, trial conversion, revenue per exposed user and an LTV estimate. |
| Admin: `POST /pricing/:experiment/rollout` | `{ variant }`: the placement serves that variant's offering and the experiment stops. Not running on a placement is 400. |

kit-db errors become the envelope (`BAD_VALUE` is 400 `VALIDATION_FAILED`,
`NOT_FOUND` 404). These are cookie-authenticated writes: put
`csrfMiddleware` in front when the session cookie is `SameSite=None`.

### Experiment routes

`@dobbykit/server/http/experiments` serves db's
`createExperiments`, typed by shape.

```ts
import { experimentAdminRoutes, experimentRoutes } from "@dobbykit/server/http/experiments"

app.route("/api/experiments", experimentRoutes({
  experiments,
  subject: (c) => ({ id: me(c) ?? c.req.header("x-app-user"), plan: c.get("session")?.plan }),
}))
app.route("/api/admin/experiments", experimentAdminRoutes({
  experiments,
  authorize: (c) => c.get("session")?.role === "admin", // deny by default
  actor: (c) => ({ type: "user", id: me(c) }),
}))
```

| Route | What |
|---|---|
| `GET /:key` | The caller's `{ assignment }`; nothing recorded. No subject is 401, an unknown key 404. |
| `POST /:key/exposure` | Records the exposure (once per subject, only while running). |
| Admin: `GET /`, `POST /` | List; create a draft `{ key, variants, goal, description?, audience?, salt? }`. |
| Admin: `GET /:key[?goal=]`, `PATCH /:key` | `{ experiment, results }` (results null without the events table); edit a draft. |
| Admin: `POST /:key/start`, `/stop`, `/rollout` | Start or resume, stop, `{ variant }` for everyone. A wrong move is 409 `CONFLICT`. |

Subject plan and attributes come from your `subject(c)`, never the query.

### Status page and maintenance mode

`@dobbykit/server/http/status` serves db's `createStatus`;
`@dobbykit/server/middleware/maintenance` turns the API off for
everyone but the allowlist.

```ts
import { statusAdminRoutes, statusRoutes } from "@dobbykit/server/http/status"
import { maintenanceMode } from "@dobbykit/server/middleware/maintenance"

app.use("*", maintenanceMode({
  state: () => status.maintenance(),
  paths: ["/health", "/api/status", "/api/admin"],   // always pass: health checks, status page, admin
  allow: (c) => c.get("session")?.role === "admin",  // admins pass everywhere
}))
app.route("/api/status", statusRoutes({ status }))  // public, Cache-Control: public, max-age=30
app.route("/api/admin/status", statusAdminRoutes({ status, authorize, actor }))
```

| Route | What |
|---|---|
| `GET /` (public) | `{ status, components, incidents, maintenance }` for the status page. |
| Admin: `GET /components`, `PUT /components/:key`, `DELETE /components/:key` | Components and their status. |
| Admin: `GET /incidents?days=`, `POST /incidents`, `POST /incidents/:id/updates` | Open an incident, post updates; `resolved` closes it. |
| Admin: `GET /maintenance`, `PUT /maintenance` | `{ on, message?, until? }`: the maintenance switch. |

While on, a request outside the allowlist gets 503 with the standard
envelope (`code: "MAINTENANCE"`, the state's message) and `Retry-After`:
seconds until `until`, else `retryAfterSeconds` (300). A path prefix
matches itself and what is under it. The state is read at most once per
`cacheMs` (5000) per isolate, so a toggle reaches every isolate within that.
### Funnel routes

`@dobbykit/server/http/funnels` serves db's `createFunnels`
as a public hosted checkout and the redemption the app calls after install.

```ts
import { funnelRoutes, redemptionLink } from "@dobbykit/server/http/funnels"

app.route("/f", funnelRoutes({
  funnels,
  secret: env.FUNNEL_SECRET,                     // 32+ characters
  redeemUrl: "https://app.example.com/redeem",   // a universal / app link, or example://redeem
  userId: (c) => c.get("session")?.sub,
  page: { stripePublishableKey: env.STRIPE_PUBLISHABLE_KEY, razorpayKeyId: env.RAZORPAY_KEY_ID },
}))
app.post("/webhooks/:gateway", (c) => payments.handleWebhook(c.req.param("gateway"), c.req.raw))
```

| Route | What |
|---|---|
| `GET /:key` | The hosted page: questions, plan picker, email and code, then the gateway. Plain HTML with one nonce'd script and a strict CSP. |
| `GET /:key/config?code=` | Funnel, priced web products, the code priced per product. |
| `POST /:key/events` | `{ step }`: a step view (only that funnel's steps). |
| `POST /:key/checkout` | `{ productId, answers?, code?, email? }`: `{ session, checkout }`; a refused code is 400. |
| `GET /sessions/:id` | Status; once paid, and only to the browser that started the checkout, `{ redemption: { link, token, expiresAt } }`. |
| `POST /redeem` | `{ token }` as the signed-in user. 400 `BAD_TOKEN` (forged, expired), 409 `REDEEM_REFUSED` with the reason. |

The page finishes the checkout the way the gateway answers: Stripe's
**Express Checkout Element** (Apple Pay, Google Pay) and Payment Element,
with Stripe.js loaded from Stripe at runtime; Razorpay Checkout for an
order; a redirect `url`; or a POSTed `form` (PayU). Back from the gateway it
waits for the webhook, then shows "Open the app" and the code to paste.

**Redemption tokens** (`redemptionToken`, `readRedemptionToken`,
`redemptionLink`): HMAC-signed with `secret`, expiring (`ttlSeconds`, default
7 days), bound to their purpose so a session cookie signed with the same
secret never passes as one. `previousSecrets` rotates keys. A token works
once because redeeming claims its session for one account; `GET
/sessions/:id` stops issuing them after that.

The session id sits in the gateway's return URL, so it is not a secret.
`POST /:key/checkout` sets an HttpOnly, SameSite=Lax cookie (`dobbykit_funnel`,
an HMAC of the session id under `secret`, scoped to the mount path), and
`GET /sessions/:id` issues a redemption link only to the browser that holds
it. Anyone else gets the status; a buyer who finishes on another device gets
the link from the `onPaid` email.

**Apple Pay domain verification.** Stripe needs no file: register the page's
domain once with `stripe.raw("POST", "/payment_method_domains", { domain_name })`.
Razorpay, PayPal and Dodo Payments hand you a file; serve it with
kit-payments' `applePayDomainAssociation(file)` in front of the app:
`applePayDomainAssociation(file)(request) ?? app.fetch(request)`.

Put `rateLimit` in front of `/:key/checkout` and `/redeem`. Nothing is
granted until kit-payments verifies the gateway's webhook signature.

## Real-time: presence, live updates, shared state

One hub, the same protocol on every runtime. The hub owns channels,
presence and state; an adapter connects real WebSockets to it.

```ts
import { createRealtime, sessionAuth, realtimeOutbox, REALTIME_TOPIC } from "@dobbykit/server/realtime"
import { verifySession } from "@dobbykit/server/auth/session"
import { grants } from "@dobbykit/server/http/orgs"

const hub = createRealtime({
  // Deny by default: without authorize, every join is refused.
  authorize: (who, channel) => channel.startsWith("record:") && grants(who.permissions ?? [], "records:read"),
})
const authenticate = sessionAuth({ verify: (t) => verifySession(t, sessionOpts), cookieName: "app_session", orgs })

// Bun
import { bunRealtime } from "@dobbykit/server/realtime/bun"
const live = bunRealtime(hub, { authenticate })
Bun.serve({ fetch: (req, srv) => (new URL(req.url).pathname === "/realtime" ? live.upgrade(req, srv) : app.fetch(req)), websocket: live.websocket })

// Node: http.Server, or @hono/node-server's
import { attachRealtime } from "@dobbykit/server/realtime/node"
attachRealtime(server, hub, { path: "/realtime", authenticate })

// Cloudflare: one Durable Object per org
import { realtimeRoom, connectRoom, roomPublisher } from "@dobbykit/server/realtime/cloudflare"
export const RealtimeRoom = realtimeRoom({ authorize })      // export from the worker entry; bind as REALTIME
app.get("/realtime", (c) => connectRoom(c.env.REALTIME, c.req.raw, { authenticate }))
```

- **Tenancy.** A connection's org comes from `authenticate`, never from
  the client, and channels live under it: org A's `record:docs:1` and org
  B's are different channels, and no message names an org. `sessionAuth`
  takes the org from `?org=` or the `dobbykit_org` cookie and refuses a user
  who is not a member. `hub.disconnect(orgId, userId)` closes a removed
  member's sockets; a session's `exp` closes them when it passes.
- **Origins.** Browsers send cookies on cross-site WebSocket handshakes, so
  `admit` (every adapter calls it) refuses an `Origin` other than the
  request's host unless it is in `origins`.
- **Live updates.** `hub.publish(orgId, channel, event, data)` after a
  write, or in the same atomic write through kit-db's outbox:

  ```ts
  await db.batch([(tx) => tx.update(docs).set(patch).where(eq(docs.id, id)),
    enqueue(db, REALTIME_TOPIC, { orgId, channel: `record:docs:${id}`, event: "updated", data: { id, by: userId } })])
  const live = realtimeOutbox(hub)                 // or realtimeOutbox(roomPublisher(env.REALTIME))
  await drainOutbox(db, { send: (m) => (m.topic === REALTIME_TOPIC ? live.send(m) : queue.send(m)) })
  ```

  The outbox row id becomes the event id, and the client drops a redelivered
  one.
- **Resume.** Each channel keeps its last `history` (100) events with a
  sequence number and an epoch. A client rejoins with `since` and gets
  exactly what it missed, or `reset` when the gap is older than the history
  or the channel was recreated: reload the record.
- **Presence.** Members per channel, one entry per user with a tab count,
  `joined` / `left` on change, `typing` (clears itself after `typingMs`, 6 s)
  and `editing` (a field name, until cleared). A connection silent for
  `timeoutMs` (45 s) is closed and leaves; clients ping every `heartbeatMs`
  (15 s).
- **Shared state.** `{ type: "set", key, value, base }` on a joined channel:
  last writer wins in the hub's arrival order, each write bumps the key's
  version, everyone receives `{ key, value, version, by }`, and a writer
  whose `base` was older is sent `conflict` with the write it replaced.
  State is in memory and dropped with the channel after `idleMs` (5 min)
  empty; persist what matters in the database.
- **Limits.** `maxMessageBytes` (16 KiB, closes 1009), `messagesPerSecond`
  (20, burst 40, closes 1008), `maxChannels` (20 per connection),
  `maxStateKeys` (100), and `maxBufferedBytes` (1 MiB): a slow consumer is
  closed 1013 and resumes on reconnect instead of buffering without bound.
- **Runtimes.** Bun uses `Bun.serve`'s WebSockets (with its own
  backpressure limit). Node ships only a WebSocket client, so `/node` is a
  small RFC 6455 server over the `upgrade` event: text frames,
  fragmentation, ping/pong, close, no compression. On Cloudflare the worker
  authenticates and hands the socket to the org's Durable Object; each
  instance holds one org. Bun and Node hubs live in one process: run one
  instance; fan-out across instances (a pub/sub between hubs) is not
  included.

The React side is kit-ui's `hooks/use-channel` and
`screens/realtime-screens`.

## Rich text sanitiser

`sanitizeMarkdown(text)` from `./http/sanitize` cleans rich text stored as
markdown (kit-ui's `RichTextEditor` value, comment bodies) before you save
it. The editor's own output is already clean, but anything can POST to your
route, and stored markdown may later meet a renderer that passes raw HTML
through.

```ts
import { sanitizeMarkdown } from "@dobbykit/server/http/sanitize"

const body = z.object({ body: z.string().max(20_000).transform(sanitizeMarkdown) })
```

- Raw HTML outside code (`<script>`, `<img onerror>`, comments,
  `<javascript:…>` autolinks) is escaped, so it shows as text.
- Link, image and reference targets that are not http(s), mailto, tel or
  relative become `#`, judged after decoding entities and percent-encoding
  and dropping the whitespace and control characters browsers ignore
  (`jav&#x61;script:`, `java\tscript:`, `javascript%3A`).
- Mention tokens (`@[Name](user:<id>)`) are kept; control characters and
  bidirectional overrides are removed; code spans and fenced code blocks are
  left as written. Running it twice changes nothing more.
- `isSafeLinkTarget(url)` is the link rule on its own.

## Public API: OpenAPI, docs, webhooks, caching

Three modules for an API other developers call: the spec and docs come from
the routes you already wrote, outbound webhooks run on kit-db's outbox,
and GET routes get correct cache headers.

### OpenAPI from the validators

`@dobbykit/server/http/openapi` reads `app.routes` and the
`zValidator` schemas on them, and converts each with zod's own
`z.toJSONSchema` (zod 4.2+, already a peer). No second schema to keep in step.

```ts
import { apiDoc, serveOpenApi } from "@dobbykit/server/http/openapi"
import { zValidator } from "@dobbykit/server/http/validate"

app.get("/notes/:id", apiDoc({ summary: "Get a note", tags: ["Notes"], response: Note }), zValidator("param", Id), get)
app.post("/notes", apiDoc({ responses: { 201: { description: "Created", schema: Note } } }), zValidator("json", NoteInput), create)
app.get("/health", apiDoc({ security: false }), health) // public
app.post("/internal/sync", apiDoc(false), sync)          // not in the spec

serveOpenApi(app, {
  info: { title: "Notes API", version: "1.0.0" },
  security: { session: { cookieName: "sid" }, apiKey: { prefix: "app" } },
})
// GET /openapi.json  OpenAPI 3.1      GET /docs  an HTML reference: no script, no dependency
```

| From | Becomes |
|---|---|
| `param`, `query`, `header`, `cookie` validators | parameters (a path parameter without one is a required string) |
| `json` / `form` validator | the request body (`application/json` / `multipart/form-data`), input side: defaults are optional |
| `apiDoc({ response })` | the 200 body, output side |
| any validator | a 400; auth on the route a 401; every route a `default`. All three are `#/components/responses/Error`, the envelope `errorHandler` writes |
| `security` | `sessionCookie` (apiKey in cookie) and `apiKey` (HTTP bearer, `./auth/api-keys`), either accepted on every route |
| `.describe()` on a schema or field | `summary` / `description` |

`openApiSpec(app, options)` returns the document without serving it, for a
build step or a client generator. The spec is built on the first request, so
routes added after `serveOpenApi` are in it. `apiDocsHtml(spec, { stylesheet })`
links the app's theme CSS so the page picks up Dobby Kit tokens. In React,
`ApiReference` from `@dobbykit/ui/screens/api-screens` renders the
same document on Dobby Kit tokens.

### Outbound webhooks

Endpoints, secrets, the delivery log and retries live in kit-db
(`@dobbykit/db/webhooks`, see its README). This package has the
admin routes, typed by shape so it does not depend on kit-db:

```ts
import { webhookRoutes } from "@dobbykit/server/http/webhooks"

app.use("/api/webhooks/*", requireStoredSession(sessionOpts))
app.route("/api/webhooks", webhookRoutes({ webhooks, owner: (c) => c.get("session").payload.sub }))
```

`GET|POST /endpoints` (the POST answers 201 with the secret, once),
`PATCH|DELETE /endpoints/:id` (`{ enabled: true }` re-enables),
`POST /endpoints/:id/rotate-secret`, `GET /deliveries?endpointId&status&limit&before`
and `POST /deliveries/:id/redeliver`. Another owner's ids are 404; a private or
non-https url is 400 `VALIDATION_FAILED` on `url`; redelivering to a disabled
endpoint is 409. The routes carry `apiDoc` tags, so they document themselves.
`WebhookDeliveryLog` in `@dobbykit/ui/screens/api-screens` is the screen.

Receivers verify with `verifyWebhook(secret, req.headers, rawBody)` from
`@dobbykit/lib/webhooks` and dedupe on `webhook-id`.

### HTTP caching

`@dobbykit/server/http/cache`:

```ts
import { cachedResponse, httpCache } from "@dobbykit/server/http/cache"

app.get("/plans", httpCache({ maxAge: 300, staleWhileRevalidate: 60 }), listPlans)
app.get("/me/orders", requireStoredSession(sessionOpts), httpCache({ private: true }), myOrders)
app.get("/stats", (c) =>
  cachedResponse(c, { kv, freshSeconds: 60, staleSeconds: 600, varyBy: orgId(c) }, async () => c.json(await buildStats())),
)
```

- `httpCache` on GET and HEAD 2xx: `Cache-Control` (default `public, no-cache`:
  always revalidate, which the ETag makes cheap), an `ETag` from a SHA-256 of
  the body, and a 304 for a matching `If-None-Match` (weak comparison) that
  keeps `Cache-Control`, `Vary` and `ETag`. A handler's own `Cache-Control` or
  `ETag` wins.
- Per-user responses: `private: true` sends `Cache-Control: private` (no CDN
  stores it) and `Vary: Cookie, Authorization`; `mergeVary` adds more names
  without duplicates.
- `cachedResponse` is stale-while-revalidate on any `KeyValue` (`memoryKv`,
  `cloudflareKv`, `upstashKv`): fresh hits skip the handler, stale hits answer
  at once while one background render refreshes the entry (`waitUntil` on
  Workers), and `varyBy` (the user or org) is part of the key. Only 200s
  without `Set-Cookie` are stored. `X-Cache` says `HIT`, `STALE` or `MISS`.


## Abuse: bot checks, disposable email, AI spend caps

Three guards for the routes bots and freeloaders aim at. Pair them with
`rateLimit` (see [Middleware](#middleware)) on the same routes: this kit
does not count requests itself.

### Bot checks

`@dobbykit/server/abuse/captcha` verifies a Cloudflare Turnstile
or hCaptcha token with a plain `fetch` to the provider's siteverify
endpoint, and `requireCaptcha` refuses a route without a valid one.

```ts
import { captchaVerifier, requireCaptcha } from "@dobbykit/server/abuse/captcha"
import type { ClientIpTrust } from "@dobbykit/server/middleware/rate-limit"

// "cloudflare": on Workers · { cloudflare: { originLocked: true } }: origin accepts only Cloudflare IPs · { forwardedHops: n }: behind n proxies (Vercel: 1) · "none": no proxy, no client IP
const TRUST: ClientIpTrust = "none"

const captcha = (c) =>
  env(c).APP_ENV === "local"
    ? captchaVerifier({ provider: "test" })
    : captchaVerifier({ provider: "turnstile", secret: env(c).TURNSTILE_SECRET, hostname: "app.example.com" })
const bots = requireCaptcha({ verifier: captcha, trust: TRUST })
app.use("/api/auth/sign-up/*", bots)
app.use("/api/auth/forget-password", bots)
```

The token is read from the `x-captcha-token` header, else the JSON or form
body field `captchaToken`, `cf-turnstile-response` or `h-captcha-response`
(from a clone, so Better Auth's handler still reads the body). Refusals use
the error envelope: 400 `CAPTCHA_REQUIRED` (no token), 403 `CAPTCHA_FAILED`
(refused, or the wrong `hostname` or Turnstile `action`), 503
`CAPTCHA_UNAVAILABLE` (the provider could not be reached: it fails closed).

Test mode (`provider: "test"`) passes `CAPTCHA_TEST_PASS` and refuses every
other token, with no network; it throws when `appEnv` is production or
staging. In the browser, `CaptchaWidget` from
`@dobbykit/ui/screens/abuse-screens` loads the provider's script
and hands you the token; `provider="test"` reports the test token at once.

### Disposable email

`@dobbykit/server/abuse/email` blocks sign-ups from throwaway
inboxes and gives you one key per inbox.

```ts
import { blockDisposableEmail, normalizeEmail } from "@dobbykit/server/abuse/email"

app.use("/api/auth/sign-up/*", blockDisposableEmail({ add: ["burner.example"], allow: ["partner.example"] }))
// Store and look up normalizeEmail(email) to catch me+1@ and m.e@gmail.com as the same person.
```

A blocked address is 400 `DISPOSABLE_EMAIL` with `details.fieldErrors.email`.
A subdomain of a listed domain is blocked too; `allow` beats both the list
and `add`. `isDisposableEmail(email, { add, allow })` is the same check for
your own handler (build one `disposableEmailChecker(opts)` to reuse).
`normalizeEmail` lowercases, drops `+tag`, and for Gmail drops dots and
reads googlemail.com as gmail.com; send mail to what the person typed.

The bundled list (about 10,000 domains) comes from
[disposable-email-domains](https://github.com/disposable-email-domains/disposable-email-domains),
dedicated to the public domain (CC0). Refresh it with
`bun run scripts/disposable-domains.ts` in this package and commit the result.

### AI spend routes

`@dobbykit/server/http/ai-spend` serves db's
`createAiSpend` (see kit-db's AI spend caps), typed by shape.

```ts
import { aiSpendAdminRoutes, requireAiSpend } from "@dobbykit/server/http/ai-spend"

app.use("/api/ai/*", requireAiSpend({ spend, subject: (c) => ({ userId: me(c), orgId: currentTenant(c).id }) }))
app.route("/api/admin/ai-spend", aiSpendAdminRoutes({
  spend,
  authorize: (c) => c.get("session")?.role === "admin", // deny by default: anything but true is 403
  actor: (c) => ({ type: "user", id: me(c) }),
}))
```

Over a cap, `requireAiSpend` answers 429 `AI_SPEND_CAP_EXCEEDED` in the
envelope, with `details.formErrors` naming the cap (`user:day`,
`org:month`, `global:day`...) and `Retry-After` until the period rolls
over. A store error is 503 `AI_SPEND_UNAVAILABLE`: it fails closed.

| Route | What |
|---|---|
| `GET /usage` | Global spend and caps today and this month, and the top users and orgs this month. |
| `GET /usage/:scope/:id` | One user's or org's spend and caps (`global/*` for the app). |
| `GET /caps`, `PUT /caps` | Stored caps; `{ scope, subject?, period, units }` sets one (`units: null` is unlimited). |
| `DELETE /caps/:scope/:subject/:period` | Back to the `*` row or the app's default. |

`AiSpendAdmin` from `@dobbykit/ui/screens/abuse-screens` is the
admin screen for these routes.

## Env — Workers-safe configuration

```ts
import { initRuntimeEnv, createEnv } from "@dobbykit/server/env"

export default {
  fetch(req, env, ctx) {
    initRuntimeEnv(env)     // first thing — Workers pass secrets here, not process.env
    return app.fetch(req, env, ctx)
  },
}

export const env = createEnv(
  z.object({ DATABASE_URL: z.string().url(), SENTRY_DSN: z.string().url().optional() }),
  { optionalFeatures: [["SENTRY_DSN", "error reporting"]] },
)
```

`createEnv` validates on **first property access**, not at import. Cloudflare runs
top-level module code during deploy validation with no secrets injected, so
eager validation fails the deploy of a working Worker. From app-a, which was the
only product that had hit this.

`getRuntimeEnv()` merges injected bindings over `process.env`, injected winning.
app-a's version short-circuited to `process.env` whenever Bun was present, which
silently discarded injected values when running a Worker locally under Bun.

## Middleware

```ts
// "cloudflare": on Workers · { cloudflare: { originLocked: true } }: origin accepts only Cloudflare IPs · { forwardedHops: n }: behind n proxies (Vercel: 1) · "none": no proxy, one shared bucket
const TRUST: ClientIpTrust = "none"

app.use("*", requestId({ childLogger: (id) => logger.child({ reqId: id }) }))
app.use("*", secureHeaders({ relaxedPaths: ["/docs", "/openapi.json"] }))
app.use("*", corsMiddleware({ originEnvKeys: ["WEB_URL", "ADMIN_URL"] }))
app.use("/api/*", csrfMiddleware({ originEnvKeys: ["WEB_URL", "ADMIN_URL"] }))
app.use("/api/*", rateLimit({ max: 100, windowSeconds: 60, trust: TRUST }))
app.use("/api/auth/login", rateLimit({
  scope: "login", max: 5, windowSeconds: 60, trust: TRUST,
  store: (c) => durableObjectStore(c.env.RATE_LIMIT),   // built per request: bindings live on c.env
  failOpen: false,                                      // a login limit is a security control
}))
```

### CSRF: turn it on with `sameSite: "none"`

`csrfMiddleware` (`@dobbykit/server/middleware/csrf`) wraps Hono's
`csrf()`. A POST, PUT, PATCH or DELETE that a browser form could send
(`application/x-www-form-urlencoded`, `multipart/form-data`, `text/plain`) must
carry `Sec-Fetch-Site: same-origin` or an `Origin` the app trusts, or it gets a
403 with the standard envelope (`code: "FORBIDDEN"`). Trusted origins are the
request's own plus the env keys you pass as `originEnvKeys` (the same option
`corsMiddleware` takes, plus `extraOrigins` and `devOrigins`). A request with an
`Authorization: Bearer` header is skipped: browsers do not attach one on their own.
So are `/token`, `/device/code` and `/revoke` of `clientLoginRoutes`, which never
read a cookie: a CLI or extension can sign in and out with `csrfMiddleware` on
all of `/api/*`. `/device/approve` stays checked.

`sameSite: "lax"` already keeps the session cookie off cross-site POSTs. A cookie
with `sameSite: "none"` (frontend and API on different origins, as in the
passcode example above) loses that protection, so mount `csrfMiddleware` before
any route that reads the cookie. The create-dobby-kit API template enables it.
JSON requests are not checked: a cross-site page cannot send one without a CORS
preflight, which `corsMiddleware` refuses for unknown origins.

`corsMiddleware` also exposes `Retry-After`, so a page on another origin can tell
its user how long to wait after a 429. Mount it before `rateLimit`.

### Rate limiting has a pluggable store, on purpose

The audit found two implementations with opposite tradeoffs. app-a used an
in-memory Map — fast, zero setup, but **per-isolate on Workers**, so the real
limit is `max × isolates`. app-c used D1 — correct across isolates, costs
a query.

Neither is wrong. `memoryStore()` (the default) is fine for smoothing general
API traffic. **A login limiter needs a durable store**, or an attacker just
spreads attempts across POPs.

**For an exact count on Workers, use the Durable Object store.** Cloudflare's
rate-limit binding is approximate too: app-b saw it allow 300 of 300
requests on workers.dev. `@dobbykit/server/middleware/rate-limit-do` has a
`RateLimitCounter` class (one object per `scope:key`, so the count is exact) and
`durableObjectStore(namespace)`. Export the class from your worker entry and bind
it; the module's header has the wrangler config. Checked on workerd: 300
concurrent requests against `max: 100` gave exactly 100 allowed, 200 limited.

**A store failure fails open by default** — a limiter outage should not take the
API down. Only the store call is guarded, so a handler error is never retried or
mistaken for one. Set `failOpen: false` where the limit is the security control;
the request then gets a 503 `RATE_LIMIT_UNAVAILABLE`. `onStoreError` hears about
every failure either way.

A 429 carries `code: "RATE_LIMITED"` and the `requestId`, like every other error.

**Check the setup with `npx --package @dobbykit/server dobby-kit-doctor [dir]`.** The Durable Object needs a
binding and a migration in wrangler config and an export from the Worker entry —
three places no library can reach, each failing differently when wrong. The
doctor checks all three, that the code's `c.env.X` matches the binding, and that
the entry exports no plain values, and prints the snippet for each gap —
including swapping out hono-rate-limiter's `DurableObjectRateLimiter`. Exits 1
on a problem, so it fits in CI. `create-dobby-kit --template api` scaffolds a
Worker that passes it.

**Your own request-id middleware?** `errorHandler` and `rateLimit` read
`c.get("reqId")` by default; pass `getRequestId: (c) => ...` to either. Pass your
app's env type, `rateLimit<AppEnv>({...})`, for typed variables in `keyFor`,
`store` and `onStoreError`. `X-RateLimit-Reset` is epoch seconds (GitHub's
convention), not the IETF draft's seconds-from-now `RateLimit-Reset`.

**A dependency being down** is a deliberate error, not a crash: `throw new
ApiException(503, "Store unreachable", "STORE_UNAVAILABLE")`. `ApiException`
accepts 502, 503 and 504 for this, and does not go to `onError`.

**Tell the limiter which proxy to believe.** `rateLimit({ trust })` (and
`clientIp(c, trust)`) takes `"cloudflare"` (read `cf-connecting-ip`, but only on
Cloudflare Workers, where every request comes through the edge),
`{ cloudflare: { originLocked: true } }` (read it on any runtime; you promise the
origin accepts connections only from Cloudflare's IP ranges), `{ forwardedHops: n }`
(`n` proxies of yours append to `x-forwarded-for`; the client is the n-th entry
from the right, and `cf-connecting-ip` is ignored) or `"none"`. `rateLimit`
throws at construction unless you give `trust` or `keyFor`, because `"none"`
makes every client share one bucket per limiter; pass it only if you want that. A client
can set `cf-connecting-ip` itself anywhere but behind Cloudflare, so on Node, Bun
or Deno plain `"cloudflare"` ignores it and there is no client IP (`onNoIp`
applies, below). Workers is detected by `navigator.userAgent === "Cloudflare-Workers"`.

A request with no usable IP is, by default (`onNoIp: "bucket"`), keyed `no-ip`
within its limiter's `scope`, never a bucket shared with other limiters. Once
that bucket is full, everyone without an IP gets 429, bystanders included.
`onNoIp: "allow"` lets IP-less requests through unlimited; `onNoIp: "reject"`
answers them 400 `BAD_REQUEST` without touching the store. IPv6 clients are keyed by their /64. The
built-in `memoryStore` is a fixed window, not a sliding one.

429s use the same error envelope as everything else, so the client's `ApiError`
path handles them without a special case.

## Portability adapters

Server pieces default to Cloudflare. These plugs let the same app run on
Node/Bun (Docker included), Vercel, Upstash, Supabase and Netlify. Four interfaces in
`@dobbykit/server/adapters`: `KeyValue`, `Queue<T>`, `BlobStore` and
`Defer`. No adapter adds a dependency (each is fetch or a structural binding
type) and each takes its config as an argument, never from env at import.

| Import | Adapter | Runtime |
|---|---|---|
| `…/adapters` | `memoryKv`, `memoryQueue(handler)` | one process: tests, dev, a single container |
| `…/adapters` | `processDefer()` | Node/Bun: run work after the response, errors caught |
| `…/adapters` | `waitUntilDefer(ctx)` | Workers `ctx`, Netlify Functions `context`: anything with `waitUntil` |
| `…/adapters` | `kvRateLimitStore(kv)` | any `KeyValue`; exact with `incr`, approximate without |
| `…/adapters/node` | `fsBlobStore(dir)` | Node/Bun/Docker (mount a volume); rejects `..` and absolute keys |
| `…/adapters/cloudflare` | `cloudflareKv(ns)`, `r2BlobStore(bucket)`, `cloudflareQueue(binding)` | Workers KV, R2, Queues producer |
| `…/adapters/upstash` | `upstashKv`, `upstashRateLimitStore`, `qstashQueue` | anywhere fetch runs |
| `…/adapters/supabase` | `supabaseBlobStore` | Supabase Storage, incl. signed GET and upload URLs and TUS resumable targets |
| `…/adapters/vercel` | `vercelDefer(waitUntil)` | Vercel Functions: pass `waitUntil` from `@vercel/functions` |
| `…/adapters/s3` | `s3BlobStore` | S3, R2's S3 API, MinIO: SigV4 presigned GET/PUT and multipart, fetch only |

```ts
// Exact shared rate limiting off Cloudflare
rateLimit({ store: (c) => upstashRateLimitStore({ url: c.env.UPSTASH_URL, token: c.env.UPSTASH_TOKEN }), trust: { forwardedHops: 1 } })
```

A Cloudflare Queues binding can be passed as a `Queue<T>` as is;
`cloudflareQueue(binding)` adds whole-second delays and a `sendBatch` split
into Cloudflare's 100-message calls. `cloudflareConsumer` in `./jobs` is the
receiving end.
Workers KV has no atomic increment, so `kvRateLimitStore(cloudflareKv(ns))` is
approximate; use the Durable Object store for an exact count there.
`@dobbykit/ai`'s `kvCache` and `kvBudgetStore` take any of these
`KeyValue`s.

**On Vercel**, background work is `vercelDefer(waitUntil)` with `waitUntil`
from [`@vercel/functions`](https://vercel.com/docs/functions/functions-api-reference/vercel-functions-package#waituntil)
(Dobby Kit takes the function, so it does not depend on the package). Key-value
and rate limiting are the Upstash adapters: [Vercel KV is now Upstash
Redis](https://vercel.com/docs/redis) from the Marketplace, so pass the REST URL
and token the integration adds to `upstashKv` / `upstashRateLimitStore`, and use
`qstashQueue` for a queue. **No Vercel Blob adapter**: Vercel documents
[Blob](https://vercel.com/docs/vercel-blob) only through its SDKs, not as an
HTTP API, so there is nothing stable to call over fetch. Use `s3BlobStore`,
`supabaseBlobStore`, or `@vercel/blob` directly.

**No Netlify Blobs adapter.** Netlify documents Blobs only through its
`@netlify/blobs` SDK, not as an HTTP API, so there is nothing stable to call
without that dependency. On Netlify, use Upstash or Supabase for storage, and
`waitUntilDefer(context)` for background work.

## Jobs

`@dobbykit/server/jobs`: background work over any `Queue` (Cloudflare
Queues, QStash, `memoryQueue`). Typed input checked at enqueue, retries with
backoff, a timeout that aborts `ctx.signal`, a dead-letter list, pause/resume,
idempotent keys and cron schedules. No dependency: the store is any
`KeyValue`, and zod is the peer you already have.

**Jobs or workflows?** Use kit-server `jobs` for quick fire-and-forget
background tasks; use kit-db workflows for long-running, multi-step,
crash-safe work or work that needs a person's approval.

- Job: `await sendReceipt.enqueue({ orderId })`
- Workflow: `await wf.start(refund, { orderId })`, where `refund` calls `step.approval({ approvers: [managerId] })`

```ts
const sendReceipt = defineJob({
  name: "send-receipt",
  input: z.object({ orderId: z.string() }),
  retry: { attempts: 5, backoff: "exponential", baseSeconds: 30 },
  timeoutSeconds: 20,
  run: async ({ orderId }, ctx) => mailer.receipt(orderId, { signal: ctx.signal }),
})
const nightly = defineSchedule({ name: "nightly", cron: "30 2 * * *", job: cleanup, input: {} })

// per request / per isolate, from env
const jobs = createJobs({ jobs: [sendReceipt, cleanup], schedules: [nightly], queue, store })
await sendReceipt.enqueue({ orderId }, { key: orderId }) // once per key
```

- **Retries.** A failed run is re-sent with `attempt + 1` after
  `baseSeconds × 2^(attempt-1)` (or fixed), capped at 12 h. After the last
  attempt it goes to the dead-letter list with its input and error:
  `jobs.listDead()`, `jobs.retryDead(id)`. Default 3 attempts, 10 s base.
- **Idempotency.** `enqueue(input, { key })` sends once per key for
  `keyTtlSeconds` (exact with a store that has `incr`). If the queue refuses the
  message the key is freed, so enqueue it again. To dedupe the *run*
  in your database instead, pass
  `idempotency: (key, scope, fn) => withIdempotency(db, key, scope, fn)` from kit-db.
- **Outbox.** Enqueue in the same write as the data change, then drain into the jobs queue:
  ```ts
  const m = jobs.outboxMessage(sendReceipt, { orderId })   // validated now
  await db.batch([(tx) => tx.insert(orders).values(order), enqueue(db, m.topic, m.payload)])
  await drainOutbox(db, jobs.outboxQueue)                   // dedupes on the outbox row id
  ```
- **Schedules.** 5-field cron (lists, ranges, steps; dom/dow either-matches
  like Vixie cron), read in UTC or in an IANA `timeZone` on the schedule
  (`timeZone: "Asia/Kolkata"`; a daylight-saving gap skips that run, an
  overlap runs twice). `jobs.runDueSchedules(now)` enqueues each due schedule
  keyed by minute, so a double tick runs it once.
- **Pause.** `jobs.pause(name)`: queued runs come back every `pausedDelaySeconds` until `resume`.
- **`onJobRun`**: name, id, attempt, duration, ok, error code, actor
  (`{ type: "user" | "agent" | "system", id }`, same as kit-db's audit actor;
  pass `actor` at enqueue, default system).
- **Agent tools.** `jobTools(jobs)` returns plain MCP tools: `list_failed_jobs`,
  `retry_job` (gated by `requireApproval`; `retryWithoutApproval` to skip),
  `pause_job`, `resume_job`.

- **Steps (durable workflows).** `run: async (input, { step }) => …` with
  `step.run(name, fn)` (result memoised in the store, so a retry resumes after
  the last finished step), `step.sleep(name, seconds)` (re-enqueues, any
  length), `step.waitFor(name, { event, timeoutSeconds })` (resumes on
  `jobs.emit(event, payload)`, null on timeout) and
  `step.waitForApproval(name, summary)` (resumes on `jobs.approve(id, step)`
  or the `decide_job_approval` agent tool, which asks the person via
  `requireApproval`). Step results replay as JSON.
- **Concurrency and rate limits.** `concurrency: { key: (input) => input.accountId, limit: 1 }`
  and `rateLimit: { key, max, windowSeconds }` (any `RateLimitStore`). Over the
  limit the message is re-enqueued with a delay, never dropped. Every wake-up
  of a stepped job counts as a run.
- **Events.** `jobs.on("user.signup", [welcome, crm])` (or `triggers`), then
  `jobs.emit("user.signup", payload)` starts each job and wakes runs waiting
  on that event. Through the outbox: `const e = jobs.outboxEvent(event, payload)`, then `enqueue(db, e.topic, e.payload)`.
- **Progress and cancel.** `ctx.progress(done, total, note)`; `jobs.status(id)`
  returns state, attempt, progress and last error (`trackStatus: false` to
  skip the writes). `jobs.cancel(id)`: the run does not start, stops at its
  next step, and in this process `ctx.signal` aborts. `JobRuns` in
  `@dobbykit/ui/domain/job-runs` renders these rows.
- **AI budget.** `budget: { key: (i) => i.userId, limitUsd: 1, windowSeconds: 86_400 }`
  plus `budgetStore` (kit-ai's `kvBudgetStore` or `durableObjectBudgetStore`
  fit as-is). Spend comes from `ctx.recordCost(usd)` and shows in `onJobRun`
  as `costUsd`. Checked before the run and between steps: a run already
  under way can overshoot by its own spend. Exhausted: dead-lettered as
  `BUDGET_EXCEEDED`, never retried.
- **Tests.** `createTestJobs({ jobs })` queues in memory with a virtual
  clock; `await jobs.runAll()` runs everything, retries, sleeps and timeouts
  included (`{ advanceTime: false }` runs only what is due now).

Delivery is at least once. Make `run` safe to repeat, or key it.

> **Warning: a store without `incr` (Workers KV) is only safe within one
> store object.** Waits, approvals and `concurrency` limits are locked across
> processes when the store has `incr` (`upstashKv`). Without it, two isolates
> or servers (or two store objects, such as one built per request) acting at
> the same instant can still lose a wait or an approval, or run past a limit.
> Enqueue keys are only approximate without `incr`, and the dead-letter list
> can drop an id with any store. If that matters, use a store with `incr`, or
> kit-db workflows.

### Wiring: Cloudflare (Queues + KV + cron trigger)

```ts
// wrangler: [[queues.producers]] binding = "JOBS"; [[queues.consumers]] queue = "jobs";
//           [triggers] crons = ["* * * * *"]
const make = (env: Env) =>
  createJobs({ jobs: [sendReceipt, cleanup], schedules: [nightly], queue: env.JOBS, store: cloudflareKv(env.KV) })

export default {
  fetch: app.fetch,
  queue: (batch: MessageBatch, env: Env) => cloudflareConsumer(make(env))(batch),
  scheduled: (event: ScheduledEvent, env: Env, ctx: ExecutionContext) => cloudflareScheduled(make(env))(event, env, ctx),
}
```

### Wiring: Upstash (QStash + Redis), any fetch runtime

```ts
const make = (env: Env) =>
  createJobs({
    jobs: [sendReceipt],
    queue: qstashQueue({ token: env.QSTASH_TOKEN, destinationUrl: "https://app.example/api/jobs" }),
    store: upstashKv({ url: env.UPSTASH_URL, token: env.UPSTASH_TOKEN }),
  })

app.post("/api/jobs", (c) =>
  qstashReceiver(make(c.env), {
    keys: { currentSigningKey: c.env.QSTASH_CURRENT_SIGNING_KEY, nextSigningKey: c.env.QSTASH_NEXT_SIGNING_KEY },
    url: "https://app.example/api/jobs", // what QStash signed, if a proxy rewrites request.url
  })(c.req.raw),
)
```

The receiver verifies `Upstash-Signature` (HS256 JWT, current or next key,
issuer, expiry, body SHA-256) with Web Crypto and answers 401 on a bad one.

### Wiring: Docker / Node / Bun, one container

```ts
const jobs = inProcessJobs({ jobs: [sendReceipt], schedules: [nightly], store: upstashKv(cfg) })
const stop = startScheduler(jobs)
process.on("SIGTERM", stop)
```

`inProcessJobs` runs on `memoryQueue`: pending runs die with the process.
For more than one container, use QStash as above, or `startWorker(jobs, { receive, ack })`
over a queue you own.

## Storage

`@dobbykit/server/storage`: uploads over any `BlobStore`, checked
before they land. Size and type are validated before a signed PUT URL is
issued; `confirmUpload` re-checks what actually arrived (a signed URL cannot
enforce either) and deletes it if it fails. Stores that cannot presign
(`fsBlobStore`, an R2 binding) throw `PRESIGN_UNSUPPORTED`: use
`acceptUpload(ctx, request)`, which streams the body through the server, stops
at `maxBytes`, and sniffs magic bytes (PNG, JPEG, GIF, WebP, HEIC, HEIF, AVIF,
PDF) so a renamed file is rejected. HEIC, HEIF and AVIF gain magic-byte
detection only, and `allowedTypes` still controls which types are accepted.

```ts
const uploads = createUploads({
  store: supabaseBlobStore({ url, serviceRoleKey, bucket: "avatars" }),
  maxBytes: 5_000_000,
  allowedTypes: ["image/png", "image/jpeg", "image/webp"],
  afterUpload: (u) => makeThumbnail.enqueue({ key: u.key }),
})
const { url: putUrl, key } = await uploads.presignUpload({ userId }, { name, type, size })
// browser: fetch(putUrl, { method: "PUT", body: file, headers: { "Content-Type": type } })
await uploads.confirmUpload({ userId }, key)
```

- **Metadata.** Both `acceptUpload` and `confirmUpload` (including
  `completeMultipart`) strip EXIF/XMP/IPTC/text metadata (GPS included) from
  JPEG, PNG and WebP by default by walking the container; pixels and colour
  profiles stay, and so does orientation: when the source has an Orientation
  tag, the EXIF block is rewritten to hold only that. Pass
  `stripMetadata: false` to opt out and keep original bytes. For direct
  uploads, stripping takes effect at confirmation: raw size and type are
  checked first. Quota and dedupe use the cleaned bytes. A failed rewrite
  leaves the upload pending and skips accounting and `afterUpload`. Retry
  with the same key and multipart upload ID. Use `kv` to resume across
  processes. Without it the retry must use the same uploads instance. HEIC, HEIF and
  AVIF gain detection only and pass through unchanged. An existing post-upload
  cleanup job that only ran `stripMetadata(bytes)` on new JPEG, PNG or WebP
  uploads can be retired once every upload path confirms through
  `confirmUpload` or `acceptUpload` with default stripping enabled; keep a job
  only to backfill pre-existing objects or process other formats.
- **Quotas.** `quota: { bytes }` with a `kv` counts each user's bytes
  (confirm and accept add, `remove` releases), or pass `usage: (ctx) => …`
  to count from your own table. Checked before presign and accept: `QUOTA_EXCEEDED`.
- **Abandoned uploads.** With a `kv`, presigned but unconfirmed keys are
  tracked; `abandonedUploadsJob(uploads)` on a schedule deletes those older
  than `abandonAfterHours` (default 24) and aborts unfinished multipart uploads.
- **Dedupe.** `dedupe: true` stores identical content once at
  `sha256/<hash>`, reference-counted in `kv`; each user's key still resolves
  to it, and the bytes go when the last reference is removed.
- **Resumable.** `startResumable(ctx, file)`: on `s3BlobStore` (S3, R2's S3
  API, MinIO) presigned multipart part URLs, then `completeMultipart`; on
  `supabaseBlobStore` a TUS target (`/upload/resumable/sign` with a signed
  token as `x-signature`, 6 MiB chunks), then `confirmUpload`.
- **Resize.** `uploads.resize(ctx, key, { width })` writes `<key>@<width>w`
  through a `resizer`: `cloudflareImagesResizer(env.IMAGES)` on Workers; on
  Node, wrap the image library you already have (Dobby Kit adds none). Call it
  from a job enqueued in `afterUpload`.
- **UI.** `@dobbykit/ui/domain/upload` (`Upload`): drag and drop,
  per-file XHR progress to the presigned URL, retry, size and type hints.

Keys are `<userId>/<uuid>-<safe name>` by default and pass `assertBlobKey`;
every method refuses a key outside the caller's prefix (`canAccess` to
change that). Errors are `UploadError` with a `code` and the HTTP `status`
to answer with (413 too large, 415 type, 403 not yours, 501 no presign).

### Streaming ZIP downloads

`streamZip(store, entries, opts?)` streams several stored objects as a single
uncompressed (STORE) classic ZIP archive with UTF-8 filenames and data
descriptors, opening one object at a time so slow downloads stay within
bounded working memory.

```ts
import { streamZip, ZipError } from "@dobbykit/server/storage"

app.get("/downloads/bundle.zip", async (c) => {
  const userId = c.get("userId")
  // Authorize every key before passing it to streamZip.
  const files = await listAuthorizedFiles(userId)
  try {
    const body = streamZip(
      store,
      files.map((f) => ({ key: f.storageKey, name: f.filename })),
      { maxArchiveBytes: 250 * 1024 * 1024 },
    )
    return new Response(body, {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": 'attachment; filename="bundle.zip"',
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    })
  } catch (err) {
    if (err instanceof ZipError) return c.json({ error: err.message }, err.status)
    throw err
  }
})
```

- **Adapter support.** `streamZip` requires the optional `BlobStore.getStream`
  method. The bundled `fsBlobStore`, `r2BlobStore`, `s3BlobStore` and
  `supabaseBlobStore` adapters implement it over native streams (Node/Bun file
  streams, R2 `R2ObjectBody.body`, and `fetch` `Response.body`). Stores without
  `getStream` throw `ZipError` with code `STREAM_UNSUPPORTED` (501).
- **Caller authorization.** `streamZip` does not know who is downloading and
  reads any storage key you give it. Verify that the caller is allowed to read
  each key before constructing `entries`.
- **Archive limits.** Classic (non-ZIP64) limits apply by default: at most
  65,535 entries (`ZIP_MAX_ENTRIES`), 65,535 UTF-8 bytes per archive filename
  (`ZIP_MAX_NAME_BYTES`), 4,294,967,295 bytes (~4 GiB) per file
  (`ZIP_MAX_FILE_BYTES`), and 4,294,967,295 bytes total archive size
  (`ZIP_MAX_ARCHIVE_BYTES`). Pass `maxEntries`, `maxFileBytes` or
  `maxArchiveBytes` in `opts` for tighter per-route caps. Unsafe filenames
  (empty, leading/trailing `/`, `..`, `.`, `//`, `\`, drive prefixes like
  `C:`, ASCII control characters) and duplicate or conflicting file/directory
  names are rejected.
- **Failures after streaming starts.** Adapter support, storage keys, archive
  filenames, duplicates, entry counts and header-size limits are validated
  synchronously before `streamZip` returns, so you can answer with a normal
  JSON error status. Once the `Response` begins streaming, a missing object
  (`NOT_FOUND`), storage read error, or file/archive size overflow
  (`FILE_TOO_LARGE`, `ARCHIVE_TOO_LARGE`) cancels the active source stream and
  errors the `ReadableStream`: the HTTP 200 headers are already sent, so the
  connection aborts and the client sees a failed download instead of a valid
  archive.

## Logging

```ts
import { createLogger, type Logger } from "@dobbykit/server/observability/logger"
import { requestId } from "@dobbykit/server/middleware/request-id"

export const log = createLogger({ level: "info", base: { service: "api" } })

const app = new Hono<{ Variables: { reqId: string; logger: Logger } }>()
app.use("*", requestId({ childLogger: (id) => log.child({ reqId: id }) }))
app.get("/x", (c) => {
  c.get("logger").info({ userId: "u1" }, "handled")
  return c.text("ok")
})
```

```json
{"level":"info","time":"2026-09-25T07:15:49.201Z","msg":"handled","service":"api","reqId":"9f3c…","userId":"u1"}
```

One JSON line per entry, written through `console`, with no dependencies. pino
is Node-flavoured: its pretty transport needs `worker_threads`, which is why
app-a deploys with `--external:pino-pretty --external:worker_threads`.

- **pino's call shapes**: `log.info({ ...fields }, "msg")`, `log.info("msg")`,
  `log.error(err, "msg")` (the error goes under `err`), and also
  `log.info("msg", { ...fields })`, app-b's. `trace` to `fatal`.
  printf interpolation (`%s`) is not supported.
- **Levels are live.** `log.level = cfEnv.LOG_LEVEL` takes a string and throws
  on an unknown one. A child follows its parent's level, including later
  changes, until given its own (`child.level = …` or `child(b, { level })`).
  `silent` writes nothing.
- **Secrets are redacted by default**, at any depth: in fields, child bindings,
  arrays, `Headers`, `Map`s and error properties. The keys are password,
  passwd, token, secret, authorization, cookie and apiKey. Matching ignores
  case, `_` and `-`, and takes suffixes, so `accessToken`, `x-api-key` and
  `set-cookie` are covered while `maxTokens` is not. `redact: ["email",
  "user.phone", "items.*.card"]` adds a key name (any depth) or a path from the
  top of the fields. Values become `"[redacted]"`. Strings are not scanned: a
  secret inside `msg` or an error message goes out as written.
- **Errors** anywhere in the fields become `{ name, message, stack, cause,
  ...own props }`. `production: true` drops `stack`.
- **It never throws on data.** Cycles become `"[Circular]"`, bigints become
  strings, functions are dropped. A throwing getter still yields the line, with
  a `logError` field saying why the fields are missing.
- **`write(line, level)`** defaults to `console.error` for error and fatal,
  `console.warn` for warn and `console.log` otherwise; Workers Logs takes
  severity from the console method. `messageKey` renames `msg`.
- **`redactFields(ctx)`** is the same cleaning on its own, for context sent
  elsewhere: `createSentry` scrubs error text but not context.
- It takes config and never reads env.

### Migrating app-a: yes, it can drop pino

`lib/logger.ts` (30 lines) becomes:

```ts
import { createLogger } from "@dobbykit/server/observability/logger"
import { getRuntimeEnv } from "./runtime-env"

export const logger = createLogger({ level: getRuntimeEnv().LOG_LEVEL ?? "info" })
```

Every call site keeps working. They are all `(fields, msg)`, `(fields)` or
`(msg)`, and none uses `%s`. `index.ts`'s per-fetch `logger.level =
cfEnv.LOG_LEVEL` compiles as is, and `middleware/request-id.ts` does not change.
Remove `pino` and `pino-pretty` from `package.json`, and both `--external` flags
from `deploy:api`. `{ err: e }` still serialises the error.

If anything reads the logs, four things change on the wire: `level` is
`"info"`, not `30`; `time` is ISO, not epoch ms; there is no `pid` or
`hostname`; and the error has `name` where pino's serializer wrote `type`. The
loss is pino-pretty's coloured local output. A `write` for local dev covers most
of it:

```ts
write: isDev
  ? (line) => {
      const { level, time, msg, ...rest } = JSON.parse(line)
      console.log(`${time.slice(11, 19)} ${level.toUpperCase().padEnd(5)} ${msg ?? ""}`, rest)
    }
  : undefined,
```

Unlike pino as app-a configured it, which had no `redact`, it redacts by default.

### Migrating app-b

Its call sites are `logger.info("event", fields)`, not pino's shape. That form
is supported, so they stay. `packages/observability/src/logger.ts` (43 lines)
becomes a shim that keeps the `event` key and writes every line to
`console.log`, because `index.test.ts` captures `console.log`, error lines
included:

```ts
import { createLogger as create, type Logger } from "@dobbykit/server/observability/logger"
import type { RunContext } from "./context"

export type { Logger }
export { redactFields as redact } from "@dobbykit/server/observability/logger"

export const createLogger = (context: RunContext, write = (line: string) => console.log(line)): Logger =>
  create({ base: context, messageKey: "event", write })
```

`context.ts` and `hono.ts` stay: the `req_` and `trace_` ids, the `traceparent`
parse and the request start and complete lines belong to it. Three things
change. The line has `time`, not `timestamp`. The censor is `"[redacted]"`, not
`"[REDACTED]"`, which is one assertion in `logger.test.ts`. And a sink now
receives the JSON line, so that test pushes `JSON.parse(line)`. Its old
redaction matched a secret word anywhere in a top-level key: `tokenCount` was
redacted and a nested `apiKey` was not. This one matches the suffix at any
depth. It gains level filtering and error serialisation, so `request.failed`
can log the error itself instead of `error.message`.

## Notifications and reporting

```ts
import { createEmailer } from "@dobbykit/server/notify/email"
import { createTelegram } from "@dobbykit/server/notify/telegram"
import { createPusher } from "@dobbykit/server/notify/push"
import { createSentry } from "@dobbykit/server/observability/sentry"
```

All plain `fetch` — they run on Workers, where the official Sentry SDK does not.
All return `false` rather than throwing: a failed notification must not fail the
request that triggered it.

**`createPusher` prunes dead subscriptions.** A push endpoint returning 404 or
410 is permanently gone, and one that is never pruned is retried on every future
notification forever. A transient 500 is *not* pruned.

**`webCryptoPushSender` sends on Workers.** It implements VAPID (ES256 JWT) and
RFC 8291 `aes128gcm` payload encryption on Web Crypto only: no Node APIs, no
dependency. Pass VAPID keys as base64url (public: the 65-byte uncompressed
point you give `pushManager.subscribe`; private: the 32-byte scalar), read from
your env by the caller:

```ts
import { createPusher, webCryptoPushSender } from "@dobbykit/server/notify/push"

const pusher = createPusher({
  send: webCryptoPushSender({
    vapid: { subject: "mailto:ops@example.com", publicKey, privateKey },
    // ttl (seconds, default 86400), urgency, fetch are optional
  }),
  removeSubscription: (id) => db.deleteSubscription(id),
})
await pusher.sendTo(subscriptions, { title: "Hi", message: "Hello" })
```

A non-2xx response throws with `statusCode`, which is how 404/410 get pruned.
The sender is still injectable, so Node apps can wrap `web-push` instead.
Payloads over 3993 bytes are rejected (the RFC 8291 single-record limit).

**`createTelegram` is operator-level only.** The chat is a single owned channel,
so no user or household data belongs in it — amounts, names, account
identifiers. Use push for per-user messages. That warning is carried from
app-a, where it was the reason the two were separate functions.

`createSentry` takes configuration rather than reading a module-level env
singleton, which is what made app-a's version untestable and non-portable.

**Error text is scrubbed before it leaves.** Messages and stacks routinely
carry credentials and personal data — a failed query with an email in it, a URL
with a token. `redactSecrets` runs over both by default (bearer tokens, JWTs,
`password=`/`token:`-style secrets, emails, 9+ digit runs). Pass `scrub` to
extend it, `includeStack: false` to drop stacks, and `beforeSend` to allowlist
context or drop an event (`return null`). Context values are not scrubbed —
pass only what you mean to send.

**Events go to Sentry's envelope endpoint** (`/api/<project>/envelope/`), not the
deprecated Store API. The stack is sent as parsed frames (`function`, `filename`,
`lineno`, `colno`, `in_app`), oldest call first, and scrubbed like the message.
`captureException(err, context, scope)` takes the per-event context as a third
argument: `scope.tags` (merged over `createSentry({ tags })`), `scope.request`
(`url`, `method`, `query_string`, `headers`; headers whose name matches
`/key|token|secret|auth|cookie|session|password/i` are dropped, such as
`authorization`, `cookie`, `x-api-key` and `x-csrf-token`; the values of the
other headers, the url and the query string are scrubbed) and `scope.user`
(`id`, `username`, `ip_address`). `context` still lands in `extra`. Tags and user
values are not scrubbed — pass only what you mean to send.

```ts
sentry.captureException(err, { job: "sync" }, {
  tags: { route: "/pay" },
  request: { url: c.req.url, method: c.req.method },
  user: { id: session.userId },
})
```

**`captureException` returns its request — keep it alive on Workers.** It
resolves to whether Sentry accepted the event and never rejects. A Worker's
isolate is frozen once the response is sent, so an unawaited report is cut off
mid-flight; pass it to `ctx.waitUntil`. `errorHandler` does this for you when
`onError` returns the promise, as in the example above. Do not sleep instead.

```ts
c.executionCtx.waitUntil(sentry.captureException(err, { job: "sync" }))
```

### Not lifted

`scheduled.ts` is a map from cron expressions to app-a's own task names
(`zerodha-sync`, `monthly-reports`). The pattern is trivial and the content is
entirely product-specific, so there is nothing general to share.

## Notifications: templates, preferences, inbox, delivery tracking

```ts
import { createNotifier, defineTemplates, kvNotifyStore, notifyJob } from "@dobbykit/server/notify/notifier"
import { resendSender, msg91Sms, twilioSms, whatsappSender, pushSender, smsSenderFor, devSender } from "@dobbykit/server/notify/channels"
import { resendWebhook, twilioWebhook, metaWebhook, unsubscribeRoute } from "@dobbykit/server/notify/webhooks"
import { notifyTools } from "@dobbykit/server/notify/tools"
```

One call, `notifier.notify(userId, "event.key", data, { channels?, priority?, idempotencyKey? })`,
validates `data` against the template's zod schema, then for each channel the
template has: checks preferences, suppression, WhatsApp opt-in, quiet hours and
the per-user rate limit, renders the variant for the user's locale (English as
the fallback), records a `queued` delivery and hands the send to `defer` (or a
job). The request never waits on a provider. It returns what happened per
channel: `queued`, or `skipped` with a reason (`PREFS`, `SUPPRESSED`,
`NO_OPT_IN`, `QUIET_HOURS`, `RATE_LIMITED`, `NO_ADDRESS`, `NO_SENDER`, `DUPLICATE`).

```ts
const templates = defineTemplates({
  "order.shipped": {
    category: "orders",
    data: z.object({ orderId: z.string(), url: z.string().url() }),
    en: {
      email: { subject: (d) => `Order ${d.orderId} shipped`, html: (d) => `<p>On its way.</p>`,
               action: { label: () => "Track", url: (d) => d.url } },
      sms: { text: (d) => `Order ${d.orderId} shipped`, dltTemplateId: "1107…", senderId: "ACMEIN",
             providerTemplateId: "msg91-flow-id", params: (d) => ({ order: d.orderId }) },
      whatsapp: { template: { name: "order_shipped", language: "en", params: (d) => [d.orderId] } },
      push: { title: () => "Shipped", body: (d) => `Order ${d.orderId}`, url: (d) => d.url },
      inApp: { title: () => "Shipped", body: (d) => `Order ${d.orderId}`, link: (d) => d.url },
    },
    locales: { hi: { inApp: { title: () => "भेज दिया", body: (d) => `ऑर्डर ${d.orderId}` } } },
  },
})

const store = kvNotifyStore(kv)
const notifier = createNotifier({
  templates, store,
  channels: { email: resendSender({ apiKey, from }), sms: msg91Sms({ authKey }),
              whatsapp: whatsappSender({ accessToken, phoneNumberId, apiVersion: "v23.0", isWindowOpen: store.isWindowOpen }) },
  recipients: async (userId) => db.contactFor(userId),   // { email, phone, locale, timezone }
  defer: waitUntilDefer(c.executionCtx),
  secret: env.NOTIFY_SECRET, unsubscribeUrl: "https://api.example.com/unsubscribe",
  rateLimitStore: kvRateLimitStore(kv),
})
```

**Sending.** Without a job queue, sends run in `defer` with a few in-process
retries. Register `notifyJob(notifier, z)` with `createJobs` and every send
becomes a job instead: the jobs backoff, dead-letter list and restarts apply,
and quiet hours delay the send instead of skipping it (with no queue, a non-urgent
send inside quiet hours is dropped with reason `QUIET_HOURS`, never retried later). Each delivery id is a
hash of user, event, idempotency key and channel, so a repeated `notify` with
the same key sends nothing more, and `deliver` leaves a delivery that is past
`queued` alone, so a redelivered job does not send twice. With a job queue, a
repeat hands over again a delivery that was never attempted, so one the queue
refused is not stuck; `notifyJob` keys the job on the delivery id, so one already
waiting is not queued twice (for `keyTtlSeconds`). Resend also gets the id as its
`Idempotency-Key`.

**Preferences** are per user × category × channel, absent meaning allowed.
`security`, `otp` and `billing` are required (`required` option): they cannot be
turned off, skip the rate limit and carry no unsubscribe link. Quiet hours
(`{ start: "22:00", end: "08:00", timezone? }`, per user or a notifier default)
are read in the user's zone, default Asia/Kolkata; `priority: "urgent"` bypasses
them, and in-app messages ignore them.

**One-click unsubscribe.** Non-required email carries `List-Unsubscribe` and
`List-Unsubscribe-Post: List-Unsubscribe=One-Click` (RFC 8058) with a signed
token. Mount `unsubscribeRoute(notifier)` at `unsubscribeUrl`: the POST turns
that category's email off; a GET only shows a confirm button, because mail
scanners prefetch links.

**Email** is wrapped in a themed layout (`emailLayout`) whose colours are
kit-tokens' dobby theme (`DEFAULT_EMAIL_THEME`; pass `emailTheme` for
another). Plain text is derived from the HTML when a variant gives none.

**Inbox.** `notifier.inbox.list(userId, { cursor, limit, archived })`,
`unreadCount`, `markRead(ids)`, `markAllRead`, `archive(id)`. Polling only.

**Delivery tracking.** Each send is a record (`queued`, `sent`, `delivered`,
`opened`, `failed`, `bounced`, `skipped`) with a masked address and a reason
code, never the body. Webhook handlers verify the provider's signature, then
normalise events into `notifier.recordEvents`; a status never moves backwards.
A hard bounce or complaint (Resend) or STOP (Twilio, WhatsApp) suppresses that
address on that channel. Suppressions are keyed by a hash of the address.

**Lifting a block.** An inbound START (Twilio: also YES, UNSTOP and
`OptOutType=START`) lifts a block that STOP made on that channel, never a bounce
or complaint. `notifier.blockReason(userId, channel)` returns `{ reason, at }`
or `null`; `notifier.unblock(userId, channel)` lifts the block on the user's
current address whatever its reason, so call it only when the person asked or the
bounce is fixed. A provider may keep its own block list. A custom `NotifyStore`
needs `getSuppression` and `unsuppress` for all of this; without them both calls
throw `UNSUPPORTED` and START leaves the address blocked.

**India.** SMS to `+91` is refused without `dltTemplateId` and `senderId` on
the template (TRAI DLT), before any request is made. WhatsApp sends need
`notifier.setOptIn(userId, "whatsapp", { source })` first. Free text goes only
while the user's 24 h service window is open (inbound messages through
`metaWebhook` open it); otherwise the approved template is sent.

**OTP.** `smsSenderFor(msg91Sms(...), { dltTemplateId, senderId, providerTemplateId, params })`
is an auth `SmsSender`, so `requestPhoneOtp` sends through a real provider.

**Data export and erasure.** `notifier.exportUser(userId)` returns prefs,
opt-ins, inbox and delivery history; `notifier.deleteUser(userId)` erases them.
Call both next to kit-db's `exportUser` / `deleteUser`; server does not
depend on db.

**Agent tools.** `notifyTools({ notifier, isStaff })`: `list_my_notifications`,
`notification_prefs`, `update_prefs` for the signed-in user, and
`send_notification` for staff only, through `requireApproval`.

**Safety.** `onEvent` gets ids, channels, statuses and reason codes; bodies and
codes are never logged, and a queued body is deleted once sent (or expires).
`devSender(channel)` prints messages locally and throws in production and
staging. Provider errors are classified by status (4xx permanent except 408 and
429) and their response bodies are dropped, since they can echo the message.

### Providers and their docs

| Channel | Sender | Docs |
|---|---|---|
| Email | `resendSender` | https://resend.com/docs/api-reference/emails/send-email |
| Email | `postmarkSender` | https://postmarkapp.com/developer/api/email-api |
| SMS | `twilioSms` | https://www.twilio.com/docs/messaging/api/message-resource |
| SMS | `msg91Sms` | https://control.msg91.com/apidoc/textsms/send-sms-flow.php |
| WhatsApp | `whatsappSender` | https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages |
| Push | `pushSender` | existing `webCryptoPushSender` (RFC 8291/8292) |
| Telegram | `telegramSender` | https://core.telegram.org/bots/api#sendmessage |

| Webhook | Scheme | Docs |
|---|---|---|
| `resendWebhook` | Svix HMAC-SHA256, 5 min tolerance | https://docs.svix.com/receiving/verifying-payloads/how-manual |
| `twilioWebhook` | `X-Twilio-Signature`, HMAC-SHA1 | https://www.twilio.com/docs/usage/security |
| `metaWebhook` | `X-Hub-Signature-256`, HMAC-SHA256 | https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/create-webhook-endpoint |

### Not supported

- **AWS SES.** Needs SigV4 request signing and SNS message verification for its
  events; left out rather than half done.
- **MSG91 delivery webhooks.** MSG91 documents no signature scheme, and an
  unverified status endpoint lets anyone mark messages delivered or suppress
  numbers. MSG91's newer docs also name the flow field `template_id` where the
  API reference says `flow_id`; this follows the reference.
- **Postmark webhooks.** Postmark documents basic auth and IP ranges, not a
  signature.
- **Twilio idempotency, Postmark idempotency.** Neither documents one, so a
  retry after a network timeout can send twice.
- **A SQL store.** `NotifyStore` is an interface; only the KeyValue store ships.
  Its per-user lists are read-modify-write and capped (`maxItems`, default 200).
- Campaigns, segments, digests and UI are out of scope.

## OAuth 2.1 resource server

For making a product **agent-reachable**: an MCP server, or any API an agent
calls holding a token someone else issued. This is the opposite side from
`auth/` — that logs users in; this accepts tokens minted elsewhere.

```ts
import { createTokenVerifier } from "@dobbykit/server/oauth-rs"
import { registerProtectedResourceMetadata, requireToken, requireScopes }
  from "@dobbykit/server/oauth-rs/hono"

const RESOURCE = "https://mcp.example.com"
const META = `${RESOURCE}/.well-known/oauth-protected-resource`

registerProtectedResourceMetadata(app, {
  resource: RESOURCE,
  authorizationServers: ["https://auth.example.com"],
  scopesSupported: ["read", "write"],
})

const verifier = createTokenVerifier({
  issuer: "https://auth.example.com",
  audience: RESOURCE,          // REQUIRED — see below
  jwksUri: "https://auth.example.com/.well-known/jwks.json",
})

app.use("/mcp/*", requireToken({ verifier, resourceMetadataUrl: META }))
app.post("/mcp/orders", requireScopes(META, "write"), handler)
```

### The audience check is the whole point

`audience` is required, not optional. A token signed by the correct issuer but
minted for a **different** resource passes signature and expiry checks and looks
entirely valid. Omit the `aud` check and you have an open door that passes every
test you are likely to write — any token from that issuer, for any service, is
accepted.

RFC 8707 exists for this. The test suite mints a real token for a different
audience and asserts rejection, because a positive test cannot catch this.

### What else is enforced

- **Algorithm allow-list.** `none` and symmetric algorithms are rejected before
  key selection — the classic alg-confusion bypass. Asserted for both.
- **Issuer, expiry, not-before, subject**, with configurable clock skew.
- **Scope step-up.** A 403 carries `WWW-Authenticate` naming the scope required,
  so a client can request a new token instead of just failing.
- **Key rotation.** An unknown `kid` triggers a refetch, rate-limited to once a
  minute. That is a deliberate tradeoff and both halves are tested: 20 bogus
  `kid`s cause at most one fetch, and a rotated key is picked up once the
  cooldown passes. A rotation can therefore fail for up to a minute; lower
  `minRefetchSeconds` if that matters more than the flood guard.
- **The raw token never reaches the context.** Only claims are set, so
  forwarding a client's token to a provider is harder to do by accident.

### Not included

Token introspection (RFC 7662) for opaque tokens — this verifies JWTs locally.
Dynamic client registration. Being an authorization server; this is only the
resource side.

## MCP servers

`@dobbykit/server/mcp` and `/mcp/hono`: typed tools on the official MCP
TypeScript SDK **v2** (`@modelcontextprotocol/server` `^2.4`), served over
streamable HTTP from a Hono route or over stdio. One endpoint serves both
protocol eras, per request:

- **2026-07-28**, the stateless revision: no `initialize` and no
  `Mcp-Session-Id`; each request carries its version, client info and
  capabilities in `_meta`; `server/discover` replaces the handshake; results
  carry `resultType`; `Mcp-Method` / `Mcp-Name` headers are required.
- **2025-era** clients (up to 2025-11-25), through the SDK's stateless legacy
  fallback: `initialize` and every other request answered by a fresh server.

The SDK does all of that; Dobby Kit adds typed tools, the error envelope, scope
checks and the per-request Hono context. `@modelcontextprotocol/server` and
`zod` (`>=4.2`) are optional peers; `hono` is one for `/mcp/hono` only. `/mcp`
imports hono for types alone and recognises an `HTTPException` (or
`ApiException`) by shape, so a stdio server built with `createMcpServer` loads
without hono installed.

```ts
import { ApiException } from "@dobbykit/server/http"
import { defineTool } from "@dobbykit/server/mcp"
import { mountMcp } from "@dobbykit/server/mcp/hono"
import { registerProtectedResourceMetadata, requireToken } from "@dobbykit/server/oauth-rs/hono"

const RESOURCE = "https://api.example.com/mcp"
const META = "https://api.example.com/.well-known/oauth-protected-resource"

// Module scope: defined once, shared by every request.
const tools = [
  defineTool({
    name: "get_order",
    description: "Read back an order by id.",
    input: z.object({ id: z.string().uuid(), expand: z.boolean().default(false) }),
    scopes: ["orders:read"],                            // checked against the verified token
    annotations: { readOnlyHint: true },
    handler: async ({ id, expand }, { token, c }) => {  // typed from the schema
      const order = await ordersFor(c!.env).get(id, token!.claims.sub)
      if (!order) throw new ApiException(404, "Order not found", "ORDER_NOT_FOUND")
      return expand ? order : { id: order.id, status: order.status }  // sent as JSON text
    },
  }),
]

registerProtectedResourceMetadata(app, {
  resource: RESOURCE,
  authorizationServers: ["https://auth.example.com"],
})
mountMcp(app, "/mcp", {
  name: "orders",
  version: "1.0.0",
  tools,
  middleware: [requireToken({ verifier, resourceMetadataUrl: META })],  // verifier as above
  onError: (err, { tool }) => sentry.captureException(err, { tool }),
})
```

**Typed output.** Give a tool `output: z.object(...)` beside `input` and it is
advertised as `outputSchema`; the handler must then return `z.input` of it (or a
promise of it, or a `toolResult`), which is sent as `structuredContent` plus the
same JSON as a text block for older clients. The SDK validates it against the
schema and answers a mismatch, or a `toolResult` without `structuredContent`, with
an `Output validation error` result; error results are exempt. `title` and
`annotations` are forwarded too, and tools list in the order of the array.

**Unlisted tools.** `listed: false` keeps a tool callable, with scopes, input
validation and error mapping unchanged, but leaves it out of `tools/list`. Use it
for deprecated aliases that old clients still call. The SDK's `disable()` does not
work for this, because it also refuses the call. Dobby Kit filters the SDK's own
list, so the listed tools, their order, and the 2026-07-28 `resultType`,
`ttlMs` and `cacheScope` fields are unchanged.

**Resources and prompts.** `createMcpServer({ tools, resources, prompts })`
takes both, with the same `scopes`, `mapError` and `onError` as tools:

```ts
import { definePrompt, defineResource } from "@dobbykit/server/mcp"

const resources = [
  defineResource({ name: "categories", uri: "app://categories", read: () => api.categories() }),
  defineResource({
    name: "transaction",
    template: "app://transactions/{id}",
    scopes: ["finance:read"],
    read: ({ variables }) => api.transaction(variables.id), // null means not found
  }),
]
const prompts = [
  definePrompt({
    name: "monthly_review",
    args: z.object({ month: z.string() }), // prompt arguments are strings
    render: ({ month }) => `Review ${month}. Call \`get_report\` first.`,
  }),
]
```

- `read` returns an object (JSON), a string (text/plain), bytes (a blob),
  `resourceResult(...)` for an exact result, or null for not found. `mimeType`
  overrides the type. A template's optional `list` adds its instances to
  resources/list; without the scope, it lists nothing.
- `render` returns a string (one user message), a list of strings and
  messages, or a whole `GetPromptResult`.
- A failed read or render is a JSON-RPC error, since the protocol has no error
  result for these: `CODE: message`, with the envelope in `data`. It uses -32603
  for a 5xx and -32602 otherwise, and "Internal error" with no data for anything
  unexpected. `onError` hears the last case with `meta.kind` set to "resource"
  or "prompt". `errorResult` is for tools only.
- The resources and prompts capabilities are declared only when there are
  some, with `listChanged` as for tools.

**Skills.** A skill is a folder with a `SKILL.md`: a playbook for a job with
several steps, which Claude loads only when it needs it. Build a catalog with
the SDK and pass it as `skills`; Dobby Kit attaches it to every server it builds,
so it works behind `mountMcp`, where you never hold the server:

```ts
import { loadSkills } from "@modelcontextprotocol/server/ext/skills/node"

const skills = await loadSkills("./skills") // ./skills/refunds/SKILL.md, ...
mountMcp(app, "/mcp", { name, version, tools, skills })
```

The server declares the `io.modelcontextprotocol/skills` extension, and clients
read skills with `skills/list`, `skills/get` and `resources/read`. Every caller
sees the same catalog, and skill reads skip `scopes`, `rateLimit` and
`onToolCall`. For a skill that must stay private, build the catalog from your
own `SkillSource` and check the caller in its `read`.

**Cap the size of a call.** `maxToolInputElements` is the most array elements
and object members one `tools/call` may carry in its `arguments`, counted
together. A bigger call is refused before the tool's schema or handler run, so
one huge nested argument cannot burn CPU or memory. It counts items, not text
length. Default: no limit.

```ts
mountMcp(app, "/mcp", { name, version, tools, maxToolInputElements: 10_000 })
```

**Tasks.** A slow tool can hand back a ticket instead of making the client
wait: the call answers at once with a task id, the tool keeps working in the
background, and the client checks `tasks/get` until the result is there. Only
clients that say they support tasks (the `io.modelcontextprotocol/tasks`
extension, 2026-07-28 only) get a ticket; every other client gets the ordinary
result, so one tool serves both.

```ts
import { defineTool, memoryTaskStore } from "@dobbykit/server/mcp"

const tasks = { store: memoryTaskStore() } // once, at module scope: every request shares it

const tools = [
  defineTool({
    name: "build_report",
    description: "Build the yearly report.",
    task: true, // or { ttlMs: 600_000, pollIntervalMs: 2000 }
    handler: async (_input, ctx) => buildReport({ signal: ctx.signal }),
  }),
]
mountMcp(app, "/mcp", { name, version, tools, tasks })
```

- The task id is the key to the result, and Dobby Kit checks every `tasks/*` call
  against the user (`principal`) who made the task: anyone else gets "not
  found". A client that did not declare the extension gets `-32021`.
- `ctx.signal` ends when the client cancels (`tasks/cancel`), not when the
  request ends. A tool that throws finishes as a completed task with an
  `isError` result, as it does without tasks.
- `memoryTaskStore` lives in one process and forgets on restart. On Workers or
  behind a load balancer, implement `TaskStore` (three methods: `create`,
  `get`, and `settle`, where the first `settle` wins) on KV, a Durable Object or
  your database.
- Not here: waiting on client input mid-task (so `confirm` does not work in a
  task tool; it ends the task as failed), and `notifications/tasks` pushes.
  Clients poll.

**Confirm before a destructive action, and report progress.** Plain
functions a handler calls with its `ToolContext` — no new registration shape:

```ts
import { confirm, isConfirmPending, progress } from "@dobbykit/server/mcp"

createMcpServer({
  name, version, tools,
  confirm: { key: process.env.CONFIRM_KEY }, // >= 32 bytes; binds the answer to the args below
})

// in a tool's handler:
handler: async (input, ctx) => {
  const ok = await confirm(ctx, { message: `Delete ${input.count} transactions?`, args: input })
  if (isConfirmPending(ok)) return ok // ask, then retry on the client's answer
  if (ok === "unsupported") {
    if (!input.confirmDeleteAll) return "Pass confirmDeleteAll to delete without asking."
  } else if (ok !== "confirmed") {
    return "Cancelled."
  }
  for (let i = 0; i < input.count; i++) {
    await deleteOne(i)
    await progress(ctx, i + 1, input.count) // no-op if the caller sent no progressToken
  }
  return "Deleted."
}
```

`confirm` is built on the SDK's multi-round-trip input (`inputRequired`), not
a new mechanism, and resolves to one of three outcomes:

- `"unsupported"` — the client declared no elicitation capability. `confirm`
  never asks it (that would only hang or error); fall back to the tool's own
  pre-confirmation flag or a dry-run step, the way a client with no
  multi-round-trip support has always been handled.
- `"declined"` — a no, a cancel, or (see below) an accepted answer that no
  longer matches what was asked about.
- `"confirmed"` — only this means run the action.

With `createMcpServer`'s `confirm.key` configured and `args` passed to
`confirm`, the accepted answer is cryptographically bound (the SDK's
`createRequestStateCodec`, HMAC-SHA256, fail-closed) to a fingerprint of
those exact arguments: a client that gets "yes" for one call and replays
that answer against a different one — Codex flagged this forgeability
concern in an app's own hand-rolled version — reads as `"declined"`, not
`"confirmed"`. Without a key, `confirm` still asks and still resolves to all
three outcomes, but cannot detect that swap.

`progress` sends the spec's `notifications/progress`, once per call, and
never throws (a client that dropped the connection mid-import must not fail
the import).

`mountMcp` routes GET, POST and DELETE through the middleware, in order, to
`mcpHandler`, so auth runs before MCP does and an unauthenticated GET is a 401,
not a 405. Use `mcpHandler(options)` directly to place it yourself, or pass
`server: (c, { era }) => McpServer` instead of `tools` to build the server in
full (subscriptions, completions, anything the kit does not wrap) — a new one per
call.

`http` is passed to the SDK's `createMcpHandler`: `legacy: "reject"` makes the
endpoint 2026-07-28 only (a 2025 client gets `-32022`), `responseMode: "sse"`
always streams, and `maxRequestBodySize` / `keepAliveMs` / `onerror` are the
SDK's.

### Apps inside agents

Everything below is opt-in and composes with the above.

**Per-user tools.** `tools`, `resources` and `prompts` take a function of the
caller (`{ c, token }`), resolved per request. A function list advertises
`listChanged: true`.

```ts
mountMcp(app, "/mcp", {
  name, version, middleware: [requireToken({ verifier, resourceMetadataUrl })],
  tools: async ({ token }) => (await isAdmin(token!.claims.sub) ? [...base, ...admin] : base),
})
```

A tool left out of a caller's list is not callable by them either: the server
is built from that list. For stdio, `serveStdio(() => resolveMcpServer({...}))`.

Or gate single tools with `visible(caller)`: their role, plan or feature. A
hidden tool is neither listed nor callable. `resolveMcpServer` / `mcpHandler`
check it per request; `createMcpServer` throws on a tool with `visible`,
since it has no caller to check.

```ts
const proOnly = ({ token }: McpCaller) => entitlements.can(token?.claims.sub ?? "", "export") // kit-db
defineTool({ name: "export_all", visible: proOnly, ... })
```

**list_changed.** Create one notifier at module scope and pass it as `changes`;
call it when someone's tools change:

```ts
const changes = createMcpChanges() // from /mcp/hono
mountMcp(app, "/mcp", { name, version, tools: toolsFor, changes })
changes.toolsChanged(userId) // that user's listen streams; no argument = everyone
```

2026-07-28 clients hear `notifications/tools/list_changed` on their
`subscriptions/listen` stream (the SDK serves it; streams are keyed by
`principal`, default the token's `sub`). 2025-era clients over stateless HTTP
have no stream and pick the change up on their next `tools/list`.
`createMcpChanges` is in-process: where listen streams and publishers live in
different isolates (Workers across POPs), implement `McpChanges` (four
methods) over a Durable Object or Redis.

**Plain tool objects.** Any object shaped `{ name, description, inputSchema, run }`
goes straight into `tools`, beside `defineTool`s. `inputSchema` is JSON Schema
(validated by the SDK before `run`) or a zod object; `annotations`, `scopes`,
`rateLimit`, `timeoutMs` and `outputSchema` work as on `defineTool`. This is
the shape another package's `agentTools(...)` returns, so it plugs in with no glue:

```ts
const add = {
  name: "add", description: "Add two numbers",
  inputSchema: { type: "object", properties: { a: { type: "number" }, b: { type: "number" } }, required: ["a", "b"] },
  run: ({ a, b }: { a: number; b: number }, ctx: ToolContext) => ({ sum: a + b }),
}
createMcpServer({ name, version, tools: [add, ...agentTools(db), getOrder] })
```

**Routes as tools, automatically.** `appTools(app)` turns every route
validated with `zValidator` into a tool. Call it after the routes are
registered:

```ts
const app = new Hono()
  .get("/api/notes", zValidator("query", z.object({ q: z.string().optional() }).describe("Search my notes")), list)
  .post("/api/notes", asTool({ description: "Save a note" }), zValidator("json", Note), save)
  .post("/api/webhook", asTool(false), zValidator("json", Event), hook)   // never a tool
  .get("/api/me", asTool({ name: "whoami", description: "Who is signed in" }), me) // no validator: opt in
mountMcp(app, "/mcp", { name, version, tools: appTools(app) })
```

- **name**: `asTool({ name })`, else method + path (`get_api_notes_by_id`).
- **description**: `asTool({ description })`, else the schema's `.describe()`, else `GET /api/notes/:id`.
- **input**: the json, query and param `z.object`s, merged. A route whose
  validators are not all objects on those targets (a form, header or cookie
  validator), a GET or DELETE with a json validator (its arguments go in the
  query string), or with a path parameter no schema covers, is skipped: give
  it `asTool({ input })`.
- **read vs write**: GET is `readOnlyHint` and runs. Every other method is a
  write and goes through `requireApproval` first (`asTool({ approval: false })`
  per route, `appTools(app, { approval: false })` for all).
- `appTools(app, { optIn: true })` takes only routes marked `asTool(...)`.
- `asTool` also takes `title`, `annotations`, `scopes`, `rateLimit`,
  `timeoutMs` and `visible`.

Each call runs the route in-process with the caller's `authorization` and
`cookie`, so it runs as the signed-in user (session or API key) and sees only
what the route would show them.

**Routes as tools, spelled out.** `routesAsTools` exposes the routes you list,
calling each in-process with the caller's `authorization` and `cookie`, so
the route's own auth and validation decide:

```ts
const tools = routesAsTools(app, [
  { name: "get_order", description: "Read an order", method: "GET", path: "/api/orders/:id",
    input: z.object({ id: z.string() }) },
  { name: "refund_order", description: "Refund an order", method: "POST", path: "/api/orders/:id/refund",
    input: z.object({ id: z.string(), amount: z.number() }) },
])
```

Path parameters come from the input; the rest is the query string (GET,
DELETE) or a JSON body (`query: ["dry"]` sends those in the query string for
any method). The route's JSON is the result; a non-2xx is an error result with
the envelope's `code`. GET defaults to `readOnlyHint`, PUT to
`idempotentHint`, DELETE to `destructiveHint` + `idempotentHint`; `annotations`
overrides. `approval: true` asks through `requireApproval` before the call.

**Approval for risky actions.** `requireApproval` is `confirm` shaped for a
gate: undefined means approved, anything else is returned as-is.

```ts
handler: async (input, ctx) => {
  const gate = await requireApproval(ctx, { summary: `Refund ${input.amount} to ${input.id}`,
    details: { order: input.id, amount: input.amount }, args: input })
  if (gate) return gate
  await refund(input.id, input.amount)
  return "Refunded."
}
```

With elicitation the person is asked (and with `confirm.key` the answer is
bound to `args`). A no is `APPROVAL_DECLINED`. A client without elicitation
gets `APPROVAL_REQUIRED` with `structuredContent.approval: { summary, details }`
and nothing is done: the tool never acts on an approval it could not ask for.

It is the one approval step for every write tool: `appTools` writes,
`authTools`, `jobTools`, and kit-db's and kit-payments' tool factories,
which take it as `approve: approvalGate`.

**Approvals: pending, approve or deny, expiry, audit.** Most agents cannot
ask the person mid-call. Give the server an approvals store and they get a
pending record the person decides in the app, instead of a refusal:

```ts
import { approvalGate, appTools, kvApprovals } from "@dobbykit/server/mcp"
import { approvalRoutes } from "@dobbykit/server/http/routes"

const approvals = kvApprovals(kv, {         // any KeyValue: memoryKv, Workers KV, Upstash
  ttlSeconds: 86_400,                       // how long it can be approved, then used (default a day)
  onEvent: ({ type, record }) => audit.write({ type, ...record }), // requested, approved, denied, used
})
mountMcp(app, "/mcp", {
  name, version, approvals,
  // Records belong to the principal: the token's `sub` behind oauth-rs
  // requireToken, or say who it is. With no principal there is no one to
  // decide a record, so anonymous calls get APPROVAL_REQUIRED instead.
  middleware: [requireStoredSession(sessions)],
  principal: ({ c }) => c?.get("session")?.payload.sub,
  tools: [...appTools(app), ...paymentTools(payments, { userId, approve: approvalGate })],
})
app.use("/api/approvals/*", requireStoredSession(sessions))
app.route("/api/approvals", approvalRoutes({ approvals, subject: (c) => c.get("session").payload.sub }))
```

1. The agent calls a write tool. A client that can ask still asks
   (elicitation), and the answer is recorded (`via: "elicitation"`).
2. Otherwise the result is `APPROVAL_PENDING` with
   `structuredContent.approval: { id, summary, details, status, expiresAt }`,
   and nothing changed.
3. The person sees it at `GET /api/approvals` and posts
   `/api/approvals/:id/approve` or `/deny`. They can only decide their own;
   another user's id is a 404, a decided or expired one a 409.
4. The agent calls the same tool with the same arguments. Approved: it runs,
   once (the record becomes `used`). Denied: `APPROVAL_DECLINED`. Different
   arguments never match an approval: it is bound to the tool, the principal
   and a SHA-256 of the arguments.

Records past `expiresAt` read as `expired` and are kept `keepSeconds` (default
7 days) for the person's history. `kvApprovals` is read-modify-write: two
retries racing on one approval could both run on a store without
transactions; implement `Approvals` over SQL for a strict once-only.

**Annotations.** `readOnlyHint`, `destructiveHint`, `idempotentHint` and
`openWorldHint` are hints to the client, not enforcement. Set them honestly —
clients use them to decide when to ask the person — and treat them as a floor:
a `destructiveHint` tool that moves money or deletes data should still call
`requireApproval`.

**Guardrails.** Per-tool rate limits (per principal, any `RateLimitStore`), a
timeout, and one hook for every call:

```ts
mountMcp(app, "/mcp", {
  name, version, tools,
  rateLimit: { store: upstashRateLimitStore(...) }, // default: per-isolate memory
  timeoutMs: 10_000,                                // a tool's own timeoutMs overrides
  onToolCall: ({ tool, principal, actor, durationMs, ok, code }) =>
    audit.write({ tool, principal, client: actor?.clientId, durationMs, ok, code }),
})
defineTool({ name: "send_invoice", rateLimit: { max: 5, windowSeconds: 3600 }, ... })
```

Over the limit is `RATE_LIMITED`, a timeout is `TIMEOUT` (and `ctx.signal`
aborts), and both reach `onToolCall` with their code. `actor` is the token's
`client_id` (or `azp`) and RFC 8693 `act` claim: which agent acted for the user.
`principal(caller)` sets the key when auth is not a bearer token.

**Calling another MCP server.** `@dobbykit/server/mcp/client`,
fetch only:

```ts
import { createMcpClient } from "@dobbykit/server/mcp/client"

const remote = createMcpClient({ url: "https://tools.example.com/mcp", token: () => getToken() })
const tools = await remote.listTools()
const r = await remote.callTool<{ total: number }>("get_report", { month: "2026-10" })
if (!r.isError) r.structuredContent?.total
```

It speaks 2025-11-25 by default (`era: "modern"` for a 2026-07-28-only
server), throws `McpClientError` for JSON-RPC and HTTP failures, and returns
`isError` results rather than throwing. It declares no capabilities, so it is
never asked for input.

#### Notes for agents using this toolkit

- One module-scope tools array (or one `(caller) => tools` function) feeds HTTP
  and stdio. Do not build tools inside a handler.
- Per-user means a function list; a static list is the same for everyone.
- Anything that writes, spends or deletes: `destructiveHint: true` and
  `requireApproval`. Return the gate result unchanged.
- Throw `ApiException(status, message, CODE)` for errors the model should see;
  anything else is `INTERNAL_ERROR` and goes to `onError`.
- Prefer `appTools` / `routesAsTools` over re-implementing a route's logic in
  a tool: the route's auth stays the single check.
- Give the server `approvals` so agents without elicitation get a pending
  approval instead of a refusal, and mount `approvalRoutes` for the person.
- Plain tool objects need no import from this package; match `PlainTool`.
- Never read env at module scope; take keys (`confirm.key`, stores) from `c.env`
  in a factory or from config.
- Background work goes through `defineJob` (`./jobs`), not a bare `waitUntil`:
  it retries and lands in a dead-letter list. Give `jobTools(jobs)` to agents;
  `retry_job` asks for approval.
- File uploads go through `createUploads` (`./storage`), never a raw
  `BlobStore.put` with a client-chosen key.

### stdio

app-a's server is stdio. The same tools, through the SDK's `serveStdio`, which
also serves both eras — the connection's first message picks one:

```ts
import { serveStdio } from "@modelcontextprotocol/server/stdio"
import { createMcpServer } from "@dobbykit/server/mcp"

serveStdio(() => createMcpServer({ name: "app-a", version: "1.0.0", tools, errorResult, onError }))
```

A stdio tool gets no `c` and no `token`; a scoped tool is refused there. The
factory is called once per connection (and once more for a `server/discover`
probe that the client then abandons for `initialize`), so keep it cheap —
building from a module-scope `tools` array is.

### A handler per request, never shared

A Hono route gets a fresh `createMcpHandler` and a fresh McpServer for every
request, built by a factory that closes over that request's `c` and verified
token. That is what app-b settled on for Workers, where one isolate
serves many users, and it is the only way to reach `c` from a tool: the SDK's
factory sees the raw `Request` alone, and on the legacy leg a clone of it. The
**tools** are the shared part, and each handler gets its request through
`ctx`: `c` (bindings, variables), `token` (claims from `requireToken`, never the
raw token), `signal`, and `mcp`, the SDK's own handler context
(`mcp.mcpReq.envelope` for the 2026 per-request client info,
`mcp.mcpReq.inputResponses`, `mcp.http?.req`). Building the handler and a server
from 120 tools and listing them takes about 4 ms (the tests print it).

The SDK now answers what the kit used to hand-roll: GET and DELETE (2025
session operations) get its 405, `server/discover` and the 2026 header checks
are its own, and a 2026 POST without `Mcp-Method`, or with an `Mcp-Name` that
disagrees with the body, is refused before a tool runs.

A static tool list is advertised as fixed (`tools: { listChanged: false }`), so
a 2026 client opens no `subscriptions/listen` stream waiting for a change that
cannot come — and a Worker is not billed for holding one open. A list given as
a function advertises `listChanged: true` (see Apps inside agents).

**Response shape.** A 2026 request is answered with one JSON body unless a tool
sends progress first (`responseMode: "auto"`). A 2025 request is answered as a
short SSE stream that closes after the result: that is the SDK's stateless
fallback, and unlike 0.1.x there is no JSON-only mode for it.

**Not `@modelcontextprotocol/hono`.** Its `createMcpHonoApp` builds an app of
its own rather than a route on yours, and its Host/Origin validators — DNS
rebinding protection, which matters for a server bound to localhost, not a
public Worker — wrap helpers `@modelcontextprotocol/server` already exports.
If a local server needs them, put `hostHeaderValidation(...)` from that package
in `middleware`.

### Errors

A handler throws; the client gets an MCP error result (`isError: true`), with
`CODE: message` as text and the Dobby Kit envelope as `structuredContent`:

| Thrown | Result |
|---|---|
| `ApiException(404, "Order not found", "ORDER_NOT_FOUND")` | its code, message and `details` |
| Hono `HTTPException` (by shape: a numeric `status` and `getResponse()`, or the name) | code from the status, as `errorHandler` does |
| a `ZodError` (by shape, any copy of zod) | `VALIDATION_FAILED` with `fieldErrors` |
| your own type | whatever `mapError` returns for it; undefined falls through |
| anything else | `INTERNAL_ERROR: Internal error`, and the error goes to `onError` |

An unknown error's message never reaches the client, in any environment: the
SDK's own fallback sends `error.message` verbatim, connection strings included.
A missing scope is `insufficient_scope`, naming the scope, and a scoped tool
called with no token is refused, not allowed. `onError`'s promise goes to
`waitUntil`, as with `errorHandler`. The results are the same in both eras.

**Bad input never reaches a handler.** The SDK validates arguments against the
schema first and answers with its own error result, text starting `Input
validation error:` and naming the field. That result has no `code`: the SDK's
validation is private and runs before any hook. **An unknown tool** is a
JSON-RPC `-32602` error in SDK v2, not an `isError` result as in v1.

A proxy to an API built on `@dobbykit/lib/api` passes the upstream code
through:

```ts
mapError: (e) => (e instanceof ApiError ? { code: e.code ?? "HTTP_ERROR", message: e.message } : undefined)
```

**Keeping an existing error shape.** An app moving onto `createMcpServer` whose
clients (or the LLM) already read its error text can build the whole result
with `errorResult(err, { tool })`. It runs first, before `mapError` and the
table above; a returned result is sent as-is, undefined falls through to them.
app-a keeps its plain `{ content: [{ type: "text", text: err.message }], isError: true }`:

```ts
errorResult: (err) =>
  toolResult({ isError: true, content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }] }),
```

The result is byte-identical, in both eras, to what the SDK sends for that
object returned from a raw `registerTool` callback. It sends every message
verbatim, including the unexpected ones the default would hide, so only use it
where that is already the case. Reporting does not change: `onError` still gets
exactly the errors that would otherwise have been `Internal error` (not claimed
by `mapError` or the defaults), whether or not `errorResult` answered them. An
`errorResult` that throws counts as undefined. It never sees a missing scope or
the SDK's input validation; those keep their own results.

### Why `defineTool` and not `server.registerTool`

In SDK v1, `registerTool` was generic over the zod shape through its v3/v4
compat types, and app-a's `tsc` ran out of memory on it at ~80 tools — so app-a
typed its server as a local interface with `handler: (args: any)` and
`@ts-nocheck` on the wiring, giving up the typed input its schemas existed for.
v2's `registerTool` is generic over Standard Schema instead and is cheap: on
TypeScript 7 and zod 4.6, calling it directly for the fixture's 120 tools
checks in 0.04 s (68k instantiations), against 0.08 s for the fixture through
`defineTool`. `defineTool` stays for what it gives beyond that: one array type
for tools with different schemas, so a module-scope `tools` list can be shared
by the HTTP route and stdio, and handlers typed as `z.output` of the tool's
own schema. `createMcpServer` registers through an erased signature, so the
SDK's generic is never instantiated whatever its types do next.

`input` must be a `z.object(...)`; omit it for a tool with no arguments (the
SDK then calls back with `ctx` alone; `createMcpServer` still hands the handler
`{}` and a `ToolContext`). A handler's return value is sent as one text block,
a string as-is and anything else as JSON; return `toolResult({...})` to send an
exact `CallToolResult`. The SDK adds `resultType` on 2026-07-28 results.

**Multi round-trip.** A handler may `return inputRequired({...})` (from
`@modelcontextprotocol/server`) to ask the client for input; it passes through
untouched, the client answers, and the retried call reads the answer from
`ctx.mcp.mcpReq.inputResponses` (the tests do this with a 2026 client over
HTTP). For 2025 clients the SDK's legacy shim turns it into real
server-to-client requests, which needs a connection: over stdio it works, but
over stateless HTTP the SDK documents a clean capability refusal instead.
Dobby Kit's tests do not cover the 2025 paths.

### zod: one copy, 4.2 or later

The SDK converts each tool's schema to JSON Schema through the schema's own
`~standard.jsonSchema`, which zod has from 4.2. app-a hit a crash in the
converter, `ctx.deferred.push`, when the app and the SDK resolved different zod
copies: keep a single zod 4 (`>=4.2`) in the tree — `bun why zod` / `npm ls zod`
should show one version — and author tool schemas with it. The peer range is
`>=4.2.0` for that reason.

### Migrating from 0.1.x

0.2.0 is breaking for MCP users only; nothing else in kit-server changed.

- **Dependencies.** Replace `@modelcontextprotocol/sdk` with
  `@modelcontextprotocol/server@^2.1`, and bump zod to `>=4.2` (see above).
  Imports of the SDK in your own code move to v2 (the SDK ships a codemod:
  `npx @modelcontextprotocol/codemod@latest v1-to-v2`). A `server:` factory must
  return a v2 `McpServer`.
- **`mountMcp` / `mcpHandler`.** `json` and `transport` are gone; `http` takes
  the SDK's `createMcpHandler` options instead. A `server:` factory gets a
  second argument, `{ era, requestInfo }`.
- **stdio.** `server.connect(new StdioServerTransport())` still works but
  speaks 2025 only; `serveStdio(() => createMcpServer(...))` serves both eras.
- **Behaviour.** An unknown tool is now a `-32602` JSON-RPC error. 2025 clients
  get SSE responses rather than JSON. GET and DELETE still get a 405, now the
  SDK's (without an `Allow` header). `ToolContext` gains `mcp`.
