/**
 * This oracle owns `@dobbykit/server`'s OpenAPI 3.1 generator / HTML docs renderer and
 * structured JSON logger (`openapi.ts` and `logger.ts`).
 * Owns: packages/server/src/http/openapi.ts#apiDoc,
 *   packages/server/src/http/openapi.ts#ERROR_ENVELOPE_SCHEMA,
 *   packages/server/src/http/openapi.ts#openApiSpec,
 *   packages/server/src/http/openapi.ts#serveOpenApi,
 *   packages/server/src/http/openapi.ts#apiDocsHtml,
 *   packages/server/src/observability/logger.ts#LEVELS,
 *   packages/server/src/observability/logger.ts#createLogger,
 *   packages/server/src/observability/logger.ts#redactFields
 *
 * Laws:
 * 1. `OpenAPI 3.1 spec generation, responses, security, and serveOpenApi`: `openApiSpec` emits
 *    OpenAPI 3.1.0 with `ERROR_ENVELOPE_SCHEMA`, converts `:param` to `{param}`, extracts
 *    validators, excludes `apiDoc(false)` / wildcard / filtered routes, adds 400/401/default,
 *    preserves explicit `responses["200"]` while removing default 200 when another 2xx is given
 *    without 200, and `serveOpenApi` serves `/openapi.json` and `/docs` while excluding both.
 * 2. `apiDocsHtml XSS escaping and structure`: `apiDocsHtml` escapes `& < > " '` across title,
 *    description, summaries, parameters, stylesheet, and specUrl so no raw `<script>` or
 *    attribute injection survives.
 * 3. `logger redaction, cycle cutting, DAG preservation, and error serialization`: `redactFields`
 *    and `createLogger` redact default secret keys (exact or suffix, ignoring case/`-`/`_`) while
 *    preserving non-matching keys like `maxTokens`, apply custom key and dotted/wildcard paths,
 *    cut cycles as `"[Circular]"` without mangling shared DAG refs, drop error `stack` iff
 *    `production: true`, protect reserved `level`/`time` keys, and catch throwing getters.
 * 4. `logger level filtering, dynamic child inheritance, and mixin`: `createLogger` validates
 *    levels, filters strictly by `LEVELS`, propagates parent level changes to child loggers until
 *    overridden, merges `base -> child -> mixin -> call` in precedence order, and redacts mixin.
 *
 * Authority: `packages/server/src/http/openapi.ts`, `packages/server/src/observability/logger.ts`.
 */

import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { z } from "zod"
import { Hono } from "../packages/server/node_modules/hono/dist/index.js"
import {
  apiDoc,
  apiDocsHtml,
  ERROR_ENVELOPE_SCHEMA,
  openApiSpec,
  serveOpenApi,
} from "../packages/server/src/http/openapi.ts"
import { zValidator } from "../packages/server/src/http/validate.ts"
import {
  createLogger,
  LEVELS,
  type LevelName,
  type LevelSetting,
  redactFields,
} from "../packages/server/src/observability/logger.ts"

// ── Law 1: OpenAPI 3.1 spec generation, responses, security, serveOpenApi ────

type OpenApiCase =
  | "validated-secured"
  | "public-unsecured"
  | "custom-201-drops-default-200"
  | "custom-200-preserved"
  | "excluded-by-apiDoc-false"
  | "serve-openapi-routes"

type OpenApiHistory = {
  scenario: OpenApiCase
}

type OpenApiExpected = {
  hasTargetPath: boolean
  has200: boolean
  has201: boolean
  has400: boolean
  has401: boolean
  hasErrorSchema: boolean
  docsServed: boolean
  selfExcluded: boolean
}

