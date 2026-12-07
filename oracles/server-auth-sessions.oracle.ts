/**
 * This oracle owns `@dobbykit/server`'s stored session lifecycle (`sessions.ts`) and
 * OAuth client login flows: PKCE authorization code, refresh token rotation/reuse detection,
 * RFC 8252 redirect URI matching, and RFC 8628 device code flow (`client-login.ts`).
 * Owns: packages/server/src/auth/sessions.ts#kvSessionStore,
 *   packages/server/src/auth/sessions.ts#cachedSessionStore,
 *   packages/server/src/auth/sessions.ts#startSession,
 *   packages/server/src/auth/sessions.ts#validateSession,
 *   packages/server/src/auth/sessions.ts#rotateSession,
 *   packages/server/src/auth/client-login.ts#redirectUriAllowed,
 *   packages/server/src/auth/client-login.ts#authorizeClient,
 *   packages/server/src/auth/client-login.ts#exchangeToken,
 *   packages/server/src/auth/client-login.ts#startDeviceLogin,
 *   packages/server/src/auth/client-login.ts#approveDeviceLogin,
 *   packages/server/src/auth/client-login.ts#revokeClientToken
 *
 * Laws:
 * 1. `stored session lifecycle and cache coherence`: `startSession` with `previousToken` revokes
 *    the previous session (anti-fixation); `rotateSession` issues a new sid and revokes the old
 *    one; `revoke`/`revokeAll(except)` immediately invalidate tokens even through
 *    `cachedSessionStore`; and `touch` on a revoked session never resurrects it.
 * 2. `redirectUriAllowed RFC 8252 loopback matching`: portless `http://127.0.0.1` and
 *    `http://[::1]` match any port iff scheme, host, pathname, and search match and no hash
 *    fragment is present; non-loopback or port-pinned registrations require exact equality.
 * 3. `PKCE code single-use and refresh reuse revocation`: an authorization code is burned on the
 *    first exchange attempt (even on wrong verifier/client/redirect); replaying a rotated-out
 *    refresh token revokes the entire session so both the newer refresh token and access token
 *    fail; `revokeClientToken` revokes the session for either refresh or access tokens.
 * 4. `device code flow polling, approval, and single-use`: polling before approval yields
 *    `authorization_pending` then `slow_down` (+5s interval); `approveDeviceLogin` accepts
 *    normalized user codes once; exchanging after approval succeeds exactly once.
 *
 * Authority: `packages/server/src/auth/sessions.ts`, `packages/server/src/auth/client-login.ts`.
 */

import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { memoryKv } from "../packages/server/src/adapters/index.ts"
import {
  approveDeviceLogin,
  authorizeClient,
  type ClientLoginOptions,
  DEVICE_CODE_GRANT,
  exchangeToken,
  pkceChallenge,
  redirectUriAllowed,
  revokeClientToken,
  startDeviceLogin,
} from "../packages/server/src/auth/client-login.ts"
import {
  cachedSessionStore,
  kvSessionStore,
  rotateSession,
  type SessionRecord,
  type StoredSessionOptions,
  startSession,
  validateSession,
} from "../packages/server/src/auth/sessions.ts"
import { memoryStore } from "../packages/server/src/middleware/rate-limit.ts"

const SECRET = "s".repeat(32)
const VERIFIER_A = "a".repeat(43)
const VERIFIER_B = "b".repeat(43)

function makeClientLoginOpts(): ClientLoginOptions {
  const kv = memoryKv()
  const sessions: StoredSessionOptions = {
    cookieName: "sid",
    secret: SECRET,
    store: kvSessionStore(kv),
  }
  return {
    sessions,
    kv,
    rateLimit: memoryStore(),
    verificationUri: "https://app.example/device",
    clients: {
      ext: { redirectUris: ["http://127.0.0.1/cb", "https://ext.example/cb"] },
      other: { redirectUris: ["https://other.example/cb"] },
    },
  }
}

// ── Law 1: Stored session lifecycle and cache coherence ──────────────────────

