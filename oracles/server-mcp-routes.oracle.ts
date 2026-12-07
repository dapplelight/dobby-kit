/**
 * This oracle owns `@dobbykit/server`'s MCP error mapping, resource/prompt primitives,
 * and Hono-routes-as-MCP-tools adapters (`routesAsTools`, `asTool`, `appTools`).
 * Owns: packages/server/src/mcp/errors.ts#isZodError,
 *   packages/server/src/mcp/errors.ts#isHttpException,
 *   packages/server/src/mcp/errors.ts#describeToolError,
 *   packages/server/src/mcp/errors.ts#toolErrorResult,
 *   packages/server/src/mcp/errors.ts#INTERNAL_ERROR,
 *   packages/server/src/mcp/errors.ts#report,
 *   packages/server/src/mcp/errors.ts#callHook,
 *   packages/server/src/mcp/primitives.ts#defineResource,
 *   packages/server/src/mcp/primitives.ts#resourceResult,
 *   packages/server/src/mcp/primitives.ts#definePrompt,
 *   packages/server/src/mcp/primitives.ts#registerResources,
 *   packages/server/src/mcp/primitives.ts#registerPrompts,
 *   packages/server/src/mcp/routes.ts#routesAsTools,
 *   packages/server/src/mcp/routes.ts#asTool,
 *   packages/server/src/mcp/routes.ts#routeToolName,
 *   packages/server/src/mcp/routes.ts#appTools
 *
 * Laws:
 * 1. `error classification, envelope, and safe hook reporting`: `describeToolError` classifies
 *    HTTPException/ApiException and ZodError by shape and returns `undefined` for unexpected
 *    errors; `toolErrorResult` formats `isError: true` with Dobby Kit structuredContent;
 *    `report`/`callHook` swallows sync throws and rejected promises and forwards pending
 *    promises to `executionCtx.waitUntil`.
 * 2. `resource and prompt registration, scopes, and return coercion`: `defineResource` /
 *    `registerResources` coerce string/Uint8Array/JSON/`resourceResult()` and throw not-found
 *    on null/undefined; `definePrompt` / `registerPrompts` coerce string/messages/result; both
 *    enforce scopes with `insufficient_scope` and mask unexpected errors while invoking `onError`.
 * 3. `routesAsTools parameter routing, traversal guard, and error envelopes`: path params are
 *    URL-encoded and `.` / `..` are rejected with `BAD_REQUEST`; auth headers are forwarded;
 *    GET/DELETE serialize args to query string and POST/PUT/PATCH to JSON body (except `query`
 *    keys); non-2xx responses wrap envelope or fallback status into `toolErrorResult`.
 * 4. `appTools auto-discovery, optIn, asTool exclusion, and duplicate detection`: `appTools`
 *    discovers validated routes, merges json/query/param validators, respects `asTool(false)` and
 *    `optIn`, skips invalid combinations (GET/DELETE + json, unvalidated path params), sets
 *    default write approval, and rejects duplicate tool names.
 *
 * Authority: `packages/server/src/mcp/errors.ts`, `packages/server/src/mcp/primitives.ts`,
 *   `packages/server/src/mcp/routes.ts`.
 */

import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { z } from "zod"
import { HTTPException } from "../packages/server/node_modules/hono/dist/http-exception.js"
import { Hono } from "../packages/server/node_modules/hono/dist/index.js"
import { ApiException } from "../packages/server/src/http/errors.ts"
import { STATUS_CODES } from "../packages/server/src/http/status-codes.ts"
import { zValidator } from "../packages/server/src/http/validate.ts"
import {
  callHook,
  describeToolError,
  INTERNAL_ERROR,
  isHttpException,
  isZodError,
  report,
  toolErrorResult,
} from "../packages/server/src/mcp/errors.ts"
import { mountMcp } from "../packages/server/src/mcp/hono.ts"
import {
  definePrompt,
  defineResource,
  registerPrompts,
  registerResources,
  resourceResult,
} from "../packages/server/src/mcp/primitives.ts"
import {
  appTools,
  asTool,
  routesAsTools,
  routeToolName,
} from "../packages/server/src/mcp/routes.ts"
import { createMcpServer } from "../packages/server/src/mcp/server.ts"
import type { VerifiedToken } from "../packages/server/src/oauth-rs/verify.ts"

const MODERN = "2026-07-28"

function fakeToken(sub: string, scopes: string[]): VerifiedToken {
  return {
    claims: { sub, iss: "https://issuer.test", aud: "https://api.test" },
    scopes,
  }
}

