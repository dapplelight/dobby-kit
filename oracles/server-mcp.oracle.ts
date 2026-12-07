/**
 * This oracle owns `@dobbykit/server`'s MCP server tool gating, rate limiting, and
 * human-in-the-loop interaction primitives (`confirm`, `requireApproval`).
 * Owns: packages/server/src/mcp/server.ts#createMcpServer,
 *   packages/server/src/mcp/server.ts#resolveMcpServer,
 *   packages/server/src/mcp/server.ts#defineTool,
 *   packages/server/src/mcp/server.ts#toolResult,
 *   packages/server/src/mcp/interaction.ts#confirm,
 *   packages/server/src/mcp/interaction.ts#requireApproval
 *
 * Laws:
 * 1. `scope, visibility, and unlisted tool enforcement`: `visible: false` hides a tool from both
 *    `tools/list` and `tools/call`; `listed: false` hides a tool from `tools/list` while keeping it
 *    callable; `scopes` rejects any caller missing a required scope with `insufficient_scope`
 *    without invoking the handler; `onToolCall` observes every completed call with matching `ok`
 *    and `code`.
 * 2. `per-tool rate limit isolation and fail-open`: calls up to `max` per `(tool, principal)`
 *    succeed, calls above `max` return `RATE_LIMITED` without invoking the handler, distinct tools
 *    and principals never share buckets, and a throwing store fails open.
 * 3. `confirm elicitation and signed argument binding`: clients without elicitation receive
 *    `"unsupported"`; clients with elicitation that accept `{ confirm: true }` with matching
 *    canonical arguments (independent of key order) receive `"confirmed"`; decline/cancel/false
 *    returns `"declined"`; replaying a signed `requestState` with altered arguments returns
 *    `"declined"`.
 * 4. `requireApproval durable lifecycle`: on a non-elicitation client with an `approvals` store
 *    and principal, an unapproved call returns `APPROVAL_PENDING`, a denied record returns
 *    `APPROVAL_DECLINED`, an approved record authorizes exactly ONE call for the exact canonical
 *    arguments (subsequent calls or mismatched arguments return `APPROVAL_PENDING`), and without a
 *    store or principal it fails closed with `APPROVAL_REQUIRED`.
 *
 * Authority: `packages/server/src/mcp/server.ts`, `packages/server/src/mcp/interaction.ts`.
 */

import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { z } from "zod"
import { Hono } from "../packages/server/node_modules/hono/dist/index.js"
import { memoryKv } from "../packages/server/src/adapters/index.ts"
import { kvApprovals } from "../packages/server/src/mcp/approvals.ts"
import { createMcpClient } from "../packages/server/src/mcp/client.ts"
import { mountMcp } from "../packages/server/src/mcp/hono.ts"
import {
  confirm,
  isConfirmPending,
  requireApproval,
} from "../packages/server/src/mcp/interaction.ts"
import { defineTool, type ToolCallEvent } from "../packages/server/src/mcp/server.ts"
import { memoryStore, type RateLimitStore } from "../packages/server/src/middleware/rate-limit.ts"
import type { VerifiedToken } from "../packages/server/src/oauth-rs/verify.ts"

const MODERN = "2026-07-28"
const CONFIRM_KEY = "k".repeat(32)

function fakeToken(sub: string, scopes: string[]): VerifiedToken {
  return {
    claims: { sub, iss: "https://issuer.test", aud: "https://api.test" },
    scopes,
  }
}

function makeClient(app: Hono, headers?: Record<string, string>) {
  return createMcpClient({
    url: "http://oracle.local/mcp",
    era: "modern",
    ...(headers ? { headers } : {}),
    fetch: (req) => Promise.resolve(app.fetch(req)),
  })
}

// ── Law 1: Scope, visibility, and unlisted tool enforcement ──────────────────

type GateHistory = {
  visible: boolean
  listed: boolean
  requiredScopeMask: number // bit 0 = "read", bit 1 = "write"
  callerScopeMask: number // bit 0 = "read", bit 1 = "write", -1 = no token
}

