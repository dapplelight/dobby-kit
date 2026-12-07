/**
 * This oracle owns `@dobbykit/spec`'s wire-contract Zod schemas (`errorEnvelopeSchema`,
 * `analyticsIngestRequestSchema`, `webhookDeliverySchema`) and live conformance runner
 * (`runConformance`).
 * Owns: packages/spec/src/error.ts#errorEnvelopeSchema, packages/spec/src/analytics.ts#analyticsIngestRequestSchema, packages/spec/src/webhooks.ts#webhookDeliverySchema, packages/spec/src/conformance.ts#runConformance
 *
 * ```ts
 * analyticsIngestRequestSchema.safeParse({ events: Array(51).fill({ name: "a" }) }).success // → false (> MAX_EVENTS)
 * webhookHeadersSchema.safeParse({ ...badSig }).success                                     // → false
 * await runConformance({ baseUrl, authPrefix, ingestPath, fetch })                          // → failed >= 1 when jsonPath omitted or any case violates contract
 * ```
 *
 * The obvious schema relaxes bounds (`> MAX_EVENTS`, `> MAX_PROPS`, unvalidated signature
 * prefixes), and the obvious conformance runner skips unconfigured cases as passes or ignores
 * missing required headers/fields.
 *
 * Laws. `contract schemas`: `errorEnvelopeSchema`, `analyticsIngestRequestSchema`, and
 * `webhookDeliverySchema` accept every valid payload within spec bounds (`MAX_EVENTS = 50`,
 * `MAX_PROPS = 20`, `MAX_NAME_LENGTH = 64`, valid `cleanId`, single or rotated `v1,<base64>`
 * signatures, `dobbykit.webhook` topic) and reject every boundary or format violation.
 * `conformance runner`: `runConformance` always satisfies `passed + failed === CASES.length`,
 * reports `failed === 0` against a fully conforming backend, treats missing required options
 * (`jsonPath`) as failed ("not run"), and catches every injected fault (wrong status, wrong
 * header, invalid JSON, schema violation, missing required key, wrong body value, thrown fetch).
 *
 * Authority: `packages/spec/src/{error,analytics,webhooks,cases,conformance}.ts`.
 *
 * Limits: exercises `runConformance` against an in-memory `fetch` handler.
 */

import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import {
  analyticsIngestRequestSchema,
  MAX_EVENTS,
  MAX_NAME_LENGTH,
  MAX_PROPS,
} from "../packages/spec/src/analytics.ts"
import { CASES } from "../packages/spec/src/cases.ts"
import { runConformance } from "../packages/spec/src/conformance.ts"
import { ERROR_CODE_STATUS, ERROR_CODES, errorEnvelopeSchema } from "../packages/spec/src/error.ts"
import { WEBHOOK_TOPIC, webhookDeliverySchema } from "../packages/spec/src/webhooks.ts"

// ---------------------------------------------------------------- Property 1: contract schemas

type SchemaCase =
  | "error-valid"
  | "error-invalid"
  | "analytics-valid"
  | "analytics-too-many-events"
  | "analytics-too-many-props"
  | "analytics-bad-name"
  | "analytics-bad-id"
  | "webhook-valid"
  | "webhook-rotated-sig"
  | "webhook-bad-sig"
  | "webhook-bad-topic"

type SchemaHistory = {
  kind: SchemaCase
  count: number
  codeIdx: number
}

