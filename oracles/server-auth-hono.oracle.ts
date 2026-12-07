/**
 * This oracle owns `@dobbykit/server`'s Hono auth middleware (`requireSession`,
 * `requireStoredSession`, `requireAuth`, `requireSharedToken`, `sessionRoutes`) and Zod HTTP
 * request validation (`parseBody`, `parseQuery`, `parseParams`, `zValidator`, `VALIDATES`).
 * Owns: packages/server/src/auth/hono.ts#requireSession,
 *   packages/server/src/auth/hono.ts#requireStoredSession,
 *   packages/server/src/auth/hono.ts#requireAuth,
 *   packages/server/src/auth/hono.ts#requireSharedToken,
 *   packages/server/src/auth/hono.ts#sessionRoutes,
 *   packages/server/src/http/validate.ts#parseBody,
 *   packages/server/src/http/validate.ts#parseQuery,
 *   packages/server/src/http/validate.ts#parseParams,
 *   packages/server/src/http/validate.ts#zValidator
 *
 * Laws:
 * 1. `stateless and stored session middleware enforcement`: missing, tampered, expired, wrong-secret,
 *    or revoked credentials always return 401 with `error === "Unauthorized"`; stateless and stored
 *    modes refuse each other's tokens; bearer tokens only work when `bearer: true`; rotated secrets
 *    re-sign cookies only for cookie-authenticated requests, never bearer requests.
 * 2. `dual auth, shared token, and session routes isolation`: `requireAuth` checks prefixed API
 *    tokens before cookies and does not fall through on an invalid API token; `requireSharedToken`
 *    enforces exact bearer match; `sessionRoutes` isolates users (cross-user DELETE returns 404),
 *    clears cookie on self-revoke, and keeps current session on `revoke-others`.
 * 3. `csrf origin rules with auth middleware`: safe methods pass without Origin; state-changing
 *    form requests with untrusted Origin are rejected with 403 `FORBIDDEN` before reaching the
 *    handler; trusted/same-origin requests and Bearer-authenticated requests pass.
 * 4. `validate parseBody, parseQuery, and parseParams`: valid inputs return parsed/coerced values;
 *    invalid inputs return structured 400 `VALIDATION_FAILED` envelopes with dotted `fieldErrors`
 *    paths and no internal leaks; malformed JSON returns 400 `INVALID_JSON`.
 * 5. `zValidator middleware and VALIDATES metadata`: attaches `VALIDATES` metadata, forwards valid
 *    parsed inputs to `c.req.valid(target)`, and rejects invalid or malformed inputs with 400
 *    without invoking the route handler.
 * 6. `requireStoredSession client IP trust forwarding`: forwards `clientIp(c, opts.trust ?? "none")`
 *    to session validation/touch so `"none"`/default ignores proxy headers (`null`) while trusted
 *    `forwardedHops` and `cloudflare` modes record the extracted client IP.
 *
 * Authority: `packages/server/src/auth/hono.ts` and `packages/server/src/http/validate.ts`.
 */

import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { Hono } from "../packages/server/node_modules/hono/dist/index.js"
import { z } from "../packages/server/node_modules/zod/index.js"
import { memoryKv } from "../packages/server/src/adapters/index.ts"
import { createApiToken } from "../packages/server/src/auth/bearer.ts"
import {
  requireAuth,
  requireSession,
  requireSharedToken,
  requireStoredSession,
  sessionRoutes,
} from "../packages/server/src/auth/hono.ts"
import { issueSession, type SessionPayload } from "../packages/server/src/auth/session.ts"
import {
  kvSessionStore,
  type SessionStore,
  startSession,
  type ValidSession,
} from "../packages/server/src/auth/sessions.ts"
import { errorHandler } from "../packages/server/src/http/errors.ts"
import {
  parseBody,
  parseParams,
  parseQuery,
  VALIDATES,
  zValidator,
} from "../packages/server/src/http/validate.ts"
import { csrfMiddleware } from "../packages/server/src/middleware/csrf.ts"
import type { ClientIpTrust } from "../packages/server/src/middleware/rate-limit.ts"

const SECRET_CURR = "c".repeat(32)
const SECRET_PREV = "p".repeat(32)
const SECRET_WRONG = "w".repeat(32)

// ── Law 1: Stateless and stored session middleware enforcement ───────────────

type SessionAuthCase =
  | "valid-stateless"
  | "valid-stored-cookie"
  | "valid-stored-bearer"
  | "bearer-disabled-rejected"
  | "missing"
  | "tampered"
  | "expired"
  | "revoked"
  | "stored-to-stateless-rejected"
  | "stateless-to-stored-rejected"
  | "rotated-cookie-resigned"
  | "rotated-bearer-no-cookie"

type SessionMwHistory = {
  kind: SessionAuthCase
  sub: string
}

type SessionMwExpected = {
  status: number
  sub: string | null
  expectResignedCookie: boolean
  errorMessage: string | null
}

function modelSessionMw(h: SessionMwHistory): SessionMwExpected {
  switch (h.kind) {
    case "valid-stateless":
    case "valid-stored-cookie":
    case "valid-stored-bearer":
      return { status: 200, sub: h.sub, expectResignedCookie: false, errorMessage: null }
    case "rotated-cookie-resigned":
      return { status: 200, sub: h.sub, expectResignedCookie: true, errorMessage: null }
    case "rotated-bearer-no-cookie":
      return { status: 200, sub: h.sub, expectResignedCookie: false, errorMessage: null }
    default:
      return {
        status: 401,
        sub: null,
        expectResignedCookie: false,
        errorMessage: "Unauthorized",
      }
  }
}

