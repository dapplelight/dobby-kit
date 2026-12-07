/**
 * This oracle owns `@dobbykit/server`'s HMAC session tokens and cookie helpers.
 * Owns: packages/server/src/auth/session.ts#issueSession,
 *   packages/server/src/auth/session.ts#checkSession,
 *   packages/server/src/auth/session.ts#verifySession,
 *   packages/server/src/auth/session.ts#sessionCookie,
 *   packages/server/src/auth/session.ts#readSessionCookie,
 *   packages/server/src/auth/session.ts#timingSafeEqual
 *
 * Laws:
 * 1. `session round-trip, tamper detection, and expiry`: every issued session verifies back to
 *    the exact `sub`, tampering any character in the token is rejected (`null`), and verification
 *    with a wrong secret is rejected unless `previousSecret` matches.
 * 2. `checkSession strict null on empty and malformed payloads`: empty/missing tokens (`undefined`,
 *    `null`, `""`) and validly-signed tokens with malformed JSON, `null` payload, wrong version,
 *    non-numeric/malformed `exp`/`iat`, or expired timestamps return strictly `null` (never
 *    `undefined`); valid tokens return the payload and re-signed token only on rotated keys.
 * 3. `cookie header extraction and Max-Age`: `sessionCookie` emits `HttpOnly`, `Secure`, and
 *    `Max-Age=${Math.max(0, maxAgeSeconds ?? opts.ttlSeconds ?? DEFAULT_TTL)}`; `readSessionCookie`
 *    extracts the exact token even with overlapping sibling cookie names, and returns strictly
 *    `null` (never `undefined`) for `undefined`, `null`, `""`, or absent cookie headers.
 * 4. `timingSafeEqual matches string equality`: for arbitrary strings including empty, Unicode,
 *    and differing lengths, `timingSafeEqual(a, b) === (a === b)`.
 *
 * Authority: `packages/server/src/auth/session.ts`.
 */

import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import {
  checkSession,
  hmacSha256,
  issueSession,
  readSessionCookie,
  sessionCookie,
  timingSafeEqual,
  verifySession,
} from "../packages/server/src/auth/session.ts"

const SECRET_A = "a".repeat(32)
const SECRET_B = "b".repeat(32)
const DEFAULT_TTL = 60 * 60 * 24 * 14

function b64urlStr(input: string): string {
  const bytes = new TextEncoder().encode(input)
  let bin = ""
  for (const x of bytes) bin += String.fromCharCode(x)
  return btoa(bin).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "")
}

// ── Law 1: Session round-trip, tamper detection, and secret rotation ─────────

type SessionHistory = {
  sub: string
  tamper: "none" | "payload" | "sig"
  secretMode: "same" | "wrong" | "rotated"
}

