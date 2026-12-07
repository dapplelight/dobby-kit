/**
 * This oracle owns `@dobbykit/server`'s realtime hub (`realtime/index.ts`) and
 * OAuth 2.1 resource server JWT verification & Hono middleware (`oauth-rs/*`).
 * Owns: packages/server/src/realtime/index.ts#createRealtime,
 *   packages/server/src/realtime/index.ts#admit,
 *   packages/server/src/realtime/index.ts#ActionRejected,
 *   packages/server/src/oauth-rs/verify.ts#createTokenVerifier,
 *   packages/server/src/oauth-rs/verify.ts#scopesOf,
 *   packages/server/src/oauth-rs/metadata.ts#wwwAuthenticate,
 *   packages/server/src/oauth-rs/hono.ts#requireToken,
 *   packages/server/src/oauth-rs/hono.ts#requireScopes
 *
 * Laws:
 * 1. `realtime tenant isolation, reducer atomicity, and conflict rules`: connections in distinct
 *    orgs never see each other's events, state, or presence on the same channel name; reducer
 *    channels reject `set` with `FORBIDDEN` and roll back mutations when a reducer throws
 *    `ActionRejected`; `set` emits `conflict` iff `base < prev.version` and `prev.by !== sender`.
 * 2. `realtime resume replay vs reset and admit origin gate`: joining with `since` replays exact
 *    events with `seq > since.seq` iff `epoch` matches and `oldest - 1 <= since.seq <= currentSeq`,
 *    else sends `reset: true`; `admit` returns 403 for disallowed origins before authentication
 *    and 401 for unauthenticated requests.
 * 3. `oauth-rs JWT verification invariants`: `createTokenVerifier` accepts validly signed tokens
 *    matching `iss`, `aud` (string or array), time bounds (with `clockSkewSeconds`), and optional
 *    `at+jwt` `typ`, and rejects wrong `aud`, wrong `iss`, `alg: "none"`, `HS256`, expired/future
 *    tokens, and tampered signatures.
 * 4. `oauth-rs Hono 401/403 and WWW-Authenticate step-up`: `requireToken` and `requireScopes`
 *    return 401 with `resource_metadata` on missing/invalid tokens, 403 with `insufficient_scope`
 *    and `scope="..."` on missing scopes, and 200 with verified `subject` when authorized.
 *
 * Authority: `packages/server/src/realtime/index.ts`, `packages/server/src/oauth-rs/verify.ts`,
 *   `packages/server/src/oauth-rs/metadata.ts`, `packages/server/src/oauth-rs/hono.ts`.
 */

import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { Hono } from "../packages/server/node_modules/hono/dist/index.js"
import { requireScopes, requireToken } from "../packages/server/src/oauth-rs/hono.ts"
import type { JwksCache } from "../packages/server/src/oauth-rs/jwks.ts"
import { createTokenVerifier, TokenError } from "../packages/server/src/oauth-rs/verify.ts"
import {
  ActionRejected,
  admit,
  createRealtime,
  type RealtimeSocket,
} from "../packages/server/src/realtime/index.ts"

function makeSocket() {
  const sent: Array<Record<string, unknown>> = []
  let closed = false
  const socket: RealtimeSocket = {
    send(data) {
      sent.push(JSON.parse(data) as Record<string, unknown>)
    },
    close() {
      closed = true
    },
  }
  return { socket, sent, isClosed: () => closed }
}

// ── Law 1: Realtime tenant isolation, reducer atomicity, and conflict rules ──

type RtScenario =
  | "tenant-isolation"
  | "reducer-accept"
  | "reducer-reject-rollback"
  | "reducer-blocks-set"
  | "conflict-other-user"
  | "no-conflict-same-user"

type RtHistory = {
  scenario: RtScenario
  delta: number
}

oracleProperty<
  RtHistory,
  RtHistory,
  {
    crossTenantLeaked: boolean
    finalValue: number | null
    errorCode: string | null
    conflictEmitted: boolean
  }
