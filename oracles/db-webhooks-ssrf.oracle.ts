/**
 * This oracle owns `@dobbykit/db`'s webhook SSRF protection (`assertWebhookUrl` and
 * `isPrivateAddress`): no loopback, RFC 1918, CGNAT, link-local, metadata, IPv6 private/mapped,
 * trailing-dot FQDN (`localhost.`), credentialed, or non-HTTPS URL may ever pass when
 * `allowPrivate` is false.
 * Owns: packages/db/src/webhooks.ts#assertWebhookUrl,
 *   packages/db/src/webhooks.ts#isPrivateAddress
 *
 * Laws:
 * 1. `isPrivateAddress rejects every reserved IPv4 and IPv6 range and malformed IP`: loopback,
 *    RFC 1918, CGNAT, link-local, multicast, IPv6 `::`/`::1`/`fc00::/7`/`fe80::/10`/mapped,
 *    and malformed addresses always return `true`; known public routable IPs return `false`.
 * 2. `assertWebhookUrl blocks SSRF hosts including trailing-dot FQDNs and credentials`:
 *    `localhost`, `localhost.`, `sub.localhost.`, `*.local`, `*.internal`, private IPs,
 *    non-https schemes, and userinfo URLs always throw when `allowPrivate` is false; clean
 *    public `https://` URLs pass.
 *
 * Authority: `packages/db/src/webhooks.ts` docstrings and OWASP SSRF prevention rules.
 */

import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { assertWebhookUrl, isPrivateAddress } from "../packages/db/src/webhooks.ts"

// ── Law 1: isPrivateAddress IPv4/IPv6 classification ─────────────────────────

type IpHistory =
  | { kind: "private-v4"; a: number; b: number; c: number; d: number }
  | { kind: "public-v4"; ip: string }
  | { kind: "private-v6"; ip: string }
  | { kind: "public-v6"; ip: string }
  | { kind: "malformed"; ip: string }

const PRIVATE_V4_ARB = fc.oneof(
  fc.record({
    kind: fc.constant("private-v4" as const),
    a: fc.constant(10),
    b: fc.integer({ min: 0, max: 255 }),
    c: fc.integer({ min: 0, max: 255 }),
    d: fc.integer({ min: 0, max: 255 }),
  }),
  fc.record({
    kind: fc.constant("private-v4" as const),
    a: fc.constant(127),
    b: fc.integer({ min: 0, max: 255 }),
    c: fc.integer({ min: 0, max: 255 }),
    d: fc.integer({ min: 0, max: 255 }),
  }),
  fc.record({
    kind: fc.constant("private-v4" as const),
    a: fc.constant(172),
    b: fc.integer({ min: 16, max: 31 }),
    c: fc.integer({ min: 0, max: 255 }),
    d: fc.integer({ min: 0, max: 255 }),
  }),
  fc.record({
    kind: fc.constant("private-v4" as const),
    a: fc.constant(192),
    b: fc.constant(168),
    c: fc.integer({ min: 0, max: 255 }),
    d: fc.integer({ min: 0, max: 255 }),
  }),
  fc.record({
    kind: fc.constant("private-v4" as const),
    a: fc.constant(169),
    b: fc.constant(254),
    c: fc.integer({ min: 0, max: 255 }),
    d: fc.integer({ min: 0, max: 255 }),
  }),
  fc.record({
    kind: fc.constant("private-v4" as const),
    a: fc.constant(100),
    b: fc.integer({ min: 64, max: 127 }),
    c: fc.integer({ min: 0, max: 255 }),
    d: fc.integer({ min: 0, max: 255 }),
  }),
)

const PUBLIC_V4 = [
  "1.1.1.1",
  "8.8.8.8",
  "93.184.216.34",
  "140.82.121.4",
  "172.32.0.1",
  "100.63.255.255",
] as const
const PRIVATE_V6 = [
  "::1",
  "::",
  "::ffff:127.0.0.1",
  "::ffff:169.254.169.254",
  "::ffff:7f00:1",
  "fc00::1",
  "fd12:3456::1",
  "fe80::1",
  "ff02::1",
] as const
const PUBLIC_V6 = ["2606:4700:4700::1111", "2001:4860:4860::8888"] as const
const MALFORMED_IPS = ["", "not-an-ip", "999.1.1.1", "1::2::3", "127.0.0.1.5"] as const

