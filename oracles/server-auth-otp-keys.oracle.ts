/**
 * This oracle owns `@dobbykit/server`'s phone OTP authentication flow and API key lifecycle
 * (`otp.ts` and `api-keys.ts`).
 * Owns: packages/server/src/auth/otp.ts#devSmsSender,
 *   packages/server/src/auth/otp.ts#normalizePhone,
 *   packages/server/src/auth/otp.ts#maskPhone,
 *   packages/server/src/auth/otp.ts#requestPhoneOtp,
 *   packages/server/src/auth/otp.ts#verifyPhoneOtp,
 *   packages/server/src/auth/api-keys.ts#kvApiKeyStore,
 *   packages/server/src/auth/api-keys.ts#createApiKey,
 *   packages/server/src/auth/api-keys.ts#listApiKeys,
 *   packages/server/src/auth/api-keys.ts#revokeApiKey,
 *   packages/server/src/auth/api-keys.ts#verifyApiKey
 *
 * Laws:
 * 1. `phone normalization, masking, and devSmsSender env guard`: `normalizePhone` canonicalizes
 *    valid Indian national numbers and E.164 international numbers, rejects invalid +91 prefixes
 *    and malformed strings, and is idempotent; `maskPhone` hides middle digits (`****` for <=7);
 *    `devSmsSender` throws in production/staging and logs in local/development.
 * 2. `OTP lifecycle, single-use, attempt cap, and rate limits`: `requestPhoneOtp` enforces IP and
 *    per-phone rate limits and never stores plaintext codes in KV; `verifyPhoneOtp` enforces per-IP
 *    verify caps before checking the code, destroys the code on the `maxAttempts`-th wrong guess,
 *    and consumes a valid code on first use (second verify returns `CODE_EXPIRED`), both with and
 *    without `kv.incr`.
 * 3. `API key CRUD, prefix validation, tenant isolation, and hash secrecy`: `createApiKey` validates
 *    prefixes, deduplicates scopes, caps name length at 100, and omits `hash` from returned and
 *    listed info; `listApiKeys` is tenant-isolated and prunes expired keys; `revokeApiKey` rejects
 *    cross-tenant deletion.
 * 4. `API key verification, scope enforcement, and touch-vs-revoke safety`: `verifyApiKey` distinguishes
 *    `missing`, `invalid`, `insufficient_scope`, and `{ ok: true }`, throttles `touch` by
 *    `touchEverySeconds`, and a `touch` after `delete` never resurrects the revoked key.
 *
 * Authority: `packages/server/src/auth/otp.ts`, `packages/server/src/auth/api-keys.ts`.
 */

import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { type KeyValue, memoryKv } from "../packages/server/src/adapters/index.ts"
import {
  createApiKey,
  kvApiKeyStore,
  listApiKeys,
  revokeApiKey,
  verifyApiKey,
} from "../packages/server/src/auth/api-keys.ts"
import {
  devSmsSender,
  maskPhone,
  normalizePhone,
  requestPhoneOtp,
  verifyPhoneOtp,
} from "../packages/server/src/auth/otp.ts"
import { memoryStore } from "../packages/server/src/middleware/rate-limit.ts"

const OTP_SECRET = "s".repeat(32)

// ── Law 1: Phone normalization, masking, and devSmsSender env guard ──────────

type PhoneCase =
  | "indian-national"
  | "indian-invalid"
  | "international-e164"
  | "malformed"
  | "mask-short"
  | "mask-long"
  | "dev-blocked-prod"

type PhoneHistory = {
  scenario: PhoneCase
  digits: string
  env: "local" | "development" | "staging" | "production"
}

type PhoneExpected = {
  normalizedValid: boolean
  idempotent: boolean
  maskValid: boolean
  devSenderThrew: boolean
}