oracleProperty<OpenApiHistory, OpenApiHistory, OpenApiExpected>({
  id: "server-openapi-logger/OpenAPI 3.1 spec generation, responses, security, and serveOpenApi",
  owns: [
    "packages/server/src/http/openapi.ts#apiDoc",
    "packages/server/src/http/openapi.ts#ERROR_ENVELOPE_SCHEMA",
    "packages/server/src/http/openapi.ts#openApiSpec",
    "packages/server/src/http/openapi.ts#serveOpenApi",
  ],
  law: {
    statement:
      "openApiSpec converts Hono routes and zValidators into OpenAPI 3.1.0, emits 400/401/default responses, preserves explicit responses['200'] while dropping default 200 when another 2xx is declared without 200, excludes apiDoc(false), and serveOpenApi serves spec+docs while excluding both.",
    authority: "packages/server/src/http/openapi.ts",
    limits: "Single-route Hono apps with session/apiKey security options.",
  },
  histories: {
    arbitrary: fc.record({
      scenario: fc.constantFrom<OpenApiCase>(
        "validated-secured",
        "public-unsecured",
        "custom-201-drops-default-200",
        "custom-200-preserved",
        "excluded-by-apiDoc-false",
        "serve-openapi-routes",
      ),
    }),
    states: [
      "validated-secured",
      "public-unsecured",
      "custom-201-drops-default-200",
      "custom-200-preserved",
      "excluded-by-apiDoc-false",
      "serve-openapi-routes",
    ],
    measured: [],
    runs: 40,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "validated and secured route",
        enters: ["validated-secured"],
        build: () => ({ scenario: "validated-secured" }),
      },
      {
        name: "public route with security false",
        enters: ["public-unsecured"],
        build: () => ({ scenario: "public-unsecured" }),
      },
      {
        name: "custom 201 response removes default 200",
        enters: ["custom-201-drops-default-200"],
        build: () => ({ scenario: "custom-201-drops-default-200" }),
      },
      {
        name: "custom 200 response in responses map preserved",
        enters: ["custom-200-preserved"],
        build: () => ({ scenario: "custom-200-preserved" }),
      },
      {
        name: "apiDoc(false) excludes route",
        enters: ["excluded-by-apiDoc-false"],
        build: () => ({ scenario: "excluded-by-apiDoc-false" }),
      },
      {
        name: "serveOpenApi serves spec and docs and excludes itself",
        enters: ["serve-openapi-routes"],
        build: () => ({ scenario: "serve-openapi-routes" }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => {
    switch (h.scenario) {
      case "validated-secured":
        return {
          hasTargetPath: true,
          has200: true,
          has201: false,
          has400: true,
          has401: true,
          hasErrorSchema: true,
          docsServed: false,
          selfExcluded: true,
        }
      case "public-unsecured":
        return {
          hasTargetPath: true,
          has200: true,
          has201: false,
          has400: false,
          has401: false,
          hasErrorSchema: true,
          docsServed: false,
          selfExcluded: true,
        }
      case "custom-201-drops-default-200":
        return {
          hasTargetPath: true,
          has200: false,
          has201: true,
          has400: false,
          has401: true,
          hasErrorSchema: true,
          docsServed: false,
          selfExcluded: true,
        }
      case "custom-200-preserved":
        return {
          hasTargetPath: true,
          has200: true,
          has201: false,
          has400: false,
          has401: true,
          hasErrorSchema: true,
          docsServed: false,
          selfExcluded: true,
        }
      case "excluded-by-apiDoc-false":
        return {
          hasTargetPath: false,
          has200: false,
          has201: false,
          has400: false,
          has401: false,
          hasErrorSchema: true,
          docsServed: false,
          selfExcluded: true,
        }
      case "serve-openapi-routes":
        return {
          hasTargetPath: true,
          has200: true,
          has201: false,
          has400: false,
          has401: true,
          hasErrorSchema: true,
          docsServed: true,
          selfExcluded: true,
        }
    }
  },
  reached: (h) => [h.scenario],
  driver: async (h, observe) => {
    const app = new Hono()
    const opts = {
      info: { title: "Oracle API", version: "1.0.0" },
      security: { session: { cookieName: "sid" }, apiKey: { prefix: "app" } },
    }

    if (h.scenario === "validated-secured") {
      app.post(
        "/notes/:id{[0-9]+}",
        apiDoc({ summary: "Update note", response: z.object({ ok: z.boolean() }) }),
        zValidator("json", z.object({ title: z.string() })),
        (c) => c.json({ ok: true }),
      )
    } else if (h.scenario === "public-unsecured") {
      app.get("/notes/{id}", apiDoc({ security: false }), (c) => c.json({}))
    } else if (h.scenario === "custom-201-drops-default-200") {
      app.post(
        "/notes/{id}",
        apiDoc({
          responses: { 201: { description: "Created", schema: z.object({ id: z.string() }) } },
        }),
        (c) => c.json({ id: "1" }, 201),
      )
    } else if (h.scenario === "custom-200-preserved") {
      app.get(
        "/notes/{id}",
        apiDoc({
          responses: { 200: { description: "Custom OK", schema: z.object({ ok: z.boolean() }) } },
        }),
        (c) => c.json({ ok: true }),
      )
    } else if (h.scenario === "excluded-by-apiDoc-false") {
      app.get("/notes/{id}", apiDoc(false), (c) => c.json({}))
    } else {
      serveOpenApi(app, opts)
      app.get("/notes/{id}", (c) => c.json({}))
    }

    let spec = openApiSpec(app, opts)
    let docsServed = false
    if (h.scenario === "serve-openapi-routes") {
      const specRes = await app.request("/openapi.json")
      const docsRes = await app.request("/docs")
      spec = (await specRes.json()) as typeof spec
      docsServed =
        specRes.status === 200 &&
        docsRes.status === 200 &&
        (await docsRes.text()).includes("<!doctype html>")
    }

    const pathObj = spec.paths["/notes/{id}"]
    const op = pathObj
      ? (Object.values(pathObj)[0] as { responses?: Record<string, unknown> })
      : undefined
    const responses = op?.responses ?? {}
    const errSchema = (spec.components.schemas as Record<string, unknown> | undefined)?.Error

    observe("openapi", {
      hasTargetPath: Boolean(pathObj),
      has200: "200" in responses,
      has201: "201" in responses,
      has400: "400" in responses,
      has401: "401" in responses,
      hasErrorSchema: JSON.stringify(errSchema) === JSON.stringify(ERROR_ENVELOPE_SCHEMA),
      docsServed,
      selfExcluded: !("/openapi.json" in spec.paths) && !("/docs" in spec.paths),
    })
  },
  check: (_h, obs, expected) => {
    const got = obs.find((o) => o.checkpoint === "openapi")?.value as OpenApiExpected | undefined
    if (!got) return violation("openapi", "missing observation", "openapi spec")
    if (JSON.stringify(got) !== JSON.stringify(expected)) {
      return violation("openapi", "OpenAPI spec diverged from model", "openapi spec", {
        got,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "explicit 200 response accidentally deleted detected",
      law: "openapi spec",
      history: { constructed: "custom 200 response in responses map preserved" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "openapi"
            ? { ...o, value: { ...(o.value as OpenApiExpected), has200: false } }
            : o,
        ),
    },
  ],
})

// ── Law 2: apiDocsHtml XSS escaping and structure ────────────────────────────

type HtmlCase =
  | "plain-spec"
  | "xss-in-metadata"
  | "deprecated-and-public"
  | "with-stylesheet-and-specUrl"

type HtmlHistory = {
  scenario: HtmlCase
}

type HtmlExpected = {
  hasDoctype: boolean
  noRawScriptTag: boolean
  hasEscapedPayload: boolean
  hasDeprecatedBadge: boolean
  hasNoAuthLabel: boolean
  hasStylesheetLink: boolean
}

oracleProperty<HtmlHistory, HtmlHistory, HtmlExpected>({
  id: "server-openapi-logger/apiDocsHtml XSS escaping and structure",
  owns: ["packages/server/src/http/openapi.ts#apiDocsHtml"],
  law: {
    statement:
      "apiDocsHtml renders valid HTML with all untrusted strings escaped (& < > \" ') so no raw <script> tag can be injected, while displaying deprecated, no-auth, and stylesheet/specUrl metadata.",
    authority: "packages/server/src/http/openapi.ts#apiDocsHtml",
    limits: "Checks HTML output string for raw vs escaped XSS payloads.",
  },
  histories: {
    arbitrary: fc.record({
      scenario: fc.constantFrom<HtmlCase>(
        "plain-spec",
        "xss-in-metadata",
        "deprecated-and-public",
        "with-stylesheet-and-specUrl",
      ),
    }),
    states: [
      "plain-spec",
      "xss-in-metadata",
      "deprecated-and-public",
      "with-stylesheet-and-specUrl",
    ],
    measured: [],
    runs: 30,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "plain spec renders cleanly",
        enters: ["plain-spec"],
        build: () => ({ scenario: "plain-spec" }),
      },
      {
        name: "xss payload in title and summary escaped",
        enters: ["xss-in-metadata"],
        build: () => ({ scenario: "xss-in-metadata" }),
      },
      {
        name: "deprecated and public route labels shown",
        enters: ["deprecated-and-public"],
        build: () => ({ scenario: "deprecated-and-public" }),
      },
      {
        name: "stylesheet and specUrl links rendered",
        enters: ["with-stylesheet-and-specUrl"],
        build: () => ({ scenario: "with-stylesheet-and-specUrl" }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => ({
    hasDoctype: true,
    noRawScriptTag: true,
    hasEscapedPayload: h.scenario === "xss-in-metadata",
    hasDeprecatedBadge: h.scenario === "deprecated-and-public",
    hasNoAuthLabel: h.scenario === "deprecated-and-public",
    hasStylesheetLink: h.scenario === "with-stylesheet-and-specUrl",
  }),
  reached: (h) => [h.scenario],
  driver: async (h, observe) => {
    const app = new Hono()
    const xss = '<script>alert("xss")</script>'
    app.get(
      "/ping",
      apiDoc({
        summary: h.scenario === "xss-in-metadata" ? xss : "Ping",
        deprecated: h.scenario === "deprecated-and-public",
        ...(h.scenario === "deprecated-and-public" ? { security: false } : {}),
      }),
      (c) => c.json({ ok: true }),
    )
    const spec = openApiSpec(app, {
      info: {
        title: h.scenario === "xss-in-metadata" ? xss : "Test API",
        version: "1.0.0",
      },
      security: { apiKey: {} },
    })
    const html = apiDocsHtml(
      spec,
      h.scenario === "with-stylesheet-and-specUrl"
        ? { stylesheet: "/theme.css", specUrl: "/openapi.json" }
        : {},
    )

    observe("html", {
      hasDoctype: html.startsWith("<!doctype html>"),
      noRawScriptTag: !html.includes("<script>"),
      hasEscapedPayload: html.includes("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;"),
      hasDeprecatedBadge: html.includes("deprecated"),
      hasNoAuthLabel: html.includes("No authentication."),
      hasStylesheetLink:
        html.includes('href="/theme.css"') && html.includes('href="/openapi.json"'),
    })
  },
  check: (_h, obs, expected) => {
    const got = obs.find((o) => o.checkpoint === "html")?.value as HtmlExpected | undefined
    if (!got) return violation("html", "missing observation", "apiDocsHtml")
    if (JSON.stringify(got) !== JSON.stringify(expected)) {
      return violation("html", "apiDocsHtml output mismatch", "apiDocsHtml", { got, expected })
    }
    return pass
  },
  calibrations: [
    {
      name: "unescaped script tag in HTML detected",
      law: "apiDocsHtml",
      history: { constructed: "xss payload in title and summary escaped" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "html"
            ? { ...o, value: { ...(o.value as HtmlExpected), noRawScriptTag: false } }
            : o,
        ),
    },
  ],
})

// ── Law 3: Logger redaction, cycle cutting, DAG preservation, errors ─────────

type RedactCase =
  | "default-secrets-redacted"
  | "custom-path-redacted"
  | "cycle-vs-dag"
  | "error-prod-vs-dev"
  | "throwing-getter-safe"
  | "reserved-keys-protected"

type RedactHistory = {
  scenario: RedactCase
  production: boolean
}

type RedactExpected = {
  allChecksPassed: boolean
}

oracleProperty<RedactHistory, RedactHistory, RedactExpected>({
  id: "server-openapi-logger/logger redaction, cycle cutting, DAG preservation, and error serialization",
  owns: [
    "packages/server/src/observability/logger.ts#createLogger",
    "packages/server/src/observability/logger.ts#redactFields",
  ],
  law: {
    statement:
      "redactFields and createLogger redact default secrets (and suffix variants) while preserving non-matching keys like maxTokens, honor custom dotted/wildcard paths, cut cycles as '[Circular]' while keeping shared DAG refs, drop error stack iff production=true, protect level/time, and emit logError on throwing getters.",
    authority: "packages/server/src/observability/logger.ts",
    limits: "Tests JSON output lines captured via custom write callback.",
  },
  histories: {
    arbitrary: fc.record({
      scenario: fc.constantFrom<RedactCase>(
        "default-secrets-redacted",
        "custom-path-redacted",
        "cycle-vs-dag",
        "error-prod-vs-dev",
        "throwing-getter-safe",
        "reserved-keys-protected",
      ),
      production: fc.boolean(),
    }),
    states: [
      "default-secrets-redacted",
      "custom-path-redacted",
      "cycle-vs-dag",
      "error-prod-vs-dev",
      "throwing-getter-safe",
      "reserved-keys-protected",
    ],
    measured: [],
    runs: 50,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "default secret keys and suffixes redacted",
        enters: ["default-secrets-redacted"],
        build: () => ({ scenario: "default-secrets-redacted", production: false }),
      },
      {
        name: "custom dotted wildcard path redacted selectively",
        enters: ["custom-path-redacted"],
        build: () => ({ scenario: "custom-path-redacted", production: false }),
      },
      {
        name: "cycle cut while shared DAG object preserved",
        enters: ["cycle-vs-dag"],
        build: () => ({ scenario: "cycle-vs-dag", production: false }),
      },
      {
        name: "error stack stripped only in production",
        enters: ["error-prod-vs-dev"],
        build: () => ({ scenario: "error-prod-vs-dev", production: true }),
      },
      {
        name: "throwing getter emits logError without crashing",
        enters: ["throwing-getter-safe"],
        build: () => ({ scenario: "throwing-getter-safe", production: false }),
      },
      {
        name: "reserved level and time keys cannot be overwritten",
        enters: ["reserved-keys-protected"],
        build: () => ({ scenario: "reserved-keys-protected", production: false }),
      },
    ],
  },
  resolve: (h) => h,
  model: () => ({ allChecksPassed: true }),
  reached: (h) => [h.scenario],
  driver: async (h, observe) => {
    let allChecksPassed = false

    if (h.scenario === "default-secrets-redacted") {
      const cleaned = redactFields({
        accessToken: "tok1",
        "x-api-key": "key1",
        "set-cookie": "sid=1",
        maxTokens: 100,
        big: BigInt(42),
        fn: () => {},
      })
      allChecksPassed =
        cleaned.accessToken === "[redacted]" &&
        cleaned["x-api-key"] === "[redacted]" &&
        cleaned["set-cookie"] === "[redacted]" &&
        cleaned.maxTokens === 100 &&
        cleaned.big === "42" &&
        cleaned.fn === undefined
    } else if (h.scenario === "custom-path-redacted") {
      const cleaned = redactFields(
        {
          headers: { a: { ip: "1.2.3.4", keep: "yes" } },
          other: { ip: "5.6.7.8" },
          nested: { email: "u@example.com" },
        },
        { redact: ["email", "headers.*.ip"] },
      ) as {
        headers: { a: { ip: unknown; keep: unknown } }
        other: { ip: unknown }
        nested: { email: unknown }
      }
      allChecksPassed =
        cleaned.headers.a.ip === "[redacted]" &&
        cleaned.headers.a.keep === "yes" &&
        cleaned.other.ip === "5.6.7.8" &&
        cleaned.nested.email === "[redacted]"
    } else if (h.scenario === "cycle-vs-dag") {
      const shared = { v: 1 }
      const cyclic: Record<string, unknown> = { a: shared, b: shared }
      cyclic.self = cyclic
      const cleaned = redactFields(cyclic) as {
        a: { v: number }
        b: { v: number }
        self: unknown
      }
      allChecksPassed = cleaned.a.v === 1 && cleaned.b.v === 1 && cleaned.self === "[Circular]"
    } else if (h.scenario === "error-prod-vs-dev") {
      const err = Object.assign(new Error("boom"), { status: 500, apiKey: "secret" })
      const cleaned = redactFields({ err }, { production: h.production }) as {
        err: { name: string; message: string; stack?: string; status: number; apiKey: string }
      }
      const stackOk = h.production
        ? cleaned.err.stack === undefined
        : typeof cleaned.err.stack === "string"
      allChecksPassed =
        cleaned.err.name === "Error" &&
        cleaned.err.message === "boom" &&
        cleaned.err.status === 500 &&
        cleaned.err.apiKey === "[redacted]" &&
        stackOk
    } else if (h.scenario === "throwing-getter-safe") {
      const lines: string[] = []
      const log = createLogger({ write: (l) => lines.push(l) })
      const bad = {}
      Object.defineProperty(bad, "boom", {
        enumerable: true,
        get() {
          throw new Error("getter exploded")
        },
      })
      log.info(bad, "hello")
      const parsed = JSON.parse(lines[0] ?? "{}") as { msg?: string; logError?: string }
      allChecksPassed =
        parsed.msg === "hello" &&
        typeof parsed.logError === "string" &&
        parsed.logError.includes("getter exploded")
    } else {
      const lines: string[] = []
      const log = createLogger({ write: (l) => lines.push(l) })
      log.info({ level: "fatal", time: "fake", extra: 1 }, "hi")
      const parsed = JSON.parse(lines[0] ?? "{}") as {
        level?: string
        time?: string
        extra?: number
      }
      allChecksPassed = parsed.level === "info" && parsed.time !== "fake" && parsed.extra === 1
    }

    observe("redact", { allChecksPassed })
  },
  check: (_h, obs, expected) => {
    const got = obs.find((o) => o.checkpoint === "redact")?.value as RedactExpected | undefined
    if (!got) return violation("redact", "missing observation", "logger redaction")
    if (got.allChecksPassed !== expected.allChecksPassed) {
      return violation("redact", "logger redaction/serialization failed", "logger redaction", {
        got,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "secret field unredacted detected",
      law: "logger redaction",
      history: { constructed: "default secret keys and suffixes redacted" },
      corrupt: (t) =>
        t.map((o) => (o.checkpoint === "redact" ? { ...o, value: { allChecksPassed: false } } : o)),
    },
  ],
})

// ── Law 4: Logger level filtering, dynamic child inheritance, and mixin ──────

type LevelCase =
  | "level-filtered"
  | "silent-drops-all"
  | "child-inherits-parent-change"
  | "child-override-independent"
  | "invalid-level-throws"
  | "mixin-precedence"

type LevelHistory = {
  scenario: LevelCase
  minLevel: LevelSetting
  emitLevel: LevelName
}

type LevelExpected = {
  emitted: boolean
  threw: boolean
  mixinOk: boolean
}

const ALL_LEVELS: LevelName[] = ["trace", "debug", "info", "warn", "error", "fatal"]

oracleProperty<LevelHistory, LevelHistory, LevelExpected>({
  id: "server-openapi-logger/logger level filtering, dynamic child inheritance, and mixin",
  owns: [
    "packages/server/src/observability/logger.ts#LEVELS",
    "packages/server/src/observability/logger.ts#createLogger",
  ],
  law: {
    statement:
      "createLogger filters strictly by LEVELS rank (silent emits nothing), throws on unknown level, propagates parent level mutations to child loggers until overridden, and merges base -> child -> mixin -> call with mixin redacted.",
    authority: "packages/server/src/observability/logger.ts#createLogger",
    limits: "Exercises all 6 log levels plus silent.",
  },
  histories: {
    arbitrary: fc.record({
      scenario: fc.constantFrom<LevelCase>(
        "level-filtered",
        "silent-drops-all",
        "child-inherits-parent-change",
        "child-override-independent",
        "invalid-level-throws",
        "mixin-precedence",
      ),
      minLevel: fc.constantFrom<LevelSetting>(...ALL_LEVELS, "silent"),
      emitLevel: fc.constantFrom<LevelName>(...ALL_LEVELS),
    }),
    states: [
      "level-filtered",
      "silent-drops-all",
      "child-inherits-parent-change",
      "child-override-independent",
      "invalid-level-throws",
      "mixin-precedence",
    ],
    measured: [],
    runs: 50,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "level filtering matches LEVELS rank",
        enters: ["level-filtered"],
        build: () => ({ scenario: "level-filtered", minLevel: "warn", emitLevel: "info" }),
      },
      {
        name: "silent level drops all entries",
        enters: ["silent-drops-all"],
        build: () => ({ scenario: "silent-drops-all", minLevel: "silent", emitLevel: "fatal" }),
      },
      {
        name: "child tracks parent level changes",
        enters: ["child-inherits-parent-change"],
        build: () => ({
          scenario: "child-inherits-parent-change",
          minLevel: "info",
          emitLevel: "debug",
        }),
      },
      {
        name: "child own level ignores parent change",
        enters: ["child-override-independent"],
        build: () => ({
          scenario: "child-override-independent",
          minLevel: "error",
          emitLevel: "debug",
        }),
      },
      {
        name: "unknown level throws",
        enters: ["invalid-level-throws"],
        build: () => ({ scenario: "invalid-level-throws", minLevel: "info", emitLevel: "info" }),
      },
      {
        name: "mixin precedence and redaction",
        enters: ["mixin-precedence"],
        build: () => ({ scenario: "mixin-precedence", minLevel: "info", emitLevel: "info" }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => {
    if (h.scenario === "invalid-level-throws") {
      return { emitted: false, threw: true, mixinOk: true }
    }
    if (h.scenario === "silent-drops-all") {
      return { emitted: false, threw: false, mixinOk: true }
    }
    if (h.scenario === "child-inherits-parent-change") {
      return { emitted: true, threw: false, mixinOk: true }
    }
    if (h.scenario === "child-override-independent") {
      return { emitted: true, threw: false, mixinOk: true }
    }
    if (h.scenario === "mixin-precedence") {
      return { emitted: true, threw: false, mixinOk: true }
    }
    const minRank = h.minLevel === "silent" ? Number.POSITIVE_INFINITY : LEVELS[h.minLevel]
    return { emitted: LEVELS[h.emitLevel] >= minRank, threw: false, mixinOk: true }
  },
  reached: (h) => [h.scenario],
  driver: async (h, observe) => {
    const lines: string[] = []
    let threw = false
    let mixinOk = true

    if (h.scenario === "invalid-level-throws") {
      try {
        createLogger({ level: "verbose" })
      } catch {
        threw = true
      }
    } else if (h.scenario === "silent-drops-all") {
      const log = createLogger({ level: "silent", write: (l) => lines.push(l) })
      log[h.emitLevel]("msg")
    } else if (h.scenario === "child-inherits-parent-change") {
      const parent = createLogger({ level: "error", write: (l) => lines.push(l) })
      const child = parent.child({ reqId: "1" })
      parent.level = "debug"
      child.debug("now enabled")
    } else if (h.scenario === "child-override-independent") {
      const parent = createLogger({ level: "info", write: (l) => lines.push(l) })
      const child = parent.child({ reqId: "1" }, { level: "debug" })
      parent.level = "fatal"
      child.debug("still enabled")
    } else if (h.scenario === "mixin-precedence") {
      const log = createLogger({
        level: "info",
        base: { a: "base", b: "base" },
        mixin: () => ({ a: "mixin", c: "mixin", secretToken: "shh" }),
        write: (l) => lines.push(l),
      })
      const child = log.child({ b: "child" })
      child.info({ c: "call" }, "hi")
      const parsed = JSON.parse(lines[0] ?? "{}") as Record<string, unknown>
      mixinOk =
        parsed.a === "mixin" &&
        parsed.b === "child" &&
        parsed.c === "call" &&
        parsed.secretToken === "[redacted]"
    } else {
      const log = createLogger({ level: h.minLevel, write: (l) => lines.push(l) })
      log[h.emitLevel]("hello")
    }

    observe("lvl", { emitted: lines.length > 0, threw, mixinOk })
  },
  check: (_h, obs, expected) => {
    const got = obs.find((o) => o.checkpoint === "lvl")?.value as LevelExpected | undefined
    if (!got) return violation("lvl", "missing observation", "logger levels")
    if (JSON.stringify(got) !== JSON.stringify(expected)) {
      return violation("lvl", "logger level/child/mixin mismatch", "logger levels", {
        got,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "silent logger emitting entry detected",
      law: "logger levels",
      history: { constructed: "silent level drops all entries" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "lvl"
            ? { ...o, value: { ...(o.value as LevelExpected), emitted: true } }
            : o,
        ),
    },
  ],
})
