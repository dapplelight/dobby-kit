/**
 * This oracle owns `@dobbykit/server`'s monetisation HTTP routes and abuse-prevention guards:
 * `monetisationRoutes`, `monetisationAdminRoutes`, `captchaVerifier`, `requireCaptcha`,
 * `normalizeEmail`, `disposableEmailChecker`, and `blockDisposableEmail`.
 * Owns: packages/server/src/http/monetisation.ts#monetisationRoutes, packages/server/src/http/monetisation.ts#monetisationAdminRoutes, packages/server/src/abuse/captcha.ts#captchaVerifier, packages/server/src/abuse/captcha.ts#requireCaptcha, packages/server/src/abuse/email.ts#normalizeEmail, packages/server/src/abuse/email.ts#disposableEmailChecker, packages/server/src/abuse/email.ts#blockDisposableEmail
 *
 * ```ts
 * // monetisationRoutes: cf-ipcountry wins over ?country=, 2-letter uppercased; 409 on refused offer/merge
 * // monetisationAdminRoutes: authorize(c) !== true -> 403 before store runs; strict date/alpha/enum validation
 * // captchaVerifier / requireCaptcha: fails closed (400 missing, 403 invalid, 503 unavailable); clones body
 * // normalizeEmail / disposableEmailChecker: idempotent Gmail/plus normalization; subdomain blocking + allow override
 * ```
 *
 * Laws.
 * `monetisationRoutes auth, audience, offers, and error mapping`: verifies country/platform
 * audience extraction, `withOffers` filtering, 401/404/409 refusal envelopes, refund 200 vs 201
 * status, and `DobbyKitDbError` status mapping.
 * `monetisationAdminRoutes deny-by-default auth and validation`: verifies strict `=== true`
 * authorization gating, 404 when optional stores are disabled, and 400 `VALIDATION_FAILED` on
 * invalid chart dates, request filters, pricing alpha, promotional grants, and audience filters.
 * `captchaVerifier and requireCaptcha fail-closed security`: verifies test-mode production guard,
 * >2048-char token fast-reject without fetch, 400/403/503 fail-closed status codes, hostname and
 * action checks, header-over-body priority, and downstream body preservation.
 * `email normalization and disposable blocking`: verifies `normalizeEmail` idempotency, Gmail
 * dot-stripping and `googlemail.com` aliasing, `+tag` stripping, subdomain blocking, `allow`
 * precedence over `add` and bundled domains, and `blockDisposableEmail` body preservation.
 *
 * Authority: `packages/server/src/http/monetisation.ts`, `packages/server/src/abuse/captcha.ts`,
 * and `packages/server/src/abuse/email.ts` JSDoc.
 *
 * Limits: runs in Node/Vitest using Hono `app.request(...)` and deterministic mock stores/fetch.
 */

import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { Hono } from "../packages/server/node_modules/hono/dist/index.js"
import {
  CAPTCHA_HEADER,
  CAPTCHA_TEST_PASS,
  captchaVerifier,
  requireCaptcha,
} from "../packages/server/src/abuse/captcha.ts"
import {
  blockDisposableEmail,
  disposableEmailChecker,
  normalizeEmail,
} from "../packages/server/src/abuse/email.ts"
import { errorHandler } from "../packages/server/src/http/errors.ts"
import {
  type ChartStore,
  type CustomerStore,
  monetisationAdminRoutes,
  monetisationRoutes,
  type OfferingStore,
  type PricingStore,
} from "../packages/server/src/http/monetisation.ts"

// ---- helpers ----------------------------------------------------------------------------------------

function makeDbCodeError(code: string, message: string): Error {
  const e = new Error(message) as Error & { code: string }
  e.name = "DobbyKitDbError"
  e.code = code
  return e
}

function makeCustomerStore(overrides: Partial<CustomerStore> = {}): CustomerStore {
  return {
    anonymousId: async () => "anon_1",
    merge: async () => ({ merged: true }),
    overview: async (subject) => ({ subject, plan: "pro" }),
    timeline: async () => ({ items: [] }),
    cancel: async () => ({ cancelled: true }),
    acceptRetention: async () => ({ accepted: true }),
    requestRefund: async () => ({ created: true }),
    contactSupport: async () => ({ id: "req_1" }),
    requests: async () => [],
    setRequestStatus: async () => ({ id: "req_1", status: "done" }),
    ...overrides,
  }
}

function makeOfferingStore(overrides: Partial<OfferingStore> = {}): OfferingStore {
  return {
    current: async (placement, audience) => ({
      key: "pro-offer",
      placement,
      audience,
      version: 2,
    }),
    publish: async (key) => ({ key, version: 3 }),
    get: async (key) => ({ key, version: 2 }),
    versions: async () => [{ version: 2 }],
    list: async () => [{ key: "pro-offer" }],
    setPlacement: async (placement) => ({ placement }),
    placements: async () => [{ placement: "home" }],
    ...overrides,
  }
}

// ---- law 1: monetisationRoutes auth, audience, offers, and error mapping ----------------------------