oracleProperty<SessionMwHistory, SessionMwHistory, SessionMwExpected>({
  id: "server-auth-hono/stateless and stored session middleware enforcement",
  owns: [
    "packages/server/src/auth/hono.ts#requireSession",
    "packages/server/src/auth/hono.ts#requireStoredSession",
  ],
  law: {
    statement:
      "requireSession and requireStoredSession reject missing, tampered, expired, revoked, or wrong-mode credentials with 401, attach the verified caller on 200, and re-sign rotated cookies only on cookie auth (never bearer).",
    authority: "packages/server/src/auth/hono.ts#requireSession, #requireStoredSession",
    limits: "Uses in-memory kvSessionStore and 32-char HMAC secrets.",
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom<SessionAuthCase>(
        "valid-stateless",
        "valid-stored-cookie",
        "valid-stored-bearer",
        "bearer-disabled-rejected",
        "missing",
        "tampered",
        "expired",
        "revoked",
        "stored-to-stateless-rejected",
        "stateless-to-stored-rejected",
        "rotated-cookie-resigned",
        "rotated-bearer-no-cookie",
      ),
      sub: fc.constantFrom("u_alice", "u_bob", "u_carol", "u_dave"),
    }),
    states: [
      "valid-stateless",
      "valid-stored-cookie",
      "valid-stored-bearer",
      "bearer-disabled-rejected",
      "missing-or-invalid",
      "expired",
      "revoked",
      "cross-mode-rejected",
      "rotated-cookie-resigned",
      "rotated-bearer-no-cookie",
    ],
    measured: [],
    runs: 120,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "valid stateless cookie passes",
        enters: ["valid-stateless"],
        build: () => ({ kind: "valid-stateless", sub: "u_alice" }),
      },
      {
        name: "valid stored cookie passes",
        enters: ["valid-stored-cookie"],
        build: () => ({ kind: "valid-stored-cookie", sub: "u_alice" }),
      },
      {
        name: "valid stored bearer passes when enabled",
        enters: ["valid-stored-bearer"],
        build: () => ({ kind: "valid-stored-bearer", sub: "u_alice" }),
      },
      {
        name: "bearer rejected when bearer option is false",
        enters: ["bearer-disabled-rejected"],
        build: () => ({ kind: "bearer-disabled-rejected", sub: "u_alice" }),
      },
      {
        name: "missing cookie returns 401",
        enters: ["missing-or-invalid"],
        build: () => ({ kind: "missing", sub: "u_alice" }),
      },
      {
        name: "expired session returns 401",
        enters: ["expired"],
        build: () => ({ kind: "expired", sub: "u_alice" }),
      },
      {
        name: "revoked stored session returns 401",
        enters: ["revoked"],
        build: () => ({ kind: "revoked", sub: "u_alice" }),
      },
      {
        name: "stored cookie rejected by requireSession",
        enters: ["cross-mode-rejected"],
        build: () => ({ kind: "stored-to-stateless-rejected", sub: "u_alice" }),
      },
      {
        name: "rotated stored cookie is re-signed",
        enters: ["rotated-cookie-resigned"],
        build: () => ({ kind: "rotated-cookie-resigned", sub: "u_alice" }),
      },
      {
        name: "rotated stored bearer does not set cookie",
        enters: ["rotated-bearer-no-cookie"],
        build: () => ({ kind: "rotated-bearer-no-cookie", sub: "u_alice" }),
      },
    ],
  },
  resolve: (h) => h,
  model: modelSessionMw,
  reached: (h) => {
    if (h.kind === "missing" || h.kind === "tampered") return ["missing-or-invalid"]
    if (h.kind === "stored-to-stateless-rejected" || h.kind === "stateless-to-stored-rejected") {
      return ["cross-mode-rejected"]
    }
    return [h.kind]
  },
  driver: async (h, observe) => {
    const store = kvSessionStore(memoryKv())
    const statelessOpts = {
      cookieName: "sid",
      secret: SECRET_CURR,
      previousSecrets: [SECRET_PREV],
    }
    const storedOpts = { ...statelessOpts, store }

    const app = new Hono()
    app.onError(errorHandler({ isProduction: () => true }))
    app.get("/stateless", requireSession(statelessOpts), (c) => {
      const s = c.get("session" as never) as SessionPayload
      return c.json({ sub: s.sub })
    })
    app.get("/stored", requireStoredSession(storedOpts), (c) => {
      const s = c.get("session" as never) as ValidSession
      return c.json({ sub: s.record.sub })
    })
    app.get("/stored-bearer", requireStoredSession({ ...storedOpts, bearer: true }), (c) => {
      const s = c.get("session" as never) as ValidSession
      return c.json({ sub: s.record.sub })
    })

    let path = "/stateless"
    const headers: Record<string, string> = {}

    if (h.kind === "valid-stateless") {
      const tok = await issueSession(statelessOpts, h.sub)
      headers.cookie = `sid=${tok}`
    } else if (h.kind === "valid-stored-cookie") {
      path = "/stored"
      const { token } = await startSession(storedOpts, { sub: h.sub })
      headers.cookie = `sid=${token}`
    } else if (h.kind === "valid-stored-bearer") {
      path = "/stored-bearer"
      const { token } = await startSession(storedOpts, { sub: h.sub })
      headers.authorization = `Bearer ${token}`
    } else if (h.kind === "bearer-disabled-rejected") {
      path = "/stored"
      const { token } = await startSession(storedOpts, { sub: h.sub })
      headers.authorization = `Bearer ${token}`
    } else if (h.kind === "missing") {
      path = "/stateless"
    } else if (h.kind === "tampered") {
      const tok = await issueSession({ cookieName: "sid", secret: SECRET_WRONG }, h.sub)
      headers.cookie = `sid=${tok}`
    } else if (h.kind === "expired") {
      const tok = await issueSession(statelessOpts, h.sub, { ttlSeconds: -10 })
      headers.cookie = `sid=${tok}`
    } else if (h.kind === "revoked") {
      path = "/stored"
      const { token, record } = await startSession(storedOpts, { sub: h.sub })
      await store.revoke(record.id)
      headers.cookie = `sid=${token}`
    } else if (h.kind === "stored-to-stateless-rejected") {
      path = "/stateless"
      const { token } = await startSession(storedOpts, { sub: h.sub })
      headers.cookie = `sid=${token}`
    } else if (h.kind === "stateless-to-stored-rejected") {
      path = "/stored"
      const tok = await issueSession(statelessOpts, h.sub)
      headers.cookie = `sid=${tok}`
    } else if (h.kind === "rotated-cookie-resigned") {
      path = "/stored"
      const { token } = await startSession(
        { cookieName: "sid", secret: SECRET_PREV, store },
        { sub: h.sub },
      )
      headers.cookie = `sid=${token}`
    } else if (h.kind === "rotated-bearer-no-cookie") {
      path = "/stored-bearer"
      const { token } = await startSession(
        { cookieName: "sid", secret: SECRET_PREV, store },
        { sub: h.sub },
      )
      headers.authorization = `Bearer ${token}`
    }

    const res = await app.request(path, { headers })
    const json = (await res.json()) as { sub?: string; error?: unknown }
    const setCookie = res.headers.get("set-cookie")
    observe("auth", {
      status: res.status,
      sub: res.status === 200 ? (json.sub ?? null) : null,
      expectResignedCookie: Boolean(setCookie?.startsWith("sid=")),
      errorMessage:
        res.status === 401 ? (typeof json.error === "string" ? json.error : null) : null,
    } satisfies SessionMwExpected)
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "auth")?.value as SessionMwExpected | undefined
    if (!actual) return violation("auth", "missing observation", "session middleware")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation(
        "auth",
        "session middleware response diverged from model",
        "session middleware",
        { actual, expected },
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "accepting revoked session detected",
      law: "session middleware",
      history: { constructed: "revoked stored session returns 401" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "auth"
            ? {
                ...o,
                value: {
                  status: 200,
                  sub: "u_alice",
                  expectResignedCookie: false,
                  errorMessage: null,
                },
              }
            : o,
        ),
    },
    {
      name: "accepting stored cookie in requireSession detected",
      law: "session middleware",
      history: { constructed: "stored cookie rejected by requireSession" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "auth"
            ? {
                ...o,
                value: {
                  status: 200,
                  sub: "u_alice",
                  expectResignedCookie: false,
                  errorMessage: null,
                },
              }
            : o,
        ),
    },
    {
      name: "missing 401 Unauthorized message detected",
      law: "session middleware",
      history: { constructed: "missing cookie returns 401" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "auth"
            ? {
                ...o,
                value: {
                  status: 401,
                  sub: null,
                  expectResignedCookie: false,
                  errorMessage: "",
                },
              }
            : o,
        ),
    },
  ],
})