oracleProperty<SessionHistory, SessionHistory, { shouldVerify: boolean }>({
  id: "server-session/round-trip, tamper detection, and secret rotation",
  owns: [
    "packages/server/src/auth/session.ts#issueSession",
    "packages/server/src/auth/session.ts#verifySession",
  ],
  law: {
    statement:
      "verifySession recovers the exact subject for untampered tokens under the signing or rotated secret, and returns null for tampered tokens or wrong secrets.",
    authority: "packages/server/src/auth/session.ts",
    limits: "Tests valid non-empty subject strings with 32-char secrets.",
  },
  histories: {
    arbitrary: fc.record({
      sub: fc.string({ minLength: 1, maxLength: 40 }),
      tamper: fc.constantFrom("none" as const, "payload" as const, "sig" as const),
      secretMode: fc.constantFrom("same" as const, "wrong" as const, "rotated" as const),
    }),
    states: ["valid", "tampered", "wrong-secret", "rotated"],
    measured: [],
    runs: 80,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "clean round-trip",
        enters: ["valid"],
        build: () => ({ sub: "user_123", tamper: "none", secretMode: "same" }),
      },
      {
        name: "tampered signature rejected",
        enters: ["tampered"],
        build: () => ({ sub: "user_123", tamper: "sig", secretMode: "same" }),
      },
      {
        name: "wrong secret rejected",
        enters: ["wrong-secret"],
        build: () => ({ sub: "user_123", tamper: "none", secretMode: "wrong" }),
      },
      {
        name: "rotated previousSecret accepted",
        enters: ["rotated"],
        build: () => ({ sub: "user_123", tamper: "none", secretMode: "rotated" }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => ({ shouldVerify: h.tamper === "none" && h.secretMode !== "wrong" }),
  reached: (h) => [
    ...(h.tamper !== "none" ? ["tampered"] : []),
    ...(h.tamper === "none" && h.secretMode === "same" ? ["valid"] : []),
    ...(h.tamper === "none" && h.secretMode === "wrong" ? ["wrong-secret"] : []),
    ...(h.tamper === "none" && h.secretMode === "rotated" ? ["rotated"] : []),
  ],
  driver: async (h, observe) => {
    const issueOpts = { cookieName: "sid", secret: SECRET_A }
    let token = await issueSession(issueOpts, h.sub)
    if (h.tamper !== "none") {
      const [p, s] = token.split(".")
      if (!p || !s) throw new Error("issued token missing payload or signature segment")
      const flip = (str: string) => (str[0] === "A" ? "B" : "A") + str.slice(1)
      token = h.tamper === "payload" ? `${flip(p)}.${s}` : `${p}.${flip(s)}`
    }
    const verifyOpts =
      h.secretMode === "same"
        ? { cookieName: "sid", secret: SECRET_A }
        : h.secretMode === "wrong"
          ? { cookieName: "sid", secret: SECRET_B }
          : { cookieName: "sid", secret: SECRET_B, previousSecrets: [SECRET_A] }
    const verified = await verifySession(token, verifyOpts)
    observe("session", {
      verifiedSub: verified?.sub ?? null,
      strictNull: verified === null,
    })
  },
  check: (h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "session")?.value as
      | { verifiedSub: string | null; strictNull: boolean }
      | undefined
    if (!actual) return violation("session", "missing observation", "session integrity")
    if (expected.shouldVerify && (actual.verifiedSub !== h.sub || actual.strictNull)) {
      return violation(
        "session",
        "valid token failed to verify to exact sub",
        "session integrity",
        {
          actual,
          expectedSub: h.sub,
        },
      )
    }
    if (!expected.shouldVerify && (actual.verifiedSub !== null || !actual.strictNull)) {
      return violation("session", "invalid/tampered token was accepted", "session integrity", {
        actual,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "tampered token accepted detected",
      law: "session integrity",
      history: { constructed: "tampered signature rejected" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "session"
            ? { ...o, value: { verifiedSub: "user_123", strictNull: false } }
            : o,
        ),
    },
  ],
})

// ── Law 2: checkSession strict null on empty and malformed payloads ──────────

type CheckSessionCase =
  | "empty-undefined"
  | "empty-null"
  | "empty-string"
  | "signed-bad-json"
  | "signed-null-json"
  | "signed-wrong-version"
  | "signed-string-exp"
  | "signed-malformed-exp-iat"
  | "signed-expired"
  | "valid-current"
  | "valid-rotated"

type CheckSessionHistory = {
  kind: CheckSessionCase
  sub: string
}

type CheckSessionExpected = {
  strictNull: boolean
  strictUndefined: boolean
  sub: string | null
  hasResigned: boolean
}

function modelCheckSession(h: CheckSessionHistory): CheckSessionExpected {
  if (h.kind === "valid-current") {
    return { strictNull: false, strictUndefined: false, sub: h.sub, hasResigned: false }
  }
  if (h.kind === "valid-rotated") {
    return { strictNull: false, strictUndefined: false, sub: h.sub, hasResigned: true }
  }
  return { strictNull: true, strictUndefined: false, sub: null, hasResigned: false }
}

oracleProperty<CheckSessionHistory, CheckSessionHistory, CheckSessionExpected>({
  id: "server-session/checkSession strict null on empty and malformed payloads",
  owns: ["packages/server/src/auth/session.ts#checkSession"],
  law: {
    statement:
      "checkSession returns strictly null (never undefined) for missing/empty tokens and for validly-signed tokens with malformed JSON, null payload, wrong version, non-numeric/malformed exp/iat, or expired timestamps; valid tokens return the payload and resigned copy only on rotated keys.",
    authority: "packages/server/src/auth/session.ts#checkSession",
    limits: "Signs malformed payloads with the active HMAC secret to reach post-signature checks.",
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom<CheckSessionCase>(
        "empty-undefined",
        "empty-null",
        "empty-string",
        "signed-bad-json",
        "signed-null-json",
        "signed-wrong-version",
        "signed-string-exp",
        "signed-malformed-exp-iat",
        "signed-expired",
        "valid-current",
        "valid-rotated",
      ),
      sub: fc.string({ minLength: 1, maxLength: 32 }),
    }),
    states: [
      "empty-undefined",
      "empty-null",
      "empty-string",
      "signed-bad-json",
      "signed-null-json",
      "signed-wrong-version",
      "signed-string-exp",
      "signed-malformed-exp-iat",
      "signed-expired",
      "valid-current",
      "valid-rotated",
    ],
    measured: [],
    runs: 110,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "undefined token returns strict null",
        enters: ["empty-undefined"],
        build: () => ({ kind: "empty-undefined", sub: "user_123" }),
      },
      {
        name: "null token returns strict null",
        enters: ["empty-null"],
        build: () => ({ kind: "empty-null", sub: "user_123" }),
      },
      {
        name: "empty string token returns strict null",
        enters: ["empty-string"],
        build: () => ({ kind: "empty-string", sub: "user_123" }),
      },
      {
        name: "signed non-JSON body returns strict null",
        enters: ["signed-bad-json"],
        build: () => ({ kind: "signed-bad-json", sub: "user_123" }),
      },
      {
        name: "signed null JSON payload returns strict null",
        enters: ["signed-null-json"],
        build: () => ({ kind: "signed-null-json", sub: "user_123" }),
      },
      {
        name: "signed wrong version payload returns strict null",
        enters: ["signed-wrong-version"],
        build: () => ({ kind: "signed-wrong-version", sub: "user_123" }),
      },
      {
        name: "signed payload with string exp returns strict null",
        enters: ["signed-string-exp"],
        build: () => ({ kind: "signed-string-exp", sub: "user_123" }),
      },
      {
        name: "signed payload with malformed exp and iat returns strict null",
        enters: ["signed-malformed-exp-iat"],
        build: () => ({ kind: "signed-malformed-exp-iat", sub: "user_123" }),
      },
      {
        name: "signed expired payload returns strict null",
        enters: ["signed-expired"],
        build: () => ({ kind: "signed-expired", sub: "user_123" }),
      },
      {
        name: "valid current token returns payload without resigned",
        enters: ["valid-current"],
        build: () => ({ kind: "valid-current", sub: "user_123" }),
      },
      {
        name: "valid rotated token returns payload with resigned",
        enters: ["valid-rotated"],
        build: () => ({ kind: "valid-rotated", sub: "user_123" }),
      },
    ],
  },
  resolve: (h) => h,
  model: modelCheckSession,
  reached: (h) => [h.kind],
  driver: async (h, observe) => {
    const now = Math.floor(Date.now() / 1000)
    const signRaw = async (raw: string, secret = SECRET_A) => {
      const body = b64urlStr(raw)
      return `${body}.${await hmacSha256(secret, body)}`
    }

    let token: string | null | undefined
    let opts: { cookieName: string; secret: string; previousSecrets?: string[] } = {
      cookieName: "sid",
      secret: SECRET_A,
    }

    switch (h.kind) {
      case "empty-undefined":
        token = undefined
        break
      case "empty-null":
        token = null
        break
      case "empty-string":
        token = ""
        break
      case "signed-bad-json":
        token = await signRaw("{not-valid-json")
        break
      case "signed-null-json":
        token = await signRaw("null")
        break
      case "signed-wrong-version":
        token = await signRaw(JSON.stringify({ v: 2, iat: now, exp: now + 3600, sub: h.sub }))
        break
      case "signed-string-exp":
        token = await signRaw(
          JSON.stringify({ v: 1, iat: now, exp: String(now + 3600), sub: h.sub }),
        )
        break
      case "signed-malformed-exp-iat":
        token = await signRaw(JSON.stringify({ v: 1, iat: "not-a-num", exp: null, sub: h.sub }))
        break
      case "signed-expired":
        token = await signRaw(JSON.stringify({ v: 1, iat: now - 120, exp: now - 10, sub: h.sub }))
        break
      case "valid-current":
        token = await issueSession(opts, h.sub)
        break
      case "valid-rotated":
        token = await issueSession({ cookieName: "sid", secret: SECRET_A }, h.sub)
        opts = { cookieName: "sid", secret: SECRET_B, previousSecrets: [SECRET_A] }
        break
    }

    const res = await checkSession(token, opts)
    observe("check", {
      strictNull: res === null,
      strictUndefined: res === undefined,
      sub: res?.payload.sub ?? null,
      hasResigned: typeof res?.resigned === "string",
    } satisfies CheckSessionExpected)
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "check")?.value as
      | CheckSessionExpected
      | undefined
    if (!actual) return violation("check", "missing observation", "checkSession strict null")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation(
        "check",
        "checkSession result diverged from model",
        "checkSession strict null",
        { actual, expected },
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "returning undefined for empty token detected",
      law: "checkSession strict null",
      history: { constructed: "empty string token returns strict null" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "check"
            ? {
                ...o,
                value: {
                  strictNull: false,
                  strictUndefined: true,
                  sub: null,
                  hasResigned: false,
                },
              }
            : o,
        ),
    },
    {
      name: "accepting non-numeric exp payload detected",
      law: "checkSession strict null",
      history: { constructed: "signed payload with string exp returns strict null" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "check"
            ? {
                ...o,
                value: {
                  strictNull: false,
                  strictUndefined: false,
                  sub: "user_123",
                  hasResigned: false,
                },
              }
            : o,
        ),
    },
  ],
})