type GateModel = {
  inList: boolean
  callable: boolean
  allowed: boolean
  expectedCode: string | null
}

const SCOPE_LIST = ["read", "write"] as const

function decodeScopes(mask: number): string[] {
  const out: string[] = []
  if (mask & 1) out.push(SCOPE_LIST[0])
  if (mask & 2) out.push(SCOPE_LIST[1])
  return out
}

oracleProperty<GateHistory, GateHistory, GateModel>({
  id: "server-mcp/scope, visibility, and unlisted tool enforcement",
  owns: [
    "packages/server/src/mcp/server.ts#createMcpServer",
    "packages/server/src/mcp/server.ts#resolveMcpServer",
    "packages/server/src/mcp/server.ts#defineTool",
  ],
  law: {
    statement:
      "visible=false removes a tool from tools/list and tools/call; listed=false hides it from tools/list while keeping it callable; scopes rejects callers missing any required scope with insufficient_scope without running the handler.",
    authority: "packages/server/src/mcp/server.ts#createMcpServer and #resolveMcpServer",
    limits: "Tests single-tool registration with 0-2 scopes over Streamable HTTP transport.",
  },
  histories: {
    arbitrary: fc.record({
      visible: fc.boolean(),
      listed: fc.boolean(),
      requiredScopeMask: fc.integer({ min: 0, max: 3 }),
      callerScopeMask: fc.integer({ min: -1, max: 3 }),
    }),
    states: ["hidden", "unlisted-allowed", "listed-allowed", "scope-denied"],
    measured: [],
    runs: 50,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "hidden by visible predicate",
        enters: ["hidden"],
        build: () => ({ visible: false, listed: true, requiredScopeMask: 0, callerScopeMask: 3 }),
      },
      {
        name: "unlisted tool still callable",
        enters: ["unlisted-allowed"],
        build: () => ({ visible: true, listed: false, requiredScopeMask: 1, callerScopeMask: 1 }),
      },
      {
        name: "listed tool allowed with scopes",
        enters: ["listed-allowed"],
        build: () => ({ visible: true, listed: true, requiredScopeMask: 3, callerScopeMask: 3 }),
      },
      {
        name: "missing scope denied",
        enters: ["scope-denied"],
        build: () => ({ visible: true, listed: true, requiredScopeMask: 3, callerScopeMask: 1 }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => {
    if (!h.visible) {
      return { inList: false, callable: false, allowed: false, expectedCode: null }
    }
    const req = decodeScopes(h.requiredScopeMask)
    const got = h.callerScopeMask < 0 ? [] : decodeScopes(h.callerScopeMask)
    const hasAll = req.every((s) => got.includes(s))
    return {
      inList: h.listed,
      callable: true,
      allowed: hasAll,
      expectedCode: hasAll ? null : "insufficient_scope",
    }
  },
  reached: (h) => {
    if (!h.visible) return ["hidden"]
    const req = decodeScopes(h.requiredScopeMask)
    const got = h.callerScopeMask < 0 ? [] : decodeScopes(h.callerScopeMask)
    const hasAll = req.every((s) => got.includes(s))
    if (!hasAll) return ["scope-denied"]
    return [h.listed ? "listed-allowed" : "unlisted-allowed"]
  },
  driver: async (h, observe) => {
    const reqScopes = decodeScopes(h.requiredScopeMask)
    const callerToken =
      h.callerScopeMask < 0 ? undefined : fakeToken("user_1", decodeScopes(h.callerScopeMask))
    let handlerCalls = 0
    const events: ToolCallEvent[] = []
    const app = new Hono()
    app.use("/mcp", async (c, next) => {
      if (callerToken) {
        c.set("token" as never, callerToken as never)
      }
      await next()
    })
    mountMcp(app, "/mcp", {
      name: "gate-test",
      version: "1.0.0",
      onToolCall: (e) => {
        events.push(e)
      },
      tools: [
        defineTool({
          name: "target_tool",
          description: "Target",
          listed: h.listed,
          visible: () => h.visible,
          ...(reqScopes.length > 0 ? { scopes: reqScopes } : {}),
          handler: () => {
            handlerCalls++
            return "ok"
          },
        }),
      ],
    })

    const client = makeClient(app)
    const listed = await client.listTools()
    const inList = listed.some((t) => t.name === "target_tool")

    let callFailedProtocol = false
    let isError = false
    let errorCode: string | null = null
    try {
      const res = await client.callTool("target_tool", {})
      isError = res.isError === true
      const sc = res.structuredContent as { code?: string } | undefined
      errorCode = typeof sc?.code === "string" ? sc.code : null
    } catch {
      callFailedProtocol = true
    }

    observe("gate", {
      inList,
      callFailedProtocol,
      isError,
      errorCode,
      handlerCalls,
      eventCount: events.length,
      eventOk: events[0]?.ok ?? null,
      eventCode: events[0]?.code ?? null,
    })
  },
  check: (_h, obs, expected) => {
    const got = obs.find((o) => o.checkpoint === "gate")?.value as
      | {
          inList: boolean
          callFailedProtocol: boolean
          isError: boolean
          errorCode: string | null
          handlerCalls: number
          eventCount: number
          eventOk: boolean | null
          eventCode: string | null
        }
      | undefined
    if (!got) return violation("gate", "missing observation", "mcp gating")
    if (got.inList !== expected.inList) {
      return violation("gate", "tools/list visibility mismatch", "mcp gating", { got, expected })
    }
    if (!expected.callable) {
      if (!got.callFailedProtocol && !got.isError) {
        return violation("gate", "hidden tool was callable", "mcp gating", { got, expected })
      }
      if (got.handlerCalls !== 0) {
        return violation("gate", "hidden tool invoked handler", "mcp gating", { got, expected })
      }
      return pass
    }
    if (got.callFailedProtocol) {
      return violation("gate", "callable tool threw protocol error", "mcp gating", {
        got,
        expected,
      })
    }
    if (expected.allowed) {
      if (got.isError || got.handlerCalls !== 1 || got.eventCount !== 1 || got.eventOk !== true) {
        return violation("gate", "allowed tool failed or skipped hook", "mcp gating", {
          got,
          expected,
        })
      }
    } else {
      if (
        !got.isError ||
        got.errorCode !== expected.expectedCode ||
        got.handlerCalls !== 0 ||
        got.eventCount !== 1 ||
        got.eventOk !== false ||
        got.eventCode !== expected.expectedCode
      ) {
        return violation("gate", "scope denial mismatch", "mcp gating", { got, expected })
      }
    }
    return pass
  },
  calibrations: [
    {
      name: "unlisted tool mistakenly shown in list detected",
      law: "mcp gating",
      history: { constructed: "unlisted tool still callable" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "gate"
            ? { ...o, value: { ...(o.value as Record<string, unknown>), inList: true } }
            : o,
        ),
    },
    {
      name: "missing scope allowed to run handler detected",
      law: "mcp gating",
      history: { constructed: "missing scope denied" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "gate"
            ? {
                ...o,
                value: {
                  ...(o.value as Record<string, unknown>),
                  isError: false,
                  handlerCalls: 1,
                },
              }
            : o,
        ),
    },
  ],
})

// ── Law 2: Per-tool rate limit isolation and fail-open ───────────────────────

type RateOp = { tool: "alpha" | "beta"; principal: "p1" | "p2" }
type RateHistory = {
  globalMax: number
  alphaMax: number
  storeThrows: boolean
  ops: RateOp[]
}
type RateExpected = {
  results: Array<{ ok: boolean; code: string | null }>
  totalHandlerCalls: number
}

oracleProperty<RateHistory, RateHistory, RateExpected>({
  id: "server-mcp/per-tool rate limit isolation and fail-open",
  owns: ["packages/server/src/mcp/server.ts#createMcpServer"],
  law: {
    statement:
      "Per-tool rateLimit overrides global rateLimit, enforces max calls per (tool, principal), returns RATE_LIMITED without invoking the handler when exceeded, and fails open when the store throws.",
    authority: "packages/server/src/mcp/server.ts#createMcpServer",
    limits: "Single active 60s window with memoryStore or a failing store.",
  },
  histories: {
    arbitrary: fc.record({
      globalMax: fc.integer({ min: 1, max: 3 }),
      alphaMax: fc.integer({ min: 1, max: 3 }),
      storeThrows: fc.boolean(),
      ops: fc.array(
        fc.record({
          tool: fc.constantFrom("alpha" as const, "beta" as const),
          principal: fc.constantFrom("p1" as const, "p2" as const),
        }),
        { minLength: 1, maxLength: 8 },
      ),
    }),
    states: ["allowed", "rate-limited", "fail-open", "isolated-buckets"],
    measured: [],
    runs: 40,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "exceeds per-tool limit",
        enters: ["allowed", "rate-limited"],
        build: () => ({
          globalMax: 3,
          alphaMax: 1,
          storeThrows: false,
          ops: [
            { tool: "alpha", principal: "p1" },
            { tool: "alpha", principal: "p1" },
          ],
        }),
      },
      {
        name: "distinct principals and tools isolated",
        enters: ["allowed", "isolated-buckets"],
        build: () => ({
          globalMax: 1,
          alphaMax: 1,
          storeThrows: false,
          ops: [
            { tool: "alpha", principal: "p1" },
            { tool: "alpha", principal: "p2" },
            { tool: "beta", principal: "p1" },
          ],
        }),
      },
      {
        name: "throwing store fails open",
        enters: ["fail-open"],
        build: () => ({
          globalMax: 1,
          alphaMax: 1,
          storeThrows: true,
          ops: [
            { tool: "alpha", principal: "p1" },
            { tool: "alpha", principal: "p1" },
          ],
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => {
    const counts = new Map<string, number>()
    const results: Array<{ ok: boolean; code: string | null }> = []
    let totalHandlerCalls = 0
    for (const op of h.ops) {
      if (h.storeThrows) {
        results.push({ ok: true, code: null })
        totalHandlerCalls++
        continue
      }
      const max = op.tool === "alpha" ? h.alphaMax : h.globalMax
      const bucket = `${op.tool}:${op.principal}`
      const n = (counts.get(bucket) ?? 0) + 1
      counts.set(bucket, n)
      if (n <= max) {
        results.push({ ok: true, code: null })
        totalHandlerCalls++
      } else {
        results.push({ ok: false, code: "RATE_LIMITED" })
      }
    }
    return { results, totalHandlerCalls }
  },
  reached: (h) => {
    if (h.storeThrows) return ["fail-open"]
    const states = new Set<string>()
    const counts = new Map<string, number>()
    const buckets = new Set<string>()
    for (const op of h.ops) {
      const max = op.tool === "alpha" ? h.alphaMax : h.globalMax
      const bucket = `${op.tool}:${op.principal}`
      buckets.add(bucket)
      const n = (counts.get(bucket) ?? 0) + 1
      counts.set(bucket, n)
      if (n <= max) states.add("allowed")
      else states.add("rate-limited")
    }
    if (buckets.size >= 2) states.add("isolated-buckets")
    return [...states]
  },
  driver: async (h, observe) => {
    const store: RateLimitStore = h.storeThrows
      ? {
          hit: async () => {
            throw new Error("redis down")
          },
        }
      : memoryStore()
    let handlerCalls = 0
    const app = new Hono()
    mountMcp(app, "/mcp", {
      name: "rl-test",
      version: "1.0.0",
      principal: ({ c }) => c?.req.header("x-principal") ?? "anonymous",
      rateLimit: { store, max: h.globalMax, windowSeconds: 60 },
      tools: [
        defineTool({
          name: "alpha",
          description: "Alpha",
          rateLimit: { max: h.alphaMax, windowSeconds: 60 },
          handler: () => {
            handlerCalls++
            return "alpha-ok"
          },
        }),
        defineTool({
          name: "beta",
          description: "Beta",
          handler: () => {
            handlerCalls++
            return "beta-ok"
          },
        }),
      ],
    })

    const c1 = makeClient(app, { "x-principal": "p1" })
    const c2 = makeClient(app, { "x-principal": "p2" })
    const results: Array<{ ok: boolean; code: string | null }> = []
    for (const op of h.ops) {
      const client = op.principal === "p1" ? c1 : c2
      const res = await client.callTool(op.tool, {})
      const sc = res.structuredContent as { code?: string } | undefined
      results.push({
        ok: res.isError !== true,
        code: typeof sc?.code === "string" ? sc.code : null,
      })
    }
    observe("rl", { results, totalHandlerCalls: handlerCalls })
  },
  check: (_h, obs, expected) => {
    const got = obs.find((o) => o.checkpoint === "rl")?.value as RateExpected | undefined
    if (!got) return violation("rl", "missing observation", "mcp rate limit")
    if (
      got.totalHandlerCalls !== expected.totalHandlerCalls ||
      JSON.stringify(got.results) !== JSON.stringify(expected.results)
    ) {
      return violation("rl", "rate limit behavior diverged from model", "mcp rate limit", {
        got,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "rate limited call invokes handler detected",
      law: "mcp rate limit",
      history: { constructed: "exceeds per-tool limit" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "rl"
            ? {
                ...o,
                value: {
                  results: [
                    { ok: true, code: null },
                    { ok: true, code: null },
                  ],
                  totalHandlerCalls: 2,
                },
              }
            : o,
        ),
    },
  ],
})

// ── Law 3: confirm() elicitation & signed argument binding ───────────────────

type ConfirmScenario =
  | "unsupported"
  | "accept-match"
  | "accept-reordered-keys"
  | "accept-false"
  | "decline"
  | "cancel"
  | "replay-mutated-args"

type ConfirmHistory = {
  scenario: ConfirmScenario
  amount: number
  tag: string
}

oracleProperty<ConfirmHistory, ConfirmHistory, { outcome: string; executed: boolean }>({
  id: "server-mcp/confirm elicitation and signed argument binding",
  owns: ["packages/server/src/mcp/interaction.ts#confirm"],
  law: {
    statement:
      "confirm() returns 'unsupported' without eliciting incapable clients, 'confirmed' on accept+true with canonical-matching args, and 'declined' on false/decline/cancel or when a signed requestState is replayed with mutated args.",
    authority: "packages/server/src/mcp/interaction.ts#confirm",
    limits: "Exercises confirm() with a 32-byte HMAC confirm.key over 2026-07-28 JSON-RPC.",
  },
  histories: {
    arbitrary: fc.record({
      scenario: fc.constantFrom<ConfirmScenario>(
        "unsupported",
        "accept-match",
        "accept-reordered-keys",
        "accept-false",
        "decline",
        "cancel",
        "replay-mutated-args",
      ),
      amount: fc.integer({ min: 1, max: 1000 }),
      tag: fc.constantFrom("a", "b", "refund"),
    }),
    states: [
      "unsupported",
      "accept-match",
      "accept-reordered-keys",
      "accept-false",
      "decline",
      "cancel",
      "replay-mutated-args",
    ],
    measured: [],
    runs: 50,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "no elicitation capability",
        enters: ["unsupported"],
        build: () => ({ scenario: "unsupported", amount: 10, tag: "a" }),
      },
      {
        name: "accepted with matching args",
        enters: ["accept-match"],
        build: () => ({ scenario: "accept-match", amount: 50, tag: "refund" }),
      },
      {
        name: "accepted with reordered object keys",
        enters: ["accept-reordered-keys"],
        build: () => ({ scenario: "accept-reordered-keys", amount: 25, tag: "b" }),
      },
      {
        name: "accepted with confirm false",
        enters: ["accept-false"],
        build: () => ({ scenario: "accept-false", amount: 10, tag: "a" }),
      },
      {
        name: "declined action",
        enters: ["decline"],
        build: () => ({ scenario: "decline", amount: 10, tag: "a" }),
      },
      {
        name: "cancelled action",
        enters: ["cancel"],
        build: () => ({ scenario: "cancel", amount: 10, tag: "a" }),
      },
      {
        name: "replayed signed state with mutated args rejected",
        enters: ["replay-mutated-args"],
        build: () => ({ scenario: "replay-mutated-args", amount: 100, tag: "refund" }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => {
    if (h.scenario === "unsupported") return { outcome: "unsupported", executed: false }
    if (h.scenario === "accept-match" || h.scenario === "accept-reordered-keys") {
      return { outcome: "confirmed", executed: true }
    }
    return { outcome: "declined", executed: false }
  },
  reached: (h) => [h.scenario],
  driver: async (h, observe) => {
    let executed = false
    let callCount = 0
    const app = new Hono()
    mountMcp(app, "/mcp", {
      name: "confirm-oracle",
      version: "1.0.0",
      confirm: { key: CONFIRM_KEY },
      tools: [
        defineTool({
          name: "transfer",
          description: "Transfer",
          input: z.object({ amount: z.number(), tag: z.string() }),
          handler: async (input, ctx) => {
            callCount++
            const boundArgs =
              h.scenario === "accept-reordered-keys" && callCount > 1
                ? { tag: input.tag, amount: input.amount }
                : { amount: input.amount, tag: input.tag }
            const ans = await confirm(ctx, {
              message: `Transfer ${input.amount}?`,
              args: boundArgs,
            })
            if (isConfirmPending(ans)) return ans
            if (ans === "confirmed") executed = true
            return ans
          },
        }),
      ],
    })

    const headers = {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": MODERN,
      "mcp-method": "tools/call",
      "mcp-name": "transfer",
    }
    const clientCaps = h.scenario === "unsupported" ? {} : { elicitation: {} }
    const meta = {
      "io.modelcontextprotocol/protocolVersion": MODERN,
      "io.modelcontextprotocol/clientInfo": { name: "oracle", version: "1" },
      "io.modelcontextprotocol/clientCapabilities": clientCaps,
    }

    const r1 = await app.request("/mcp", {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "transfer", arguments: { amount: h.amount, tag: h.tag }, _meta: meta },
      }),
    })
    const j1 = (await r1.json()) as {
      result: {
        content?: Array<{ text?: string }>
        inputRequests?: Record<string, unknown>
        requestState?: string
      }
    }

    if (h.scenario === "unsupported") {
      observe("confirm", { outcome: j1.result.content?.[0]?.text ?? "", executed })
      return
    }

    const inputId = Object.keys(j1.result.inputRequests ?? {})[0] ?? ""
    const responsePayload =
      h.scenario === "decline"
        ? { action: "decline" }
        : h.scenario === "cancel"
          ? { action: "cancel" }
          : h.scenario === "accept-false"
            ? { action: "accept", content: { confirm: false } }
            : { action: "accept", content: { confirm: true } }

    const retryArgs =
      h.scenario === "replay-mutated-args"
        ? { amount: h.amount + 1, tag: h.tag }
        : { amount: h.amount, tag: h.tag }

    const r2 = await app.request("/mcp", {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "transfer",
          arguments: retryArgs,
          requestState: j1.result.requestState,
          inputResponses: { [inputId]: responsePayload },
          _meta: meta,
        },
      }),
    })
    const j2 = (await r2.json()) as { result: { content?: Array<{ text?: string }> } }
    observe("confirm", { outcome: j2.result.content?.[0]?.text ?? "", executed })
  },
  check: (_h, obs, expected) => {
    const got = obs.find((o) => o.checkpoint === "confirm")?.value as
      | { outcome: string; executed: boolean }
      | undefined
    if (!got) return violation("confirm", "missing observation", "confirm binding")
    if (got.outcome !== expected.outcome || got.executed !== expected.executed) {
      return violation("confirm", "confirm outcome diverged from model", "confirm binding", {
        got,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "mutated-args replay mistakenly confirmed detected",
      law: "confirm binding",
      history: { constructed: "replayed signed state with mutated args rejected" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "confirm"
            ? { ...o, value: { outcome: "confirmed", executed: true } }
            : o,
        ),
    },
  ],
})

// ── Law 4: requireApproval durable lifecycle ─────────────────────────────────

type ApprovalDecision = "none" | "approve" | "deny"
type ApprovalHistory = {
  hasStore: boolean
  hasPrincipal: boolean
  decision: ApprovalDecision
  retryWithDifferentArgs: boolean
  amount: number
}

type ApprovalExpected = {
  firstCode: string
  secondExecuted: boolean
  secondCode: string | null
  thirdExecuted: boolean
  thirdCode: string | null
}

oracleProperty<ApprovalHistory, ApprovalHistory, ApprovalExpected>({
  id: "server-mcp/requireApproval durable lifecycle",
  owns: ["packages/server/src/mcp/interaction.ts#requireApproval"],
  law: {
    statement:
      "Without elicitation, requireApproval returns APPROVAL_REQUIRED when no store or principal exists; with both, it opens a pending record, denies on APPROVAL_DECLINED, executes exactly once on approval for matching args, and never reuses a consumed approval or matches different args.",
    authority: "packages/server/src/mcp/interaction.ts#requireApproval",
    limits: "Non-elicitation client backed by kvApprovals(memoryKv()).",
  },
  histories: {
    arbitrary: fc.record({
      hasStore: fc.boolean(),
      hasPrincipal: fc.boolean(),
      decision: fc.constantFrom<ApprovalDecision>("none", "approve", "deny"),
      retryWithDifferentArgs: fc.boolean(),
      amount: fc.integer({ min: 1, max: 500 }),
    }),
    states: [
      "no-store-or-principal",
      "still-pending",
      "denied",
      "approved-once",
      "approved-args-mismatch",
    ],
    measured: [],
    runs: 50,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "missing store fails closed",
        enters: ["no-store-or-principal"],
        build: () => ({
          hasStore: false,
          hasPrincipal: true,
          decision: "approve",
          retryWithDifferentArgs: false,
          amount: 40,
        }),
      },
      {
        name: "undecided stays pending",
        enters: ["still-pending"],
        build: () => ({
          hasStore: true,
          hasPrincipal: true,
          decision: "none",
          retryWithDifferentArgs: false,
          amount: 40,
        }),
      },
      {
        name: "denied blocks execution",
        enters: ["denied"],
        build: () => ({
          hasStore: true,
          hasPrincipal: true,
          decision: "deny",
          retryWithDifferentArgs: false,
          amount: 40,
        }),
      },
      {
        name: "approved executes once then requires new approval",
        enters: ["approved-once"],
        build: () => ({
          hasStore: true,
          hasPrincipal: true,
          decision: "approve",
          retryWithDifferentArgs: false,
          amount: 40,
        }),
      },
      {
        name: "approved record does not authorize different args",
        enters: ["approved-args-mismatch"],
        build: () => ({
          hasStore: true,
          hasPrincipal: true,
          decision: "approve",
          retryWithDifferentArgs: true,
          amount: 40,
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => {
    if (!h.hasStore || !h.hasPrincipal) {
      return {
        firstCode: "APPROVAL_REQUIRED",
        secondExecuted: false,
        secondCode: "APPROVAL_REQUIRED",
        thirdExecuted: false,
        thirdCode: "APPROVAL_REQUIRED",
      }
    }
    if (h.decision === "none") {
      return {
        firstCode: "APPROVAL_PENDING",
        secondExecuted: false,
        secondCode: "APPROVAL_PENDING",
        thirdExecuted: false,
        thirdCode: "APPROVAL_PENDING",
      }
    }
    if (h.decision === "deny") {
      return {
        firstCode: "APPROVAL_PENDING",
        secondExecuted: false,
        secondCode: h.retryWithDifferentArgs ? "APPROVAL_PENDING" : "APPROVAL_DECLINED",
        thirdExecuted: false,
        thirdCode: h.retryWithDifferentArgs ? "APPROVAL_PENDING" : "APPROVAL_DECLINED",
      }
    }
    if (h.retryWithDifferentArgs) {
      return {
        firstCode: "APPROVAL_PENDING",
        secondExecuted: false,
        secondCode: "APPROVAL_PENDING",
        thirdExecuted: false,
        thirdCode: "APPROVAL_PENDING",
      }
    }
    return {
      firstCode: "APPROVAL_PENDING",
      secondExecuted: true,
      secondCode: null,
      thirdExecuted: false,
      thirdCode: "APPROVAL_PENDING",
    }
  },
  reached: (h) => {
    if (!h.hasStore || !h.hasPrincipal) return ["no-store-or-principal"]
    if (h.decision === "none") return ["still-pending"]
    if (h.decision === "deny") return ["denied"]
    return [h.retryWithDifferentArgs ? "approved-args-mismatch" : "approved-once"]
  },
  driver: async (h, observe) => {
    const approvals = h.hasStore ? kvApprovals(memoryKv()) : undefined
    let executions = 0
    const app = new Hono()
    mountMcp(app, "/mcp", {
      name: "approval-oracle",
      version: "1.0.0",
      ...(approvals ? { approvals } : {}),
      principal: () => (h.hasPrincipal ? "user_42" : undefined),
      tools: [
        defineTool({
          name: "refund",
          description: "Refund",
          input: z.object({ amount: z.number() }),
          handler: async (input, ctx) => {
            const gate = await requireApproval(ctx, {
              summary: `Refund ${input.amount}`,
              args: input,
            })
            if (gate) return gate
            executions++
            return "refunded"
          },
        }),
      ],
    })

    const client = makeClient(app)
    const r1 = await client.callTool("refund", { amount: h.amount })
    const sc1 = r1.structuredContent as { code?: string; approval?: { id?: string } } | undefined
    const firstCode = sc1?.code ?? ""
    const id = sc1?.approval?.id

    if (approvals && id) {
      if (h.decision === "approve") await approvals.approve(id, "user_42")
      else if (h.decision === "deny") await approvals.deny(id, "user_42")
    }

    const retryAmount = h.retryWithDifferentArgs ? h.amount + 1 : h.amount
    const before2 = executions
    const r2 = await client.callTool("refund", { amount: retryAmount })
    const sc2 = r2.structuredContent as { code?: string } | undefined
    const secondExecuted = executions > before2
    const secondCode = typeof sc2?.code === "string" ? sc2.code : null

    const before3 = executions
    const r3 = await client.callTool("refund", { amount: retryAmount })
    const sc3 = r3.structuredContent as { code?: string } | undefined
    const thirdExecuted = executions > before3
    const thirdCode = typeof sc3?.code === "string" ? sc3.code : null

    observe("approval", { firstCode, secondExecuted, secondCode, thirdExecuted, thirdCode })
  },
  check: (_h, obs, expected) => {
    const got = obs.find((o) => o.checkpoint === "approval")?.value as ApprovalExpected | undefined
    if (!got) return violation("approval", "missing observation", "approval lifecycle")
    if (JSON.stringify(got) !== JSON.stringify(expected)) {
      return violation("approval", "approval lifecycle diverged from model", "approval lifecycle", {
        got,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "consumed approval reused on third call detected",
      law: "approval lifecycle",
      history: { constructed: "approved executes once then requires new approval" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "approval"
            ? {
                ...o,
                value: {
                  firstCode: "APPROVAL_PENDING",
                  secondExecuted: true,
                  secondCode: null,
                  thirdExecuted: true,
                  thirdCode: null,
                },
              }
            : o,
        ),
    },
  ],
})