// ── Law 2: Dual auth, shared token, and session routes isolation ─────────────

type DualCase =
  | "api-token-ok"
  | "bad-api-token-blocks-cookie"
  | "session-cookie-ok"
  | "shared-token-ok"
  | "shared-token-rejected"
  | "cross-user-delete-404"
  | "self-delete-clears-cookie"
  | "revoke-others-keeps-current"

type DualHistory = {
  kind: DualCase
}

type DualExpected = {
  status: number
  userId: string | null
  sideEffectOk: boolean
}

function modelDual(h: DualHistory): DualExpected {
  switch (h.kind) {
    case "api-token-ok":
      return { status: 200, userId: "u_token", sideEffectOk: true }
    case "bad-api-token-blocks-cookie":
      return { status: 401, userId: null, sideEffectOk: true }
    case "session-cookie-ok":
      return { status: 200, userId: "u_cookie", sideEffectOk: true }
    case "shared-token-ok":
      return { status: 200, userId: "shared", sideEffectOk: true }
    case "shared-token-rejected":
      return { status: 401, userId: null, sideEffectOk: true }
    case "cross-user-delete-404":
      return { status: 404, userId: null, sideEffectOk: true }
    case "self-delete-clears-cookie":
      return { status: 200, userId: null, sideEffectOk: true }
    case "revoke-others-keeps-current":
      return { status: 200, userId: null, sideEffectOk: true }
  }
}