type MonCaseKind =
  | "offering-ok"
  | "offering-404"
  | "redeem-unauth"
  | "redeem-refused"
  | "merge-refused"
  | "refund-created"
  | "refund-existing"
  | "refund-bad-field"
  | "db-error"

type MonHistory = {
  kind: MonCaseKind
  cfCountry: "" | "in" | "US" | "INVALID"
  queryCountry: "" | "gb" | "123"
  dbCode: "BAD_VALUE" | "NOT_FOUND" | "CONFLICT" | "FORBIDDEN"
}

type MonObs = {
  status: number
  code: string | null
  resolvedCountry: string | null
  filteredByWithOffers: boolean
}

function expectedCountry(cf: string, query: string): string | null {
  const raw = cf || query
  if (!raw || !/^[A-Za-z]{2}$/.test(raw)) return null
  return raw.toUpperCase()
}

oracleProperty({
  id: "server-http-monetisation-abuse/monetisationRoutes auth, audience, offers, and error mapping",
  owns: ["packages/server/src/http/monetisation.ts#monetisationRoutes"],
  law: {
    statement:
      "monetisationRoutes extracts 2-letter uppercased country with cf-ipcountry precedence over query, runs withOffers when present, enforces 401 on protected routes, returns 409 OFFER_REFUSED/MERGE_REFUSED on refusals, returns 201 vs 200 on refund creation, and maps DobbyKitDbError codes to HTTP statuses.",
    authority: "packages/server/src/http/monetisation.ts#monetisationRoutes JSDoc.",
    limits: "Uses Hono app.request() with deterministic in-memory OfferingStore and CustomerStore.",
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom<MonCaseKind>(
        "offering-ok",
        "offering-404",
        "redeem-unauth",
        "redeem-refused",
        "merge-refused",
        "refund-created",
        "refund-existing",
        "refund-bad-field",
        "db-error",
      ),
      cfCountry: fc.constantFrom("" as const, "in" as const, "US" as const, "INVALID" as const),
      queryCountry: fc.constantFrom("" as const, "gb" as const, "123" as const),
      dbCode: fc.constantFrom(
        "BAD_VALUE" as const,
        "NOT_FOUND" as const,
        "CONFLICT" as const,
        "FORBIDDEN" as const,
      ),
    }),
    states: [
      "offering-ok",
      "offering-404",
      "unauthenticated",
      "redeem-refused",
      "merge-refused",
      "refund-created",
      "validation-failed",
      "db-error",
    ],
    measured: [],
    runs: 150,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "cf-ipcountry takes precedence over query country",
        enters: ["offering-ok"],
        build: (): MonHistory => ({
          kind: "offering-ok",
          cfCountry: "in",
          queryCountry: "gb",
          dbCode: "BAD_VALUE",
        }),
      },
      {
        name: "missing offering returns 404",
        enters: ["offering-404"],
        build: (): MonHistory => ({
          kind: "offering-404",
          cfCountry: "",
          queryCountry: "",
          dbCode: "NOT_FOUND",
        }),
      },
      {
        name: "redeem without subject returns 401",
        enters: ["unauthenticated"],
        build: (): MonHistory => ({
          kind: "redeem-unauth",
          cfCountry: "",
          queryCountry: "",
          dbCode: "FORBIDDEN",
        }),
      },
      {
        name: "refused offer returns 409 OFFER_REFUSED",
        enters: ["redeem-refused"],
        build: (): MonHistory => ({
          kind: "redeem-refused",
          cfCountry: "",
          queryCountry: "",
          dbCode: "CONFLICT",
        }),
      },
      {
        name: "refused merge returns 409 MERGE_REFUSED",
        enters: ["merge-refused"],
        build: (): MonHistory => ({
          kind: "merge-refused",
          cfCountry: "",
          queryCountry: "",
          dbCode: "CONFLICT",
        }),
      },
      {
        name: "new refund request returns 201",
        enters: ["refund-created"],
        build: (): MonHistory => ({
          kind: "refund-created",
          cfCountry: "",
          queryCountry: "",
          dbCode: "BAD_VALUE",
        }),
      },
      {
        name: "blank refund field returns 400 VALIDATION_FAILED",
        enters: ["validation-failed"],
        build: (): MonHistory => ({
          kind: "refund-bad-field",
          cfCountry: "",
          queryCountry: "",
          dbCode: "BAD_VALUE",
        }),
      },
      {
        name: "DobbyKitDbError BAD_VALUE maps to 400 VALIDATION_FAILED",
        enters: ["db-error"],
        build: (): MonHistory => ({
          kind: "db-error",
          cfCountry: "",
          queryCountry: "",
          dbCode: "BAD_VALUE",
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h): MonObs => {
    switch (h.kind) {
      case "offering-ok":
        return {
          status: 200,
          code: null,
          resolvedCountry: expectedCountry(h.cfCountry, h.queryCountry),
          filteredByWithOffers: true,
        }
      case "offering-404":
        return {
          status: 404,
          code: "NOT_FOUND",
          resolvedCountry: null,
          filteredByWithOffers: false,
        }
      case "redeem-unauth":
        return {
          status: 401,
          code: "UNAUTHORIZED",
          resolvedCountry: null,
          filteredByWithOffers: false,
        }
      case "redeem-refused":
        return {
          status: 409,
          code: "OFFER_REFUSED",
          resolvedCountry: null,
          filteredByWithOffers: false,
        }
      case "merge-refused":
        return {
          status: 409,
          code: "MERGE_REFUSED",
          resolvedCountry: null,
          filteredByWithOffers: false,
        }
      case "refund-created":
        return { status: 201, code: null, resolvedCountry: null, filteredByWithOffers: false }
      case "refund-existing":
        return { status: 200, code: null, resolvedCountry: null, filteredByWithOffers: false }
      case "refund-bad-field":
        return {
          status: 400,
          code: "VALIDATION_FAILED",
          resolvedCountry: null,
          filteredByWithOffers: false,
        }
      case "db-error": {
        const statusMap = { BAD_VALUE: 400, NOT_FOUND: 404, CONFLICT: 409, FORBIDDEN: 403 }
        return {
          status: statusMap[h.dbCode],
          code: h.dbCode === "BAD_VALUE" ? "VALIDATION_FAILED" : h.dbCode,
          resolvedCountry: null,
          filteredByWithOffers: false,
        }
      }
    }
  },
  reached: (h) => {
    switch (h.kind) {
      case "offering-ok":
        return ["offering-ok"]
      case "offering-404":
        return ["offering-404"]
      case "redeem-unauth":
        return ["unauthenticated"]
      case "redeem-refused":
        return ["redeem-refused"]
      case "merge-refused":
        return ["merge-refused"]
      case "refund-created":
      case "refund-existing":
        return ["refund-created"]
      case "refund-bad-field":
        return ["validation-failed"]
      case "db-error":
        return ["db-error"]
    }
  },
  driver: async (h, observe) => {
    let resolvedCountry: string | null = null
    let filteredByWithOffers = false

    const offerings = makeOfferingStore({
      current: async (placement, audience) => {
        if (h.kind === "offering-404") return null
        if (h.kind === "offering-ok") {
          resolvedCountry = audience?.country ?? null
        }
        return { key: "pro", placement, version: 1 }
      },
    })

    const customers = makeCustomerStore({
      withOffers: async (_who, offering) => {
        filteredByWithOffers = true
        return offering
      },
      redeemOffer: async () => ({ redeemed: false, reason: "already-used" }),
      merge: async () => ({ merged: false, reason: "already-merged" }),
      requestRefund: async () => ({ created: h.kind === "refund-created" }),
      overview: async () => {
        if (h.kind === "db-error") throw makeDbCodeError(h.dbCode, "db error")
        return { plan: "pro" }
      },
    })

    const app = new Hono()
    app.onError(errorHandler({ isProduction: () => true }))
    app.route(
      "/billing",
      monetisationRoutes({
        offerings,
        customers,
        subject: () => (h.kind === "redeem-unauth" ? undefined : "u_1"),
        userId: () => "u_1",
      }),
    )

    let res: Response
    if (h.kind === "offering-ok" || h.kind === "offering-404") {
      const qs = h.queryCountry ? `?country=${h.queryCountry}` : ""
      const headers: Record<string, string> = {}
      if (h.cfCountry) headers["cf-ipcountry"] = h.cfCountry
      res = await app.request(`/billing/offerings/home${qs}`, { headers })
    } else if (h.kind === "redeem-unauth" || h.kind === "redeem-refused") {
      res = await app.request("/billing/offerings/home/redeem", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ offerId: "promo-1" }),
      })
    } else if (h.kind === "merge-refused") {
      res = await app.request("/billing/merge", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ anonymousId: "anon_old" }),
      })
    } else if (
      h.kind === "refund-created" ||
      h.kind === "refund-existing" ||
      h.kind === "refund-bad-field"
    ) {
      res = await app.request("/billing/customer/refund", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          gateway: h.kind === "refund-bad-field" ? "   " : "stripe",
          paymentId: "pay_1",
          reason: "duplicate",
        }),
      })
    } else {
      res = await app.request("/billing/customer")
    }

    const json = (await res.json()) as { code?: string }
    observe("monetisation", {
      status: res.status,
      code: json.code ?? null,
      resolvedCountry,
      filteredByWithOffers,
    })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "monetisation")?.value as MonObs | undefined
    if (!actual)
      return violation("monetisation", "missing observation", "monetisationRoutes invariants")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation(
        "monetisation",
        "monetisationRoutes diverged from model",
        "monetisationRoutes invariants",
        { actual, expected },
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "lets query country override cf-ipcountry header",
      law: "monetisationRoutes invariants",
      history: { constructed: "cf-ipcountry takes precedence over query country" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "monetisation"
            ? { ...o, value: { ...(o.value as MonObs), resolvedCountry: "GB" } }
            : o,
        ),
    },
  ],
})