oracleProperty({
  id: "spec-conformance/contract schemas accept valid and reject boundary violations",
  owns: [
    "packages/spec/src/error.ts#errorEnvelopeSchema",
    "packages/spec/src/analytics.ts#analyticsIngestRequestSchema",
    "packages/spec/src/webhooks.ts#webhookDeliverySchema",
  ],
  law: {
    statement:
      "errorEnvelopeSchema, analyticsIngestRequestSchema, and webhookDeliverySchema accept all valid payloads within spec limits and reject every boundary, format, or topic violation.",
    authority: "packages/spec/src/{error,analytics,webhooks}.ts.",
    limits: "Exercises representative valid and invalid payloads at exact spec boundaries.",
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom<SchemaCase>(
        "error-valid",
        "error-invalid",
        "analytics-valid",
        "analytics-too-many-events",
        "analytics-too-many-props",
        "analytics-bad-name",
        "analytics-bad-id",
        "webhook-valid",
        "webhook-rotated-sig",
        "webhook-bad-sig",
        "webhook-bad-topic",
      ),
      count: fc.integer({ min: 1, max: 20 }),
      codeIdx: fc.integer({ min: 0, max: ERROR_CODES.length - 1 }),
    }),
    states: [
      "error-valid",
      "error-invalid",
      "analytics-valid",
      "analytics-too-many-events",
      "analytics-too-many-props",
      "analytics-bad-name",
      "analytics-bad-id",
      "webhook-valid",
      "webhook-rotated-sig",
      "webhook-bad-sig",
      "webhook-bad-topic",
    ],
    measured: [],
    runs: 220,
    fixedSeeds: [20261214],
    constructed: [
      {
        name: "valid error envelope",
        enters: ["error-valid"],
        build: (): SchemaHistory => ({ kind: "error-valid", count: 1, codeIdx: 0 }),
      },
      {
        name: "invalid error envelope (success true)",
        enters: ["error-invalid"],
        build: (): SchemaHistory => ({ kind: "error-invalid", count: 1, codeIdx: 0 }),
      },
      {
        name: "valid analytics batch at limits",
        enters: ["analytics-valid"],
        build: (): SchemaHistory => ({ kind: "analytics-valid", count: 20, codeIdx: 0 }),
      },
      {
        name: "analytics batch exceeds MAX_EVENTS",
        enters: ["analytics-too-many-events"],
        build: (): SchemaHistory => ({ kind: "analytics-too-many-events", count: 1, codeIdx: 0 }),
      },
      {
        name: "analytics event exceeds MAX_PROPS",
        enters: ["analytics-too-many-props"],
        build: (): SchemaHistory => ({ kind: "analytics-too-many-props", count: 1, codeIdx: 0 }),
      },
      {
        name: "analytics event name exceeds MAX_NAME_LENGTH",
        enters: ["analytics-bad-name"],
        build: (): SchemaHistory => ({ kind: "analytics-bad-name", count: 1, codeIdx: 0 }),
      },
      {
        name: "analytics event invalid anonymousId",
        enters: ["analytics-bad-id"],
        build: (): SchemaHistory => ({ kind: "analytics-bad-id", count: 1, codeIdx: 0 }),
      },
      {
        name: "valid single-signature webhook delivery",
        enters: ["webhook-valid"],
        build: (): SchemaHistory => ({ kind: "webhook-valid", count: 1, codeIdx: 0 }),
      },
      {
        name: "valid rotated-signature webhook delivery",
        enters: ["webhook-rotated-sig"],
        build: (): SchemaHistory => ({ kind: "webhook-rotated-sig", count: 1, codeIdx: 0 }),
      },
      {
        name: "webhook invalid signature prefix",
        enters: ["webhook-bad-sig"],
        build: (): SchemaHistory => ({ kind: "webhook-bad-sig", count: 1, codeIdx: 0 }),
      },
      {
        name: "webhook wrong outbox topic",
        enters: ["webhook-bad-topic"],
        build: (): SchemaHistory => ({ kind: "webhook-bad-topic", count: 1, codeIdx: 0 }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => ({
    ...h,
    shouldPass:
      h.kind === "error-valid" ||
      h.kind === "analytics-valid" ||
      h.kind === "webhook-valid" ||
      h.kind === "webhook-rotated-sig",
  }),
  reached: (h) => [h.kind],
  driver: (h, observe) => {
    const code = ERROR_CODES[h.codeIdx] ?? "NOT_FOUND"
    const status = ERROR_CODE_STATUS[code]

    if (h.kind === "error-valid") {
      const r = errorEnvelopeSchema.safeParse({
        success: false,
        error: `Error ${status}`,
        code,
        requestId: `req_${h.count}`,
      })
      observe("parse", { ok: r.success, statusValid: status >= 400 && status <= 599 })
      return
    }
    if (h.kind === "error-invalid") {
      const r = errorEnvelopeSchema.safeParse({
        success: true,
        error: "not an error",
        code,
      })
      observe("parse", { ok: r.success, statusValid: true })
      return
    }
    if (h.kind === "analytics-valid") {
      const props: Record<string, string | number | boolean | null> = {}
      const nProps = Math.min(h.count, MAX_PROPS)
      for (let i = 0; i < nProps; i++) props[`p${i}`] = i
      const r = analyticsIngestRequestSchema.safeParse({
        events: [
          {
            name: "a".repeat(Math.min(h.count, MAX_NAME_LENGTH)),
            anonymousId: "anon_123.abc:xyz-1",
            props,
          },
        ],
      })
      observe("parse", { ok: r.success, statusValid: true })
      return
    }
    if (h.kind === "analytics-too-many-events") {
      const events = Array.from({ length: MAX_EVENTS + 1 }, (_, i) => ({ name: `ev_${i}` }))
      const r = analyticsIngestRequestSchema.safeParse({ events })
      observe("parse", { ok: r.success, statusValid: true })
      return
    }
    if (h.kind === "analytics-too-many-props") {
      const props: Record<string, number> = {}
      for (let i = 0; i <= MAX_PROPS; i++) props[`k${i}`] = i
      const r = analyticsIngestRequestSchema.safeParse({ events: [{ name: "ev", props }] })
      observe("parse", { ok: r.success, statusValid: true })
      return
    }
    if (h.kind === "analytics-bad-name") {
      const r = analyticsIngestRequestSchema.safeParse({
        events: [{ name: "x".repeat(MAX_NAME_LENGTH + 1) }],
      })
      observe("parse", { ok: r.success, statusValid: true })
      return
    }
    if (h.kind === "analytics-bad-id") {
      const r = analyticsIngestRequestSchema.safeParse({
        events: [{ name: "ev", anonymousId: "bad id with spaces!" }],
      })
      observe("parse", { ok: r.success, statusValid: true })
      return
    }

    const baseDelivery = {
      headers: {
        "webhook-id": `msg_${h.count}`,
        "webhook-timestamp": "1750000000",
        "webhook-signature":
          h.kind === "webhook-rotated-sig"
            ? "v1,QUJDREVGRw== v1,MTIzNDU2Nzg="
            : h.kind === "webhook-bad-sig"
              ? "v2,QUJDREVGRw=="
              : "v1,QUJDREVGRw==",
      },
      body: {
        type: "order.created",
        timestamp: "2026-12-06T12:00:00.000Z",
        data: { id: h.count },
      },
      outbox: {
        id: `out_${h.count}`,
        topic: h.kind === "webhook-bad-topic" ? "other.topic" : WEBHOOK_TOPIC,
        payload: { deliveryId: `del_${h.count}` },
      },
    }
    const r = webhookDeliverySchema.safeParse(baseDelivery)
    observe("parse", { ok: r.success, statusValid: true })
  },
  check: (_h, obs, m) => {
    const res = obs.find((o) => o.checkpoint === "parse")?.value as {
      ok: boolean
      statusValid: boolean
    }
    if (!res.statusValid) {
      return violation("parse", "ERROR_CODE_STATUS entry outside 4xx/5xx", "contract schemas")
    }
    if (res.ok !== m.shouldPass) {
      return violation(
        "parse",
        `${m.kind}: expected safeParse=${m.shouldPass}, got ${res.ok}`,
        "contract schemas",
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "accepts batch exceeding MAX_EVENTS",
      law: "contract schemas",
      history: { constructed: "analytics batch exceeds MAX_EVENTS" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "parse" ? { ...o, value: { ok: true, statusValid: true } } : o,
        ),
    },
    {
      name: "accepts v2 webhook signature",
      law: "contract schemas",
      history: { constructed: "webhook invalid signature prefix" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "parse" ? { ...o, value: { ok: true, statusValid: true } } : o,
        ),
    },
  ],
})

// ---------------------------------------------------------------- Property 2: runConformance fault detection

type ConformanceFault =
  | "all-pass"
  | "missing-jsonPath"
  | "wrong-status"
  | "wrong-header"
  | "invalid-json"
  | "schema-violation"
  | "missing-required-key"
  | "wrong-body-value"
  | "fetch-throws"

type ConformanceHistory = {
  fault: ConformanceFault
}

function makeConformingResponse(req: Request, fault: ConformanceFault): Response {
  const url = new URL(req.url)
  const path = url.pathname

  if (path === "/api/auth/conformance-no-such-route") {
    if (fault === "fetch-throws") throw new Error("ECONNREFUSED")
    if (fault === "wrong-status") {
      return Response.json(
        { success: false, error: "Not found", code: "NOT_FOUND", requestId: "r1" },
        { status: 500 },
      )
    }
    if (fault === "missing-required-key") {
      return Response.json(
        { success: false, error: "Not found", code: "NOT_FOUND" },
        { status: 404 },
      )
    }
    return Response.json(
      { success: false, error: "Not found", code: "NOT_FOUND", requestId: "r1" },
      { status: 404 },
    )
  }

  if (path === "/api/json") {
    if (fault === "invalid-json") {
      return new Response("not-json-at-all", { status: 400 })
    }
    return Response.json(
      { success: false, error: "Bad JSON", code: "INVALID_JSON" },
      { status: 400 },
    )
  }

  if (path === "/api/e") {
    return req.json().then((b: { events?: unknown }) => {
      if (!Array.isArray(b.events)) {
        return Response.json(
          { success: false, error: "Bad payload", code: "INVALID_PAYLOAD" },
          { status: 400 },
        )
      }
      if (fault === "wrong-body-value") {
        return Response.json({ success: true, written: 99 }, { status: 202 })
      }
      if (fault === "schema-violation") {
        return Response.json({ success: true, written: -1 }, { status: 202 })
      }
      return Response.json({ success: true, written: b.events.length }, { status: 202 })
    }) as unknown as Response
  }

  if (path === "/api/auth/token") {
    return Response.json(
      { error: "unsupported_grant_type" },
      {
        status: 400,
        headers:
          fault === "wrong-header"
            ? { "cache-control": "public" }
            : { "cache-control": "no-store" },
      },
    )
  }

  if (path === "/api/auth/revoke") {
    return new Response(null, { status: 200 })
  }

  if (path === "/api/auth/authorize") {
    return Response.json(
      { success: false, error: "Sign in", code: "UNAUTHORIZED" },
      { status: 401 },
    )
  }

  if (path === "/api/sessions" || path === "/api/sessions/revoke-others") {
    return Response.json(
      { success: false, error: "Unauthorized", code: "UNAUTHORIZED" },
      { status: 401 },
    )
  }

  return new Response("unexpected route", { status: 500 })
}

const FAULT_TARGET_ID: Record<ConformanceFault, string | null> = {
  "all-pass": null,
  "missing-jsonPath": "invalid-json-400",
  "wrong-status": "unknown-route-404",
  "wrong-header": "token-bad-grant",
  "invalid-json": "invalid-json-400",
  "schema-violation": "ingest-accepted-202",
  "missing-required-key": "unknown-route-404",
  "wrong-body-value": "ingest-accepted-202",
  "fetch-throws": "unknown-route-404",
}

oracleProperty({
  id: "spec-conformance/runConformance detects every contract violation",
  owns: ["packages/spec/src/conformance.ts#runConformance"],
  law: {
    statement:
      "runConformance always reports passed + failed === CASES.length, passes all cases on a conforming backend, fails unconfigured cases instead of skipping them as passes, and catches every status, header, JSON, schema, required-key, body-value, and network fault on the exact targeted case.",
    authority: "packages/spec/src/conformance.ts and packages/spec/src/cases.ts.",
    limits: "Exercises all built-in CASES against an in-memory mock fetch.",
  },
  histories: {
    arbitrary: fc.record({
      fault: fc.constantFrom<ConformanceFault>(
        "all-pass",
        "missing-jsonPath",
        "wrong-status",
        "wrong-header",
        "invalid-json",
        "schema-violation",
        "missing-required-key",
        "wrong-body-value",
        "fetch-throws",
      ),
    }),
    states: [
      "all-pass",
      "missing-jsonPath",
      "wrong-status",
      "wrong-header",
      "invalid-json",
      "schema-violation",
      "missing-required-key",
      "wrong-body-value",
      "fetch-throws",
    ],
    measured: [],
    runs: 90,
    fixedSeeds: [20261215],
    constructed: [
      {
        name: "fully conforming backend passes all cases",
        enters: ["all-pass"],
        build: (): ConformanceHistory => ({ fault: "all-pass" }),
      },
      {
        name: "missing jsonPath fails invalid-json-400",
        enters: ["missing-jsonPath"],
        build: (): ConformanceHistory => ({ fault: "missing-jsonPath" }),
      },
      {
        name: "wrong status fails unknown-route-404",
        enters: ["wrong-status"],
        build: (): ConformanceHistory => ({ fault: "wrong-status" }),
      },
      {
        name: "wrong cache-control header fails token-bad-grant",
        enters: ["wrong-header"],
        build: (): ConformanceHistory => ({ fault: "wrong-header" }),
      },
      {
        name: "non-JSON body fails invalid-json-400",
        enters: ["invalid-json"],
        build: (): ConformanceHistory => ({ fault: "invalid-json" }),
      },
      {
        name: "schema violation fails ingest-accepted-202",
        enters: ["schema-violation"],
        build: (): ConformanceHistory => ({ fault: "schema-violation" }),
      },
      {
        name: "missing requestId fails unknown-route-404",
        enters: ["missing-required-key"],
        build: (): ConformanceHistory => ({ fault: "missing-required-key" }),
      },
      {
        name: "wrong written count fails ingest-accepted-202",
        enters: ["wrong-body-value"],
        build: (): ConformanceHistory => ({ fault: "wrong-body-value" }),
      },
      {
        name: "network error fails unknown-route-404",
        enters: ["fetch-throws"],
        build: (): ConformanceHistory => ({ fault: "fetch-throws" }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => ({
    ...h,
    targetId: FAULT_TARGET_ID[h.fault],
    expectedFailed: h.fault === "all-pass" ? 0 : 1,
  }),
  reached: (h) => [h.fault],
  driver: async (h, observe) => {
    const report = await runConformance({
      baseUrl: "https://spec.test",
      authPrefix: "/api/auth",
      ingestPath: "/api/e",
      sessionsPrefix: "/api/sessions",
      ...(h.fault === "missing-jsonPath" ? {} : { jsonPath: "/api/json" }),
      fetch: async (req) => makeConformingResponse(req, h.fault),
    })
    observe("report", report)
  },
  check: (_h, obs, m) => {
    const report = obs.find((o) => o.checkpoint === "report")?.value as {
      passed: number
      failed: number
      results: Array<{ id: string; ok: boolean; reason: string }>
    }
    if (report.passed + report.failed !== CASES.length || report.results.length !== CASES.length) {
      return violation(
        "report",
        `counts do not sum to CASES.length (${CASES.length}): passed=${report.passed}, failed=${report.failed}`,
        "conformance accounting",
      )
    }
    if (report.failed !== m.expectedFailed) {
      return violation(
        "report",
        `fault=${m.fault}: expected ${m.expectedFailed} failed, got ${report.failed}: ${JSON.stringify(report.results.filter((r) => !r.ok))}`,
        "conformance fault detection",
      )
    }
    if (m.targetId) {
      const target = report.results.find((r) => r.id === m.targetId)
      if (!target || target.ok) {
        return violation(
          "report",
          `fault=${m.fault}: expected case ${m.targetId} to fail, got ${JSON.stringify(target)}`,
          "conformance fault detection",
        )
      }
    }
    return pass
  },
  calibrations: [
    {
      name: "skipped case counted as pass",
      law: "conformance fault detection",
      history: { constructed: "missing jsonPath fails invalid-json-400" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "report"
            ? {
                ...o,
                value: {
                  passed: CASES.length,
                  failed: 0,
                  results: CASES.map((c) => ({ id: c.id, ok: true, reason: "ok" })),
                },
              }
            : o,
        ),
    },
    {
      name: "wrong status ignored",
      law: "conformance fault detection",
      history: { constructed: "wrong status fails unknown-route-404" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "report"
            ? {
                ...o,
                value: {
                  passed: CASES.length,
                  failed: 0,
                  results: CASES.map((c) => ({ id: c.id, ok: true, reason: "ok" })),
                },
              }
            : o,
        ),
    },
  ],
})