oracleProperty<DualHistory, DualHistory, DualExpected>({
  id: "server-auth-hono/dual auth, shared token, and session routes isolation",
  owns: [
    "packages/server/src/auth/hono.ts#requireAuth",
    "packages/server/src/auth/hono.ts#requireSharedToken",
    "packages/server/src/auth/hono.ts#sessionRoutes",
  ],
  law: {
    statement:
      "requireAuth prioritizes API tokens without falling back on bad tokens, requireSharedToken enforces exact bearer match, and sessionRoutes isolates users (404 on cross-user delete), clears cookie on self-delete, and keeps current session on revoke-others.",
    authority: "packages/server/src/auth/hono.ts#requireAuth, #requireSharedToken, #sessionRoutes",
    limits: "Uses in-memory kvSessionStore.",
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom<DualCase>(
        "api-token-ok",
        "bad-api-token-blocks-cookie",
        "session-cookie-ok",
        "shared-token-ok",
        "shared-token-rejected",
        "cross-user-delete-404",
        "self-delete-clears-cookie",
        "revoke-others-keeps-current",
      ),
    }),
    states: [
      "api-token-ok",
      "bad-api-token-blocks-cookie",
      "session-cookie-ok",
      "shared-token-ok",
      "shared-token-rejected",
      "cross-user-delete-404",
      "self-delete-clears-cookie",
      "revoke-others-keeps-current",
    ],
    measured: [],
    runs: 80,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "valid API token authenticates",
        enters: ["api-token-ok"],
        build: () => ({ kind: "api-token-ok" }),
      },
      {
        name: "bad API token does not fall back to cookie",
        enters: ["bad-api-token-blocks-cookie"],
        build: () => ({ kind: "bad-api-token-blocks-cookie" }),
      },
      {
        name: "session cookie authenticates when no bearer",
        enters: ["session-cookie-ok"],
        build: () => ({ kind: "session-cookie-ok" }),
      },
      {
        name: "matching shared token passes",
        enters: ["shared-token-ok"],
        build: () => ({ kind: "shared-token-ok" }),
      },
      {
        name: "wrong shared token returns 401",
        enters: ["shared-token-rejected"],
        build: () => ({ kind: "shared-token-rejected" }),
      },
      {
        name: "deleting another user session returns 404",
        enters: ["cross-user-delete-404"],
        build: () => ({ kind: "cross-user-delete-404" }),
      },
      {
        name: "deleting current session clears cookie",
        enters: ["self-delete-clears-cookie"],
        build: () => ({ kind: "self-delete-clears-cookie" }),
      },
      {
        name: "revoke-others keeps current session",
        enters: ["revoke-others-keeps-current"],
        build: () => ({ kind: "revoke-others-keeps-current" }),
      },
    ],
  },
  resolve: (h) => h,
  model: modelDual,
  reached: (h) => [h.kind],
  driver: async (h, observe) => {
    const store = kvSessionStore(memoryKv())
    const sessionOpts = { cookieName: "sid", secret: SECRET_CURR }
    const storedOpts = { ...sessionOpts, store }
    const minted = await createApiToken("app")
    let tokenUsedHash: string | null = null

    const app = new Hono()
    app.onError(errorHandler({ isProduction: () => true }))
    app.get(
      "/dual",
      requireAuth<{ id: string }>({
        session: sessionOpts,
        tokenPrefix: "app",
        findUserByTokenHash: async (hash) => (hash === minted.hash ? { id: "u_token" } : null),
        findUserBySub: async (sub) => (sub === "u_cookie" ? { id: "u_cookie" } : null),
        onTokenUsed: (hash) => {
          tokenUsedHash = hash
        },
      }),
      (c) => c.json({ id: (c.get("user" as never) as { id: string }).id }),
    )
    app.get(
      "/shared",
      requireSharedToken(() => "cron_secret_123"),
      (c) => c.json({ id: "shared" }),
    )
    app.route("/sessions", sessionRoutes(storedOpts))

    if (h.kind === "api-token-ok") {
      const res = await app.request("/dual", {
        headers: { authorization: `Bearer ${minted.token}` },
      })
      const body = (await res.json()) as { id?: string }
      observe("dual", {
        status: res.status,
        userId: body.id ?? null,
        sideEffectOk: tokenUsedHash === minted.hash,
      })
      return
    }

    if (h.kind === "bad-api-token-blocks-cookie") {
      const cookieTok = await issueSession(sessionOpts, "u_cookie")
      const badTok = `app_${"0".repeat(64)}`
      const res = await app.request("/dual", {
        headers: {
          authorization: `Bearer ${badTok}`,
          cookie: `sid=${cookieTok}`,
        },
      })
      observe("dual", {
        status: res.status,
        userId: null,
        sideEffectOk: tokenUsedHash === null,
      })
      return
    }

    if (h.kind === "session-cookie-ok") {
      const cookieTok = await issueSession(sessionOpts, "u_cookie")
      const res = await app.request("/dual", {
        headers: { cookie: `sid=${cookieTok}` },
      })
      const body = (await res.json()) as { id?: string }
      observe("dual", {
        status: res.status,
        userId: body.id ?? null,
        sideEffectOk: tokenUsedHash === null,
      })
      return
    }

    if (h.kind === "shared-token-ok" || h.kind === "shared-token-rejected") {
      const tok = h.kind === "shared-token-ok" ? "cron_secret_123" : "wrong_secret"
      const res = await app.request("/shared", {
        headers: { authorization: `Bearer ${tok}` },
      })
      const body = (await res.json()) as { id?: string }
      observe("dual", {
        status: res.status,
        userId: res.status === 200 ? (body.id ?? null) : null,
        sideEffectOk: true,
      })
      return
    }

    const alice = await startSession(storedOpts, { sub: "alice" })
    const aliceOther = await startSession(storedOpts, { sub: "alice" })
    const bob = await startSession(storedOpts, { sub: "bob" })

    if (h.kind === "cross-user-delete-404") {
      const res = await app.request(`/sessions/${bob.record.id}`, {
        method: "DELETE",
        headers: { cookie: `sid=${alice.token}` },
      })
      const bobStillAlive = (await store.get(bob.record.id)) !== null
      observe("dual", { status: res.status, userId: null, sideEffectOk: bobStillAlive })
      return
    }

    if (h.kind === "self-delete-clears-cookie") {
      const res = await app.request(`/sessions/${alice.record.id}`, {
        method: "DELETE",
        headers: { cookie: `sid=${alice.token}` },
      })
      const cleared = (res.headers.get("set-cookie") ?? "").includes("Max-Age=0")
      const gone = (await store.get(alice.record.id)) === null
      observe("dual", { status: res.status, userId: null, sideEffectOk: cleared && gone })
      return
    }

    const res = await app.request("/sessions/revoke-others", {
      method: "POST",
      headers: { cookie: `sid=${alice.token}` },
    })
    const body = (await res.json()) as { revoked?: number }
    const listRes = await app.request("/sessions", {
      headers: { cookie: `sid=${alice.token}` },
    })
    const listBody = (await listRes.json()) as {
      sessions: Array<{ id: string; current: boolean; sub?: string }>
    }
    const ok =
      body.revoked === 1 &&
      (await store.get(alice.record.id)) !== null &&
      (await store.get(aliceOther.record.id)) === null &&
      (await store.get(bob.record.id)) !== null &&
      listBody.sessions.length === 1 &&
      listBody.sessions[0]?.current === true &&
      listBody.sessions[0]?.sub === undefined
    observe("dual", { status: res.status, userId: null, sideEffectOk: ok })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "dual")?.value as DualExpected | undefined
    if (!actual) return violation("dual", "missing observation", "dual auth & session routes")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation(
        "dual",
        "dual auth or sessionRoutes diverged from model",
        "dual auth & session routes",
        { actual, expected },
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "falling back to cookie on invalid API token detected",
      law: "dual auth & session routes",
      history: { constructed: "bad API token does not fall back to cookie" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "dual"
            ? { ...o, value: { status: 200, userId: "u_cookie", sideEffectOk: true } }
            : o,
        ),
    },
    {
      name: "cross-user session deletion detected",
      law: "dual auth & session routes",
      history: { constructed: "deleting another user session returns 404" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "dual"
            ? { ...o, value: { status: 200, userId: null, sideEffectOk: false } }
            : o,
        ),
    },
  ],
})

// ── Law 3: CSRF Origin rules with auth middleware ────────────────────────────

type CsrfHistory = {
  method: "GET" | "HEAD" | "POST" | "DELETE"
  originMode: "none" | "same-origin" | "trusted" | "evil"
  authMode: "cookie" | "bearer"
}

type CsrfExpected = {
  status: number
  handlerRan: boolean
}

function modelCsrf(h: CsrfHistory): CsrfExpected {
  const isSafe = h.method === "GET" || h.method === "HEAD"
  if (isSafe) return { status: 200, handlerRan: true }
  if (h.authMode === "bearer") return { status: 200, handlerRan: true }
  if (h.originMode === "same-origin" || h.originMode === "trusted") {
    return { status: 200, handlerRan: true }
  }
  return { status: 403, handlerRan: false }
}