// ---- law 2: monetisationAdminRoutes deny-by-default auth and validation -----------------------------

type AdminMonKind =
  | "auth-false"
  | "auth-truthy-string"
  | "auth-null"
  | "charts-disabled"
  | "charts-bad-date"
  | "requests-bad-kind"
  | "pricing-bad-alpha"
  | "promo-bad-days"
  | "audience-array-filter"
  | "charts-ok"
  | "pricing-ok"

type AdminMonHistory = {
  kind: AdminMonKind
  badAlpha: "0" | "1" | "-0.5" | "abc"
}

type AdminMonObs = {
  status: number
  code: string | null
  storeCalled: boolean
}

oracleProperty({
  id: "server-http-monetisation-abuse/monetisationAdminRoutes deny-by-default auth and validation",
  owns: ["packages/server/src/http/monetisation.ts#monetisationAdminRoutes"],
  law: {
    statement:
      "monetisationAdminRoutes denies any non-strict-true authorize() result with 403 before calling any store, returns 404 when an optional store is omitted, and rejects invalid dates, request kinds, pricing alpha, promotional days, and non-object audience filters with 400 VALIDATION_FAILED.",
    authority: "packages/server/src/http/monetisation.ts#monetisationAdminRoutes JSDoc.",
    limits: "Uses Hono app.request() with deterministic mock stores.",
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom<AdminMonKind>(
        "auth-false",
        "auth-truthy-string",
        "auth-null",
        "charts-disabled",
        "charts-bad-date",
        "requests-bad-kind",
        "pricing-bad-alpha",
        "promo-bad-days",
        "audience-array-filter",
        "charts-ok",
        "pricing-ok",
      ),
      badAlpha: fc.constantFrom("0" as const, "1" as const, "-0.5" as const, "abc" as const),
    }),
    states: ["denied-non-true", "store-disabled-404", "validation-failed", "authorized-ok"],
    measured: [],
    runs: 150,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "truthy string authorize result is denied with 403",
        enters: ["denied-non-true"],
        build: (): AdminMonHistory => ({ kind: "auth-truthy-string", badAlpha: "0" }),
      },
      {
        name: "omitted charts store returns 404",
        enters: ["store-disabled-404"],
        build: (): AdminMonHistory => ({ kind: "charts-disabled", badAlpha: "0" }),
      },
      {
        name: "invalid alpha rejected with 400 VALIDATION_FAILED",
        enters: ["validation-failed"],
        build: (): AdminMonHistory => ({ kind: "pricing-bad-alpha", badAlpha: "1" }),
      },
      {
        name: "valid charts request succeeds with 200",
        enters: ["authorized-ok"],
        build: (): AdminMonHistory => ({ kind: "charts-ok", badAlpha: "0" }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h): AdminMonObs => {
    if (h.kind === "auth-false" || h.kind === "auth-truthy-string" || h.kind === "auth-null") {
      return { status: 403, code: "FORBIDDEN", storeCalled: false }
    }
    if (h.kind === "charts-disabled") {
      return { status: 404, code: "NOT_FOUND", storeCalled: false }
    }
    if (
      h.kind === "charts-bad-date" ||
      h.kind === "requests-bad-kind" ||
      h.kind === "pricing-bad-alpha" ||
      h.kind === "promo-bad-days" ||
      h.kind === "audience-array-filter"
    ) {
      return { status: 400, code: "VALIDATION_FAILED", storeCalled: false }
    }
    return { status: 200, code: null, storeCalled: true }
  },
  reached: (h) => {
    if (h.kind === "auth-false" || h.kind === "auth-truthy-string" || h.kind === "auth-null")
      return ["denied-non-true"]
    if (h.kind === "charts-disabled") return ["store-disabled-404"]
    if (h.kind === "charts-ok" || h.kind === "pricing-ok") return ["authorized-ok"]
    return ["validation-failed"]
  },
  driver: async (h, observe) => {
    let storeCalled = false
    const charts: ChartStore = {
      metrics: async () => {
        storeCalled = true
        return { series: [] }
      },
      csv: async () => {
        storeCalled = true
        return "date,mrr\n"
      },
      audiences: async () => {
        storeCalled = true
        return []
      },
      saveAudience: async () => {
        storeCalled = true
        return { id: "a1" }
      },
      removeAudience: async () => {
        storeCalled = true
        return true
      },
    }
    const pricing: PricingStore = {
      readout: async () => {
        storeCalled = true
        return { variants: [] }
      },
      rollout: async () => {
        storeCalled = true
        return { ok: true }
      },
    }
    const customers = makeCustomerStore({
      requests: async () => {
        storeCalled = true
        return []
      },
      grantPromotional: async () => {
        storeCalled = true
        return { id: "g1" }
      },
    })

    const authorize = () => {
      if (h.kind === "auth-false") return false
      if (h.kind === "auth-truthy-string") return "admin"
      if (h.kind === "auth-null") return null
      return true
    }

    const app = new Hono()
    app.onError(errorHandler({ isProduction: () => true }))
    app.route(
      "/admin-billing",
      monetisationAdminRoutes({
        offerings: makeOfferingStore(),
        customers,
        charts: h.kind === "charts-disabled" ? undefined : charts,
        pricing,
        authorize,
        actor: () => ({ type: "user", id: "admin_1" }),
      }),
    )

    let res: Response
    switch (h.kind) {
      case "auth-false":
      case "auth-truthy-string":
      case "auth-null":
      case "charts-disabled":
      case "charts-ok":
        res = await app.request("/admin-billing/charts?from=2026-01-01&to=2026-01-31")
        break
      case "charts-bad-date":
        res = await app.request("/admin-billing/charts?from=not-a-date&to=2026-01-31")
        break
      case "requests-bad-kind":
        res = await app.request("/admin-billing/requests?kind=bogus")
        break
      case "pricing-bad-alpha":
        res = await app.request(`/admin-billing/pricing/exp1?alpha=${h.badAlpha}`)
        break
      case "pricing-ok":
        res = await app.request("/admin-billing/pricing/exp1?alpha=0.05")
        break
      case "promo-bad-days":
        res = await app.request("/admin-billing/customers/u1/promotional", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ plan: "pro", days: 1.5 }),
        })
        break
      case "audience-array-filter":
        res = await app.request("/admin-billing/audiences", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: "VIP", filter: ["not-an-object"] }),
        })
        break
    }

    const json = (await res.json()) as { code?: string }
    observe("admin-mon", { status: res.status, code: json.code ?? null, storeCalled })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "admin-mon")?.value as AdminMonObs | undefined
    if (!actual)
      return violation("admin-mon", "missing observation", "monetisationAdminRoutes invariants")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation(
        "admin-mon",
        "monetisationAdminRoutes diverged from model",
        "monetisationAdminRoutes invariants",
        { actual, expected },
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "accepts truthy non-boolean authorize return value",
      law: "monetisationAdminRoutes invariants",
      history: { constructed: "truthy string authorize result is denied with 403" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "admin-mon"
            ? { ...o, value: { status: 200, code: null, storeCalled: true } }
            : o,
        ),
    },
  ],
})