// ── Law 3: Cookie extraction round-trip, strict null, and Max-Age ───────────

type CookieHeaderMode =
  | "clean"
  | "with-prefix-noise"
  | "missing-undefined"
  | "missing-null"
  | "missing-empty"
  | "missing-other-cookies"

type MaxAgeMode =
  | "default-ttl"
  | "opts-ttl"
  | "explicit-max-age"
  | "explicit-zero-overrides-opts"
  | "negative-clamped"

type CookieHistory = {
  cookieName: string
  token: string
  headerMode: CookieHeaderMode
  maxAgeMode: MaxAgeMode
  ttlSeconds: number
  explicitMaxAge: number
  negativeMaxAge: number
}

type CookieExpected = {
  got: string | null
  gotStrictNull: boolean
  gotStrictUndefined: boolean
  hasHttpOnly: boolean
  hasSecure: boolean
  maxAgeAttr: string
}

function modelCookie(h: CookieHistory): CookieExpected {
  const isPresent = h.headerMode === "clean" || h.headerMode === "with-prefix-noise"
  const rawMaxAge =
    h.maxAgeMode === "default-ttl"
      ? DEFAULT_TTL
      : h.maxAgeMode === "opts-ttl"
        ? h.ttlSeconds
        : h.maxAgeMode === "explicit-max-age"
          ? h.explicitMaxAge
          : h.maxAgeMode === "explicit-zero-overrides-opts"
            ? 0
            : h.negativeMaxAge
  return {
    got: isPresent ? h.token : null,
    gotStrictNull: !isPresent,
    gotStrictUndefined: false,
    hasHttpOnly: true,
    hasSecure: true,
    maxAgeAttr: `Max-Age=${Math.max(0, rawMaxAge)}`,
  }
}