oracleProperty<CsrfHistory, CsrfHistory, CsrfExpected>({
  id: "server-auth-hono/csrf origin rules with auth middleware",
  owns: [
    "packages/server/src/auth/hono.ts#requireStoredSession",
    "packages/server/src/auth/hono.ts#sessionRoutes",
  ],
  law: {
    statement:
      "When csrfMiddleware guards cookie-authenticated routes, safe methods always pass, state-changing form requests with missing/untrusted Origin are blocked with 403 before reaching the handler, trusted/same-origin requests pass, and Bearer-authenticated requests bypass CSRF.",
    authority: "packages/server/src/auth/hono.ts and packages/server/src/middleware/csrf.ts",
    limits: "Tests form content-type (application/x-www-form-urlencoded) on unsafe methods.",
  },
  histories: {
    arbitrary: fc.record({
      method: fc.constantFrom("GET" as const, "HEAD" as const, "POST" as const, "DELETE" as const),
      originMode: fc.constantFrom(
        "none" as const,
        "same-origin" as const,
        "trusted" as const,
        "evil" as const,
      ),
      authMode: fc.constantFrom("cookie" as const, "bearer" as const),
    }),
    states: [
      "safe-method-allowed",
      "unsafe-untrusted-origin-403",
      "unsafe-trusted-origin-200",
      "unsafe-same-origin-200",
      "unsafe-bearer-bypasses-csrf",
    ],
    measured: [],
    runs: 80,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "safe GET passes even with untrusted origin",
        enters: ["safe-method-allowed"],
        build: () => ({ method: "GET", originMode: "evil", authMode: "cookie" }),
      },
      {
        name: "unsafe POST with untrusted origin blocked with 403",
        enters: ["unsafe-untrusted-origin-403"],
        build: () => ({ method: "POST", originMode: "evil", authMode: "cookie" }),
      },
      {
        name: "unsafe POST with trusted origin passes",
        enters: ["unsafe-trusted-origin-200"],
        build: () => ({ method: "POST", originMode: "trusted", authMode: "cookie" }),
      },
      {
        name: "unsafe DELETE with same-origin passes",
        enters: ["unsafe-same-origin-200"],
        build: () => ({ method: "DELETE", originMode: "same-origin", authMode: "cookie" }),
      },
      {
        name: "unsafe POST with Bearer bypasses CSRF",
        enters: ["unsafe-bearer-bypasses-csrf"],
        build: () => ({ method: "POST", originMode: "evil", authMode: "bearer" }),
      },
    ],
  },
  resolve: (h) => h,
  model: modelCsrf,
  reached: (h) => {
    const isSafe = h.method === "GET" || h.method === "HEAD"
    if (isSafe) return ["safe-method-allowed"]
    if (h.authMode === "bearer") return ["unsafe-bearer-bypasses-csrf"]
    if (h.originMode === "trusted") return ["unsafe-trusted-origin-200"]
    if (h.originMode === "same-origin") return ["unsafe-same-origin-200"]
    return ["unsafe-untrusted-origin-403"]
  },
  driver: async (h, observe) => {
    const store = kvSessionStore(memoryKv())
    const opts = { cookieName: "sid", secret: SECRET_CURR, store, bearer: true }
    const { token } = await startSession(opts, { sub: "u_csrf" })
    let handlerRan = false

    const app = new Hono()
    app.onError(errorHandler({ isProduction: () => true }))
    app.use("*", csrfMiddleware({ extraOrigins: ["https://app.example.com"] }))
    app.use("*", requireStoredSession(opts))
    app.all("/action", (c) => {
      handlerRan = true
      return c.json({ ok: true })
    })

    const headers: Record<string, string> = {}
    if (h.authMode === "cookie") headers.cookie = `sid=${token}`
    else headers.authorization = `Bearer ${token}`

    if (h.originMode === "same-origin") headers.origin = "http://localhost"
    else if (h.originMode === "trusted") headers.origin = "https://app.example.com"
    else if (h.originMode === "evil") headers.origin = "https://evil.example.net"

    const isSafe = h.method === "GET" || h.method === "HEAD"
    if (!isSafe) headers["content-type"] = "application/x-www-form-urlencoded"

    const res = await app.request("http://localhost/action", {
      method: h.method,
      headers,
      ...(isSafe ? {} : { body: "a=1" }),
    })

    observe("csrf", { status: res.status, handlerRan })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "csrf")?.value as CsrfExpected | undefined
    if (!actual) return violation("csrf", "missing observation", "csrf origin rules")
    if (actual.status !== expected.status || actual.handlerRan !== expected.handlerRan) {
      return violation("csrf", "CSRF enforcement diverged from model", "csrf origin rules", {
        actual,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "allowing cross-site POST with cookie detected",
      law: "csrf origin rules",
      history: { constructed: "unsafe POST with untrusted origin blocked with 403" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "csrf" ? { ...o, value: { status: 200, handlerRan: true } } : o,
        ),
    },
  ],
})

// ── Law 4: parseBody, parseQuery, and parseParams invariants ─────────────────

type ValidateCase =
  | "body-valid"
  | "body-invalid-nested"
  | "body-malformed-json"
  | "query-single"
  | "query-repeated"
  | "query-invalid"
  | "params-valid"
  | "params-invalid"

type ValidateHistory = {
  kind: ValidateCase
  count: number
}

type ValidateExpected = {
  status: number
  code: string | null
  hasFieldErrorPath: string | null
  noStackLeak: boolean
}

function modelValidate(h: ValidateHistory): ValidateExpected {
  switch (h.kind) {
    case "body-valid":
    case "query-single":
    case "query-repeated":
    case "params-valid":
      return { status: 200, code: null, hasFieldErrorPath: null, noStackLeak: true }
    case "body-malformed-json":
      return { status: 400, code: "INVALID_JSON", hasFieldErrorPath: null, noStackLeak: true }
    case "body-invalid-nested":
      return {
        status: 400,
        code: "VALIDATION_FAILED",
        hasFieldErrorPath: "address.city",
        noStackLeak: true,
      }
    case "query-invalid":
      return {
        status: 400,
        code: "VALIDATION_FAILED",
        hasFieldErrorPath: "limit",
        noStackLeak: true,
      }
    case "params-invalid":
      return {
        status: 400,
        code: "VALIDATION_FAILED",
        hasFieldErrorPath: "id",
        noStackLeak: true,
      }
  }
}

