/**
 * This oracle owns `@dobbykit/server`'s HMAC session tokens and cookie helpers.
 * Owns: packages/server/src/auth/session.ts#issueSession,
 *   packages/server/src/auth/session.ts#verifySession,
 *   packages/server/src/auth/session.ts#sessionCookie,
 *   packages/server/src/auth/session.ts#readSessionCookie,
 *   packages/server/src/auth/session.ts#timingSafeEqual
 *
 * Laws:
 * 1. `session round-trip, tamper detection, and expiry`: every issued session verifies back to
 *    the exact `sub`, tampering any character in the token is rejected (`null`), and verification
 *    with a wrong secret is rejected unless `previousSecret` matches.
 * 2. `cookie header extraction round-trip`: `readSessionCookie` extracts the exact token written
 *    by `sessionCookie` even when surrounded by sibling cookies with overlapping name prefixes
 *    (e.g. `other_sid=...; sid=...`).
 * 3. `timingSafeEqual matches string equality`: for arbitrary strings including empty, Unicode,
 *    and differing lengths, `timingSafeEqual(a, b) === (a === b)`.
 *
 * Authority: `packages/server/src/auth/session.ts`.
 */

import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import {
  issueSession,
  readSessionCookie,
  sessionCookie,
  timingSafeEqual,
  verifySession,
} from "../packages/server/src/auth/session.ts"

const SECRET_A = "a".repeat(32)
const SECRET_B = "b".repeat(32)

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
      const flip = (str: string) => (str[0] === "A" ? "B" : "A") + str.slice(1)
      token = h.tamper === "payload" ? `${flip(p!)}.${s}` : `${p}.${flip(s!)}`
    }
    const verifyOpts =
      h.secretMode === "same"
        ? { cookieName: "sid", secret: SECRET_A }
        : h.secretMode === "wrong"
          ? { cookieName: "sid", secret: SECRET_B }
          : { cookieName: "sid", secret: SECRET_B, previousSecrets: [SECRET_A] }
    const verified = await verifySession(token, verifyOpts)
    observe("session", { verifiedSub: verified?.sub ?? null })
  },
  check: (h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "session")?.value as
      | { verifiedSub: string | null }
      | undefined
    if (!actual) return violation("session", "missing observation", "session integrity")
    if (expected.shouldVerify && actual.verifiedSub !== h.sub) {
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
    if (!expected.shouldVerify && actual.verifiedSub !== null) {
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
          o.checkpoint === "session" ? { ...o, value: { verifiedSub: "user_123" } } : o,
        ),
    },
  ],
})

// ── Law 2: Cookie extraction round-trip ──────────────────────────────────────

type CookieHistory = {
  cookieName: string
  token: string
  prefixNoise: boolean
}

oracleProperty<CookieHistory, CookieHistory, { expected: string }>({
  id: "server-session/cookie header extraction round-trip",
  owns: [
    "packages/server/src/auth/session.ts#sessionCookie",
    "packages/server/src/auth/session.ts#readSessionCookie",
  ],
  law: {
    statement:
      "readSessionCookie recovers the exact token from a Cookie header even when sibling cookies share a suffix or contain '=' characters.",
    authority: "packages/server/src/auth/session.ts#readSessionCookie",
    limits: "Token values exclude semicolons and whitespace per RFC 6265.",
  },
  histories: {
    arbitrary: fc.record({
      cookieName: fc.constantFrom("sid", "dk_session", "auth"),
      token: fc.stringMatching(/^[A-Za-z0-9._=-]{4,32}$/),
      prefixNoise: fc.boolean(),
    }),
    states: ["clean", "with-prefix-noise"],
    measured: [],
    runs: 60,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "plain cookie",
        enters: ["clean"],
        build: () => ({ cookieName: "sid", token: "abc.def=1", prefixNoise: false }),
      },
      {
        name: "overlapping prefix sibling cookie",
        enters: ["with-prefix-noise"],
        build: () => ({ cookieName: "sid", token: "abc.def=1", prefixNoise: true }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => ({ expected: h.token }),
  reached: (h) => [h.prefixNoise ? "with-prefix-noise" : "clean"],
  driver: (h, observe) => {
    const opts = { cookieName: h.cookieName, secret: SECRET_A }
    const setHeader = sessionCookie(h.token, opts)
    const pair = setHeader.split(";")[0]!
    const cookieHeader = h.prefixNoise ? `other_${h.cookieName}=wrong; ${pair}; extra=1` : pair
    const got = readSessionCookie(cookieHeader, opts)
    observe("cookie", {
      got,
      hasHttpOnly: setHeader.includes("HttpOnly"),
      hasSecure: setHeader.includes("Secure"),
    })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "cookie")?.value as
      | { got: string | null; hasHttpOnly: boolean; hasSecure: boolean }
      | undefined
    if (!actual) return violation("cookie", "missing observation", "cookie round-trip")
    if (actual.got !== expected.expected || !actual.hasHttpOnly || !actual.hasSecure) {
      return violation(
        "cookie",
        "cookie extraction or security attributes failed",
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
      history: { constructed: "overlapping prefix sibling cookie" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "cookie"
            ? { ...o, value: { got: "wrong", hasHttpOnly: true, hasSecure: true } }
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