oracleProperty<PhoneHistory, PhoneHistory, PhoneExpected>({
  id: "server-auth-otp-keys/phone normalization, masking, and devSmsSender env guard",
  owns: [
    "packages/server/src/auth/otp.ts#normalizePhone",
    "packages/server/src/auth/otp.ts#maskPhone",
    "packages/server/src/auth/otp.ts#devSmsSender",
  ],
  law: {
    statement:
      "normalizePhone canonicalizes valid Indian and international numbers idempotently and rejects invalid +91/malformed inputs; maskPhone masks middle digits; devSmsSender throws in production/staging.",
    authority: "packages/server/src/auth/otp.ts",
    limits: "Exercises representative Indian, US/international, and malformed phone inputs.",
  },
  histories: {
    arbitrary: fc.record({
      scenario: fc.constantFrom<PhoneCase>(
        "indian-national",
        "indian-invalid",
        "international-e164",
        "malformed",
        "mask-short",
        "mask-long",
        "dev-blocked-prod",
      ),
      digits: fc.constantFrom("9876543210", "8123456789", "6000012345"),
      env: fc.constantFrom(
        "local" as const,
        "development" as const,
        "staging" as const,
        "production" as const,
      ),
    }),
    states: [
      "indian-national",
      "indian-invalid",
      "international-e164",
      "malformed",
      "mask-short",
      "mask-long",
      "dev-blocked-prod",
    ],
    measured: [],
    runs: 50,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "indian national formatted",
        enters: ["indian-national"],
        build: () => ({ scenario: "indian-national", digits: "9876543210", env: "local" }),
      },
      {
        name: "indian invalid starting digit",
        enters: ["indian-invalid"],
        build: () => ({ scenario: "indian-invalid", digits: "9876543210", env: "local" }),
      },
      {
        name: "international 00 prefix",
        enters: ["international-e164"],
        build: () => ({ scenario: "international-e164", digits: "9876543210", env: "local" }),
      },
      {
        name: "malformed letters rejected",
        enters: ["malformed"],
        build: () => ({ scenario: "malformed", digits: "9876543210", env: "local" }),
      },
      {
        name: "short phone masks to four stars",
        enters: ["mask-short"],
        build: () => ({ scenario: "mask-short", digits: "9876543210", env: "local" }),
      },
      {
        name: "long phone keeps prefix and last 4",
        enters: ["mask-long"],
        build: () => ({ scenario: "mask-long", digits: "9876543210", env: "development" }),
      },
      {
        name: "devSmsSender blocked in production",
        enters: ["dev-blocked-prod"],
        build: () => ({ scenario: "dev-blocked-prod", digits: "9876543210", env: "production" }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => {
    const devBlocked =
      h.scenario === "dev-blocked-prod" || h.env === "production" || h.env === "staging"
    if (h.scenario === "indian-invalid" || h.scenario === "malformed") {
      return {
        normalizedValid: false,
        idempotent: true,
        maskValid: true,
        devSenderThrew: devBlocked,
      }
    }
    return {
      normalizedValid: true,
      idempotent: true,
      maskValid: true,
      devSenderThrew: devBlocked,
    }
  },
  reached: (h) => [h.scenario],
  driver: async (h, observe) => {
    const raw =
      h.scenario === "indian-national"
        ? `0${h.digits.slice(0, 5)}-${h.digits.slice(5)}`
        : h.scenario === "indian-invalid"
          ? "+915123456789"
          : h.scenario === "international-e164"
            ? "001 (415) 555-2671"
            : h.scenario === "malformed"
              ? "not-a-phone"
              : `+91${h.digits}`

    const norm = normalizePhone(raw)
    const idempotent = norm === null ? true : normalizePhone(norm) === norm

    const maskInput = h.scenario === "mask-short" ? "+911234" : `+91${h.digits}`
    const masked = maskPhone(maskInput)
    const maskValid =
      h.scenario === "mask-short"
        ? masked === "****"
        : masked.startsWith("+91") &&
          masked.endsWith(h.digits.slice(-4)) &&
          masked.length === maskInput.length &&
          masked.includes("*")

    const envToUse = h.scenario === "dev-blocked-prod" ? "production" : h.env
    let devSenderThrew = false
    const logs: string[] = []
    try {
      const sender = devSmsSender({ appEnv: envToUse, log: (l) => logs.push(l) })
      await sender.send("+919876543210", "code 123456")
    } catch {
      devSenderThrew = true
    }

    observe("phone", {
      normalizedValid: norm !== null,
      idempotent,
      maskValid,
      devSenderThrew,
    })
  },
  check: (_h, obs, expected) => {
    const got = obs.find((o) => o.checkpoint === "phone")?.value as PhoneExpected | undefined
    if (!got) return violation("phone", "missing observation", "otp phone")
    if (JSON.stringify(got) !== JSON.stringify(expected)) {
      return violation("phone", "phone/mask/devSmsSender mismatch", "otp phone", { got, expected })
    }
    return pass
  },
  calibrations: [
    {
      name: "devSmsSender allowed in production detected",
      law: "otp phone",
      history: { constructed: "devSmsSender blocked in production" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "phone"
            ? { ...o, value: { ...(o.value as PhoneExpected), devSenderThrew: false } }
            : o,
        ),
    },
  ],
})

// ── Law 2: OTP lifecycle, single-use, attempt cap, and rate limits ───────────

type OtpScenario =
  | "valid-single-use"
  | "wrong-then-valid"
  | "max-attempts-destroyed"
  | "per-phone-rate-limited"
  | "per-ip-verify-limited"
  | "no-incr-kv"

type OtpHistory = {
  scenario: OtpScenario
  maxAttempts: number
  phoneSuffix: string
}

type OtpExpected = {
  plaintextInKv: boolean
  firstVerifyCode: string
  secondVerifyCode: string | null
  rateLimited: boolean
}

oracleProperty<OtpHistory, OtpHistory, OtpExpected>({
  id: "server-auth-otp-keys/OTP lifecycle, single-use, attempt cap, and rate limits",
  owns: [
    "packages/server/src/auth/otp.ts#requestPhoneOtp",
    "packages/server/src/auth/otp.ts#verifyPhoneOtp",
  ],
  law: {
    statement:
      "OTP codes are stored only as HMACs, verified single-use, destroyed at maxAttempts wrong guesses, and bounded by per-phone and per-IP rate limits across both incr and non-incr KV stores.",
    authority: "packages/server/src/auth/otp.ts#requestPhoneOtp and #verifyPhoneOtp",
    limits: "Uses memoryKv (and an incr-less wrapper) with memoryStore rate limiter.",
  },
  histories: {
    arbitrary: fc.record({
      scenario: fc.constantFrom<OtpScenario>(
        "valid-single-use",
        "wrong-then-valid",
        "max-attempts-destroyed",
        "per-phone-rate-limited",
        "per-ip-verify-limited",
        "no-incr-kv",
      ),
      maxAttempts: fc.integer({ min: 2, max: 4 }),
      phoneSuffix: fc.constantFrom("9876543210", "9123456780", "7000000001"),
    }),
    states: [
      "valid-single-use",
      "wrong-then-valid",
      "max-attempts-destroyed",
      "per-phone-rate-limited",
      "per-ip-verify-limited",
      "no-incr-kv",
    ],
    measured: [],
    runs: 50,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "valid code works once then expires",
        enters: ["valid-single-use"],
        build: () => ({
          scenario: "valid-single-use",
          maxAttempts: 3,
          phoneSuffix: "9876543210",
        }),
      },
      {
        name: "wrong guess then valid code succeeds",
        enters: ["wrong-then-valid"],
        build: () => ({
          scenario: "wrong-then-valid",
          maxAttempts: 3,
          phoneSuffix: "9876543210",
        }),
      },
      {
        name: "maxAttempts wrong guesses destroys code",
        enters: ["max-attempts-destroyed"],
        build: () => ({
          scenario: "max-attempts-destroyed",
          maxAttempts: 2,
          phoneSuffix: "9876543210",
        }),
      },
      {
        name: "per-phone request rate limit triggers",
        enters: ["per-phone-rate-limited"],
        build: () => ({
          scenario: "per-phone-rate-limited",
          maxAttempts: 3,
          phoneSuffix: "9123456780",
        }),
      },
      {
        name: "per-ip verify limit blocks before code check",
        enters: ["per-ip-verify-limited"],
        build: () => ({
          scenario: "per-ip-verify-limited",
          maxAttempts: 4,
          phoneSuffix: "7000000001",
        }),
      },
      {
        name: "kv without incr enforces maxAttempts",
        enters: ["no-incr-kv"],
        build: () => ({ scenario: "no-incr-kv", maxAttempts: 2, phoneSuffix: "9876543210" }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => {
    switch (h.scenario) {
      case "valid-single-use":
        return {
          plaintextInKv: false,
          firstVerifyCode: "OK",
          secondVerifyCode: "CODE_EXPIRED",
          rateLimited: false,
        }
      case "wrong-then-valid":
        return {
          plaintextInKv: false,
          firstVerifyCode: "INVALID_CODE",
          secondVerifyCode: "OK",
          rateLimited: false,
        }
      case "max-attempts-destroyed":
      case "no-incr-kv":
        return {
          plaintextInKv: false,
          firstVerifyCode: "TOO_MANY_ATTEMPTS",
          secondVerifyCode: "CODE_EXPIRED",
          rateLimited: false,
        }
      case "per-phone-rate-limited":
        return {
          plaintextInKv: false,
          firstVerifyCode: "OK",
          secondVerifyCode: null,
          rateLimited: true,
        }
      case "per-ip-verify-limited":
        return {
          plaintextInKv: false,
          firstVerifyCode: "TOO_MANY_ATTEMPTS",
          secondVerifyCode: null,
          rateLimited: false,
        }
    }
  },
  reached: (h) => [h.scenario],
  driver: async (h, observe) => {
    const rawMap = new Map<string, string>()
    const baseKv = memoryKv()
    const kv: KeyValue = {
      get: (k) => baseKv.get(k),
      set: async (k, v, o) => {
        rawMap.set(k, v)
        await baseKv.set(k, v, o)
      },
      delete: (k) => baseKv.delete(k),
      ...(h.scenario === "no-incr-kv"
        ? {}
        : { incr: (k, ttl) => baseKv.incr?.(k, ttl) ?? Promise.resolve(1) }),
    }
    let lastCode = ""
    const opts = {
      kv,
      secret: OTP_SECRET,
      rateLimit: memoryStore(),
      maxAttempts: h.maxAttempts,
      perPhone: { max: 2, windowSeconds: 60 },
      verifyFailuresPerIp: { max: 1, windowSeconds: 60 },
      sender: {
        async send(_to: string, msg: string) {
          const m = msg.match(/\b(\d{6})\b/)
          if (m?.[1]) lastCode = m[1]
        },
      },
    }

    const req1 = await requestPhoneOtp(opts, { phone: h.phoneSuffix, ip: "1.2.3.4" })
    const plaintextInKv = [...rawMap.values()].some((v) => lastCode && v.includes(lastCode))
    const wrongCode = lastCode === "000000" ? "111111" : "000000"

    let firstVerifyCode = ""
    let secondVerifyCode: string | null = null
    let rateLimited = !req1.ok

    if (h.scenario === "valid-single-use") {
      const v1 = await verifyPhoneOtp(opts, { phone: h.phoneSuffix, code: lastCode })
      const v2 = await verifyPhoneOtp(opts, { phone: h.phoneSuffix, code: lastCode })
      firstVerifyCode = v1.ok ? "OK" : v1.code
      secondVerifyCode = v2.ok ? "OK" : v2.code
    } else if (h.scenario === "wrong-then-valid") {
      const v1 = await verifyPhoneOtp(opts, { phone: h.phoneSuffix, code: wrongCode })
      const v2 = await verifyPhoneOtp(opts, { phone: h.phoneSuffix, code: lastCode })
      firstVerifyCode = v1.ok ? "OK" : v1.code
      secondVerifyCode = v2.ok ? "OK" : v2.code
    } else if (h.scenario === "max-attempts-destroyed" || h.scenario === "no-incr-kv") {
      let lastRes: Awaited<ReturnType<typeof verifyPhoneOtp>> = { ok: false, code: "INVALID_CODE" }
      for (let i = 0; i < h.maxAttempts; i++) {
        lastRes = await verifyPhoneOtp(opts, { phone: h.phoneSuffix, code: wrongCode })
      }
      firstVerifyCode = lastRes.ok ? "OK" : lastRes.code
      const after = await verifyPhoneOtp(opts, { phone: h.phoneSuffix, code: lastCode })
      secondVerifyCode = after.ok ? "OK" : after.code
    } else if (h.scenario === "per-phone-rate-limited") {
      await requestPhoneOtp(opts, { phone: h.phoneSuffix, ip: "1.2.3.5" })
      const req3 = await requestPhoneOtp(opts, { phone: h.phoneSuffix, ip: "1.2.3.6" })
      rateLimited = !req3.ok && req3.code === "RATE_LIMITED"
      const v1 = await verifyPhoneOtp(opts, { phone: h.phoneSuffix, code: lastCode })
      firstVerifyCode = v1.ok ? "OK" : v1.code
    } else if (h.scenario === "per-ip-verify-limited") {
      await verifyPhoneOtp(opts, { phone: h.phoneSuffix, code: wrongCode, ip: "9.9.9.9" })
      const v2 = await verifyPhoneOtp(opts, { phone: h.phoneSuffix, code: lastCode, ip: "9.9.9.9" })
      firstVerifyCode = v2.ok ? "OK" : v2.code
    }

    observe("otp", { plaintextInKv, firstVerifyCode, secondVerifyCode, rateLimited })
  },
  check: (_h, obs, expected) => {
    const got = obs.find((o) => o.checkpoint === "otp")?.value as OtpExpected | undefined
    if (!got) return violation("otp", "missing observation", "otp lifecycle")
    if (JSON.stringify(got) !== JSON.stringify(expected)) {
      return violation("otp", "OTP lifecycle diverged from model", "otp lifecycle", {
        got,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "reused OTP accepted twice detected",
      law: "otp lifecycle",
      history: { constructed: "valid code works once then expires" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "otp"
            ? { ...o, value: { ...(o.value as OtpExpected), secondVerifyCode: "OK" } }
            : o,
        ),
    },
  ],
})

// ── Law 3: API key CRUD, prefix validation, tenant isolation, hash secrecy ───

type KeyCrudCase =
  | "valid-create-list"
  | "invalid-prefix"
  | "cross-tenant-revoke-denied"
  | "owner-revoke-succeeds"
  | "expired-pruned"

type KeyCrudHistory = {
  scenario: KeyCrudCase
  prefix: string
}

type KeyCrudExpected = {
  threw: boolean
  hashLeaked: boolean
  revokeResult: boolean
  listedCount: number
  scopesDeduped: boolean
}

oracleProperty<KeyCrudHistory, KeyCrudHistory, KeyCrudExpected>({
  id: "server-auth-otp-keys/API key CRUD, prefix validation, tenant isolation, and hash secrecy",
  owns: [
    "packages/server/src/auth/api-keys.ts#kvApiKeyStore",
    "packages/server/src/auth/api-keys.ts#createApiKey",
    "packages/server/src/auth/api-keys.ts#listApiKeys",
    "packages/server/src/auth/api-keys.ts#revokeApiKey",
  ],
  law: {
    statement:
      "createApiKey enforces prefix format, deduplicates scopes, caps name length at 100, and never leaks hash; listApiKeys isolates tenants and prunes expired keys; revokeApiKey deletes only the owner's key.",
    authority: "packages/server/src/auth/api-keys.ts",
    limits: "Uses kvApiKeyStore(memoryKv()).",
  },
  histories: {
    arbitrary: fc.record({
      scenario: fc.constantFrom<KeyCrudCase>(
        "valid-create-list",
        "invalid-prefix",
        "cross-tenant-revoke-denied",
        "owner-revoke-succeeds",
        "expired-pruned",
      ),
      prefix: fc.constantFrom("app", "dk1", "mykey"),
    }),
    states: [
      "valid-create-list",
      "invalid-prefix",
      "cross-tenant-revoke-denied",
      "owner-revoke-succeeds",
      "expired-pruned",
    ],
    measured: [],
    runs: 50,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "create and list key without hash",
        enters: ["valid-create-list"],
        build: () => ({ scenario: "valid-create-list", prefix: "app" }),
      },
      {
        name: "invalid prefix rejected",
        enters: ["invalid-prefix"],
        build: () => ({ scenario: "invalid-prefix", prefix: "app" }),
      },
      {
        name: "cross tenant revoke denied",
        enters: ["cross-tenant-revoke-denied"],
        build: () => ({ scenario: "cross-tenant-revoke-denied", prefix: "dk1" }),
      },
      {
        name: "owner revoke removes key",
        enters: ["owner-revoke-succeeds"],
        build: () => ({ scenario: "owner-revoke-succeeds", prefix: "mykey" }),
      },
      {
        name: "expired key pruned on list",
        enters: ["expired-pruned"],
        build: () => ({ scenario: "expired-pruned", prefix: "app" }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => {
    switch (h.scenario) {
      case "valid-create-list":
        return {
          threw: false,
          hashLeaked: false,
          revokeResult: false,
          listedCount: 1,
          scopesDeduped: true,
        }
      case "invalid-prefix":
        return {
          threw: true,
          hashLeaked: false,
          revokeResult: false,
          listedCount: 0,
          scopesDeduped: true,
        }
      case "cross-tenant-revoke-denied":
        return {
          threw: false,
          hashLeaked: false,
          revokeResult: false,
          listedCount: 1,
          scopesDeduped: true,
        }
      case "owner-revoke-succeeds":
        return {
          threw: false,
          hashLeaked: false,
          revokeResult: true,
          listedCount: 0,
          scopesDeduped: true,
        }
      case "expired-pruned":
        return {
          threw: false,
          hashLeaked: false,
          revokeResult: false,
          listedCount: 0,
          scopesDeduped: true,
        }
    }
  },
  reached: (h) => [h.scenario],
  driver: async (h, observe) => {
    const store = kvApiKeyStore(memoryKv())
    let threw = false
    let hashLeaked = false
    let revokeResult = false
    let listedCount = 0
    let scopesDeduped = true

    if (h.scenario === "invalid-prefix") {
      try {
        await createApiKey(store, { sub: "u1", name: "k", prefix: "1bad" })
      } catch {
        threw = true
      }
    } else if (h.scenario === "expired-pruned") {
      await store.put({
        id: "exp-1",
        sub: "u1",
        name: "old",
        start: `${h.prefix}_123456`,
        hash: "deadbeef",
        scopes: ["read"],
        createdAt: Date.now() - 10_000,
        expiresAt: Date.now() - 1000,
        lastUsedAt: null,
      })
      const list = await listApiKeys(store, "u1")
      listedCount = list.length
    } else {
      const { key } = await createApiKey(store, {
        sub: "u1",
        name: "x".repeat(120),
        prefix: h.prefix,
        scopes: ["read", "read", "write"],
      })
      if ("hash" in key) hashLeaked = true
      scopesDeduped = key.scopes.length === 2 && key.name.length === 100
      if (h.scenario === "cross-tenant-revoke-denied") {
        revokeResult = await revokeApiKey(store, "u2", key.id)
      } else if (h.scenario === "owner-revoke-succeeds") {
        revokeResult = await revokeApiKey(store, "u1", key.id)
      }
      const list = await listApiKeys(store, "u1")
      if (list.some((item) => "hash" in item)) hashLeaked = true
      listedCount = list.length
    }

    observe("crud", { threw, hashLeaked, revokeResult, listedCount, scopesDeduped })
  },
  check: (_h, obs, expected) => {
    const got = obs.find((o) => o.checkpoint === "crud")?.value as KeyCrudExpected | undefined
    if (!got) return violation("crud", "missing observation", "api key crud")
    if (JSON.stringify(got) !== JSON.stringify(expected)) {
      return violation("crud", "api key CRUD mismatch", "api key crud", { got, expected })
    }
    return pass
  },
  calibrations: [
    {
      name: "cross-tenant revoke succeeding detected",
      law: "api key crud",
      history: { constructed: "cross tenant revoke denied" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "crud"
            ? {
                ...o,
                value: { ...(o.value as KeyCrudExpected), revokeResult: true, listedCount: 0 },
              }
            : o,
        ),
    },
  ],
})

// ── Law 4: API key verification, scope enforcement, and touch-vs-revoke ──────

type VerifyCase =
  | "missing-or-wrong-prefix"
  | "revoked-invalid"
  | "insufficient-scope"
  | "valid-touch-throttled"
  | "touch-after-revoke-no-resurrect"

type VerifyHistory = {
  scenario: VerifyCase
}

type VerifyExpected = {
  ok: boolean
  reason: string | null
  touchCount: number
  afterRevokeValid: boolean
}

oracleProperty<VerifyHistory, VerifyHistory, VerifyExpected>({
  id: "server-auth-otp-keys/API key verification, scope enforcement, and touch-vs-revoke safety",
  owns: [
    "packages/server/src/auth/api-keys.ts#verifyApiKey",
    "packages/server/src/auth/api-keys.ts#kvApiKeyStore",
  ],
  law: {
    statement:
      "verifyApiKey returns missing/invalid/insufficient_scope or ok, throttles touch calls by touchEverySeconds, and a touch racing or following a delete never resurrects the revoked key.",
    authority: "packages/server/src/auth/api-keys.ts#verifyApiKey and #kvApiKeyStore",
    limits: "Wraps kvApiKeyStore(memoryKv()) to count touch calls.",
  },
  histories: {
    arbitrary: fc.record({
      scenario: fc.constantFrom<VerifyCase>(
        "missing-or-wrong-prefix",
        "revoked-invalid",
        "insufficient-scope",
        "valid-touch-throttled",
        "touch-after-revoke-no-resurrect",
      ),
    }),
    states: [
      "missing-or-wrong-prefix",
      "revoked-invalid",
      "insufficient-scope",
      "valid-touch-throttled",
      "touch-after-revoke-no-resurrect",
    ],
    measured: [],
    runs: 40,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "wrong prefix returns missing",
        enters: ["missing-or-wrong-prefix"],
        build: () => ({ scenario: "missing-or-wrong-prefix" }),
      },
      {
        name: "revoked key returns invalid",
        enters: ["revoked-invalid"],
        build: () => ({ scenario: "revoked-invalid" }),
      },
      {
        name: "missing required scope rejected",
        enters: ["insufficient-scope"],
        build: () => ({ scenario: "insufficient-scope" }),
      },
      {
        name: "valid verify throttles touch",
        enters: ["valid-touch-throttled"],
        build: () => ({ scenario: "valid-touch-throttled" }),
      },
      {
        name: "touch after revoke does not resurrect key",
        enters: ["touch-after-revoke-no-resurrect"],
        build: () => ({ scenario: "touch-after-revoke-no-resurrect" }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => {
    switch (h.scenario) {
      case "missing-or-wrong-prefix":
        return { ok: false, reason: "missing", touchCount: 0, afterRevokeValid: false }
      case "revoked-invalid":
        return { ok: false, reason: "invalid", touchCount: 0, afterRevokeValid: false }
      case "insufficient-scope":
        return { ok: false, reason: "insufficient_scope", touchCount: 0, afterRevokeValid: false }
      case "valid-touch-throttled":
        return { ok: true, reason: null, touchCount: 1, afterRevokeValid: false }
      case "touch-after-revoke-no-resurrect":
        return { ok: false, reason: "invalid", touchCount: 1, afterRevokeValid: false }
    }
  },
  reached: (h) => [h.scenario],
  driver: async (h, observe) => {
    const base = kvApiKeyStore(memoryKv())
    let touchCount = 0
    const store = {
      ...base,
      async touch(r: Parameters<typeof base.touch>[0], at: number) {
        touchCount++
        await base.touch(r, at)
      },
    }
    const { token, key } = await createApiKey(store, {
      sub: "u1",
      name: "ci",
      prefix: "app",
      scopes: ["read"],
    })
    const headers = new Headers({ authorization: `Bearer ${token}` })

    let res: Awaited<ReturnType<typeof verifyApiKey>>
    let afterRevokeValid = false

    if (h.scenario === "missing-or-wrong-prefix") {
      res = await verifyApiKey(store, new Headers({ authorization: "Bearer other_abc" }), {
        prefix: "app",
      })
    } else if (h.scenario === "revoked-invalid") {
      await revokeApiKey(store, "u1", key.id)
      res = await verifyApiKey(store, headers, { prefix: "app" })
    } else if (h.scenario === "insufficient-scope") {
      res = await verifyApiKey(store, headers, { prefix: "app", scopes: ["read", "admin"] })
    } else if (h.scenario === "valid-touch-throttled") {
      const deferred: Promise<unknown>[] = []
      await verifyApiKey(store, headers, {
        prefix: "app",
        touchEverySeconds: 60,
        defer: (p) => deferred.push(p),
      })
      await Promise.all(deferred)
      res = await verifyApiKey(store, headers, { prefix: "app", touchEverySeconds: 60 })
    } else {
      const recList = await store.listByUser("u1")
      const rec = recList[0]
      await revokeApiKey(store, "u1", key.id)
      if (rec) await store.touch(rec, Date.now())
      res = await verifyApiKey(store, headers, { prefix: "app" })
      afterRevokeValid = res.ok
    }

    observe("verify", {
      ok: res.ok,
      reason: res.ok ? null : res.reason,
      touchCount,
      afterRevokeValid,
    })
  },
  check: (_h, obs, expected) => {
    const got = obs.find((o) => o.checkpoint === "verify")?.value as VerifyExpected | undefined
    if (!got) return violation("verify", "missing observation", "api key verify")
    if (JSON.stringify(got) !== JSON.stringify(expected)) {
      return violation("verify", "verifyApiKey diverged from model", "api key verify", {
        got,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "touch resurrecting revoked key detected",
      law: "api key verify",
      history: { constructed: "touch after revoke does not resurrect key" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "verify"
            ? {
                ...o,
                value: {
                  ...(o.value as VerifyExpected),
                  ok: true,
                  reason: null,
                  afterRevokeValid: true,
                },
              }
            : o,
        ),
    },
  ],
})