const BodySchema = z.object({
  count: z.number().int().positive(),
  address: z.object({ city: z.string().min(2) }),
})

const QuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100),
  tag: z.union([z.string(), z.array(z.string())]).optional(),
})

const ParamsSchema = z.object({
  id: z.string().regex(/^[0-9]+$/),
})

oracleProperty<ValidateHistory, ValidateHistory, ValidateExpected>({
  id: "server-auth-hono/validate parseBody, parseQuery, and parseParams",
  owns: [
    "packages/server/src/http/validate.ts#parseBody",
    "packages/server/src/http/validate.ts#parseQuery",
    "packages/server/src/http/validate.ts#parseParams",
  ],
  law: {
    statement:
      "parseBody, parseQuery, and parseParams return parsed data for valid inputs, return structured 400 VALIDATION_FAILED envelopes with dotted fieldErrors paths on schema failures, return 400 INVALID_JSON on malformed JSON, and never leak internal stack traces.",
    authority: "packages/server/src/http/validate.ts#parseBody, #parseQuery, #parseParams",
    limits: "Mounted with errorHandler({ isProduction: () => true }).",
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom<ValidateCase>(
        "body-valid",
        "body-invalid-nested",
        "body-malformed-json",
        "query-single",
        "query-repeated",
        "query-invalid",
        "params-valid",
        "params-invalid",
      ),
      count: fc.integer({ min: 1, max: 50 }),
    }),
    states: [
      "body-valid",
      "body-invalid-nested",
      "body-malformed-json",
      "query-single",
      "query-repeated",
      "query-invalid",
      "params-valid",
      "params-invalid",
    ],
    measured: [],
    runs: 80,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "valid JSON body passes",
        enters: ["body-valid"],
        build: () => ({ kind: "body-valid", count: 5 }),
      },
      {
        name: "invalid nested body reports dotted field path",
        enters: ["body-invalid-nested"],
        build: () => ({ kind: "body-invalid-nested", count: 5 }),
      },
      {
        name: "malformed JSON returns 400 INVALID_JSON",
        enters: ["body-malformed-json"],
        build: () => ({ kind: "body-malformed-json", count: 5 }),
      },
      {
        name: "single query param arrives as string",
        enters: ["query-single"],
        build: () => ({ kind: "query-single", count: 10 }),
      },
      {
        name: "repeated query param arrives as array",
        enters: ["query-repeated"],
        build: () => ({ kind: "query-repeated", count: 10 }),
      },
      {
        name: "invalid query returns 400 VALIDATION_FAILED",
        enters: ["query-invalid"],
        build: () => ({ kind: "query-invalid", count: 10 }),
      },
      {
        name: "valid route param passes",
        enters: ["params-valid"],
        build: () => ({ kind: "params-valid", count: 7 }),
      },
      {
        name: "invalid route param returns 400 VALIDATION_FAILED",
        enters: ["params-invalid"],
        build: () => ({ kind: "params-invalid", count: 7 }),
      },
    ],
  },
  resolve: (h) => h,
  model: modelValidate,
  reached: (h) => [h.kind],
  driver: async (h, observe) => {
    const app = new Hono()
    app.onError(errorHandler({ isProduction: () => true }))
    app.post("/body", async (c) => {
      const data = await parseBody(c, BodySchema)
      return c.json({ ok: true, data })
    })
    app.get("/query", (c) => {
      const data = parseQuery(c, QuerySchema)
      return c.json({ ok: true, data, tagIsArray: Array.isArray(data.tag) })
    })
    app.get("/items/:id", (c) => {
      const data = parseParams(c, ParamsSchema)
      return c.json({ ok: true, data })
    })

    let res: Response
    if (h.kind === "body-valid") {
      res = await app.request("/body", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ count: h.count, address: { city: "Pune" } }),
      })
    } else if (h.kind === "body-invalid-nested") {
      res = await app.request("/body", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ count: h.count, address: { city: "X" } }),
      })
    } else if (h.kind === "body-malformed-json") {
      res = await app.request("/body", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{not valid json",
      })
    } else if (h.kind === "query-single") {
      res = await app.request(`/query?limit=${h.count}&tag=alpha`)
    } else if (h.kind === "query-repeated") {
      res = await app.request(`/query?limit=${h.count}&tag=alpha&tag=beta`)
    } else if (h.kind === "query-invalid") {
      res = await app.request("/query?limit=999")
    } else if (h.kind === "params-valid") {
      res = await app.request(`/items/${h.count}`)
    } else {
      res = await app.request("/items/not-a-number")
    }

    const rawText = await res.text()
    const body = JSON.parse(rawText) as {
      ok?: boolean
      code?: string
      tagIsArray?: boolean
      details?: { formErrors?: string[]; fieldErrors?: Record<string, string[]> }
    }
    const noStackLeak = !rawText.includes("at ") && !rawText.includes("ZodError")

    // Also verify single vs repeated query shape
    if (h.kind === "query-single" && body.tagIsArray !== false) {
      observe("val", { status: 500, code: "WRONG_TAG_SHAPE", hasFieldErrorPath: null, noStackLeak })
      return
    }
    if (h.kind === "query-repeated" && body.tagIsArray !== true) {
      observe("val", { status: 500, code: "WRONG_TAG_SHAPE", hasFieldErrorPath: null, noStackLeak })
      return
    }

    const fieldKeys = Object.keys(body.details?.fieldErrors ?? {})
    observe("val", {
      status: res.status,
      code: res.status === 200 ? null : (body.code ?? null),
      hasFieldErrorPath: fieldKeys[0] ?? null,
      noStackLeak,
    } satisfies ValidateExpected)
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "val")?.value as ValidateExpected | undefined
    if (!actual) return violation("val", "missing observation", "validate helpers")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation("val", "validation response diverged from model", "validate helpers", {
        actual,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "returning 500 on malformed JSON detected",
      law: "validate helpers",
      history: { constructed: "malformed JSON returns 400 INVALID_JSON" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "val"
            ? {
                ...o,
                value: {
                  status: 500,
                  code: "INTERNAL_ERROR",
                  hasFieldErrorPath: null,
                  noStackLeak: true,
                },
              }
            : o,
        ),
    },
    {
      name: "missing dotted nested field path detected",
      law: "validate helpers",
      history: { constructed: "invalid nested body reports dotted field path" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "val"
            ? {
                ...o,
                value: {
                  status: 400,
                  code: "VALIDATION_FAILED",
                  hasFieldErrorPath: "address",
                  noStackLeak: true,
                },
              }
            : o,
        ),
    },
  ],
})