oracleProperty<IpHistory, IpHistory, { expectedPrivate: boolean }>({
  id: "db-webhooks-ssrf/isPrivateAddress classifies reserved and public IPs",
  owns: ["packages/db/src/webhooks.ts#isPrivateAddress"],
  law: {
    statement:
      "isPrivateAddress returns true for all private/loopback/link-local/CGNAT/reserved/mapped/malformed IPs and false for public routable IPv4/IPv6 addresses.",
    authority: "packages/db/src/webhooks.ts#isPrivateAddress",
    limits:
      "Tests generated private IPv4 ranges and representative public/private IPv6 and malformed addresses.",
  },
  histories: {
    arbitrary: fc.oneof(
      { weight: 4, arbitrary: PRIVATE_V4_ARB },
      {
        weight: 2,
        arbitrary: fc.record({
          kind: fc.constant("public-v4" as const),
          ip: fc.constantFrom(...PUBLIC_V4),
        }),
      },
      {
        weight: 2,
        arbitrary: fc.record({
          kind: fc.constant("private-v6" as const),
          ip: fc.constantFrom(...PRIVATE_V6),
        }),
      },
      {
        weight: 1,
        arbitrary: fc.record({
          kind: fc.constant("public-v6" as const),
          ip: fc.constantFrom(...PUBLIC_V6),
        }),
      },
      {
        weight: 1,
        arbitrary: fc.record({
          kind: fc.constant("malformed" as const),
          ip: fc.constantFrom(...MALFORMED_IPS),
        }),
      },
    ),
    states: ["private-v4", "public-v4", "private-v6", "public-v6", "malformed"],
    measured: [],
    runs: 100,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "AWS metadata 169.254.169.254",
        enters: ["private-v4"],
        build: () => ({ kind: "private-v4", a: 169, b: 254, c: 169, d: 254 }),
      },
      {
        name: "Cloudflare 1.1.1.1",
        enters: ["public-v4"],
        build: () => ({ kind: "public-v4", ip: "1.1.1.1" }),
      },
      {
        name: "IPv4-mapped IPv6 loopback",
        enters: ["private-v6"],
        build: () => ({ kind: "private-v6", ip: "::ffff:7f00:1" }),
      },
      {
        name: "Cloudflare IPv6",
        enters: ["public-v6"],
        build: () => ({ kind: "public-v6", ip: "2606:4700:4700::1111" }),
      },
      {
        name: "double-compressed IPv6",
        enters: ["malformed"],
        build: () => ({ kind: "malformed", ip: "1::2::3" }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => ({ expectedPrivate: h.kind !== "public-v4" && h.kind !== "public-v6" }),
  reached: (h) => [h.kind],
  driver: (h, observe) => {
    const ip = h.kind === "private-v4" ? `${h.a}.${h.b}.${h.c}.${h.d}` : h.ip
    observe("ip", { ip, isPrivate: isPrivateAddress(ip) })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "ip")?.value as
      | { ip: string; isPrivate: boolean }
      | undefined
    if (!actual) return violation("ip", "missing observation", "isPrivateAddress")
    if (actual.isPrivate !== expected.expectedPrivate) {
      return violation(
        "ip",
        `isPrivateAddress("${actual.ip}") returned ${actual.isPrivate}`,
        "isPrivateAddress",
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
      name: "AWS metadata treated as public detected",
      law: "isPrivateAddress",
      history: { constructed: "AWS metadata 169.254.169.254" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "ip" ? { ...o, value: { ip: "169.254.169.254", isPrivate: false } } : o,
        ),
    },
  ],
})

// ── Law 2: assertWebhookUrl SSRF host & scheme enforcement ───────────────────

type UrlCase = { url: string; shouldAllow: boolean; tag: "ssrf" | "public" }

const URL_CASES = [
  { url: "https://localhost/hook", shouldAllow: false, tag: "ssrf" },
  { url: "https://localhost./hook", shouldAllow: false, tag: "ssrf" },
  { url: "https://sub.localhost./hook", shouldAllow: false, tag: "ssrf" },
  { url: "https://service.internal./hook", shouldAllow: false, tag: "ssrf" },
  { url: "https://printer.local./hook", shouldAllow: false, tag: "ssrf" },
  { url: "https://127.0.0.1/hook", shouldAllow: false, tag: "ssrf" },
  { url: "https://[::1]/hook", shouldAllow: false, tag: "ssrf" },
  { url: "https://169.254.169.254/latest/meta-data/", shouldAllow: false, tag: "ssrf" },
  { url: "https://user:pass@example.com/hook", shouldAllow: false, tag: "ssrf" },
  { url: "http://example.com/hook", shouldAllow: false, tag: "ssrf" },
  { url: "file:///etc/passwd", shouldAllow: false, tag: "ssrf" },
  { url: "https://hooks.example.com/v1/events", shouldAllow: true, tag: "public" },
  { url: "https://api.dobbykit.dev/webhooks", shouldAllow: true, tag: "public" },
] satisfies [UrlCase, ...UrlCase[]]

oracleProperty<UrlCase, UrlCase, { shouldAllow: boolean }>({
  id: "db-webhooks-ssrf/assertWebhookUrl blocks SSRF hosts including trailing-dot FQDNs",
  owns: ["packages/db/src/webhooks.ts#assertWebhookUrl"],
  law: {
    statement:
      "assertWebhookUrl(url, false) rejects localhost/trailing-dot FQDNs, private IPs, credentials, and non-https schemes, and accepts clean public https URLs.",
    authority: "packages/db/src/webhooks.ts#assertWebhookUrl",
    limits: "Static URL validation only (DNS resolution is checked separately at delivery time).",
  },
  histories: {
    arbitrary: fc.constantFrom<UrlCase>(...URL_CASES),
    states: ["ssrf", "public"],
    measured: [],
    runs: 40,
    fixedSeeds: [20261207],
    constructed: [
      { name: "trailing-dot localhost.", enters: ["ssrf"], build: () => URL_CASES[1] },
      { name: "trailing-dot service.internal.", enters: ["ssrf"], build: () => URL_CASES[3] },
      { name: "clean public https hook", enters: ["public"], build: () => URL_CASES[11] },
    ],
  },
  resolve: (h) => h,
  model: (h) => ({ shouldAllow: h.shouldAllow }),
  reached: (h) => [h.tag],
  driver: (h, observe) => {
    let allowed = true
    try {
      assertWebhookUrl(h.url, false)
    } catch {
      allowed = false
    }
    observe("url", { url: h.url, allowed })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "url")?.value as
      | { url: string; allowed: boolean }
      | undefined
    if (!actual) return violation("url", "missing observation", "assertWebhookUrl")
    if (actual.allowed !== expected.shouldAllow) {
      return violation(
        "url",
        `assertWebhookUrl("${actual.url}") allowed=${actual.allowed}`,
        "assertWebhookUrl",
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
      name: "trailing-dot localhost bypass detected",
      law: "assertWebhookUrl",
      history: { constructed: "trailing-dot localhost." },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "url"
            ? { ...o, value: { url: "https://localhost./hook", allowed: true } }
            : o,
        ),
    },
  ],
})