oracleProperty<CookieHistory, CookieHistory, CookieExpected>({
  id: "server-session/cookie header extraction round-trip",
  owns: [
    "packages/server/src/auth/session.ts#sessionCookie",
    "packages/server/src/auth/session.ts#readSessionCookie",
  ],
  law: {
    statement:
      "sessionCookie emits HttpOnly, Secure, and Max-Age=Math.max(0, maxAgeSeconds ?? opts.ttlSeconds ?? DEFAULT_TTL); readSessionCookie recovers the exact token even with overlapping sibling cookies and returns strictly null (never undefined) for undefined, null, empty, or absent cookie headers.",
    authority: "packages/server/src/auth/session.ts#sessionCookie, #readSessionCookie",
    limits: "Token values exclude semicolons and whitespace per RFC 6265.",
  },
  histories: {
    arbitrary: fc.record({
      cookieName: fc.constantFrom("sid", "dk_session", "auth"),
      token: fc.stringMatching(/^[A-Za-z0-9._=-]{4,32}$/),
      headerMode: fc.constantFrom<CookieHeaderMode>(
        "clean",
        "with-prefix-noise",
        "missing-undefined",
        "missing-null",
        "missing-empty",
        "missing-other-cookies",
      ),
      maxAgeMode: fc.constantFrom<MaxAgeMode>(
        "default-ttl",
        "opts-ttl",
        "explicit-max-age",
        "explicit-zero-overrides-opts",
        "negative-clamped",
      ),
      ttlSeconds: fc.integer({ min: 1, max: 86_400 }),
      explicitMaxAge: fc.integer({ min: 1, max: 86_400 }),
      negativeMaxAge: fc.integer({ min: -10_000, max: -1 }),
    }),
    states: [
      "clean",
      "with-prefix-noise",
      "missing-undefined",
      "missing-null",
      "missing-empty",
      "missing-other-cookies",
      "default-ttl",
      "opts-ttl",
      "explicit-max-age",
      "explicit-zero-overrides-opts",
      "negative-clamped",
    ],
    measured: [],
    runs: 100,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "plain cookie with default TTL",
        enters: ["clean", "default-ttl"],
        build: () => ({
          cookieName: "sid",
          token: "abc.def=1",
          headerMode: "clean",
          maxAgeMode: "default-ttl",
          ttlSeconds: 3600,
          explicitMaxAge: 600,
          negativeMaxAge: -30,
        }),
      },
      {
        name: "overlapping prefix sibling cookie with opts ttlSeconds",
        enters: ["with-prefix-noise", "opts-ttl"],
        build: () => ({
          cookieName: "sid",
          token: "abc.def=1",
          headerMode: "with-prefix-noise",
          maxAgeMode: "opts-ttl",
          ttlSeconds: 7200,
          explicitMaxAge: 600,
          negativeMaxAge: -30,
        }),
      },
      {
        name: "undefined Cookie header returns strict null with explicit maxAgeSeconds",
        enters: ["missing-undefined", "explicit-max-age"],
        build: () => ({
          cookieName: "sid",
          token: "abc.def=1",
          headerMode: "missing-undefined",
          maxAgeMode: "explicit-max-age",
          ttlSeconds: 7200,
          explicitMaxAge: 900,
          negativeMaxAge: -30,
        }),
      },
      {
        name: "empty string Cookie header returns strict null with zero maxAgeSeconds",
        enters: ["missing-empty", "explicit-zero-overrides-opts"],
        build: () => ({
          cookieName: "sid",
          token: "abc.def=1",
          headerMode: "missing-empty",
          maxAgeMode: "explicit-zero-overrides-opts",
          ttlSeconds: 7200,
          explicitMaxAge: 900,
          negativeMaxAge: -30,
        }),
      },
      {
        name: "null Cookie header returns strict null with negative maxAge clamped to zero",
        enters: ["missing-null", "negative-clamped"],
        build: () => ({
          cookieName: "sid",
          token: "abc.def=1",
          headerMode: "missing-null",
          maxAgeMode: "negative-clamped",
          ttlSeconds: 7200,
          explicitMaxAge: 900,
          negativeMaxAge: -42,
        }),
      },
      {
        name: "non-matching Cookie header returns strict null",
        enters: ["missing-other-cookies", "default-ttl"],
        build: () => ({
          cookieName: "sid",
          token: "abc.def=1",
          headerMode: "missing-other-cookies",
          maxAgeMode: "default-ttl",
          ttlSeconds: 7200,
          explicitMaxAge: 900,
          negativeMaxAge: -42,
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: modelCookie,
  reached: (h) => [h.headerMode, h.maxAgeMode],
  driver: (h, observe) => {
    const opts =
      h.maxAgeMode === "default-ttl"
        ? { cookieName: h.cookieName, secret: SECRET_A }
        : { cookieName: h.cookieName, secret: SECRET_A, ttlSeconds: h.ttlSeconds }

    const maxAgeArg =
      h.maxAgeMode === "explicit-max-age"
        ? h.explicitMaxAge
        : h.maxAgeMode === "explicit-zero-overrides-opts"
          ? 0
          : h.maxAgeMode === "negative-clamped"
            ? h.negativeMaxAge
            : undefined

    const setHeader =
      maxAgeArg !== undefined
        ? sessionCookie(h.token, opts, maxAgeArg)
        : sessionCookie(h.token, opts)

    const parts = setHeader.split("; ")
    const pair = parts[0] ?? ""
    const maxAgeAttr = parts.find((p) => p.startsWith("Max-Age=")) ?? ""

    let cookieHeader: string | null | undefined
    switch (h.headerMode) {
      case "clean":
        cookieHeader = pair
        break
      case "with-prefix-noise":
        cookieHeader = `other_${h.cookieName}=wrong; ${pair}; extra=1`
        break
      case "missing-undefined":
        cookieHeader = undefined
        break
      case "missing-null":
        cookieHeader = null
        break
      case "missing-empty":
        cookieHeader = ""
        break
      case "missing-other-cookies":
        cookieHeader = `other_${h.cookieName}=wrong; extra=1`
        break
    }

    const got = readSessionCookie(cookieHeader, opts)
    observe("cookie", {
      got,
      gotStrictNull: got === null,
      gotStrictUndefined: got === undefined,
      hasHttpOnly: parts.includes("HttpOnly"),
      hasSecure: parts.includes("Secure"),
      maxAgeAttr,
    } satisfies CookieExpected)
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "cookie")?.value as CookieExpected | undefined
    if (!actual) return violation("cookie", "missing observation", "cookie round-trip")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation(
        "cookie",
        "cookie extraction, strict null, or Max-Age attributes failed",
        "cookie round-trip",
        {
          actual,
          expected,
        },
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "wrong cookie extracted detected",
      law: "cookie round-trip",
      history: { constructed: "overlapping prefix sibling cookie with opts ttlSeconds" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "cookie"
            ? {
                ...o,
                value: {
                  got: "wrong",
                  gotStrictNull: false,
                  gotStrictUndefined: false,
                  hasHttpOnly: true,
                  hasSecure: true,
                  maxAgeAttr: "Max-Age=7200",
                },
              }
            : o,
        ),
    },
    {
      name: "wrong Max-Age attribute detected",
      law: "cookie round-trip",
      history: { constructed: "plain cookie with default TTL" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "cookie"
            ? {
                ...o,
                value: {
                  got: "abc.def=1",
                  gotStrictNull: false,
                  gotStrictUndefined: false,
                  hasHttpOnly: true,
                  hasSecure: true,
                  maxAgeAttr: "Max-Age=999",
                },
              }
            : o,
        ),
    },
    {
      name: "undefined instead of null on empty Cookie header detected",
      law: "cookie round-trip",
      history: {
        constructed: "empty string Cookie header returns strict null with zero maxAgeSeconds",
      },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "cookie"
            ? {
                ...o,
                value: {
                  got: null,
                  gotStrictNull: false,
                  gotStrictUndefined: true,
                  hasHttpOnly: true,
                  hasSecure: true,
                  maxAgeAttr: "Max-Age=0",
                },
              }
            : o,
        ),
    },
  ],
})

// ── Law 3: timingSafeEqual === (a === b) ─────────────────────────────────────

type EqHistory = { a: string; b: string; same: boolean }

oracleProperty<EqHistory, EqHistory, { expected: boolean }>({
  id: "server-session/timingSafeEqual matches string equality",
  owns: ["packages/server/src/auth/session.ts#timingSafeEqual"],
  law: {
    statement: "timingSafeEqual(a, b) returns true if and only if a === b for all strings.",
    authority: "packages/server/src/auth/session.ts#timingSafeEqual",
    limits: "Checks functional equivalence, not microsecond timing variance.",
  },
  histories: {
    arbitrary: fc.record({
      a: fc.string({ maxLength: 32 }),
      b: fc.string({ maxLength: 32 }),
      same: fc.boolean(),
    }),
    states: ["equal", "different"],
    measured: [],
    runs: 80,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "equal strings",
        enters: ["equal"],
        build: () => ({ a: "secret", b: "secret", same: true }),
      },
      {
        name: "different strings",
        enters: ["different"],
        build: () => ({ a: "secret", b: "other", same: false }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => {
    const rhs = h.same ? h.a : h.b
    return { expected: h.a === rhs }
  },
  reached: (h) => {
    const rhs = h.same ? h.a : h.b
    return [h.a === rhs ? "equal" : "different"]
  },
  driver: (h, observe) => {
    const rhs = h.same ? h.a : h.b
    observe("eq", { got: timingSafeEqual(h.a, rhs) })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "eq")?.value as { got: boolean } | undefined
    if (!actual) return violation("eq", "missing observation", "timingSafeEqual")
    if (actual.got !== expected.expected) {
      return violation("eq", "timingSafeEqual diverged from ===", "timingSafeEqual", {
        actual,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "inverted equality detected",
      law: "timingSafeEqual",
      history: { constructed: "equal strings" },
      corrupt: (t) => t.map((o) => (o.checkpoint === "eq" ? { ...o, value: { got: false } } : o)),
    },
  ],
})