// ── Law 5: zValidator middleware and VALIDATES metadata ──────────────────────

type ZValCase = "json-valid" | "json-invalid" | "json-malformed" | "query-valid" | "query-invalid"

type ZValHistory = {
  kind: ZValCase
  age: number
}

type ZValExpected = {
  status: number
  handlerRan: boolean
  metaOk: boolean
  code: string | null
}

function modelZVal(h: ZValHistory): ZValExpected {
  if (h.kind === "json-valid" || h.kind === "query-valid") {
    return { status: 200, handlerRan: true, metaOk: true, code: null }
  }
  if (h.kind === "json-malformed") {
    return { status: 400, handlerRan: false, metaOk: true, code: "BAD_REQUEST" }
  }
  return { status: 400, handlerRan: false, metaOk: true, code: "VALIDATION_FAILED" }
}

const ZJsonSchema = z.object({
  name: z.string().min(1),
  age: z.number().int().min(1).max(120),
})

const ZQuerySchema = z.object({
  page: z.coerce.number().int().min(1),
})

oracleProperty<ZValHistory, ZValHistory, ZValExpected>({
  id: "server-auth-hono/zValidator middleware and VALIDATES metadata",
  owns: ["packages/server/src/http/validate.ts#zValidator"],
  law: {
    statement:
      "zValidator attaches VALIDATES metadata, forwards parsed data to c.req.valid(target) for valid requests, and rejects invalid or malformed requests with HTTP 400 without executing the route handler.",
    authority: "packages/server/src/http/validate.ts#zValidator, #VALIDATES",
    limits: "Tests json and query validation targets.",
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom<ZValCase>(
        "json-valid",
        "json-invalid",
        "json-malformed",
        "query-valid",
        "query-invalid",
      ),
      age: fc.integer({ min: 1, max: 100 }),
    }),
    states: ["json-valid", "json-invalid", "json-malformed", "query-valid", "query-invalid"],
    measured: [],
    runs: 70,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "valid JSON passes zValidator",
        enters: ["json-valid"],
        build: () => ({ kind: "json-valid", age: 25 }),
      },
      {
        name: "invalid JSON rejected by zValidator",
        enters: ["json-invalid"],
        build: () => ({ kind: "json-invalid", age: 25 }),
      },
      {
        name: "malformed JSON returns 400 without calling handler",
        enters: ["json-malformed"],
        build: () => ({ kind: "json-malformed", age: 25 }),
      },
      {
        name: "valid query passes zValidator",
        enters: ["query-valid"],
        build: () => ({ kind: "query-valid", age: 3 }),
      },
      {
        name: "invalid query rejected by zValidator",
        enters: ["query-invalid"],
        build: () => ({ kind: "query-invalid", age: 3 }),
      },
    ],
  },
  resolve: (h) => h,
  model: modelZVal,
  reached: (h) => [h.kind],
  driver: async (h, observe) => {
    const jsonMw = zValidator("json", ZJsonSchema)
    const queryMw = zValidator("query", ZQuerySchema)
    const jsonMeta = (jsonMw as unknown as Record<symbol, { target: string; schema: unknown }>)[
      VALIDATES
    ]
    const queryMeta = (queryMw as unknown as Record<symbol, { target: string; schema: unknown }>)[
      VALIDATES
    ]
    const metaOk =
      jsonMeta?.target === "json" &&
      jsonMeta?.schema === ZJsonSchema &&
      queryMeta?.target === "query" &&
      queryMeta?.schema === ZQuerySchema

    let handlerRan = false
    const app = new Hono()
    app.onError(errorHandler({ isProduction: () => true }))
    app.post("/users", jsonMw, (c) => {
      handlerRan = true
      const data = c.req.valid("json")
      return c.json({ ok: true, data })
    })
    app.get("/users", queryMw, (c) => {
      handlerRan = true
      const data = c.req.valid("query")
      return c.json({ ok: true, data })
    })

    let res: Response
    if (h.kind === "json-valid") {
      res = await app.request("/users", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Ada", age: h.age }),
      })
    } else if (h.kind === "json-invalid") {
      res = await app.request("/users", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "", age: -5 }),
      })
    } else if (h.kind === "json-malformed") {
      res = await app.request("/users", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{broken",
      })
    } else if (h.kind === "query-valid") {
      res = await app.request(`/users?page=${h.age}`)
    } else {
      res = await app.request("/users?page=0")
    }

    let code: string | null = null
    if (res.status !== 200) {
      const text = await res.text()
      try {
        const parsed = JSON.parse(text) as { code?: string }
        code = parsed.code ?? "MALFORMED_400"
      } catch {
        code = "MALFORMED_400"
      }
    }

    observe("zval", {
      status: res.status,
      handlerRan,
      metaOk,
      code,
    } satisfies ZValExpected)
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "zval")?.value as ZValExpected | undefined
    if (!actual) return violation("zval", "missing observation", "zValidator")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation("zval", "zValidator behavior diverged from model", "zValidator", {
        actual,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "executing handler on invalid JSON detected",
      law: "zValidator",
      history: { constructed: "invalid JSON rejected by zValidator" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "zval"
            ? { ...o, value: { status: 200, handlerRan: true, metaOk: true, code: null } }
            : o,
        ),
    },
    {
      name: "returning 500 on malformed JSON detected",
      law: "zValidator",
      history: { constructed: "malformed JSON returns 400 without calling handler" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "zval"
            ? {
                ...o,
                value: { status: 500, handlerRan: false, metaOk: true, code: "INTERNAL_ERROR" },
              }
            : o,
        ),
    },
  ],
})

// ── Law 6: requireStoredSession client IP trust forwarding ──────────────────

type TrustMode = "default" | "none" | "forwarded" | "cloudflare"

type TrustIpHistory = {
  trustMode: TrustMode
  xffIp: string
  cfIp: string
}