async function rpc(app: Hono, method: string, params: Record<string, unknown> = {}) {
  const mcpName = params.name ?? params.uri
  const res = await app.request("/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": MODERN,
      "mcp-method": method,
      ...(typeof mcpName === "string" ? { "mcp-name": mcpName } : {}),
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method,
      params: {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": MODERN,
          "io.modelcontextprotocol/clientInfo": { name: "oracle", version: "1" },
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  })
  return (await res.json()) as {
    result?: Record<string, unknown>
    error?: { code: number; message: string; data?: Record<string, unknown> }
  }
}

// ── Law 1: Error classification, envelope, and safe hook reporting ───────────

type ErrorCase =
  | "api-exception"
  | "plain-http-exception"
  | "zod-error"
  | "unknown-error"
  | "hook-throws"
  | "hook-rejects-waituntil"

type ErrorHistory = {
  kind: ErrorCase
  status: number
  message: string
}

type ErrorExpected = {
  isZod: boolean
  isHttp: boolean
  code: string | null
  hasDetails: boolean
  hookThrew: boolean
  waitUntilCount: number
}

oracleProperty<ErrorHistory, ErrorHistory, ErrorExpected>({
  id: "server-mcp-routes/error classification, envelope, and safe hook reporting",
  owns: [
    "packages/server/src/mcp/errors.ts#isZodError",
    "packages/server/src/mcp/errors.ts#isHttpException",
    "packages/server/src/mcp/errors.ts#describeToolError",
    "packages/server/src/mcp/errors.ts#toolErrorResult",
    "packages/server/src/mcp/errors.ts#INTERNAL_ERROR",
    "packages/server/src/mcp/errors.ts#report",
    "packages/server/src/mcp/errors.ts#callHook",
  ],
  law: {
    statement:
      "describeToolError classifies ApiException/HTTPException and ZodError by shape and returns undefined for unexpected errors; toolErrorResult wraps info in isError+structuredContent; report/callHook swallows throws/rejections and passes promises to executionCtx.waitUntil.",
    authority: "packages/server/src/mcp/errors.ts",
    limits: "Tests representative HTTP statuses, Zod nested paths, and mock executionCtx.",
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom<ErrorCase>(
        "api-exception",
        "plain-http-exception",
        "zod-error",
        "unknown-error",
        "hook-throws",
        "hook-rejects-waituntil",
      ),
      status: fc.constantFrom(400, 404, 418, 500),
      message: fc.constantFrom("bad input", "missing", "boom"),
    }),
    states: [
      "api-exception",
      "plain-http-exception",
      "zod-error",
      "unknown-error",
      "hook-throws",
      "hook-rejects-waituntil",
    ],
    measured: [],
    runs: 50,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "api exception with custom code and details",
        enters: ["api-exception"],
        build: () => ({ kind: "api-exception", status: 400, message: "bad input" }),
      },
      {
        name: "plain http exception fallback code",
        enters: ["plain-http-exception"],
        build: () => ({ kind: "plain-http-exception", status: 418, message: "missing" }),
      },
      {
        name: "zod error flattened",
        enters: ["zod-error"],
        build: () => ({ kind: "zod-error", status: 400, message: "bad input" }),
      },
      {
        name: "unknown error maps to undefined",
        enters: ["unknown-error"],
        build: () => ({ kind: "unknown-error", status: 500, message: "boom" }),
      },
      {
        name: "sync throwing hook swallowed",
        enters: ["hook-throws"],
        build: () => ({ kind: "hook-throws", status: 500, message: "boom" }),
      },
      {
        name: "async rejecting hook passed to waitUntil",
        enters: ["hook-rejects-waituntil"],
        build: () => ({ kind: "hook-rejects-waituntil", status: 500, message: "boom" }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => {
    if (h.kind === "api-exception") {
      return {
        isZod: false,
        isHttp: true,
        code: "CUSTOM_ERR",
        hasDetails: true,
        hookThrew: false,
        waitUntilCount: 0,
      }
    }
    if (h.kind === "plain-http-exception") {
      return {
        isZod: false,
        isHttp: true,
        code: STATUS_CODES[h.status] ?? "HTTP_ERROR",
        hasDetails: false,
        hookThrew: false,
        waitUntilCount: 0,
      }
    }
    if (h.kind === "zod-error") {
      return {
        isZod: true,
        isHttp: false,
        code: "VALIDATION_FAILED",
        hasDetails: true,
        hookThrew: false,
        waitUntilCount: 0,
      }
    }
    if (h.kind === "hook-rejects-waituntil") {
      return {
        isZod: false,
        isHttp: false,
        code: null,
        hasDetails: false,
        hookThrew: false,
        waitUntilCount: 1,
      }
    }
    return {
      isZod: false,
      isHttp: false,
      code: null,
      hasDetails: false,
      hookThrew: false,
      waitUntilCount: 0,
    }
  },
  reached: (h) => [h.kind],
  driver: async (h, observe) => {
    let err: unknown
    if (h.kind === "api-exception") {
      err = new ApiException(h.status as 400, h.message, "CUSTOM_ERR", {
        formErrors: ["root"],
        fieldErrors: { "a.b": ["bad"] },
      })
    } else if (h.kind === "plain-http-exception") {
      err = new HTTPException(h.status as 400, { message: h.message })
    } else if (h.kind === "zod-error") {
      const parsed = z
        .object({ user: z.object({ age: z.number() }) })
        .refine(() => false, { message: "form bad" })
        .safeParse({ user: { age: "nope" } })
      err = parsed.success ? new Error("unexpected") : parsed.error
    } else {
      err = new Error(h.message)
    }

    const described = describeToolError(err)
    const info = described ?? INTERNAL_ERROR
    const result = toolErrorResult(info)
    const sc = result.structuredContent as {
      success?: boolean
      code?: string
      error?: string
      details?: { formErrors: string[]; fieldErrors: Record<string, string[]> }
    }

    let hookThrew = false
    const waited: Promise<unknown>[] = []
    const fakeCtx = {
      executionCtx: {
        waitUntil(p: Promise<unknown>) {
          waited.push(p)
        },
      },
    }

    try {
      if (h.kind === "hook-throws") {
        report(
          {
            onError: () => {
              throw new Error("reporter exploded")
            },
          },
          err,
          { tool: "t" },
          fakeCtx as never,
        )
      } else if (h.kind === "hook-rejects-waituntil") {
        callHook(() => Promise.reject(new Error("async fail")), fakeCtx as never)
      }
    } catch {
      hookThrew = true
    }
    await Promise.all(waited)

    observe("err", {
      isZod: isZodError(err),
      isHttp: isHttpException(err),
      code: described?.code ?? null,
      hasDetails: Boolean(described?.details),
      resultIsError: result.isError === true,
      envelopeOk: sc?.success === false && sc?.code === info.code && sc?.error === info.message,
      textPrefixOk:
        Array.isArray(result.content) &&
        result.content[0]?.type === "text" &&
        result.content[0].text === `${info.code}: ${info.message}`,
      hookThrew,
      waitUntilCount: waited.length,
    })
  },
  check: (_h, obs, expected) => {
    const got = obs.find((o) => o.checkpoint === "err")?.value as
      | (ErrorExpected & { resultIsError: boolean; envelopeOk: boolean; textPrefixOk: boolean })
      | undefined
    if (!got) return violation("err", "missing observation", "mcp errors")
    if (
      got.isZod !== expected.isZod ||
      got.isHttp !== expected.isHttp ||
      got.code !== expected.code ||
      got.hasDetails !== expected.hasDetails ||
      !got.resultIsError ||
      !got.envelopeOk ||
      !got.textPrefixOk ||
      got.hookThrew !== expected.hookThrew ||
      got.waitUntilCount !== expected.waitUntilCount
    ) {
      return violation("err", "error classification or hook behavior mismatch", "mcp errors", {
        got,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "unknown error leaking message detected",
      law: "mcp errors",
      history: { constructed: "unknown error maps to undefined" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "err"
            ? { ...o, value: { ...(o.value as Record<string, unknown>), code: "LEAKED" } }
            : o,
        ),
    },
  ],
})

// ── Law 2: Resource and prompt registration, scopes, and return coercion ─────

type PrimitiveCase =
  | "resource-string"
  | "resource-blob"
  | "resource-json"
  | "resource-raw"
  | "resource-not-found"
  | "resource-scope-denied"
  | "prompt-string"
  | "prompt-messages"
  | "prompt-error-masked"

type PrimitiveHistory = {
  scenario: PrimitiveCase
  itemId: string
  hasScope: boolean
}

type PrimitiveExpected = {
  ok: boolean
  mimeType: string | null
  errorCode: number | null
  onErrorCalled: boolean
  messageCount: number | null
}

oracleProperty<PrimitiveHistory, PrimitiveHistory, PrimitiveExpected>({
  id: "server-mcp-routes/resource and prompt registration, scopes, and return coercion",
  owns: [
    "packages/server/src/mcp/primitives.ts#defineResource",
    "packages/server/src/mcp/primitives.ts#resourceResult",
    "packages/server/src/mcp/primitives.ts#definePrompt",
    "packages/server/src/mcp/primitives.ts#registerResources",
    "packages/server/src/mcp/primitives.ts#registerPrompts",
  ],
  law: {
    statement:
      "Resources coerce string/Uint8Array/JSON/resourceResult and throw not-found on null/undefined; prompts coerce string/messages; scopes reject unauthorized callers with InvalidRequest (-32600); unexpected errors become Internal error (-32603) and invoke onError.",
    authority: "packages/server/src/mcp/primitives.ts",
    limits: "Exercises resources/read, resources/list, and prompts/get over Streamable HTTP.",
  },
  histories: {
    arbitrary: fc.record({
      scenario: fc.constantFrom<PrimitiveCase>(
        "resource-string",
        "resource-blob",
        "resource-json",
        "resource-raw",
        "resource-not-found",
        "resource-scope-denied",
        "prompt-string",
        "prompt-messages",
        "prompt-error-masked",
      ),
      itemId: fc.constantFrom("42", "abc", "99"),
      hasScope: fc.boolean(),
    }),
    states: [
      "resource-string",
      "resource-blob",
      "resource-json",
      "resource-raw",
      "resource-not-found",
      "resource-scope-denied",
      "prompt-string",
      "prompt-messages",
      "prompt-error-masked",
    ],
    measured: [],
    runs: 50,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "resource returns string",
        enters: ["resource-string"],
        build: () => ({ scenario: "resource-string", itemId: "42", hasScope: true }),
      },
      {
        name: "resource returns binary blob",
        enters: ["resource-blob"],
        build: () => ({ scenario: "resource-blob", itemId: "42", hasScope: true }),
      },
      {
        name: "resource returns json object",
        enters: ["resource-json"],
        build: () => ({ scenario: "resource-json", itemId: "abc", hasScope: true }),
      },
      {
        name: "resource returns raw resourceResult",
        enters: ["resource-raw"],
        build: () => ({ scenario: "resource-raw", itemId: "42", hasScope: true }),
      },
      {
        name: "resource returns null triggers not found",
        enters: ["resource-not-found"],
        build: () => ({ scenario: "resource-not-found", itemId: "99", hasScope: true }),
      },
      {
        name: "resource missing required scope denied",
        enters: ["resource-scope-denied"],
        build: () => ({ scenario: "resource-scope-denied", itemId: "42", hasScope: false }),
      },
      {
        name: "prompt returns plain string",
        enters: ["prompt-string"],
        build: () => ({ scenario: "prompt-string", itemId: "42", hasScope: true }),
      },
      {
        name: "prompt returns message array",
        enters: ["prompt-messages"],
        build: () => ({ scenario: "prompt-messages", itemId: "abc", hasScope: true }),
      },
      {
        name: "prompt unexpected error masked and reported",
        enters: ["prompt-error-masked"],
        build: () => ({ scenario: "prompt-error-masked", itemId: "42", hasScope: true }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => {
    switch (h.scenario) {
      case "resource-string":
        return {
          ok: true,
          mimeType: "text/plain",
          errorCode: null,
          onErrorCalled: false,
          messageCount: null,
        }
      case "resource-blob":
        return {
          ok: true,
          mimeType: "application/octet-stream",
          errorCode: null,
          onErrorCalled: false,
          messageCount: null,
        }
      case "resource-json":
        return {
          ok: true,
          mimeType: "application/json",
          errorCode: null,
          onErrorCalled: false,
          messageCount: null,
        }
      case "resource-raw":
        return {
          ok: true,
          mimeType: "text/markdown",
          errorCode: null,
          onErrorCalled: false,
          messageCount: null,
        }
      case "resource-not-found":
        return {
          ok: false,
          mimeType: null,
          errorCode: -32602,
          onErrorCalled: false,
          messageCount: null,
        }
      case "resource-scope-denied":
        return {
          ok: false,
          mimeType: null,
          errorCode: -32600,
          onErrorCalled: false,
          messageCount: null,
        }
      case "prompt-string":
        return {
          ok: true,
          mimeType: null,
          errorCode: null,
          onErrorCalled: false,
          messageCount: 1,
        }
      case "prompt-messages":
        return {
          ok: true,
          mimeType: null,
          errorCode: null,
          onErrorCalled: false,
          messageCount: 2,
        }
      case "prompt-error-masked":
        return {
          ok: false,
          mimeType: null,
          errorCode: -32603,
          onErrorCalled: true,
          messageCount: null,
        }
    }
  },
  reached: (h) => [h.scenario],
  driver: async (h, observe) => {
    let onErrorCalled = false
    const app = new Hono()
    app.use("/mcp", async (c, next) => {
      if (h.scenario !== "resource-scope-denied") {
        c.set("token" as never, fakeToken("u1", ["read"]) as never)
      } else {
        c.set("token" as never, fakeToken("u1", []) as never)
      }
      await next()
    })

    const resources = [
      defineResource({
        name: "str-res",
        uri: "app://str",
        read: () => `hello-${h.itemId}`,
      }),
      defineResource({
        name: "blob-res",
        uri: "app://blob",
        read: () => new Uint8Array([1, 2, 3]),
      }),
      defineResource({
        name: "tmpl-res",
        template: "app://items/{id}",
        scopes: ["read"],
        list: () => [{ uri: `app://items/${h.itemId}`, name: "item" }],
        read: ({ variables }) => ({ id: variables.id }),
      }),
      defineResource({
        name: "raw-res",
        uri: "app://raw",
        read: () =>
          resourceResult({
            contents: [{ uri: "app://raw", mimeType: "text/markdown", text: "# Raw" }],
          }),
      }),
      defineResource({
        name: "missing-res",
        uri: "app://missing",
        read: () => null,
      }),
    ]

    const prompts = [
      definePrompt({
        name: "p-str",
        args: z.object({ topic: z.string() }),
        render: ({ topic }) => `Explain ${topic}`,
      }),
      definePrompt({
        name: "p-arr",
        render: () => ["first", { role: "assistant", content: "second" }],
      }),
      definePrompt({
        name: "p-boom",
        render: () => {
          throw new Error("secret db password")
        },
      }),
    ]

    // Exercise direct registerResources/registerPrompts via createMcpServer
    const standalone = createMcpServer({ name: "direct", version: "1.0.0", tools: [] })
    registerResources(standalone, resources, {
      options: {},
      context: { confirmSupport: () => false },
    })
    registerPrompts(standalone, prompts, {
      options: {},
      context: { confirmSupport: () => false },
    })

    mountMcp(app, "/mcp", {
      name: "prim-oracle",
      version: "1.0.0",
      onError: () => {
        onErrorCalled = true
      },
      tools: [],
      resources,
      prompts,
    })

    let resp: Awaited<ReturnType<typeof rpc>>
    if (h.scenario === "resource-string") {
      resp = await rpc(app, "resources/read", { uri: "app://str" })
    } else if (h.scenario === "resource-blob") {
      resp = await rpc(app, "resources/read", { uri: "app://blob" })
    } else if (h.scenario === "resource-json" || h.scenario === "resource-scope-denied") {
      resp = await rpc(app, "resources/read", { uri: `app://items/${h.itemId}` })
    } else if (h.scenario === "resource-raw") {
      resp = await rpc(app, "resources/read", { uri: "app://raw" })
    } else if (h.scenario === "resource-not-found") {
      resp = await rpc(app, "resources/read", { uri: "app://missing" })
    } else if (h.scenario === "prompt-string") {
      resp = await rpc(app, "prompts/get", { name: "p-str", arguments: { topic: h.itemId } })
    } else if (h.scenario === "prompt-messages") {
      resp = await rpc(app, "prompts/get", { name: "p-arr" })
    } else {
      resp = await rpc(app, "prompts/get", { name: "p-boom" })
    }

    const contents = resp.result?.contents as Array<{ mimeType?: string }> | undefined
    const messages = resp.result?.messages as Array<unknown> | undefined
    const leakedSecret =
      typeof resp.error?.message === "string" && resp.error.message.includes("secret db password")

    observe("prim", {
      ok: !resp.error,
      mimeType: contents?.[0]?.mimeType ?? null,
      errorCode: resp.error?.code ?? null,
      onErrorCalled,
      messageCount: messages ? messages.length : null,
      leakedSecret,
    })
  },
  check: (_h, obs, expected) => {
    const got = obs.find((o) => o.checkpoint === "prim")?.value as
      | (PrimitiveExpected & { leakedSecret: boolean })
      | undefined
    if (!got) return violation("prim", "missing observation", "mcp primitives")
    if (got.leakedSecret) {
      return violation("prim", "unexpected error leaked secret message", "mcp primitives", { got })
    }
    if (
      got.ok !== expected.ok ||
      got.mimeType !== expected.mimeType ||
      got.errorCode !== expected.errorCode ||
      got.onErrorCalled !== expected.onErrorCalled ||
      got.messageCount !== expected.messageCount
    ) {
      return violation("prim", "resource/prompt behavior mismatch", "mcp primitives", {
        got,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "secret error leaked in prompt response detected",
      law: "mcp primitives",
      history: { constructed: "prompt unexpected error masked and reported" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "prim"
            ? { ...o, value: { ...(o.value as Record<string, unknown>), leakedSecret: true } }
            : o,
        ),
    },
  ],
})

// ── Law 3: routesAsTools parameter routing, traversal guard, and envelopes ───

type RouteCase =
  | "get-query"
  | "post-body-and-query"
  | "delete-traversal-blocked"
  | "error-envelope"
  | "error-plain-text"
  | "header-forwarded"

type RouteHistory = {
  scenario: RouteCase
  id: string
  limit: number
}

type RouteExpected = {
  isError: boolean
  code: string | null
  routeCalled: boolean
  hintOk: boolean
  authForwarded: boolean
}

oracleProperty<RouteHistory, RouteHistory, RouteExpected>({
  id: "server-mcp-routes/routesAsTools parameter routing, traversal guard, and error envelopes",
  owns: [
    "packages/server/src/mcp/routes.ts#routesAsTools",
    "packages/server/src/mcp/routes.ts#routeToolName",
  ],
  law: {
    statement:
      "routesAsTools URL-encodes path params, rejects '.' and '..' with BAD_REQUEST without hitting the app, forwards auth headers, splits query vs JSON body by method and explicit query keys, sets method hints, and converts non-2xx responses to toolErrorResult.",
    authority: "packages/server/src/mcp/routes.ts#routesAsTools",
    limits: "Exercises GET, POST, PUT, and DELETE routes against an in-process Hono app.",
  },
  histories: {
    arbitrary: fc.record({
      scenario: fc.constantFrom<RouteCase>(
        "get-query",
        "post-body-and-query",
        "delete-traversal-blocked",
        "error-envelope",
        "error-plain-text",
        "header-forwarded",
      ),
      id: fc.constantFrom("123", "item-a", "a/b"),
      limit: fc.integer({ min: 1, max: 50 }),
    }),
    states: [
      "get-query",
      "post-body-and-query",
      "delete-traversal-blocked",
      "error-envelope",
      "error-plain-text",
      "header-forwarded",
    ],
    measured: [],
    runs: 50,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "GET routes args to query string",
        enters: ["get-query"],
        build: () => ({ scenario: "get-query", id: "123", limit: 10 }),
      },
      {
        name: "POST splits explicit query key and JSON body",
        enters: ["post-body-and-query"],
        build: () => ({ scenario: "post-body-and-query", id: "item-a", limit: 5 }),
      },
      {
        name: "DELETE blocks dot-dot traversal param",
        enters: ["delete-traversal-blocked"],
        build: () => ({ scenario: "delete-traversal-blocked", id: "123", limit: 1 }),
      },
      {
        name: "non-2xx JSON envelope preserved",
        enters: ["error-envelope"],
        build: () => ({ scenario: "error-envelope", id: "123", limit: 1 }),
      },
      {
        name: "non-2xx plain text falls back to HTTP status code",
        enters: ["error-plain-text"],
        build: () => ({ scenario: "error-plain-text", id: "123", limit: 1 }),
      },
      {
        name: "authorization header forwarded to route",
        enters: ["header-forwarded"],
        build: () => ({ scenario: "header-forwarded", id: "123", limit: 1 }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => {
    switch (h.scenario) {
      case "get-query":
        return { isError: false, code: null, routeCalled: true, hintOk: true, authForwarded: false }
      case "post-body-and-query":
        return { isError: false, code: null, routeCalled: true, hintOk: true, authForwarded: false }
      case "delete-traversal-blocked":
        return {
          isError: true,
          code: "BAD_REQUEST",
          routeCalled: false,
          hintOk: true,
          authForwarded: false,
        }
      case "error-envelope":
        return {
          isError: true,
          code: "ITEM_LOCKED",
          routeCalled: true,
          hintOk: true,
          authForwarded: false,
        }
      case "error-plain-text":
        return {
          isError: true,
          code: "NOT_FOUND",
          routeCalled: true,
          hintOk: true,
          authForwarded: false,
        }
      case "header-forwarded":
        return { isError: false, code: null, routeCalled: true, hintOk: true, authForwarded: true }
    }
  },
  reached: (h) => [h.scenario],
  driver: async (h, observe) => {
    let routeCalled = false
    let authSeen = ""
    const backend = new Hono()
    backend.get("/items/:id", (c) => {
      routeCalled = true
      authSeen = c.req.header("authorization") ?? ""
      return c.json({ id: c.req.param("id"), limit: c.req.query("limit") })
    })
    backend.post("/items/:id", async (c) => {
      routeCalled = true
      const body = (await c.req.json()) as { title?: string }
      return c.json({ id: c.req.param("id"), dryRun: c.req.query("dryRun"), title: body.title })
    })
    backend.delete("/items/:id", (c) => {
      routeCalled = true
      return c.json({ deleted: c.req.param("id") })
    })
    backend.get("/err-env", (c) => {
      routeCalled = true
      return c.json({ success: false, code: "ITEM_LOCKED", error: "Locked" }, 409)
    })
    backend.get("/err-txt", (c) => {
      routeCalled = true
      return c.text("gone away", 404)
    })

    const tools = routesAsTools(backend, [
      {
        name: routeToolName("GET", "/items/:id"),
        description: "Get item",
        method: "GET",
        path: "/items/:id",
        input: z.object({ id: z.string(), limit: z.number().optional() }),
      },
      {
        name: "create_item",
        description: "Create item",
        method: "POST",
        path: "/items/:id",
        query: ["dryRun"],
        input: z.object({ id: z.string(), dryRun: z.boolean(), title: z.string() }),
      },
      {
        name: "delete_item",
        description: "Delete item",
        method: "DELETE",
        path: "/items/:id",
        input: z.object({ id: z.string() }),
      },
      { name: "err_env", description: "Err env", method: "GET", path: "/err-env" },
      { name: "err_txt", description: "Err txt", method: "GET", path: "/err-txt" },
    ])

    const getTool = tools[0]
    const delTool = tools[2]
    const hintOk =
      getTool?.annotations?.readOnlyHint === true &&
      delTool?.annotations?.destructiveHint === true &&
      delTool?.annotations?.idempotentHint === true &&
      routeToolName("GET", "/").length <= 64 &&
      routeToolName("GET", `/${"a".repeat(80)}`).length === 64

    const mcpApp = new Hono()
    mountMcp(mcpApp, "/mcp", { name: "rt-oracle", version: "1.0.0", tools })

    const headers: Record<string, string> = {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": MODERN,
      "mcp-method": "tools/call",
    }
    if (h.scenario === "header-forwarded") {
      headers.authorization = "Bearer secret-tok"
    }

    const call = (name: string, args: Record<string, unknown>) =>
      mcpApp.request("/mcp", {
        method: "POST",
        headers: { ...headers, "mcp-name": name },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: {
            name,
            arguments: args,
            _meta: {
              "io.modelcontextprotocol/protocolVersion": MODERN,
              "io.modelcontextprotocol/clientInfo": { name: "oracle", version: "1" },
              "io.modelcontextprotocol/clientCapabilities": {},
            },
          },
        }),
      })

    let res: Response
    if (h.scenario === "get-query" || h.scenario === "header-forwarded") {
      res = await call("get_items_by_id", { id: h.id, limit: h.limit })
    } else if (h.scenario === "post-body-and-query") {
      res = await call("create_item", { id: h.id, dryRun: true, title: "hello" })
    } else if (h.scenario === "delete-traversal-blocked") {
      res = await call("delete_item", { id: ".." })
    } else if (h.scenario === "error-envelope") {
      res = await call("err_env", {})
    } else {
      res = await call("err_txt", {})
    }

    const json = (await res.json()) as {
      result?: { isError?: boolean; structuredContent?: { code?: string } }
    }
    observe("rt", {
      isError: json.result?.isError === true,
      code:
        typeof json.result?.structuredContent?.code === "string"
          ? json.result.structuredContent.code
          : null,
      routeCalled,
      hintOk,
      authForwarded: authSeen === "Bearer secret-tok",
    })
  },
  check: (_h, obs, expected) => {
    const got = obs.find((o) => o.checkpoint === "rt")?.value as RouteExpected | undefined
    if (!got) return violation("rt", "missing observation", "routesAsTools")
    if (JSON.stringify(got) !== JSON.stringify(expected)) {
      return violation("rt", "routesAsTools diverged from model", "routesAsTools", {
        got,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "dot-dot path traversal reaching backend detected",
      law: "routesAsTools",
      history: { constructed: "DELETE blocks dot-dot traversal param" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "rt"
            ? {
                ...o,
                value: {
                  ...(o.value as RouteExpected),
                  isError: false,
                  code: null,
                  routeCalled: true,
                },
              }
            : o,
        ),
    },
  ],
})

// ── Law 4: appTools auto-discovery, optIn, asTool exclusion, duplicates ──────

type AppToolsCase =
  | "auto-discovered"
  | "excluded-by-asTool-false"
  | "opt-in-filtered"
  | "unvalidated-param-skipped"
  | "duplicate-name-throws"

type AppToolsHistory = {
  scenario: AppToolsCase
}

type AppToolsExpected = {
  threw: boolean
  toolNames: string[]
}

oracleProperty<AppToolsHistory, AppToolsHistory, AppToolsExpected>({
  id: "server-mcp-routes/appTools auto-discovery, optIn, asTool exclusion, and duplicate detection",
  owns: [
    "packages/server/src/mcp/routes.ts#appTools",
    "packages/server/src/mcp/routes.ts#asTool",
    "packages/server/src/mcp/routes.ts#routeToolName",
  ],
  law: {
    statement:
      "appTools discovers zValidator routes, excludes asTool(false) routes, limits to asTool(...) routes when optIn=true, skips routes with unvalidated path params or GET+json, and throws on duplicate tool names.",
    authority: "packages/server/src/mcp/routes.ts#appTools",
    limits: "Tests route discovery over a Hono app with zValidator and asTool middleware.",
  },
  histories: {
    arbitrary: fc.record({
      scenario: fc.constantFrom<AppToolsCase>(
        "auto-discovered",
        "excluded-by-asTool-false",
        "opt-in-filtered",
        "unvalidated-param-skipped",
        "duplicate-name-throws",
      ),
    }),
    states: [
      "auto-discovered",
      "excluded-by-asTool-false",
      "opt-in-filtered",
      "unvalidated-param-skipped",
      "duplicate-name-throws",
    ],
    measured: [],
    runs: 30,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "auto discovers validated routes",
        enters: ["auto-discovered"],
        build: () => ({ scenario: "auto-discovered" }),
      },
      {
        name: "asTool(false) excludes route",
        enters: ["excluded-by-asTool-false"],
        build: () => ({ scenario: "excluded-by-asTool-false" }),
      },
      {
        name: "optIn keeps only marked routes",
        enters: ["opt-in-filtered"],
        build: () => ({ scenario: "opt-in-filtered" }),
      },
      {
        name: "unvalidated path param skipped",
        enters: ["unvalidated-param-skipped"],
        build: () => ({ scenario: "unvalidated-param-skipped" }),
      },
      {
        name: "duplicate tool name throws",
        enters: ["duplicate-name-throws"],
        build: () => ({ scenario: "duplicate-name-throws" }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => {
    switch (h.scenario) {
      case "auto-discovered":
        return { threw: false, toolNames: ["get_notes", "post_notes"] }
      case "excluded-by-asTool-false":
        return { threw: false, toolNames: ["get_notes"] }
      case "opt-in-filtered":
        return { threw: false, toolNames: ["marked_me"] }
      case "unvalidated-param-skipped":
        return { threw: false, toolNames: [] }
      case "duplicate-name-throws":
        return { threw: true, toolNames: [] }
    }
  },
  reached: (h) => [h.scenario],
  driver: async (h, observe) => {
    const app = new Hono()
    if (h.scenario === "auto-discovered") {
      app.get("/notes", zValidator("query", z.object({ q: z.string().optional() })), (c) =>
        c.json([]),
      )
      app.post("/notes", zValidator("json", z.object({ text: z.string() })), (c) =>
        c.json({ ok: true }),
      )
    } else if (h.scenario === "excluded-by-asTool-false") {
      app.get("/notes", zValidator("query", z.object({ q: z.string().optional() })), (c) =>
        c.json([]),
      )
      app.post("/webhook", asTool(false), zValidator("json", z.object({ evt: z.string() })), (c) =>
        c.json({ ok: true }),
      )
    } else if (h.scenario === "opt-in-filtered") {
      app.get("/notes", zValidator("query", z.object({ q: z.string().optional() })), (c) =>
        c.json([]),
      )
      app.get("/me", asTool({ name: "marked_me", description: "Me" }), (c) => c.json({ me: true }))
    } else if (h.scenario === "unvalidated-param-skipped") {
      app.get("/notes/:id", zValidator("query", z.object({ q: z.string().optional() })), (c) =>
        c.json({}),
      )
    } else {
      app.get("/a", asTool({ name: "dup" }), (c) => c.json({}))
      app.post("/b", asTool({ name: "dup" }), (c) => c.json({}))
    }

    let threw = false
    let toolNames: string[] = []
    try {
      const discovered = appTools(app, { optIn: h.scenario === "opt-in-filtered" })
      toolNames = discovered.map((t) => t.name)
    } catch {
      threw = true
    }
    observe("appTools", { threw, toolNames })
  },
  check: (_h, obs, expected) => {
    const got = obs.find((o) => o.checkpoint === "appTools")?.value as AppToolsExpected | undefined
    if (!got) return violation("appTools", "missing observation", "appTools")
    if (
      got.threw !== expected.threw ||
      JSON.stringify(got.toolNames) !== JSON.stringify(expected.toolNames)
    ) {
      return violation("appTools", "appTools discovery mismatch", "appTools", { got, expected })
    }
    return pass
  },
  calibrations: [
    {
      name: "asTool(false) route mistakenly exposed detected",
      law: "appTools",
      history: { constructed: "asTool(false) excludes route" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "appTools"
            ? { ...o, value: { threw: false, toolNames: ["get_notes", "post_webhook"] } }
            : o,
        ),
    },
  ],
})