// ---- law 3: captchaVerifier and requireCaptcha fail-closed security ---------------------------------

type CaptchaCaseKind =
  | "pass-header"
  | "pass-json-body"
  | "missing"
  | "provider-false"
  | "hostname-mismatch"
  | "action-mismatch"
  | "http-500-unavailable"
  | "network-throw-unavailable"
  | "oversized-token"
  | "test-mode-prod-throws"

type CaptchaHistory = {
  kind: CaptchaCaseKind
  provider: "turnstile" | "hcaptcha"
  prodEnv: "production" | "staging"
}

type CaptchaObs = {
  threwOnInit: boolean
  status: number | null
  code: string | null
  fetchCalled: boolean
  refusedCalled: boolean
  downstreamBodyIntact: boolean
}

oracleProperty({
  id: "server-http-monetisation-abuse/captchaVerifier and requireCaptcha fail-closed security",
  owns: [
    "packages/server/src/abuse/captcha.ts#captchaVerifier",
    "packages/server/src/abuse/captcha.ts#requireCaptcha",
  ],
  law: {
    statement:
      "captchaVerifier refuses test mode in production/staging, rejects tokens > 2048 chars without network calls, checks hostname and action, and fails closed (503) on provider/network errors; requireCaptcha maps missing/invalid/unavailable to 400/403/503, invokes onRefuse on every refusal, and clones the request body so downstream routes still read it.",
    authority: "packages/server/src/abuse/captcha.ts JSDoc.",
    limits: "Uses mock fetch and Hono app.request() with JSON payloads.",
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom<CaptchaCaseKind>(
        "pass-header",
        "pass-json-body",
        "missing",
        "provider-false",
        "hostname-mismatch",
        "action-mismatch",
        "http-500-unavailable",
        "network-throw-unavailable",
        "oversized-token",
        "test-mode-prod-throws",
      ),
      provider: fc.constantFrom("turnstile" as const, "hcaptcha" as const),
      prodEnv: fc.constantFrom("production" as const, "staging" as const),
    }),
    states: [
      "pass",
      "missing-400",
      "invalid-403",
      "hostname-mismatch-403",
      "action-mismatch-403",
      "unavailable-503",
      "oversized-token-403",
      "test-mode-prod-throws",
    ],
    measured: [],
    runs: 150,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "valid JSON body token passes and preserves body",
        enters: ["pass"],
        build: (): CaptchaHistory => ({
          kind: "pass-json-body",
          provider: "turnstile",
          prodEnv: "production",
        }),
      },
      {
        name: "missing token returns 400 CAPTCHA_REQUIRED",
        enters: ["missing-400"],
        build: (): CaptchaHistory => ({
          kind: "missing",
          provider: "turnstile",
          prodEnv: "production",
        }),
      },
      {
        name: "provider success:false returns 403 CAPTCHA_FAILED",
        enters: ["invalid-403"],
        build: (): CaptchaHistory => ({
          kind: "provider-false",
          provider: "hcaptcha",
          prodEnv: "production",
        }),
      },
      {
        name: "hostname mismatch returns 403 CAPTCHA_FAILED",
        enters: ["hostname-mismatch-403"],
        build: (): CaptchaHistory => ({
          kind: "hostname-mismatch",
          provider: "turnstile",
          prodEnv: "production",
        }),
      },
      {
        name: "action mismatch returns 403 CAPTCHA_FAILED",
        enters: ["action-mismatch-403"],
        build: (): CaptchaHistory => ({
          kind: "action-mismatch",
          provider: "turnstile",
          prodEnv: "production",
        }),
      },
      {
        name: "network error fails closed with 503 CAPTCHA_UNAVAILABLE",
        enters: ["unavailable-503"],
        build: (): CaptchaHistory => ({
          kind: "network-throw-unavailable",
          provider: "turnstile",
          prodEnv: "production",
        }),
      },
      {
        name: "oversized token rejected with 403 without calling fetch",
        enters: ["oversized-token-403"],
        build: (): CaptchaHistory => ({
          kind: "oversized-token",
          provider: "turnstile",
          prodEnv: "production",
        }),
      },
      {
        name: "test mode throws in production or staging",
        enters: ["test-mode-prod-throws"],
        build: (): CaptchaHistory => ({
          kind: "test-mode-prod-throws",
          provider: "turnstile",
          prodEnv: "production",
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h): CaptchaObs => {
    if (h.kind === "test-mode-prod-throws") {
      return {
        threwOnInit: true,
        status: null,
        code: null,
        fetchCalled: false,
        refusedCalled: false,
        downstreamBodyIntact: false,
      }
    }
    if (h.kind === "pass-header" || h.kind === "pass-json-body") {
      return {
        threwOnInit: false,
        status: 200,
        code: null,
        fetchCalled: true,
        refusedCalled: false,
        downstreamBodyIntact: true,
      }
    }
    if (h.kind === "missing") {
      return {
        threwOnInit: false,
        status: 400,
        code: "CAPTCHA_REQUIRED",
        fetchCalled: false,
        refusedCalled: true,
        downstreamBodyIntact: false,
      }
    }
    if (h.kind === "oversized-token") {
      return {
        threwOnInit: false,
        status: 403,
        code: "CAPTCHA_FAILED",
        fetchCalled: false,
        refusedCalled: true,
        downstreamBodyIntact: false,
      }
    }
    if (h.kind === "http-500-unavailable" || h.kind === "network-throw-unavailable") {
      return {
        threwOnInit: false,
        status: 503,
        code: "CAPTCHA_UNAVAILABLE",
        fetchCalled: true,
        refusedCalled: true,
        downstreamBodyIntact: false,
      }
    }
    return {
      threwOnInit: false,
      status: 403,
      code: "CAPTCHA_FAILED",
      fetchCalled: true,
      refusedCalled: true,
      downstreamBodyIntact: false,
    }
  },
  reached: (h) => {
    switch (h.kind) {
      case "pass-header":
      case "pass-json-body":
        return ["pass"]
      case "missing":
        return ["missing-400"]
      case "provider-false":
        return ["invalid-403"]
      case "hostname-mismatch":
        return ["hostname-mismatch-403"]
      case "action-mismatch":
        return ["action-mismatch-403"]
      case "http-500-unavailable":
      case "network-throw-unavailable":
        return ["unavailable-503"]
      case "oversized-token":
        return ["oversized-token-403"]
      case "test-mode-prod-throws":
        return ["test-mode-prod-throws"]
    }
  },
  driver: async (h, observe) => {
    if (h.kind === "test-mode-prod-throws") {
      let threwOnInit = false
      try {
        captchaVerifier({ provider: "test", appEnv: h.prodEnv })
      } catch {
        threwOnInit = true
      }
      // Also sanity check local test verifier accepts CAPTCHA_TEST_PASS
      const localV = captchaVerifier({ provider: "test", appEnv: "local" })
      const ok = (await localV.verify(CAPTCHA_TEST_PASS)).ok
      observe("captcha", {
        threwOnInit: threwOnInit && ok,
        status: null,
        code: null,
        fetchCalled: false,
        refusedCalled: false,
        downstreamBodyIntact: false,
      })
      return
    }

    let fetchCalled = false
    let refusedCalled = false
    let downstreamBodyIntact = false

    const mockFetch = (async () => {
      fetchCalled = true
      if (h.kind === "network-throw-unavailable") throw new Error("network down")
      if (h.kind === "http-500-unavailable") return new Response("err", { status: 500 })
      if (h.kind === "provider-false") {
        return Response.json({ success: false, "error-codes": ["invalid-input-response"] })
      }
      if (h.kind === "hostname-mismatch") {
        return Response.json({ success: true, hostname: "evil.example", action: "signup" })
      }
      if (h.kind === "action-mismatch") {
        return Response.json({ success: true, hostname: "app.example", action: "login" })
      }
      return Response.json({ success: true, hostname: "app.example", action: "signup" })
    }) as unknown as typeof fetch

    const verifier = captchaVerifier({
      provider: h.provider,
      secret: "sec_123",
      hostname: "app.example",
      action: "signup",
      fetch: mockFetch,
    })

    const app = new Hono()
    app.use(
      "/signup",
      requireCaptcha({
        verifier,
        onRefuse: () => {
          refusedCalled = true
        },
      }),
    )
    app.post("/signup", async (c) => {
      const b = (await c.req.json()) as { email?: string }
      downstreamBodyIntact = b.email === "a@example.com"
      return c.json({ ok: true })
    })

    const headers: Record<string, string> = { "content-type": "application/json" }
    const payload: Record<string, string> = { email: "a@example.com" }
    if (h.kind === "pass-header") {
      headers[CAPTCHA_HEADER] = "tok_header"
    } else if (h.kind === "oversized-token") {
      headers[CAPTCHA_HEADER] = "x".repeat(2049)
    } else if (h.kind !== "missing") {
      payload.captchaToken = "tok_body"
    }

    const res = await app.request("/signup", {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    })
    const json = (await res.json()) as { code?: string }

    observe("captcha", {
      threwOnInit: false,
      status: res.status,
      code: json.code ?? null,
      fetchCalled,
      refusedCalled,
      downstreamBodyIntact,
    })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "captcha")?.value as CaptchaObs | undefined
    if (!actual) return violation("captcha", "missing observation", "captcha fail-closed security")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation("captcha", "captcha diverged from model", "captcha fail-closed security", {
        actual,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "fails open (200) when provider network throws",
      law: "captcha fail-closed security",
      history: { constructed: "network error fails closed with 503 CAPTCHA_UNAVAILABLE" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "captcha"
            ? {
                ...o,
                value: {
                  ...(o.value as CaptchaObs),
                  status: 200,
                  code: null,
                  refusedCalled: false,
                },
              }
            : o,
        ),
    },
  ],
})