type TrustIpExpected = {
  status: number
  touchCalled: boolean
  touchedIp: string | null
  storedIp: string | null
}

const ipv4Arb = fc
  .tuple(
    fc.integer({ min: 1, max: 223 }),
    fc.integer({ min: 0, max: 255 }),
    fc.integer({ min: 0, max: 255 }),
    fc.integer({ min: 1, max: 254 }),
  )
  .map(
    ([a, b, c, d]) => `${a}.${b}.${c}.${d}`,
    (value): [number, number, number, number] => {
      if (typeof value !== "string") throw new Error("not an IPv4 string")
      const parts = value.split(".").map(Number)
      if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n))) {
        throw new Error("not an IPv4 string")
      }
      return [parts[0] ?? 1, parts[1] ?? 0, parts[2] ?? 0, parts[3] ?? 1]
    },
  )

function modelTrustIp(h: TrustIpHistory): TrustIpExpected {
  if (h.trustMode === "forwarded") {
    return { status: 200, touchCalled: true, touchedIp: h.xffIp, storedIp: h.xffIp }
  }
  if (h.trustMode === "cloudflare") {
    return { status: 200, touchCalled: true, touchedIp: h.cfIp, storedIp: h.cfIp }
  }
  return { status: 200, touchCalled: true, touchedIp: null, storedIp: null }
}

oracleProperty<TrustIpHistory, TrustIpHistory, TrustIpExpected>({
  id: "server-auth-hono/requireStoredSession client IP trust forwarding",
  owns: ["packages/server/src/auth/hono.ts#requireStoredSession"],
  law: {
    statement:
      "requireStoredSession passes clientIp(c, opts.trust ?? 'none') to session validation/touch: omitted or 'none' trust ignores proxy headers (null), while forwardedHops and cloudflare trust modes extract the corresponding header IP.",
    authority: "packages/server/src/auth/hono.ts#requireStoredSession",
    limits: "Uses touchEverySeconds: 0 so every request invokes SessionStore.touch.",
  },
  histories: {
    arbitrary: fc.record({
      trustMode: fc.constantFrom<TrustMode>("default", "none", "forwarded", "cloudflare"),
      xffIp: ipv4Arb,
      cfIp: ipv4Arb,
    }),
    states: [
      "trust-default-ignores-headers",
      "trust-none-ignores-headers",
      "trust-forwarded-extracts-xff",
      "trust-cloudflare-extracts-cf",
    ],
    measured: [],
    runs: 60,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "default trust ignores proxy headers",
        enters: ["trust-default-ignores-headers"],
        build: () => ({ trustMode: "default", xffIp: "203.0.113.10", cfIp: "198.51.100.7" }),
      },
      {
        name: "trust none ignores proxy headers",
        enters: ["trust-none-ignores-headers"],
        build: () => ({ trustMode: "none", xffIp: "203.0.113.10", cfIp: "198.51.100.7" }),
      },
      {
        name: "forwardedHops extracts x-forwarded-for IP",
        enters: ["trust-forwarded-extracts-xff"],
        build: () => ({ trustMode: "forwarded", xffIp: "203.0.113.10", cfIp: "198.51.100.7" }),
      },
      {
        name: "cloudflare trust extracts cf-connecting-ip",
        enters: ["trust-cloudflare-extracts-cf"],
        build: () => ({ trustMode: "cloudflare", xffIp: "203.0.113.10", cfIp: "198.51.100.7" }),
      },
    ],
  },
  resolve: (h) => h,
  model: modelTrustIp,
  reached: (h) => {
    if (h.trustMode === "default") return ["trust-default-ignores-headers"]
    if (h.trustMode === "none") return ["trust-none-ignores-headers"]
    if (h.trustMode === "forwarded") return ["trust-forwarded-extracts-xff"]
    return ["trust-cloudflare-extracts-cf"]
  },
  driver: async (h, observe) => {
    const baseStore = kvSessionStore(memoryKv())
    let touchCalled = false
    let touchedIp: string | null = null
    const store: SessionStore = {
      ...baseStore,
      async touch(record, seen) {
        touchCalled = true
        touchedIp = seen.ip
        await baseStore.touch(record, seen)
      },
    }

    const trustOpt: { trust?: ClientIpTrust } =
      h.trustMode === "default"
        ? {}
        : h.trustMode === "none"
          ? { trust: "none" }
          : h.trustMode === "forwarded"
            ? { trust: { forwardedHops: 1 } }
            : { trust: { cloudflare: { originLocked: true } } }

    const storedOpts = {
      cookieName: "sid",
      secret: SECRET_CURR,
      store,
      touchEverySeconds: 0,
      ...trustOpt,
    }

    const { token, record } = await startSession(storedOpts, { sub: "u_ip" })

    const app = new Hono()
    app.onError(errorHandler({ isProduction: () => true }))
    app.get("/stored", requireStoredSession(storedOpts), (c) => c.json({ ok: true }))

    const res = await app.request("/stored", {
      headers: {
        cookie: `sid=${token}`,
        "x-forwarded-for": h.xffIp,
        "cf-connecting-ip": h.cfIp,
      },
    })
    const updated = await store.get(record.id)

    observe("trust-ip", {
      status: res.status,
      touchCalled,
      touchedIp,
      storedIp: updated?.ip ?? null,
    } satisfies TrustIpExpected)
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "trust-ip")?.value as
      | TrustIpExpected
      | undefined
    if (!actual) return violation("trust-ip", "missing observation", "client IP trust")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation("trust-ip", "client IP forwarding diverged from model", "client IP trust", {
        actual,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "spoofed header accepted under trust none detected",
      law: "client IP trust",
      history: { constructed: "trust none ignores proxy headers" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "trust-ip"
            ? {
                ...o,
                value: {
                  status: 200,
                  touchCalled: true,
                  touchedIp: "203.0.113.10",
                  storedIp: "203.0.113.10",
                },
              }
            : o,
        ),
    },
    {
      name: "dropped client IP under trusted proxy detected",
      law: "client IP trust",
      history: { constructed: "forwardedHops extracts x-forwarded-for IP" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "trust-ip"
            ? {
                ...o,
                value: {
                  status: 200,
                  touchCalled: true,
                  touchedIp: null,
                  storedIp: null,
                },
              }
            : o,
        ),
    },
  ],
})
