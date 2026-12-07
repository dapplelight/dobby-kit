/**
 * This oracle owns `@dobbykit/server`'s multi-tenant Hono middleware, role/permission guards,
 * wildcard permission matching, and org management routes.
 * Owns: packages/server/src/http/orgs.ts#grants,
 *   packages/server/src/http/orgs.ts#tenant,
 *   packages/server/src/http/orgs.ts#orgGuards,
 *   packages/server/src/http/orgs.ts#orgRoutes,
 *   packages/server/src/http/orgs.ts#orgCookie
 *
 * Laws:
 * 1. `grants wildcard and prefix semantics`: `grants(perms, p)` holds iff `perms` contains `"*"`,
 *    exact `p`, or `<prefix>:*` where `prefix` precedes the first `:` at index > 0.
 * 2. `tenant resolution precedence and rootDomain scoping`: resolution follows strict precedence
 *    (host custom domain / single-level subdomain of `rootDomain` > route param > header > cookie),
 *    skips host lookup when `rootDomain` is omitted or subdomain has multiple labels, and falls
 *    through when a higher source misses.
 * 3. `orgGuards 401/404/403 isolation`: unauthenticated callers always get 401; signed-in callers
 *    with no tenant or no membership always get 404 (never leaking org existence); members lacking
 *    required role/permission get 403; authorized members get 200.
 * 4. `orgRoutes domain lock, switch isolation, and self-leave`: `PATCH /current` rejects any
 *    `domain` mutation with 400 without calling `orgs.update`; `POST /switch` sets the org cookie
 *    only for member orgs (404 otherwise); `DELETE /current/members/:userId` allows self-removal
 *    for any member but requires `members:manage` to remove others.
 *
 * Authority: `packages/server/src/http/orgs.ts`.
 */

import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { Hono } from "../packages/server/node_modules/hono/dist/index.js"
import { errorHandler } from "../packages/server/src/http/errors.ts"
import {
  currentMembership,
  currentTenant,
  grants,
  type OrgStore,
  orgGuards,
  orgRoutes,
  type TenantLookup,
  type TenantMembership,
  type TenantOrg,
  tenant,
} from "../packages/server/src/http/orgs.ts"

// ── Law 1: grants wildcard and prefix semantics ──────────────────────────────

type GrantsHistory = {
  perms: string[]
  target: string
}

const PERM_TOKENS = [
  "*",
  "org:*",
  "orgs:*",
  "members:*",
  "org:read",
  "org:update",
  "members:read",
  "members:manage",
  "org",
  ":*",
  ":read",
] as const