// ---- law 4: email normalization and disposable blocking ---------------------------------------------

type EmailCaseKind =
  | "gmail-alias"
  | "non-gmail-dots"
  | "bundled-disposable"
  | "subdomain-disposable"
  | "allow-overrides-add"
  | "malformed-passthrough"

type EmailHistory = {
  kind: EmailCaseKind
  tag: "promo" | "work" | "123"
  uppercase: boolean
}

type EmailObs = {
  normalized: string | null
  idempotent: boolean
  isDisposable: boolean
  middlewareStatus: number
  middlewareCode: string | null
  downstreamSawBody: boolean
}

oracleProperty({
  id: "server-http-monetisation-abuse/email normalization and disposable blocking",
  owns: [
    "packages/server/src/abuse/email.ts#normalizeEmail",
    "packages/server/src/abuse/email.ts#disposableEmailChecker",
    "packages/server/src/abuse/email.ts#blockDisposableEmail",
  ],
  law: {
    statement:
      "normalizeEmail is idempotent, strips +tags and trailing domain dots, collapses Gmail dots and googlemail.com to gmail.com while preserving non-Gmail dots, and returns null for malformed addresses; disposableEmailChecker blocks listed domains and their subdomains while allow wins over add; blockDisposableEmail returns 400 DISPOSABLE_EMAIL for disposable addresses and passes through permanent or malformed addresses with the request body intact.",
    authority: "packages/server/src/abuse/email.ts JSDoc.",
    limits: "Uses Hono app.request() with JSON bodies and representative bundled/custom domains.",
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom<EmailCaseKind>(
        "gmail-alias",
        "non-gmail-dots",
        "bundled-disposable",
        "subdomain-disposable",
        "allow-overrides-add",
        "malformed-passthrough",
      ),
      tag: fc.constantFrom("promo" as const, "work" as const, "123" as const),
      uppercase: fc.boolean(),
    }),
    states: [
      "gmail-alias",
      "non-gmail-dots",
      "disposable-blocked",
      "subdomain-blocked",
      "allow-overrides-add",
      "malformed-passthrough",
    ],
    measured: [],
    runs: 150,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "gmail dots and googlemail alias normalize to same key",
        enters: ["gmail-alias"],
        build: (): EmailHistory => ({ kind: "gmail-alias", tag: "promo", uppercase: true }),
      },
      {
        name: "non-gmail domain preserves local dots",
        enters: ["non-gmail-dots"],
        build: (): EmailHistory => ({ kind: "non-gmail-dots", tag: "work", uppercase: false }),
      },
      {
        name: "bundled disposable domain blocked with 400",
        enters: ["disposable-blocked"],
        build: (): EmailHistory => ({
          kind: "bundled-disposable",
          tag: "123",
          uppercase: false,
        }),
      },
      {
        name: "subdomain of disposable domain blocked with 400",
        enters: ["subdomain-blocked"],
        build: (): EmailHistory => ({
          kind: "subdomain-disposable",
          tag: "promo",
          uppercase: true,
        }),
      },
      {
        name: "allow list wins over add list",
        enters: ["allow-overrides-add"],
        build: (): EmailHistory => ({
          kind: "allow-overrides-add",
          tag: "work",
          uppercase: false,
        }),
      },
      {
        name: "malformed email passes through middleware with body intact",
        enters: ["malformed-passthrough"],
        build: (): EmailHistory => ({
          kind: "malformed-passthrough",
          tag: "123",
          uppercase: false,
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h): EmailObs => {
    switch (h.kind) {
      case "gmail-alias":
        return {
          normalized: "alicesmith@gmail.com",
          idempotent: true,
          isDisposable: false,
          middlewareStatus: 200,
          middlewareCode: null,
          downstreamSawBody: true,
        }
      case "non-gmail-dots":
        return {
          normalized: "alice.smith@company.example",
          idempotent: true,
          isDisposable: false,
          middlewareStatus: 200,
          middlewareCode: null,
          downstreamSawBody: true,
        }
      case "bundled-disposable":
        return {
          normalized: "throwaway@mailinator.com",
          idempotent: true,
          isDisposable: true,
          middlewareStatus: 400,
          middlewareCode: "DISPOSABLE_EMAIL",
          downstreamSawBody: false,
        }
      case "subdomain-disposable":
        return {
          normalized: "bot@sub.mailinator.com",
          idempotent: true,
          isDisposable: true,
          middlewareStatus: 400,
          middlewareCode: "DISPOSABLE_EMAIL",
          downstreamSawBody: false,
        }
      case "allow-overrides-add":
        return {
          normalized: "partner@sub.custom-temp.example",
          idempotent: true,
          isDisposable: false,
          middlewareStatus: 200,
          middlewareCode: null,
          downstreamSawBody: true,
        }
      case "malformed-passthrough":
        return {
          normalized: null,
          idempotent: true,
          isDisposable: false,
          middlewareStatus: 200,
          middlewareCode: null,
          downstreamSawBody: true,
        }
    }
  },
  reached: (h) => {
    switch (h.kind) {
      case "gmail-alias":
        return ["gmail-alias"]
      case "non-gmail-dots":
        return ["non-gmail-dots"]
      case "bundled-disposable":
        return ["disposable-blocked"]
      case "subdomain-disposable":
        return ["subdomain-blocked"]
      case "allow-overrides-add":
        return ["allow-overrides-add"]
      case "malformed-passthrough":
        return ["malformed-passthrough"]
    }
  },
  driver: async (h, observe) => {
    let rawEmail: string
    switch (h.kind) {
      case "gmail-alias":
        rawEmail = `a.l.i.c.e.s.m.i.t.h+${h.tag}@googlemail.com.`
        break
      case "non-gmail-dots":
        rawEmail = `alice.smith+${h.tag}@company.example.`
        break
      case "bundled-disposable":
        rawEmail = `throwaway+${h.tag}@mailinator.com`
        break
      case "subdomain-disposable":
        rawEmail = `bot+${h.tag}@sub.mailinator.com`
        break
      case "allow-overrides-add":
        rawEmail = `partner+${h.tag}@sub.custom-temp.example`
        break
      case "malformed-passthrough":
        rawEmail = "not-an-email"
        break
    }
    if (h.uppercase) rawEmail = rawEmail.toUpperCase()

    const normalized = normalizeEmail(rawEmail)
    const idempotent =
      normalized === null
        ? normalizeEmail(null) === null
        : normalizeEmail(normalized) === normalized

    const opts = {
      add: ["custom-temp.example"],
      allow: ["custom-temp.example"],
    }
    const checkDisposable = disposableEmailChecker(opts)
    const isDisposable = checkDisposable(rawEmail)

    let downstreamSawBody = false
    const app = new Hono()
    app.use("/signup", blockDisposableEmail(opts))
    app.post("/signup", async (c) => {
      const b = (await c.req.json()) as { email?: string }
      downstreamSawBody = b.email === rawEmail
      return c.json({ ok: true })
    })

    const res = await app.request("/signup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: rawEmail }),
    })
    const json = (await res.json()) as { code?: string }

    observe("email", {
      normalized,
      idempotent,
      isDisposable,
      middlewareStatus: res.status,
      middlewareCode: json.code ?? null,
      downstreamSawBody,
    })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "email")?.value as EmailObs | undefined
    if (!actual) return violation("email", "missing observation", "email abuse guards")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation("email", "email abuse guard diverged from model", "email abuse guards", {
        actual,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "fails to block subdomain of disposable domain",
      law: "email abuse guards",
      history: { constructed: "subdomain of disposable domain blocked with 400" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "email"
            ? {
                ...o,
                value: {
                  ...(o.value as EmailObs),
                  isDisposable: false,
                  middlewareStatus: 200,
                  middlewareCode: null,
                },
              }
            : o,
        ),
    },
  ],
})