type SessionOp =
  | { kind: "start"; user: "u1" | "u2" }
  | { kind: "fixate"; user: "u1" | "u2" }
  | { kind: "rotate"; user: "u1" | "u2" }
  | { kind: "revoke-last"; user: "u1" | "u2" }
  | { kind: "revoke-all"; user: "u1" | "u2"; keepLast: boolean }
  | { kind: "touch-revoked" }

type LifecycleHistory = {
  useCache: boolean
  ops: SessionOp[]
}

oracleProperty<LifecycleHistory, LifecycleHistory, { liveCount: number }>({
  id: "server-auth-sessions/stored session lifecycle and cache coherence",
  owns: [
    "packages/server/src/auth/sessions.ts#kvSessionStore",
    "packages/server/src/auth/sessions.ts#cachedSessionStore",
    "packages/server/src/auth/sessions.ts#startSession",
    "packages/server/src/auth/sessions.ts#validateSession",
    "packages/server/src/auth/sessions.ts#rotateSession",
  ],
  law: {
    statement:
      "Every live token validates to its exact sub and sid, every revoked/rotated/replaced token returns null (even under cachedSessionStore), touch never resurrects a revoked session, and listByUser matches the exact set of live sessions.",
    authority: "packages/server/src/auth/sessions.ts",
    limits: "Single-isolate kvSessionStore optionally wrapped with cachedSessionStore.",
  },
  histories: {
    arbitrary: fc.record({
      useCache: fc.boolean(),
      ops: fc.array(
        fc.oneof<SessionOp>(
          fc.record({ kind: fc.constant("start" as const), user: fc.constantFrom("u1", "u2") }),
          fc.record({ kind: fc.constant("fixate" as const), user: fc.constantFrom("u1", "u2") }),
          fc.record({ kind: fc.constant("rotate" as const), user: fc.constantFrom("u1", "u2") }),
          fc.record({
            kind: fc.constant("revoke-last" as const),
            user: fc.constantFrom("u1", "u2"),
          }),
          fc.record({
            kind: fc.constant("revoke-all" as const),
            user: fc.constantFrom("u1", "u2"),
            keepLast: fc.boolean(),
          }),
          fc.record({ kind: fc.constant("touch-revoked" as const) }),
        ),
        { minLength: 1, maxLength: 10 },
      ),
    }),
    states: ["start", "fixate", "rotate", "revoke-all-keep", "touch-revoked", "cached"],
    measured: [],
    runs: 50,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "fixation revokes previous session",
        enters: ["start", "fixate"],
        build: () => ({
          useCache: false,
          ops: [
            { kind: "start", user: "u1" },
            { kind: "fixate", user: "u1" },
          ],
        }),
      },
      {
        name: "rotate invalidates old token in cache",
        enters: ["start", "rotate", "cached"],
        build: () => ({
          useCache: true,
          ops: [
            { kind: "start", user: "u1" },
            { kind: "rotate", user: "u1" },
          ],
        }),
      },
      {
        name: "revokeAll with except preserves only kept session",
        enters: ["start", "revoke-all-keep", "cached"],
        build: () => ({
          useCache: true,
          ops: [
            { kind: "start", user: "u1" },
            { kind: "start", user: "u1" },
            { kind: "revoke-all", user: "u1", keepLast: true },
          ],
        }),
      },
      {
        name: "touch after revoke does not resurrect session",
        enters: ["start", "touch-revoked"],
        build: () => ({
          useCache: false,
          ops: [
            { kind: "start", user: "u1" },
            { kind: "revoke-last", user: "u1" },
            { kind: "touch-revoked" },
          ],
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => {
    const live = new Map<"u1" | "u2", number[]>()
    live.set("u1", [])
    live.set("u2", [])
    let nextId = 1
    for (const op of h.ops) {
      if (op.kind === "start") {
        live.get(op.user)?.push(nextId++)
      } else if (op.kind === "fixate" || op.kind === "rotate") {
        const list = live.get(op.user) ?? []
        if (op.kind === "rotate" && list.length === 0) continue
        if (list.length > 0) list.pop()
        list.push(nextId++)
      } else if (op.kind === "revoke-last") {
        live.get(op.user)?.pop()
      } else if (op.kind === "revoke-all") {
        const list = live.get(op.user) ?? []
        if (op.keepLast && list.length > 0) {
          const last = list[list.length - 1]
          live.set(op.user, last !== undefined ? [last] : [])
        } else {
          live.set(op.user, [])
        }
      }
    }
    return { liveCount: (live.get("u1")?.length ?? 0) + (live.get("u2")?.length ?? 0) }
  },
  reached: (h) => {
    const out = new Set<string>()
    if (h.useCache) out.add("cached")
    for (const op of h.ops) {
      if (op.kind === "start") out.add("start")
      if (op.kind === "fixate") out.add("fixate")
      if (op.kind === "rotate") out.add("rotate")
      if (op.kind === "revoke-all" && op.keepLast) out.add("revoke-all-keep")
      if (op.kind === "touch-revoked") out.add("touch-revoked")
    }
    return [...out]
  },
  driver: async (h, observe) => {
    const baseStore = kvSessionStore(memoryKv())
    const store = h.useCache ? cachedSessionStore(baseStore, { seconds: 60 }) : baseStore
    const opts: StoredSessionOptions = { cookieName: "sid", secret: SECRET, store }

    type Tracked = { token: string; record: SessionRecord; alive: boolean }
    const all: Tracked[] = []
    const byUser: Record<"u1" | "u2", Tracked[]> = { u1: [], u2: [] }

    for (const op of h.ops) {
      if (op.kind === "start") {
        const started = await startSession(opts, { sub: op.user })
        const entry: Tracked = { token: started.token, record: started.record, alive: true }
        all.push(entry)
        byUser[op.user].push(entry)
        // Warm cache
        await validateSession(entry.token, opts)
      } else if (op.kind === "fixate") {
        const prev = byUser[op.user].pop()
        if (prev) prev.alive = false
        const started = await startSession(opts, {
          sub: op.user,
          ...(prev ? { previousToken: prev.token } : {}),
        })
        const entry: Tracked = { token: started.token, record: started.record, alive: true }
        all.push(entry)
        byUser[op.user].push(entry)
      } else if (op.kind === "rotate") {
        const prev = byUser[op.user].pop()
        if (!prev) continue
        prev.alive = false
        const rotated = await rotateSession(prev.token, opts)
        if (rotated) {
          const entry: Tracked = { token: rotated.token, record: rotated.record, alive: true }
          all.push(entry)
          byUser[op.user].push(entry)
        }
      } else if (op.kind === "revoke-last") {
        const prev = byUser[op.user].pop()
        if (prev) {
          prev.alive = false
          await store.revoke(prev.record.id)
        }
      } else if (op.kind === "revoke-all") {
        const list = byUser[op.user]
        const keep = op.keepLast ? list[list.length - 1] : undefined
        for (const item of list) {
          if (item !== keep) item.alive = false
        }
        await store.revokeAll(op.user, keep ? { except: keep.record.id } : {})
        byUser[op.user] = keep ? [keep] : []
      } else if (op.kind === "touch-revoked") {
        const dead = all.find((x) => !x.alive)
        if (dead) {
          await store.touch(dead.record, { lastSeenAt: Date.now() + 1000, ip: "1.2.3.4" })
        }
      }
    }

    let mismatch = false
    let validCount = 0
    for (const item of all) {
      const v = await validateSession(item.token, opts)
      const isLive =
        v !== null && v.payload.sid === item.record.id && v.payload.sub === item.record.sub
      if (isLive !== item.alive) mismatch = true
      if (isLive) validCount++
    }
    const listedU1 = (await store.listByUser("u1")).map((r) => r.id).sort()
    const listedU2 = (await store.listByUser("u2")).map((r) => r.id).sort()
    const expectedU1 = byUser.u1.map((x) => x.record.id).sort()
    const expectedU2 = byUser.u2.map((x) => x.record.id).sort()
    const listMatch =
      JSON.stringify(listedU1) === JSON.stringify(expectedU1) &&
      JSON.stringify(listedU2) === JSON.stringify(expectedU2)

    observe("sessions", { mismatch, listMatch, validCount })
  },
  check: (_h, obs, expected) => {
    const got = obs.find((o) => o.checkpoint === "sessions")?.value as
      | { mismatch: boolean; listMatch: boolean; validCount: number }
      | undefined
    if (!got) return violation("sessions", "missing observation", "session lifecycle")
    if (got.mismatch || !got.listMatch || got.validCount !== expected.liveCount) {
      return violation("sessions", "session state diverged from model", "session lifecycle", {
        got,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "revoked session resurrected by touch detected",
      law: "session lifecycle",
      history: { constructed: "touch after revoke does not resurrect session" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "sessions"
            ? { ...o, value: { mismatch: true, listMatch: true, validCount: 1 } }
            : o,
        ),
    },
  ],
})

// ── Law 2: redirectUriAllowed RFC 8252 loopback matching ─────────────────────

type RedirectScenario =
  | "exact-https"
  | "loopback-v4-any-port"
  | "loopback-v6-any-port"
  | "loopback-https-rejected"
  | "loopback-hash-rejected"
  | "loopback-path-mismatch"
  | "loopback-pinned-port-mismatch"
  | "non-loopback-port-rejected"

type RedirectHistory = {
  scenario: RedirectScenario
  port: number
}

oracleProperty<RedirectHistory, RedirectHistory, { allowed: boolean }>({
  id: "server-auth-sessions/redirectUriAllowed RFC 8252 loopback matching",
  owns: ["packages/server/src/auth/client-login.ts#redirectUriAllowed"],
  law: {
    statement:
      "Portless http://127.0.0.1 and http://[::1] registrations match any port with identical path/query and no hash fragment; scheme, path, pinned-port, hash, or non-loopback port changes are rejected.",
    authority: "packages/server/src/auth/client-login.ts#redirectUriAllowed",
    limits: "Tests ports 1024..65535.",
  },
  histories: {
    arbitrary: fc.record({
      scenario: fc.constantFrom<RedirectScenario>(
        "exact-https",
        "loopback-v4-any-port",
        "loopback-v6-any-port",
        "loopback-https-rejected",
        "loopback-hash-rejected",
        "loopback-path-mismatch",
        "loopback-pinned-port-mismatch",
        "non-loopback-port-rejected",
      ),
      port: fc.integer({ min: 1024, max: 65535 }),
    }),
    states: [
      "exact-https",
      "loopback-v4-any-port",
      "loopback-v6-any-port",
      "loopback-https-rejected",
      "loopback-hash-rejected",
      "loopback-path-mismatch",
      "loopback-pinned-port-mismatch",
      "non-loopback-port-rejected",
    ],
    measured: [],
    runs: 80,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "exact https match",
        enters: ["exact-https"],
        build: () => ({ scenario: "exact-https", port: 8080 }),
      },
      {
        name: "portless ipv4 loopback matches dynamic port",
        enters: ["loopback-v4-any-port"],
        build: () => ({ scenario: "loopback-v4-any-port", port: 43210 }),
      },
      {
        name: "portless ipv6 loopback matches dynamic port",
        enters: ["loopback-v6-any-port"],
        build: () => ({ scenario: "loopback-v6-any-port", port: 43210 }),
      },
      {
        name: "https loopback does not match http registration",
        enters: ["loopback-https-rejected"],
        build: () => ({ scenario: "loopback-https-rejected", port: 8443 }),
      },
      {
        name: "loopback with hash fragment rejected",
        enters: ["loopback-hash-rejected"],
        build: () => ({ scenario: "loopback-hash-rejected", port: 8080 }),
      },
      {
        name: "loopback with different path rejected",
        enters: ["loopback-path-mismatch"],
        build: () => ({ scenario: "loopback-path-mismatch", port: 8080 }),
      },
      {
        name: "loopback with pinned port rejects other ports",
        enters: ["loopback-pinned-port-mismatch"],
        build: () => ({ scenario: "loopback-pinned-port-mismatch", port: 9999 }),
      },
      {
        name: "non-loopback portless rejects added port",
        enters: ["non-loopback-port-rejected"],
        build: () => ({ scenario: "non-loopback-port-rejected", port: 8443 }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => ({
    allowed:
      h.scenario === "exact-https" ||
      h.scenario === "loopback-v4-any-port" ||
      h.scenario === "loopback-v6-any-port",
  }),
  reached: (h) => [h.scenario],
  driver: (h, observe) => {
    const reg = [
      "https://app.example/cb",
      "http://127.0.0.1/cb",
      "http://[::1]/cb",
      "http://127.0.0.1:3000/pinned",
    ]
    let given: string
    switch (h.scenario) {
      case "exact-https":
        given = "https://app.example/cb"
        break
      case "loopback-v4-any-port":
        given = `http://127.0.0.1:${h.port}/cb`
        break
      case "loopback-v6-any-port":
        given = `http://[::1]:${h.port}/cb`
        break
      case "loopback-https-rejected":
        given = `https://127.0.0.1:${h.port}/cb`
        break
      case "loopback-hash-rejected":
        given = `http://127.0.0.1:${h.port}/cb#frag`
        break
      case "loopback-path-mismatch":
        given = `http://127.0.0.1:${h.port}/other`
        break
      case "loopback-pinned-port-mismatch":
        given = `http://127.0.0.1:${h.port === 3000 ? 3001 : h.port}/pinned`
        break
      case "non-loopback-port-rejected":
        given = `https://app.example:${h.port}/cb`
        break
    }
    observe("redirect", { allowed: redirectUriAllowed(reg, given) })
  },
  check: (_h, obs, expected) => {
    const got = obs.find((o) => o.checkpoint === "redirect")?.value as
      | { allowed: boolean }
      | undefined
    if (!got) return violation("redirect", "missing observation", "redirectUriAllowed")
    if (got.allowed !== expected.allowed) {
      return violation("redirect", "redirectUriAllowed diverged from model", "redirectUriAllowed", {
        got,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "hash fragment on loopback accepted detected",
      law: "redirectUriAllowed",
      history: { constructed: "loopback with hash fragment rejected" },
      corrupt: (t) =>
        t.map((o) => (o.checkpoint === "redirect" ? { ...o, value: { allowed: true } } : o)),
    },
  ],
})

// ── Law 3: PKCE code single-use & refresh token reuse revocation ─────────────

type TokenFlowScenario =
  | "happy-refresh"
  | "wrong-verifier-burns-code"
  | "code-replay-rejected"
  | "refresh-reuse-revokes-session"
  | "revoke-via-refresh-token"
  | "revoke-via-access-token"

type TokenFlowHistory = {
  scenario: TokenFlowScenario
  sub: string
}

type TokenFlowExpected = {
  firstExchangeOk: boolean
  followUpOk: boolean
  sessionStillValid: boolean
}

oracleProperty<TokenFlowHistory, TokenFlowHistory, TokenFlowExpected>({
  id: "server-auth-sessions/PKCE single-use and refresh reuse revocation",
  owns: [
    "packages/server/src/auth/client-login.ts#authorizeClient",
    "packages/server/src/auth/client-login.ts#exchangeToken",
    "packages/server/src/auth/client-login.ts#revokeClientToken",
  ],
  law: {
    statement:
      "Authorization codes are strictly single-use (even after a failed verifier check); replaying a rotated refresh token immediately revokes the whole session (invalidating both the newer refresh token and access token); revokeClientToken revokes the session for either token type.",
    authority: "packages/server/src/auth/client-login.ts",
    limits: "Uses S256 PKCE over memoryKv + memoryStore.",
  },
  histories: {
    arbitrary: fc.record({
      scenario: fc.constantFrom<TokenFlowScenario>(
        "happy-refresh",
        "wrong-verifier-burns-code",
        "code-replay-rejected",
        "refresh-reuse-revokes-session",
        "revoke-via-refresh-token",
        "revoke-via-access-token",
      ),
      sub: fc.constantFrom("user_1", "user_2", "user_3"),
    }),
    states: [
      "happy-refresh",
      "wrong-verifier-burns-code",
      "code-replay-rejected",
      "refresh-reuse-revokes-session",
      "revoke-via-refresh-token",
      "revoke-via-access-token",
    ],
    measured: [],
    runs: 50,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "happy path code exchange and refresh rotation",
        enters: ["happy-refresh"],
        build: () => ({ scenario: "happy-refresh", sub: "user_1" }),
      },
      {
        name: "wrong verifier burns code so retry fails",
        enters: ["wrong-verifier-burns-code"],
        build: () => ({ scenario: "wrong-verifier-burns-code", sub: "user_1" }),
      },
      {
        name: "replaying used authorization code fails",
        enters: ["code-replay-rejected"],
        build: () => ({ scenario: "code-replay-rejected", sub: "user_1" }),
      },
      {
        name: "replaying rotated refresh token revokes whole session",
        enters: ["refresh-reuse-revokes-session"],
        build: () => ({ scenario: "refresh-reuse-revokes-session", sub: "user_1" }),
      },
      {
        name: "revokeClientToken with refresh token kills session",
        enters: ["revoke-via-refresh-token"],
        build: () => ({ scenario: "revoke-via-refresh-token", sub: "user_1" }),
      },
      {
        name: "revokeClientToken with access token kills session",
        enters: ["revoke-via-access-token"],
        build: () => ({ scenario: "revoke-via-access-token", sub: "user_1" }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => {
    switch (h.scenario) {
      case "happy-refresh":
        return { firstExchangeOk: true, followUpOk: true, sessionStillValid: true }
      case "wrong-verifier-burns-code":
        return { firstExchangeOk: false, followUpOk: false, sessionStillValid: false }
      case "code-replay-rejected":
        return { firstExchangeOk: true, followUpOk: false, sessionStillValid: true }
      case "refresh-reuse-revokes-session":
      case "revoke-via-refresh-token":
      case "revoke-via-access-token":
        return { firstExchangeOk: true, followUpOk: false, sessionStillValid: false }
    }
  },
  reached: (h) => [h.scenario],
  driver: async (h, observe) => {
    const o = makeClientLoginOpts()
    const challenge = await pkceChallenge(VERIFIER_A)
    const auth = await authorizeClient(o, {
      sub: h.sub,
      client_id: "ext",
      redirect_uri: "http://127.0.0.1:4567/cb",
      code_challenge: challenge,
      code_challenge_method: "S256",
    })
    if (!auth.ok) {
      observe("pkce", { firstExchangeOk: false, followUpOk: false, sessionStillValid: false })
      return
    }
    const code = new URL(auth.redirectTo).searchParams.get("code") ?? ""

    if (h.scenario === "wrong-verifier-burns-code") {
      const r1 = await exchangeToken(o, {
        grant_type: "authorization_code",
        client_id: "ext",
        redirect_uri: "http://127.0.0.1:4567/cb",
        code,
        code_verifier: VERIFIER_B,
      })
      const r2 = await exchangeToken(o, {
        grant_type: "authorization_code",
        client_id: "ext",
        redirect_uri: "http://127.0.0.1:4567/cb",
        code,
        code_verifier: VERIFIER_A,
      })
      observe("pkce", {
        firstExchangeOk: r1.ok,
        followUpOk: r2.ok,
        sessionStillValid: r2.ok,
      })
      return
    }

    const r1 = await exchangeToken(o, {
      grant_type: "authorization_code",
      client_id: "ext",
      redirect_uri: "http://127.0.0.1:4567/cb",
      code,
      code_verifier: VERIFIER_A,
    })
    if (!r1.ok) {
      observe("pkce", { firstExchangeOk: false, followUpOk: false, sessionStillValid: false })
      return
    }

    if (h.scenario === "code-replay-rejected") {
      const r2 = await exchangeToken(o, {
        grant_type: "authorization_code",
        client_id: "ext",
        redirect_uri: "http://127.0.0.1:4567/cb",
        code,
        code_verifier: VERIFIER_A,
      })
      const v = await validateSession(r1.tokens.access_token, o.sessions)
      observe("pkce", {
        firstExchangeOk: true,
        followUpOk: r2.ok,
        sessionStillValid: v !== null,
      })
      return
    }

    if (h.scenario === "happy-refresh") {
      const r2 = await exchangeToken(o, {
        grant_type: "refresh_token",
        client_id: "ext",
        refresh_token: r1.tokens.refresh_token,
      })
      const v = r2.ok ? await validateSession(r2.tokens.access_token, o.sessions) : null
      observe("pkce", {
        firstExchangeOk: true,
        followUpOk: r2.ok,
        sessionStillValid: v !== null,
      })
      return
    }

    if (h.scenario === "refresh-reuse-revokes-session") {
      const r2 = await exchangeToken(o, {
        grant_type: "refresh_token",
        client_id: "ext",
        refresh_token: r1.tokens.refresh_token,
      })
      // Replay r1's refresh token -> must revoke entire session
      await exchangeToken(o, {
        grant_type: "refresh_token",
        client_id: "ext",
        refresh_token: r1.tokens.refresh_token,
      })
      // Now r2's refresh token AND access token must both fail
      const r3 = r2.ok
        ? await exchangeToken(o, {
            grant_type: "refresh_token",
            client_id: "ext",
            refresh_token: r2.tokens.refresh_token,
          })
        : { ok: false as const }
      const v = r2.ok ? await validateSession(r2.tokens.access_token, o.sessions) : null
      observe("pkce", {
        firstExchangeOk: true,
        followUpOk: r3.ok,
        sessionStillValid: v !== null,
      })
      return
    }

    // revoke-via-refresh-token or revoke-via-access-token
    const tokToRevoke =
      h.scenario === "revoke-via-refresh-token" ? r1.tokens.refresh_token : r1.tokens.access_token
    await revokeClientToken(o, tokToRevoke)
    const r2 = await exchangeToken(o, {
      grant_type: "refresh_token",
      client_id: "ext",
      refresh_token: r1.tokens.refresh_token,
    })
    const v = await validateSession(r1.tokens.access_token, o.sessions)
    observe("pkce", {
      firstExchangeOk: true,
      followUpOk: r2.ok,
      sessionStillValid: v !== null,
    })
  },
  check: (_h, obs, expected) => {
    const got = obs.find((o) => o.checkpoint === "pkce")?.value as TokenFlowExpected | undefined
    if (!got) return violation("pkce", "missing observation", "pkce and refresh security")
    if (JSON.stringify(got) !== JSON.stringify(expected)) {
      return violation("pkce", "token flow diverged from model", "pkce and refresh security", {
        got,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "refresh token reuse leaving session valid detected",
      law: "pkce and refresh security",
      history: { constructed: "replaying rotated refresh token revokes whole session" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "pkce"
            ? {
                ...o,
                value: { firstExchangeOk: true, followUpOk: true, sessionStillValid: true },
              }
            : o,
        ),
    },
  ],
})

// ── Law 4: Device code flow polling, approval, and single-use ────────────────

type DeviceHistory = {
  sub: string
  formatVariant: "as-shown" | "lowercase-spaced" | "no-hyphen"
  pollBeforeApprove: boolean
}

oracleProperty<
  DeviceHistory,
  DeviceHistory,
  {
    firstPollError: string | null
    secondPollError: string | null
    secondPollInterval: number | null
    approveOk: boolean
    secondApproveOk: boolean
    exchangeOk: boolean
    replayExchangeOk: boolean
    verifiedSub: string | null
  }
>({
  id: "server-auth-sessions/device code flow polling, approval, and single-use",
  owns: [
    "packages/server/src/auth/client-login.ts#startDeviceLogin",
    "packages/server/src/auth/client-login.ts#approveDeviceLogin",
    "packages/server/src/auth/client-login.ts#exchangeToken",
  ],
  law: {
    statement:
      "Device polling before approval returns authorization_pending then slow_down (+5s interval); approveDeviceLogin accepts normalized user codes once; device_code exchange succeeds exactly once and binds to the approving user.",
    authority: "packages/server/src/auth/client-login.ts",
    limits: "Uses default 5s pollIntervalSeconds with rapid consecutive polls.",
  },
  histories: {
    arbitrary: fc.record({
      sub: fc.constantFrom("cli_user_1", "cli_user_2"),
      formatVariant: fc.constantFrom<"as-shown" | "lowercase-spaced" | "no-hyphen">(
        "as-shown",
        "lowercase-spaced",
        "no-hyphen",
      ),
      pollBeforeApprove: fc.boolean(),
    }),
    states: ["polled-slow-down", "direct-approve", "normalized-code"],
    measured: [],
    runs: 40,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "poll triggers authorization_pending then slow_down",
        enters: ["polled-slow-down"],
        build: () => ({ sub: "cli_user_1", formatVariant: "as-shown", pollBeforeApprove: true }),
      },
      {
        name: "direct approve without prior poll",
        enters: ["direct-approve"],
        build: () => ({ sub: "cli_user_2", formatVariant: "as-shown", pollBeforeApprove: false }),
      },
      {
        name: "lowercase spaced user_code accepted",
        enters: ["normalized-code", "direct-approve"],
        build: () => ({
          sub: "cli_user_1",
          formatVariant: "lowercase-spaced",
          pollBeforeApprove: false,
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => ({
    firstPollError: h.pollBeforeApprove ? "authorization_pending" : null,
    secondPollError: h.pollBeforeApprove ? "slow_down" : null,
    secondPollInterval: h.pollBeforeApprove ? 10 : null,
    approveOk: true,
    secondApproveOk: false,
    exchangeOk: true,
    replayExchangeOk: false,
    verifiedSub: h.sub,
  }),
  reached: (h) => [
    ...(h.pollBeforeApprove ? ["polled-slow-down"] : ["direct-approve"]),
    ...(h.formatVariant !== "as-shown" ? ["normalized-code"] : []),
  ],
  driver: async (h, observe) => {
    const o = makeClientLoginOpts()
    const started = await startDeviceLogin(o, { client_id: "ext", ip: "1.2.3.4" })
    if (!started.ok) {
      observe("device", null)
      return
    }

    let firstPollError: string | null = null
    let secondPollError: string | null = null
    let secondPollInterval: number | null = null

    if (h.pollBeforeApprove) {
      const p1 = await exchangeToken(o, {
        grant_type: DEVICE_CODE_GRANT,
        client_id: "ext",
        device_code: started.device_code,
      })
      firstPollError = p1.ok ? null : p1.error
      const p2 = await exchangeToken(o, {
        grant_type: DEVICE_CODE_GRANT,
        client_id: "ext",
        device_code: started.device_code,
      })
      secondPollError = p2.ok ? null : p2.error
      secondPollInterval = p2.ok ? null : (p2.interval ?? null)
    }

    const formattedCode =
      h.formatVariant === "as-shown"
        ? started.user_code
        : h.formatVariant === "lowercase-spaced"
          ? ` ${started.user_code.toLowerCase().replace("-", " ")} `
          : started.user_code.replace("-", "")

    const a1 = await approveDeviceLogin(o, { user_code: formattedCode, sub: h.sub })
    const a2 = await approveDeviceLogin(o, { user_code: formattedCode, sub: h.sub })

    const e1 = await exchangeToken(o, {
      grant_type: DEVICE_CODE_GRANT,
      client_id: "ext",
      device_code: started.device_code,
    })
    const e2 = await exchangeToken(o, {
      grant_type: DEVICE_CODE_GRANT,
      client_id: "ext",
      device_code: started.device_code,
    })
    const verified = e1.ok ? await validateSession(e1.tokens.access_token, o.sessions) : null

    observe("device", {
      firstPollError,
      secondPollError,
      secondPollInterval,
      approveOk: a1.ok,
      secondApproveOk: a2.ok,
      exchangeOk: e1.ok,
      replayExchangeOk: e2.ok,
      verifiedSub: verified?.payload.sub ?? null,
    })
  },
  check: (_h, obs, expected) => {
    const got = obs.find((o) => o.checkpoint === "device")?.value
    if (!got) return violation("device", "missing observation", "device flow")
    if (JSON.stringify(got) !== JSON.stringify(expected)) {
      return violation("device", "device flow diverged from model", "device flow", {
        got,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "replayed device code succeeding detected",
      law: "device flow",
      history: { constructed: "direct approve without prior poll" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "device"
            ? {
                ...o,
                value: {
                  ...(o.value as Record<string, unknown>),
                  replayExchangeOk: true,
                },
              }
            : o,
        ),
    },
  ],
})