oracleProperty<GrantsHistory, GrantsHistory, { expected: boolean }>({
  id: "server-http-orgs/grants wildcard and prefix semantics",
  owns: ["packages/server/src/http/orgs.ts#grants"],
  law: {
    statement:
      "grants(perms, p) returns true iff perms contains '*', exact p, or '<prefix>:*' where p starts with '<prefix>:' and prefix is non-empty.",
    authority: "packages/server/src/http/orgs.ts#grants",
    limits: "Evaluated over representative permission tokens including empty-prefix edge cases.",
  },
  histories: {
    arbitrary: fc.record({
      perms: fc.array(fc.constantFrom(...PERM_TOKENS), { minLength: 0, maxLength: 4 }),
      target: fc.constantFrom(
        "org:read",
        "org:update",
        "orgs:read",
        "members:read",
        "members:manage",
        "org",
        ":read",
      ),
    }),
    states: ["super-wildcard", "prefix-wildcard", "exact", "denied", "leading-colon-denied"],
    measured: [],
    runs: 100,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "star grants everything",
        enters: ["super-wildcard"],
        build: () => ({ perms: ["*"], target: "members:manage" }),
      },
      {
        name: "prefix wildcard grants matching namespace",
        enters: ["prefix-wildcard"],
        build: () => ({ perms: ["org:*"], target: "org:update" }),
      },
      {
        name: "exact permission match",
        enters: ["exact"],
        build: () => ({ perms: ["members:read"], target: "members:read" }),
      },
      {
        name: "sibling namespace prefix denied",
        enters: ["denied"],
        build: () => ({ perms: ["org:*"], target: "orgs:read" }),
      },
      {
        name: "leading colon does not match empty prefix wildcard",
        enters: ["leading-colon-denied"],
        build: () => ({ perms: [":*"], target: ":read" }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => {
    const colon = h.target.indexOf(":")
    const expected =
      h.perms.includes("*") ||
      h.perms.includes(h.target) ||
      (colon > 0 && h.perms.includes(`${h.target.slice(0, colon)}:*`))
    return { expected }
  },
  reached: (h) => {
    if (h.target.startsWith(":") && h.perms.includes(":*") && !h.perms.includes("*")) {
      return ["leading-colon-denied"]
    }
    if (h.perms.includes("*")) return ["super-wildcard"]
    if (h.perms.includes(h.target)) return ["exact"]
    const colon = h.target.indexOf(":")
    if (colon > 0 && h.perms.includes(`${h.target.slice(0, colon)}:*`)) return ["prefix-wildcard"]
    return ["denied"]
  },
  driver: (h, observe) => {
    observe("grants", { actual: grants(h.perms, h.target) })
  },
  check: (_h, obs, expected) => {
    const got = obs.find((o) => o.checkpoint === "grants")?.value as { actual: boolean } | undefined
    if (!got) return violation("grants", "missing observation", "grants semantics")
    if (got.actual !== expected.expected) {
      return violation("grants", "grants() diverged from model", "grants semantics", {
        got,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "prefix wildcard leaking to sibling namespace detected",
      law: "grants semantics",
      history: { constructed: "sibling namespace prefix denied" },
      corrupt: (t) =>
        t.map((o) => (o.checkpoint === "grants" ? { ...o, value: { actual: true } } : o)),
    },
  ],
})

// ── Law 2: tenant resolution precedence and rootDomain scoping ───────────────

const ORG_A: TenantOrg = {
  id: "org_a",
  name: "Acme",
  slug: "acme",
  domain: "custom.acme.test",
  theme: null,
  brandColor: null,
}
const ORG_B: TenantOrg = {
  id: "org_b",
  name: "Bolt",
  slug: "bolt",
  domain: null,
  theme: null,
  brandColor: null,
}
const ORG_C: TenantOrg = {
  id: "org_c",
  name: "Core",
  slug: "core",
  domain: null,
  theme: null,
  brandColor: null,
}
const ALL_ORGS = [ORG_A, ORG_B, ORG_C]

const lookup: TenantLookup = {
  get: async (id) => ALL_ORGS.find((o) => o.id === id) ?? null,
  bySlug: async (slug) => ALL_ORGS.find((o) => o.slug === slug) ?? null,
  byDomain: async (host) => ALL_ORGS.find((o) => o.domain === host) ?? null,
}

type HostKind = "root" | "subdomain-b" | "multi-label" | "custom-a" | "unknown"
type SourceVal = "none" | "acme" | "org_b" | "core" | "unknown"

type TenantHistory = {
  hasRootDomain: boolean
  hostKind: HostKind
  paramVal: SourceVal
  headerVal: SourceVal
  cookieVal: SourceVal
  headerDisabled: boolean
  cookieDisabled: boolean
  required: boolean
}

function resolveSlugOrId(v: SourceVal): string | null {
  if (v === "acme") return "org_a"
  if (v === "org_b") return "org_b"
  if (v === "core") return "org_c"
  return null
}

function hostFor(kind: HostKind): string {
  switch (kind) {
    case "root":
      return "app.example"
    case "subdomain-b":
      return "bolt.app.example"
    case "multi-label":
      return "x.bolt.app.example"
    case "custom-a":
      return "custom.acme.test"
    case "unknown":
      return "other.test"
  }
}

oracleProperty<TenantHistory, TenantHistory, { orgId: string | null; status: number }>({
  id: "server-http-orgs/tenant resolution precedence and rootDomain scoping",
  owns: [
    "packages/server/src/http/orgs.ts#tenant",
    "packages/server/src/http/orgs.ts#currentTenant",
  ],
  law: {
    statement:
      "tenant() resolves the first valid org in order: host (custom domain or single-label subdomain, only when rootDomain is set) > route param > header > cookie; multi-label subdomains never match; required=true returns 404 when unresolved.",
    authority: "packages/server/src/http/orgs.ts#tenant",
    limits: "Tests 3 fixed orgs with slug/id/custom-domain combinations.",
  },
  histories: {
    arbitrary: fc.record({
      hasRootDomain: fc.boolean(),
      hostKind: fc.constantFrom<HostKind>(
        "root",
        "subdomain-b",
        "multi-label",
        "custom-a",
        "unknown",
      ),
      paramVal: fc.constantFrom<SourceVal>("none", "acme", "org_b", "core", "unknown"),
      headerVal: fc.constantFrom<SourceVal>("none", "acme", "org_b", "core", "unknown"),
      cookieVal: fc.constantFrom<SourceVal>("none", "acme", "org_b", "core", "unknown"),
      headerDisabled: fc.boolean(),
      cookieDisabled: fc.boolean(),
      required: fc.boolean(),
    }),
    states: [
      "by-custom-domain",
      "by-subdomain",
      "by-param",
      "by-header",
      "by-cookie",
      "unresolved-404",
      "unresolved-optional",
    ],
    measured: [],
    runs: 80,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "custom domain beats header and cookie",
        enters: ["by-custom-domain"],
        build: () => ({
          hasRootDomain: true,
          hostKind: "custom-a",
          paramVal: "none",
          headerVal: "org_b",
          cookieVal: "core",
          headerDisabled: false,
          cookieDisabled: false,
          required: true,
        }),
      },
      {
        name: "subdomain resolves when rootDomain set",
        enters: ["by-subdomain"],
        build: () => ({
          hasRootDomain: true,
          hostKind: "subdomain-b",
          paramVal: "none",
          headerVal: "core",
          cookieVal: "acme",
          headerDisabled: false,
          cookieDisabled: false,
          required: true,
        }),
      },
      {
        name: "param beats header when host does not match",
        enters: ["by-param"],
        build: () => ({
          hasRootDomain: false,
          hostKind: "custom-a",
          paramVal: "core",
          headerVal: "org_b",
          cookieVal: "acme",
          headerDisabled: false,
          cookieDisabled: false,
          required: true,
        }),
      },
      {
        name: "header beats cookie",
        enters: ["by-header"],
        build: () => ({
          hasRootDomain: true,
          hostKind: "multi-label",
          paramVal: "none",
          headerVal: "org_b",
          cookieVal: "acme",
          headerDisabled: false,
          cookieDisabled: false,
          required: true,
        }),
      },
      {
        name: "cookie resolves when header disabled",
        enters: ["by-cookie"],
        build: () => ({
          hasRootDomain: true,
          hostKind: "root",
          paramVal: "none",
          headerVal: "org_b",
          cookieVal: "acme",
          headerDisabled: true,
          cookieDisabled: false,
          required: true,
        }),
      },
      {
        name: "unresolved with required returns 404",
        enters: ["unresolved-404"],
        build: () => ({
          hasRootDomain: false,
          hostKind: "custom-a",
          paramVal: "none",
          headerVal: "unknown",
          cookieVal: "none",
          headerDisabled: false,
          cookieDisabled: false,
          required: true,
        }),
      },
      {
        name: "unresolved optional passes null",
        enters: ["unresolved-optional"],
        build: () => ({
          hasRootDomain: true,
          hostKind: "root",
          paramVal: "none",
          headerVal: "none",
          cookieVal: "none",
          headerDisabled: false,
          cookieDisabled: false,
          required: false,
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => {
    let orgId: string | null = null
    if (h.hasRootDomain) {
      if (h.hostKind === "subdomain-b") orgId = "org_b"
      else if (h.hostKind === "custom-a") orgId = "org_a"
    }
    if (!orgId && h.paramVal !== "none") orgId = resolveSlugOrId(h.paramVal)
    if (!orgId && !h.headerDisabled && h.headerVal !== "none") orgId = resolveSlugOrId(h.headerVal)
    if (!orgId && !h.cookieDisabled && h.cookieVal !== "none") orgId = resolveSlugOrId(h.cookieVal)
    return { orgId, status: !orgId && h.required ? 404 : 200 }
  },
  reached: (h) => {
    if (h.hasRootDomain && h.hostKind === "custom-a") return ["by-custom-domain"]
    if (h.hasRootDomain && h.hostKind === "subdomain-b") return ["by-subdomain"]
    if (h.paramVal !== "none" && resolveSlugOrId(h.paramVal)) return ["by-param"]
    if (!h.headerDisabled && h.headerVal !== "none" && resolveSlugOrId(h.headerVal)) {
      return ["by-header"]
    }
    if (!h.cookieDisabled && h.cookieVal !== "none" && resolveSlugOrId(h.cookieVal)) {
      return ["by-cookie"]
    }
    return [h.required ? "unresolved-404" : "unresolved-optional"]
  },
  driver: async (h, observe) => {
    const app = new Hono()
    app.onError(errorHandler({ isProduction: () => true }))
    const mw = tenant({
      orgs: lookup,
      ...(h.hasRootDomain ? { rootDomain: "app.example" } : {}),
      ...(h.paramVal !== "none" ? { param: "org" } : {}),
      ...(h.headerDisabled ? { header: false } : {}),
      ...(h.cookieDisabled ? { cookie: false } : {}),
      required: h.required,
    })
    const routePath = h.paramVal !== "none" ? "/t/:org/who" : "/who"
    app.use(routePath, mw)
    app.get(routePath, (c) => {
      const t = c.get("tenant" as never) as TenantOrg | undefined
      return c.json({ orgId: t?.id ?? null })
    })

    const urlPath = h.paramVal !== "none" ? `/t/${h.paramVal}/who` : "/who"
    const headers: Record<string, string> = {}
    if (h.headerVal !== "none") headers["x-org"] = h.headerVal
    if (h.cookieVal !== "none") headers.cookie = `dobbykit_org=${h.cookieVal}`

    const res = await app.request(`http://${hostFor(h.hostKind)}${urlPath}`, { headers })
    let orgId: string | null = null
    if (res.status === 200) {
      const body = (await res.json()) as { orgId: string | null }
      orgId = body.orgId
    }
    observe("tenant", { status: res.status, orgId })
  },
  check: (_h, obs, expected) => {
    const got = obs.find((o) => o.checkpoint === "tenant")?.value as
      | { status: number; orgId: string | null }
      | undefined
    if (!got) return violation("tenant", "missing observation", "tenant resolution")
    if (got.status !== expected.status || got.orgId !== expected.orgId) {
      return violation("tenant", "tenant resolution diverged from model", "tenant resolution", {
        got,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "header overriding custom domain detected",
      law: "tenant resolution",
      history: { constructed: "custom domain beats header and cookie" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "tenant" ? { ...o, value: { status: 200, orgId: "org_b" } } : o,
        ),
    },
  ],
})

// ── Law 3: orgGuards 401/404/403 isolation ───────────────────────────────────

type GuardMode = "member" | "role-owner" | "perm-manage"
type CallerKind = "signed-out" | "outsider" | "member" | "admin" | "owner"

type GuardHistory = {
  hasTenant: boolean
  caller: CallerKind
  mode: GuardMode
}

const GUARD_MEMBERSHIPS: Record<string, TenantMembership> = {
  owner: { orgId: "org_a", userId: "owner", role: "owner", permissions: ["*"] },
  admin: {
    orgId: "org_a",
    userId: "admin",
    role: "admin",
    permissions: ["org:update", "members:*"],
  },
  member: { orgId: "org_a", userId: "member", role: "member", permissions: ["members:read"] },
}

oracleProperty<GuardHistory, GuardHistory, { status: number }>({
  id: "server-http-orgs/orgGuards 401/404/403 isolation",
  owns: [
    "packages/server/src/http/orgs.ts#orgGuards",
    "packages/server/src/http/orgs.ts#currentMembership",
  ],
  law: {
    statement:
      "orgGuards returns 401 when signed out, 404 when tenant is missing or caller is not a member, 403 when member lacks required role/permission, and 200 otherwise.",
    authority: "packages/server/src/http/orgs.ts#orgGuards",
    limits: "Tests requireMember, requireRole('owner'), and requirePermission('members:manage').",
  },
  histories: {
    arbitrary: fc.record({
      hasTenant: fc.boolean(),
      caller: fc.constantFrom<CallerKind>("signed-out", "outsider", "member", "admin", "owner"),
      mode: fc.constantFrom<GuardMode>("member", "role-owner", "perm-manage"),
    }),
    states: ["unauthenticated-401", "outsider-or-no-tenant-404", "forbidden-403", "allowed-200"],
    measured: [],
    runs: 60,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "signed out gets 401 even without tenant",
        enters: ["unauthenticated-401"],
        build: () => ({ hasTenant: false, caller: "signed-out", mode: "member" }),
      },
      {
        name: "outsider gets 404 not 403",
        enters: ["outsider-or-no-tenant-404"],
        build: () => ({ hasTenant: true, caller: "outsider", mode: "role-owner" }),
      },
      {
        name: "member without permission gets 403",
        enters: ["forbidden-403"],
        build: () => ({ hasTenant: true, caller: "member", mode: "perm-manage" }),
      },
      {
        name: "admin with members:* satisfies members:manage",
        enters: ["allowed-200"],
        build: () => ({ hasTenant: true, caller: "admin", mode: "perm-manage" }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => {
    if (h.caller === "signed-out") return { status: 401 }
    if (!h.hasTenant || h.caller === "outsider") return { status: 404 }
    if (h.mode === "member") return { status: 200 }
    if (h.mode === "role-owner") return { status: h.caller === "owner" ? 200 : 403 }
    return { status: h.caller === "owner" || h.caller === "admin" ? 200 : 403 }
  },
  reached: (h) => {
    if (h.caller === "signed-out") return ["unauthenticated-401"]
    if (!h.hasTenant || h.caller === "outsider") return ["outsider-or-no-tenant-404"]
    if (h.mode === "member") return ["allowed-200"]
    if (h.mode === "role-owner") return [h.caller === "owner" ? "allowed-200" : "forbidden-403"]
    return [h.caller === "owner" || h.caller === "admin" ? "allowed-200" : "forbidden-403"]
  },
  driver: async (h, observe) => {
    const app = new Hono()
    app.onError(errorHandler({ isProduction: () => true }))
    app.use("*", tenant({ orgs: lookup }))
    const guards = orgGuards({
      orgs: {
        membership: async (orgId, userId) => {
          if (orgId !== "org_a") return null
          return GUARD_MEMBERSHIPS[userId] ?? null
        },
      },
      userId: (c) => c.req.header("x-user"),
    })
    const mw =
      h.mode === "member"
        ? guards.requireMember()
        : h.mode === "role-owner"
          ? guards.requireRole("owner")
          : guards.requirePermission("members:manage")

    app.get("/check", mw, (c) =>
      c.json({ orgId: currentTenant(c).id, role: currentMembership(c).role }),
    )

    const headers: Record<string, string> = {}
    if (h.hasTenant) headers["x-org"] = "acme"
    if (h.caller !== "signed-out") headers["x-user"] = h.caller
    const res = await app.request("http://app.example/check", { headers })
    observe("guard", { status: res.status })
  },
  check: (_h, obs, expected) => {
    const got = obs.find((o) => o.checkpoint === "guard")?.value as { status: number } | undefined
    if (!got) return violation("guard", "missing observation", "orgGuards isolation")
    if (got.status !== expected.status) {
      return violation("guard", "guard status diverged from model", "orgGuards isolation", {
        got,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "outsider returning 403 instead of 404 detected",
      law: "orgGuards isolation",
      history: { constructed: "outsider gets 404 not 403" },
      corrupt: (t) =>
        t.map((o) => (o.checkpoint === "guard" ? { ...o, value: { status: 403 } } : o)),
    },
  ],
})

// ── Law 4: orgRoutes domain lock, switch isolation, and self-leave ───────────

type RouteOp =
  | "patch-domain"
  | "patch-name"
  | "switch-a"
  | "switch-b"
  | "delete-self"
  | "delete-other"
type RouteHistory = {
  caller: "owner" | "member" | "outsider"
  op: RouteOp
}

function makeFakeStore() {
  const orgs = new Map<string, TenantOrg>([
    ["org_a", { ...ORG_A }],
    ["org_b", { ...ORG_B }],
  ])
  const members = [
    { orgId: "org_a", userId: "owner", role: "owner", createdAt: new Date() },
    { orgId: "org_a", userId: "member", role: "member", createdAt: new Date() },
    { orgId: "org_b", userId: "outsider", role: "owner", createdAt: new Date() },
  ]
  let updateCalls = 0
  let removeCalls = 0
  const rolesMap: Record<string, string[]> = {
    owner: ["*"],
    member: ["members:read"],
  }
  const store: OrgStore = {
    get: async (id) => orgs.get(id) ?? null,
    bySlug: async (s) => [...orgs.values()].find((o) => o.slug === s) ?? null,
    byDomain: async (h) => [...orgs.values()].find((o) => o.domain === h) ?? null,
    membership: async (orgId, userId) => {
      const m = members.find((x) => x.orgId === orgId && x.userId === userId)
      return m ? { orgId, userId, role: m.role, permissions: rolesMap[m.role] ?? [] } : null
    },
    create: async ({ name, ownerId }) => {
      const o: TenantOrg = {
        id: "org_new",
        name,
        slug: "new",
        domain: null,
        theme: null,
        brandColor: null,
      }
      orgs.set(o.id, o)
      members.push({ orgId: o.id, userId: ownerId, role: "owner", createdAt: new Date() })
      return o
    },
    update: async (orgId, patch) => {
      updateCalls++
      const next = { ...(orgs.get(orgId) ?? ORG_A), ...patch }
      orgs.set(orgId, next)
      return next
    },
    listForUser: async (userId) =>
      members
        .filter((m) => m.userId === userId)
        .map((m) => ({ org: orgs.get(m.orgId) ?? ORG_A, role: m.role })),
    members: async (orgId) => members.filter((m) => m.orgId === orgId),
    roles: async () => rolesMap,
    setRole: async (orgId, userId, role) => ({ orgId, userId, role, createdAt: new Date() }),
    removeMember: async (orgId, userId) => {
      removeCalls++
      const idx = members.findIndex((m) => m.orgId === orgId && m.userId === userId)
      if (idx >= 0) members.splice(idx, 1)
    },
    invite: async () => {
      throw new Error("unused")
    },
    invitations: async () => [],
    revokeInvite: async () => false,
    previewInvite: async () => null,
    acceptInvite: async () => ({ ok: false, reason: "not_found" }),
  }
  return { store, getCounts: () => ({ updateCalls, removeCalls }) }
}

oracleProperty<
  RouteHistory,
  RouteHistory,
  { status: number; setsCookie: boolean; mutated: boolean }
>({
  id: "server-http-orgs/orgRoutes domain lock, switch isolation, and self-leave",
  owns: [
    "packages/server/src/http/orgs.ts#orgRoutes",
    "packages/server/src/http/orgs.ts#orgCookie",
  ],
  law: {
    statement:
      "PATCH /current rejects domain changes with 400 without mutating; POST /switch sets the org cookie only for member orgs; DELETE /current/members/:userId allows self-leave for any member but blocks removing others without members:manage.",
    authority: "packages/server/src/http/orgs.ts#orgRoutes",
    limits: "All /current requests target org_a via x-org header.",
  },
  histories: {
    arbitrary: fc.record({
      caller: fc.constantFrom<"owner" | "member" | "outsider">("owner", "member", "outsider"),
      op: fc.constantFrom<RouteOp>(
        "patch-domain",
        "patch-name",
        "switch-a",
        "switch-b",
        "delete-self",
        "delete-other",
      ),
    }),
    states: [
      "domain-blocked-400",
      "switch-sets-cookie",
      "switch-denied-404",
      "self-leave-allowed",
      "remove-other-403",
      "outsider-404",
    ],
    measured: [],
    runs: 60,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "owner cannot change domain via PATCH /current",
        enters: ["domain-blocked-400"],
        build: () => ({ caller: "owner", op: "patch-domain" }),
      },
      {
        name: "member can switch to own org",
        enters: ["switch-sets-cookie"],
        build: () => ({ caller: "member", op: "switch-a" }),
      },
      {
        name: "member cannot switch to another org",
        enters: ["switch-denied-404"],
        build: () => ({ caller: "member", op: "switch-b" }),
      },
      {
        name: "member can leave org themselves",
        enters: ["self-leave-allowed"],
        build: () => ({ caller: "member", op: "delete-self" }),
      },
      {
        name: "member cannot remove another member",
        enters: ["remove-other-403"],
        build: () => ({ caller: "member", op: "delete-other" }),
      },
      {
        name: "outsider gets 404 on current org",
        enters: ["outsider-404"],
        build: () => ({ caller: "outsider", op: "patch-name" }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => {
    if (h.op === "switch-a") {
      const ok = h.caller === "owner" || h.caller === "member"
      return { status: ok ? 200 : 404, setsCookie: ok, mutated: false }
    }
    if (h.op === "switch-b") {
      const ok = h.caller === "outsider"
      return { status: ok ? 200 : 404, setsCookie: ok, mutated: false }
    }
    // All remaining ops hit /current/* on org_a
    if (h.caller === "outsider") return { status: 404, setsCookie: false, mutated: false }
    if (h.op === "patch-domain") {
      return { status: h.caller === "owner" ? 400 : 403, setsCookie: false, mutated: false }
    }
    if (h.op === "patch-name") {
      const ok = h.caller === "owner"
      return { status: ok ? 200 : 403, setsCookie: false, mutated: ok }
    }
    if (h.op === "delete-self") {
      return { status: 200, setsCookie: false, mutated: true }
    }
    // delete-other
    const ok = h.caller === "owner"
    return { status: ok ? 200 : 403, setsCookie: false, mutated: ok }
  },
  reached: (h) => {
    if (h.op === "patch-domain" && h.caller === "owner") return ["domain-blocked-400"]
    if (h.op === "switch-a" && h.caller !== "outsider") return ["switch-sets-cookie"]
    if (h.op === "switch-b" && h.caller === "outsider") return ["switch-sets-cookie"]
    if (h.op === "switch-a" || h.op === "switch-b") return ["switch-denied-404"]
    if (h.caller === "outsider") return ["outsider-404"]
    if (h.op === "delete-self") return ["self-leave-allowed"]
    if (h.op === "delete-other" && h.caller === "member") return ["remove-other-403"]
    return ["self-leave-allowed"]
  },
  driver: async (h, observe) => {
    const { store, getCounts } = makeFakeStore()
    const app = new Hono()
    app.onError(errorHandler({ isProduction: () => true }))
    app.use("*", tenant({ orgs: store }))
    app.route(
      "/api/orgs",
      orgRoutes({
        orgs: store,
        userId: (c) => c.req.header("x-user"),
      }),
    )

    const headers: Record<string, string> = {
      "content-type": "application/json",
      "x-user": h.caller,
      "x-org": "acme",
    }
    let res: Response
    if (h.op === "patch-domain") {
      res = await app.request("http://app.example/api/orgs/current", {
        method: "PATCH",
        headers,
        body: JSON.stringify({ domain: "evil.test" }),
      })
    } else if (h.op === "patch-name") {
      res = await app.request("http://app.example/api/orgs/current", {
        method: "PATCH",
        headers,
        body: JSON.stringify({ name: "Renamed" }),
      })
    } else if (h.op === "switch-a" || h.op === "switch-b") {
      res = await app.request("http://app.example/api/orgs/switch", {
        method: "POST",
        headers,
        body: JSON.stringify({ orgId: h.op === "switch-a" ? "org_a" : "org_b" }),
      })
    } else {
      const target = h.op === "delete-self" ? h.caller : h.caller === "owner" ? "member" : "owner"
      res = await app.request(`http://app.example/api/orgs/current/members/${target}`, {
        method: "DELETE",
        headers,
      })
    }

    const setCookie = res.headers.get("set-cookie") ?? ""
    const counts = getCounts()
    observe("route", {
      status: res.status,
      setsCookie: setCookie.includes("dobbykit_org=") && setCookie.includes("HttpOnly"),
      mutated: counts.updateCalls + counts.removeCalls > 0,
    })
  },
  check: (_h, obs, expected) => {
    const got = obs.find((o) => o.checkpoint === "route")?.value as
      | { status: number; setsCookie: boolean; mutated: boolean }
      | undefined
    if (!got) return violation("route", "missing observation", "orgRoutes invariants")
    if (
      got.status !== expected.status ||
      got.setsCookie !== expected.setsCookie ||
      got.mutated !== expected.mutated
    ) {
      return violation("route", "orgRoutes behavior diverged from model", "orgRoutes invariants", {
        got,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "domain mutation allowed detected",
      law: "orgRoutes invariants",
      history: { constructed: "owner cannot change domain via PATCH /current" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "route"
            ? { ...o, value: { status: 200, setsCookie: false, mutated: true } }
            : o,
        ),
    },
  ],
})