>({
  id: "server-realtime-oauth/realtime tenant isolation, reducer atomicity, and conflict rules",
  owns: [
    "packages/server/src/realtime/index.ts#createRealtime",
    "packages/server/src/realtime/index.ts#ActionRejected",
  ],
  law: {
    statement:
      "Org channels are strictly isolated; reducer channels reject set with FORBIDDEN and leave state unchanged when a reducer mutates and throws ActionRejected; set emits conflict iff base < prev.version and prev.by !== sender.",
    authority: "packages/server/src/realtime/index.ts#createRealtime",
    limits: "Uses in-memory sockets and synchronous reducers.",
  },
  histories: {
    arbitrary: fc.record({
      scenario: fc.constantFrom<RtScenario>(
        "tenant-isolation",
        "reducer-accept",
        "reducer-reject-rollback",
        "reducer-blocks-set",
        "conflict-other-user",
        "no-conflict-same-user",
      ),
      delta: fc.integer({ min: 1, max: 50 }),
    }),
    states: [
      "tenant-isolation",
      "reducer-accept",
      "reducer-reject-rollback",
      "reducer-blocks-set",
      "conflict-other-user",
      "no-conflict-same-user",
    ],
    measured: [],
    runs: 60,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "org A events never leak to org B",
        enters: ["tenant-isolation"],
        build: () => ({ scenario: "tenant-isolation", delta: 5 }),
      },
      {
        name: "reducer accepts positive increment",
        enters: ["reducer-accept"],
        build: () => ({ scenario: "reducer-accept", delta: 10 }),
      },
      {
        name: "reducer throw rolls back in-place mutation",
        enters: ["reducer-reject-rollback"],
        build: () => ({ scenario: "reducer-reject-rollback", delta: 10 }),
      },
      {
        name: "set refused on reducer channel",
        enters: ["reducer-blocks-set"],
        build: () => ({ scenario: "reducer-blocks-set", delta: 5 }),
      },
      {
        name: "stale base after other user emits conflict",
        enters: ["conflict-other-user"],
        build: () => ({ scenario: "conflict-other-user", delta: 7 }),
      },
      {
        name: "stale base after own write emits no conflict",
        enters: ["no-conflict-same-user"],
        build: () => ({ scenario: "no-conflict-same-user", delta: 7 }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => {
    switch (h.scenario) {
      case "tenant-isolation":
        return {
          crossTenantLeaked: false,
          finalValue: null,
          errorCode: null,
          conflictEmitted: false,
        }
      case "reducer-accept":
        return {
          crossTenantLeaked: false,
          finalValue: h.delta,
          errorCode: null,
          conflictEmitted: false,
        }
      case "reducer-reject-rollback":
        return {
          crossTenantLeaked: false,
          finalValue: 0,
          errorCode: "TOO_LOW",
          conflictEmitted: false,
        }
      case "reducer-blocks-set":
        return {
          crossTenantLeaked: false,
          finalValue: 0,
          errorCode: "FORBIDDEN",
          conflictEmitted: false,
        }
      case "conflict-other-user":
        return {
          crossTenantLeaked: false,
          finalValue: null,
          errorCode: null,
          conflictEmitted: true,
        }
      case "no-conflict-same-user":
        return {
          crossTenantLeaked: false,
          finalValue: null,
          errorCode: null,
          conflictEmitted: false,
        }
    }
  },
  reached: (h) => [h.scenario],
  driver: async (h, observe) => {
    const hub = createRealtime({
      authorize: () => true,
      actions: {
        "room:*": {
          initial: () => ({ total: 0 }),
          reduce: (state: { total: number }, action) => {
            const a = action as { add?: number; fail?: boolean }
            // Mutate in place before throwing to verify structuredClone rollback
            state.total += a.add ?? 0
            if (a.fail) throw new ActionRejected("Rejected", "TOO_LOW")
            return state
          },
        },
      },
    })

    const sockA1 = makeSocket()
    const sockA2 = makeSocket()
    const sockB = makeSocket()
    const cA1 = hub.connect(sockA1.socket, { userId: "alice", orgId: "org_a" })
    const cA2 = hub.connect(sockA2.socket, { userId: "bob", orgId: "org_a" })
    const cB = hub.connect(sockB.socket, { userId: "eve", orgId: "org_b" })

    const channel = h.scenario.startsWith("reducer-") ? "room:1" : "doc:1"
    await cA1.receive(JSON.stringify({ type: "join", channel }))
    await cA2.receive(JSON.stringify({ type: "join", channel }))
    await cB.receive(JSON.stringify({ type: "join", channel }))
    const bCountBefore = sockB.sent.length

    if (h.scenario === "tenant-isolation") {
      await hub.publish("org_a", channel, "ping", { n: h.delta })
      await cA1.receive(JSON.stringify({ type: "set", channel, key: "k", value: h.delta }))
    } else if (h.scenario === "reducer-accept") {
      await cA1.receive(JSON.stringify({ type: "action", channel, action: { add: h.delta } }))
    } else if (h.scenario === "reducer-reject-rollback") {
      await cA1.receive(
        JSON.stringify({ type: "action", channel, action: { add: h.delta, fail: true } }),
      )
    } else if (h.scenario === "reducer-blocks-set") {
      await cA1.receive(JSON.stringify({ type: "set", channel, key: "total", value: 999 }))
    } else if (h.scenario === "conflict-other-user") {
      await cA1.receive(JSON.stringify({ type: "set", channel, key: "title", value: "v1" }))
      await cA2.receive(
        JSON.stringify({ type: "set", channel, key: "title", value: "v2", base: 0 }),
      )
    } else if (h.scenario === "no-conflict-same-user") {
      await cA1.receive(JSON.stringify({ type: "set", channel, key: "title", value: "v1" }))
      await cA1.receive(
        JSON.stringify({ type: "set", channel, key: "title", value: "v2", base: 0 }),
      )
    }

    const crossTenantLeaked = sockB.sent.length > bCountBefore
    const val = hub.value("org_a", channel) as { total?: number } | undefined
    const lastErr = [...sockA1.sent, ...sockA2.sent].find((m) => m.type === "error")
    const conflictEmitted = [...sockA1.sent, ...sockA2.sent].some((m) => m.type === "conflict")

    observe("rt", {
      crossTenantLeaked,
      finalValue: typeof val?.total === "number" ? val.total : null,
      errorCode: typeof lastErr?.code === "string" ? lastErr.code : null,
      conflictEmitted,
    })
  },
  check: (_h, obs, expected) => {
    const got = obs.find((o) => o.checkpoint === "rt")?.value
    if (!got) return violation("rt", "missing observation", "realtime invariants")
    if (JSON.stringify(got) !== JSON.stringify(expected)) {
      return violation("rt", "realtime behavior diverged from model", "realtime invariants", {
        got,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "cross-tenant leak detected",
      law: "realtime invariants",
      history: { constructed: "org A events never leak to org B" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "rt"
            ? {
                ...o,
                value: {
                  crossTenantLeaked: true,
                  finalValue: null,
                  errorCode: null,
                  conflictEmitted: false,
                },
              }
            : o,
        ),
    },
  ],
})

// ── Law 2: Realtime resume replay vs reset & admit origin gate ───────────────

type ResumeHistory = {
  published: number
  sinceSeq: number
  wrongEpoch: boolean
  originKind: "same" | "allowed" | "disallowed" | "none"
  authed: boolean
}

const HISTORY_LIMIT = 4

oracleProperty<
  ResumeHistory,
  ResumeHistory,
  {
    reset: boolean
    replayedSeqs: number[] | null
    admitStatus: number
  }
>({
  id: "server-realtime-oauth/realtime resume replay vs reset and admit origin gate",
  owns: [
    "packages/server/src/realtime/index.ts#createRealtime",
    "packages/server/src/realtime/index.ts#admit",
  ],
  law: {
    statement:
      "Joining with since replays exact seqs > since.seq iff epoch matches and oldest - 1 <= since.seq <= currentSeq, otherwise sends reset: true; admit rejects disallowed origins with 403 before auth and unauthenticated requests with 401.",
    authority: "packages/server/src/realtime/index.ts#createRealtime and #admit",
    limits: "History ring buffer capped at 4 events.",
  },
  histories: {
    arbitrary: fc.record({
      published: fc.integer({ min: 1, max: 7 }),
      sinceSeq: fc.integer({ min: 0, max: 8 }),
      wrongEpoch: fc.boolean(),
      originKind: fc.constantFrom<"same" | "allowed" | "disallowed" | "none">(
        "same",
        "allowed",
        "disallowed",
        "none",
      ),
      authed: fc.boolean(),
    }),
    states: [
      "replay-valid",
      "reset-evicted",
      "reset-wrong-epoch",
      "reset-future-seq",
      "admit-403",
      "admit-401",
      "admit-ok",
    ],
    measured: [],
    runs: 70,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "valid resume replays missing events",
        enters: ["replay-valid", "admit-ok"],
        build: () => ({
          published: 3,
          sinceSeq: 1,
          wrongEpoch: false,
          originKind: "same",
          authed: true,
        }),
      },
      {
        name: "evicted seq triggers reset",
        enters: ["reset-evicted", "admit-403"],
        build: () => ({
          published: 6,
          sinceSeq: 1,
          wrongEpoch: false,
          originKind: "disallowed",
          authed: true,
        }),
      },
      {
        name: "wrong epoch triggers reset",
        enters: ["reset-wrong-epoch", "admit-401"],
        build: () => ({
          published: 3,
          sinceSeq: 2,
          wrongEpoch: true,
          originKind: "allowed",
          authed: false,
        }),
      },
      {
        name: "future seq triggers reset",
        enters: ["reset-future-seq", "admit-ok"],
        build: () => ({
          published: 2,
          sinceSeq: 5,
          wrongEpoch: false,
          originKind: "none",
          authed: true,
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => {
    const oldest = Math.max(1, h.published - HISTORY_LIMIT + 1)
    const reset = h.wrongEpoch || h.sinceSeq < oldest - 1 || h.sinceSeq > h.published
    const replayedSeqs = reset
      ? null
      : Array.from({ length: h.published - h.sinceSeq }, (_, i) => h.sinceSeq + i + 1)
    const originOk = h.originKind !== "disallowed"
    const admitStatus = !originOk ? 403 : !h.authed ? 401 : 200
    return { reset, replayedSeqs, admitStatus }
  },
  reached: (h) => {
    const out: string[] = []
    const oldest = Math.max(1, h.published - HISTORY_LIMIT + 1)
    if (h.wrongEpoch) out.push("reset-wrong-epoch")
    else if (h.sinceSeq < oldest - 1) out.push("reset-evicted")
    else if (h.sinceSeq > h.published) out.push("reset-future-seq")
    else out.push("replay-valid")

    if (h.originKind === "disallowed") out.push("admit-403")
    else if (!h.authed) out.push("admit-401")
    else out.push("admit-ok")
    return out
  },
  driver: async (h, observe) => {
    const hub = createRealtime({
      authorize: () => true,
      limits: { history: HISTORY_LIMIT },
    })
    const s1 = makeSocket()
    const c1 = hub.connect(s1.socket, { userId: "u1", orgId: "org_a" })
    await c1.receive(JSON.stringify({ type: "join", channel: "feed" }))
    const joined1 = s1.sent.find((m) => m.type === "joined") as { epoch: string }
    for (let i = 1; i <= h.published; i++) {
      await hub.publish("org_a", "feed", "tick", { i })
    }

    const s2 = makeSocket()
    const c2 = hub.connect(s2.socket, { userId: "u2", orgId: "org_a" })
    await c2.receive(
      JSON.stringify({
        type: "join",
        channel: "feed",
        since: { epoch: h.wrongEpoch ? "bogus-epoch" : joined1.epoch, seq: h.sinceSeq },
      }),
    )
    const joined2 = s2.sent.find((m) => m.type === "joined") as {
      reset?: boolean
      replay?: Array<{ seq: number }>
    }

    const originHeader =
      h.originKind === "same"
        ? "https://app.example"
        : h.originKind === "allowed"
          ? "https://partner.example"
          : h.originKind === "disallowed"
            ? "https://evil.example"
            : undefined
    const req = new Request("https://app.example/ws", {
      headers: originHeader ? { origin: originHeader } : {},
    })
    const admitted = await admit(req, {
      origins: ["https://app.example", "https://partner.example"],
      authenticate: () => (h.authed ? { userId: "u1", orgId: "org_a" } : null),
    })
    const admitStatus = admitted instanceof Response ? admitted.status : 200

    observe("resume", {
      reset: joined2.reset === true,
      replayedSeqs: joined2.replay ? joined2.replay.map((e) => e.seq) : null,
      admitStatus,
    })
  },
  check: (_h, obs, expected) => {
    const got = obs.find((o) => o.checkpoint === "resume")?.value
    if (!got) return violation("resume", "missing observation", "realtime resume and admit")
    if (JSON.stringify(got) !== JSON.stringify(expected)) {
      return violation("resume", "resume/admit diverged from model", "realtime resume and admit", {
        got,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "disallowed origin admitted detected",
      law: "realtime resume and admit",
      history: { constructed: "evicted seq triggers reset" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "resume"
            ? { ...o, value: { ...(o.value as Record<string, unknown>), admitStatus: 200 } }
            : o,
        ),
    },
  ],
})

// ── Shared ES256 keypair & JWT signer for OAuth-RS Laws 3 & 4 ────────────────

const keyPairPromise = crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
  "sign",
  "verify",
])

function b64urlJson(obj: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(obj))
  let s = ""
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "")
}

function b64urlBytes(bytes: Uint8Array): string {
  let s = ""
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "")
}

async function signJwt(
  header: Record<string, unknown>,
  claims: Record<string, unknown>,
  tamperSig = false,
): Promise<string> {
  const kp = await keyPairPromise
  const head = b64urlJson(header)
  const body = b64urlJson(claims)
  const data = new TextEncoder().encode(`${head}.${body}`)
  const sigBuf = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, kp.privateKey, data)
  const sigBytes = new Uint8Array(sigBuf)
  if (tamperSig && sigBytes.length > 0) sigBytes[0] = (sigBytes[0] ?? 0) ^ 0xff
  return `${head}.${body}.${b64urlBytes(sigBytes)}`
}

async function makeJwks(): Promise<JwksCache> {
  const kp = await keyPairPromise
  return {
    get: async (kid) => (kid === "k1" || kid === undefined ? kp.publicKey : null),
  }
}

// ── Law 3: OAuth-RS JWT verification invariants ──────────────────────────────

type JwtScenario =
  | "valid-string-aud"
  | "valid-array-aud"
  | "valid-within-skew"
  | "wrong-aud"
  | "wrong-iss"
  | "alg-none"
  | "alg-hs256"
  | "expired"
  | "not-yet-valid"
  | "tampered-sig"
  | "wrong-typ-at-jwt"
  | "valid-at-jwt"

type JwtHistory = {
  scenario: JwtScenario
  scopeForm: "scope-str" | "scp-arr" | "scp-str"
}

const FIXED_NOW_SEC = 1_700_000_000

oracleProperty<JwtHistory, JwtHistory, { valid: boolean; scopes: string[] | null }>({
  id: "server-realtime-oauth/oauth-rs JWT verification invariants",
  owns: [
    "packages/server/src/oauth-rs/verify.ts#createTokenVerifier",
    "packages/server/src/oauth-rs/verify.ts#scopesOf",
  ],
  law: {
    statement:
      "createTokenVerifier accepts only validly signed tokens matching iss, aud (string or array), exp/nbf within clockSkewSeconds, allowed asymmetric algs, and optional at+jwt typ, normalizing scopes from scope or scp.",
    authority: "packages/server/src/oauth-rs/verify.ts",
    limits: "Uses Web Crypto ES256 (P-256) keys with fixed clock.",
  },
  histories: {
    arbitrary: fc.record({
      scenario: fc.constantFrom<JwtScenario>(
        "valid-string-aud",
        "valid-array-aud",
        "valid-within-skew",
        "wrong-aud",
        "wrong-iss",
        "alg-none",
        "alg-hs256",
        "expired",
        "not-yet-valid",
        "tampered-sig",
        "wrong-typ-at-jwt",
        "valid-at-jwt",
      ),
      scopeForm: fc.constantFrom<"scope-str" | "scp-arr" | "scp-str">(
        "scope-str",
        "scp-arr",
        "scp-str",
      ),
    }),
    states: [
      "valid-string-aud",
      "valid-array-aud",
      "valid-within-skew",
      "wrong-aud",
      "wrong-iss",
      "alg-none",
      "alg-hs256",
      "expired",
      "not-yet-valid",
      "tampered-sig",
      "wrong-typ-at-jwt",
      "valid-at-jwt",
    ],
    measured: [],
    runs: 60,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "valid string audience",
        enters: ["valid-string-aud"],
        build: () => ({ scenario: "valid-string-aud", scopeForm: "scope-str" }),
      },
      {
        name: "valid array audience",
        enters: ["valid-array-aud"],
        build: () => ({ scenario: "valid-array-aud", scopeForm: "scp-arr" }),
      },
      {
        name: "valid within clock skew",
        enters: ["valid-within-skew"],
        build: () => ({ scenario: "valid-within-skew", scopeForm: "scp-str" }),
      },
      {
        name: "wrong audience rejected",
        enters: ["wrong-aud"],
        build: () => ({ scenario: "wrong-aud", scopeForm: "scope-str" }),
      },
      {
        name: "wrong issuer rejected",
        enters: ["wrong-iss"],
        build: () => ({ scenario: "wrong-iss", scopeForm: "scope-str" }),
      },
      {
        name: "alg none rejected",
        enters: ["alg-none"],
        build: () => ({ scenario: "alg-none", scopeForm: "scope-str" }),
      },
      {
        name: "alg HS256 rejected",
        enters: ["alg-hs256"],
        build: () => ({ scenario: "alg-hs256", scopeForm: "scope-str" }),
      },
      {
        name: "expired beyond skew rejected",
        enters: ["expired"],
        build: () => ({ scenario: "expired", scopeForm: "scope-str" }),
      },
      {
        name: "nbf in future beyond skew rejected",
        enters: ["not-yet-valid"],
        build: () => ({ scenario: "not-yet-valid", scopeForm: "scope-str" }),
      },
      {
        name: "tampered signature rejected",
        enters: ["tampered-sig"],
        build: () => ({ scenario: "tampered-sig", scopeForm: "scope-str" }),
      },
      {
        name: "wrong typ when requireAtJwt is true",
        enters: ["wrong-typ-at-jwt"],
        build: () => ({ scenario: "wrong-typ-at-jwt", scopeForm: "scope-str" }),
      },
      {
        name: "valid application/at+jwt accepted",
        enters: ["valid-at-jwt"],
        build: () => ({ scenario: "valid-at-jwt", scopeForm: "scp-arr" }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => {
    const valid =
      h.scenario === "valid-string-aud" ||
      h.scenario === "valid-array-aud" ||
      h.scenario === "valid-within-skew" ||
      h.scenario === "valid-at-jwt"
    return { valid, scopes: valid ? ["read", "write"] : null }
  },
  reached: (h) => [h.scenario],
  driver: async (h, observe) => {
    const jwks = await makeJwks()
    const requireAtJwt = h.scenario === "wrong-typ-at-jwt" || h.scenario === "valid-at-jwt"
    const verifier = createTokenVerifier({
      issuer: "https://auth.example",
      audience: "https://api.example",
      jwksUri: "https://auth.example/.well-known/jwks.json",
      jwks,
      clockSkewSeconds: 30,
      requireAtJwt,
      now: () => FIXED_NOW_SEC * 1000,
    })

    const header: Record<string, unknown> = {
      alg: h.scenario === "alg-none" ? "none" : h.scenario === "alg-hs256" ? "HS256" : "ES256",
      kid: "k1",
      typ: h.scenario === "valid-at-jwt" ? "application/at+jwt" : "JWT",
    }
    const scopeClaims =
      h.scopeForm === "scope-str"
        ? { scope: "read write" }
        : h.scopeForm === "scp-arr"
          ? { scp: ["read", "write"] }
          : { scp: "read write" }

    const claims: Record<string, unknown> = {
      iss: h.scenario === "wrong-iss" ? "https://evil.example" : "https://auth.example",
      sub: "user_99",
      aud:
        h.scenario === "wrong-aud"
          ? "https://other-api.example"
          : h.scenario === "valid-array-aud"
            ? ["https://other.example", "https://api.example"]
            : "https://api.example",
      exp:
        h.scenario === "expired"
          ? FIXED_NOW_SEC - 31
          : h.scenario === "valid-within-skew"
            ? FIXED_NOW_SEC - 15
            : FIXED_NOW_SEC + 300,
      ...(h.scenario === "not-yet-valid" ? { nbf: FIXED_NOW_SEC + 31 } : {}),
      ...scopeClaims,
    }

    const token = await signJwt(header, claims, h.scenario === "tampered-sig")
    try {
      const verified = await verifier.verify(token)
      observe("jwt", { valid: true, scopes: verified.scopes })
    } catch (err) {
      observe("jwt", { valid: false, scopes: null, isTokenError: err instanceof TokenError })
    }
  },
  check: (_h, obs, expected) => {
    const got = obs.find((o) => o.checkpoint === "jwt")?.value as
      | { valid: boolean; scopes: string[] | null; isTokenError?: boolean }
      | undefined
    if (!got) return violation("jwt", "missing observation", "jwt verification")
    if (
      got.valid !== expected.valid ||
      JSON.stringify(got.scopes) !== JSON.stringify(expected.scopes)
    ) {
      return violation("jwt", "JWT verification diverged from model", "jwt verification", {
        got,
        expected,
      })
    }
    if (!expected.valid && got.isTokenError !== true) {
      return violation("jwt", "rejected token did not throw TokenError", "jwt verification", {
        got,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "wrong audience token accepted detected",
      law: "jwt verification",
      history: { constructed: "wrong audience rejected" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "jwt" ? { ...o, value: { valid: true, scopes: ["read", "write"] } } : o,
        ),
    },
  ],
})

// ── Law 4: OAuth-RS Hono 401/403 and WWW-Authenticate step-up ────────────────

type MwScenario = "no-header" | "bad-token" | "missing-base-scope" | "missing-route-scope" | "ok"
type MwHistory = {
  scenario: MwScenario
}

const META_URL = "https://api.example/.well-known/oauth-protected-resource"

oracleProperty<
  MwHistory,
  MwHistory,
  { status: number; hasMetadataHint: boolean; hasScopeHint: boolean; subject: string | null }
>({
  id: "server-realtime-oauth/oauth-rs Hono 401/403 and WWW-Authenticate step-up",
  owns: [
    "packages/server/src/oauth-rs/hono.ts#requireToken",
    "packages/server/src/oauth-rs/hono.ts#requireScopes",
    "packages/server/src/oauth-rs/metadata.ts#wwwAuthenticate",
  ],
  law: {
    statement:
      "requireToken and requireScopes return 401 with resource_metadata on missing/invalid tokens, 403 with insufficient_scope and WWW-Authenticate scope hint on missing scopes, and 200 with verified subject when authorized.",
    authority: "packages/server/src/oauth-rs/hono.ts",
    limits: "Exercises requireToken({ scopes: ['read'] }) followed by requireScopes(..., 'admin').",
  },
  histories: {
    arbitrary: fc.record({
      scenario: fc.constantFrom<MwScenario>(
        "no-header",
        "bad-token",
        "missing-base-scope",
        "missing-route-scope",
        "ok",
      ),
    }),
    states: ["no-header", "bad-token", "missing-base-scope", "missing-route-scope", "ok"],
    measured: [],
    runs: 40,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "missing Authorization header returns 401",
        enters: ["no-header"],
        build: () => ({ scenario: "no-header" }),
      },
      {
        name: "invalid bearer token returns 401",
        enters: ["bad-token"],
        build: () => ({ scenario: "bad-token" }),
      },
      {
        name: "missing base scope returns 403 with scope hint",
        enters: ["missing-base-scope"],
        build: () => ({ scenario: "missing-base-scope" }),
      },
      {
        name: "missing per-route scope returns 403 with scope hint",
        enters: ["missing-route-scope"],
        build: () => ({ scenario: "missing-route-scope" }),
      },
      {
        name: "authorized token returns 200 with subject",
        enters: ["ok"],
        build: () => ({ scenario: "ok" }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => {
    switch (h.scenario) {
      case "no-header":
      case "bad-token":
        return { status: 401, hasMetadataHint: true, hasScopeHint: false, subject: null }
      case "missing-base-scope":
      case "missing-route-scope":
        return { status: 403, hasMetadataHint: true, hasScopeHint: true, subject: null }
      case "ok":
        return { status: 200, hasMetadataHint: false, hasScopeHint: false, subject: "user_42" }
    }
  },
  reached: (h) => [h.scenario],
  driver: async (h, observe) => {
    const jwks = await makeJwks()
    const verifier = createTokenVerifier({
      issuer: "https://auth.example",
      audience: "https://api.example",
      jwksUri: "https://auth.example/.well-known/jwks.json",
      jwks,
      now: () => FIXED_NOW_SEC * 1000,
    })

    const app = new Hono()
    app.get(
      "/admin",
      requireToken({ verifier, resourceMetadataUrl: META_URL, scopes: ["read"] }),
      requireScopes(META_URL, "admin"),
      (c) => c.json({ subject: c.get("subject" as never) }),
    )

    const headers: Record<string, string> = {}
    if (h.scenario === "bad-token") {
      headers.authorization = "Bearer not.a.jwt"
    } else if (h.scenario !== "no-header") {
      const scope =
        h.scenario === "missing-base-scope"
          ? ""
          : h.scenario === "missing-route-scope"
            ? "read"
            : "read admin"
      const token = await signJwt(
        { alg: "ES256", kid: "k1", typ: "JWT" },
        {
          iss: "https://auth.example",
          sub: "user_42",
          aud: "https://api.example",
          exp: FIXED_NOW_SEC + 300,
          scope,
        },
      )
      headers.authorization = `Bearer ${token}`
    }

    const res = await app.request("https://api.example/admin", { headers })
    const www = res.headers.get("www-authenticate") ?? ""
    let subject: string | null = null
    if (res.status === 200) {
      const body = (await res.json()) as { subject: string }
      subject = body.subject
    }
    observe("mw", {
      status: res.status,
      hasMetadataHint: www.includes(`resource_metadata="${META_URL}"`),
      hasScopeHint: www.includes('scope="'),
      subject,
    })
  },
  check: (_h, obs, expected) => {
    const got = obs.find((o) => o.checkpoint === "mw")?.value
    if (!got) return violation("mw", "missing observation", "oauth-rs middleware")
    if (JSON.stringify(got) !== JSON.stringify(expected)) {
      return violation("mw", "middleware response diverged from model", "oauth-rs middleware", {
        got,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "missing scope returning 200 detected",
      law: "oauth-rs middleware",
      history: { constructed: "missing per-route scope returns 403 with scope hint" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "mw"
            ? {
                ...o,
                value: {
                  status: 200,
                  hasMetadataHint: false,
                  hasScopeHint: false,
                  subject: "user_42",
                },
              }
            : o,
        ),
    },
  ],
})
