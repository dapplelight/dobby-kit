/**
 * Things app-a's MCP proposal asked for, built on the SDK's own
 * multi-round-trip input and progress notifications rather than a new
 * mechanism:
 *
 *   confirm(...)    ask before a destructive action, once per call
 *   elicitUrl(...)  send the person to a page: a sign-in, a payment, a key to paste
 *   progress(...)   report progress on a long-running tool
 *
 * All are plain functions a handler calls with its `ToolContext` — no new
 * registration shape, so they work with `defineTool` as it stands.
 */

import { inputRequired, inputResponse, isInputRequiredResult } from "@modelcontextprotocol/server"
import type { ApprovalRecord } from "./approvals.js"
import { type CallToolResult, type ToolContext, toolResult } from "./server.js"

const CONFIRM_KEY = "dobbykit_confirm"

/** The signed state `confirm()` mints and re-checks on the retry. */
export type ConfirmPayload = { tool: string; id: string; fp: string }

/**
 * `confirm()`'s outcome:
 *   "confirmed"   the person said yes, to THIS call's arguments (see `args`)
 *   "declined"    the person said no, cancelled, or the answer didn't check out
 *   "unsupported" the client declared no elicitation capability — do not ask;
 *                 fall back to a plain confirmation flag / dry-run instead
 */
export type ConfirmResult = "confirmed" | "declined" | "unsupported"

export type ConfirmOptions = {
  /** Shown to the person approving the action. */
  message: string
  /**
   * A short summary of what will change ("3 transactions, ₹4,200 total"),
   * shown alongside `message`. Never a full dump of the affected rows —
   * that is what the tool's own preview/dry-run should be for.
   */
  detail?: string
  /**
   * A JSON-serializable snapshot of the call's real arguments. When
   * `createMcpServer` was given a `confirm.key`, the accepted answer is
   * bound to this exact snapshot: a retry whose args hash differently reads
   * as `"declined"`, even if it replays an otherwise-valid answer from a
   * different call. Omit only when the tool truly has nothing worth binding
   * to (no key: comparing an id alone would offer nothing `args` doesn't).
   */
  args?: unknown
  /** Distinguishes this confirmation from another one the same tool might ask for in a later call. Default: the tool's name. */
  key?: string
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize)
  if (value !== null && typeof value === "object") {
    const obj = value as Record<string, unknown>
    return Object.fromEntries(
      Object.keys(obj)
        .sort()
        .map((k) => [k, canonicalize(obj[k])]),
    )
  }
  return value
}

async function fingerprint(args: unknown): Promise<string> {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(canonicalize(args ?? null))),
  )
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("")
}

/**
 * Ask before a destructive action, once. On the first call this returns a
 * `never`-typed sentinel that IS an `inputRequired(...)` result — return it
 * directly:
 *
 * ```ts
 * handler: async (input, ctx) => {
 *   const ok = await confirm(ctx, { message: `Delete ${input.count} transactions?`, args: input })
 *   if (isConfirmPending(ok)) return ok
 *   if (ok === "unsupported") {
 *     if (!input.confirmDeleteAll) return "Pass confirmDeleteAll to delete without asking."
 *   } else if (ok !== "confirmed") {
 *     return "Cancelled."
 *   }
 *   await reallyDelete(input)
 *   return "Deleted."
 * }
 * ```
 *
 * `"unsupported"` means the client declared no elicitation capability —
 * never ask a client that cannot answer; fall back to the tool's own
 * pre-confirmation flag or a dry-run step instead, the way a client with no
 * multi-round-trip support has always been handled. `"declined"` covers a
 * no, a cancel, and — when `args` is given and `createMcpServer` has a
 * `confirm.key` — an accepted answer whose arguments no longer match what
 * was asked about. Only `"confirmed"` means run the action.
 *
 * Without a `confirm.key` configured, `confirm()` still asks and still
 * returns `"confirmed"`/`"declined"`/`"unsupported"`, but cannot detect a
 * client that answers "yes" to one call and replays that answer for another
 * — bind `args` and configure the key to close that gap.
 */
export async function confirm(
  ctx: ToolContext,
  { message, detail, args, key }: ConfirmOptions,
): Promise<ConfirmResult | ReturnType<typeof inputRequired>> {
  const id = key ?? `${CONFIRM_KEY}:${ctx.tool}`
  const view = inputResponse(ctx.mcp.mcpReq.inputResponses, id)

  if (view.kind === "missing") {
    // Never elicit a client that cannot answer: it would only hang or error.
    if (!ctx.confirmSupport.getClientCapabilities()?.elicitation) return "unsupported"
    const payload: ConfirmPayload = { tool: ctx.tool, id, fp: await fingerprint(args) }
    const requestState = await ctx.confirmSupport.mint?.(payload)
    return inputRequired({
      inputRequests: {
        [id]: inputRequired.elicit({
          message: detail ? `${message}\n\n${detail}` : message,
          requestedSchema: {
            type: "object",
            properties: { confirm: { type: "boolean", title: "Confirm" } },
            required: ["confirm"],
          },
        }),
      },
      ...(requestState ? { requestState } : {}),
    })
  }

  // decline/cancel, or an accept whose content did not carry `confirm`, all
  // read as "no": a malformed or refused answer must never run the action.
  if (view.kind !== "elicit" || view.action !== "accept" || view.content?.confirm !== true) {
    return "declined"
  }

  // Signed binding, when configured. A tampered or expired requestState
  // never reaches this line — the SDK's seam rejects the whole retry with
  // -32602 before the handler runs. What we still have to check ourselves:
  // that THIS retry's arguments are the ones the confirmation was minted
  // for. Re-deriving the fingerprint and comparing (rather than trusting
  // that a verified requestState implies matching args) is what stops a
  // client from getting "yes" for one call and replaying it against another.
  if (ctx.confirmSupport.mint) {
    const state = ctx.mcp.mcpReq.requestState<ConfirmPayload>()
    if (
      !state ||
      state.tool !== ctx.tool ||
      state.id !== id ||
      state.fp !== (await fingerprint(args))
    )
      return "declined"
  }
  return "confirmed"
}

/** What `confirm` and `elicitUrl` return while waiting for the client's answer. Narrows the union back to the pending branch. */
export function isConfirmPending(
  value: ConfirmResult | ElicitUrlResult | ReturnType<typeof inputRequired>,
): value is ReturnType<typeof inputRequired> {
  return isInputRequiredResult(value)
}

/**
 * `elicitUrl()`'s outcome:
 *   "accepted"    the person agreed to open the page — NOT that they finished there
 *   "declined"    the person said no or cancelled
 *   "unsupported" the client cannot open URLs for the person; put the link in the result instead
 */
export type ElicitUrlResult = "accepted" | "declined" | "unsupported"

export type ElicitUrlOptions = {
  /** Why the person should open the page. */
  message: string
  /** The page. The client and its logs see it, so no secrets and no signed-in links. */
  url: string
  /** As `confirm`'s `key`: tells two asks in one tool apart. */
  key?: string
}

/**
 * Ask the person to open a page, for what must not pass through the agent: a
 * sign-in, a payment, an API key. Return the pending result as-is, like
 * `confirm`'s:
 *
 * ```ts
 * if (!(await isConnected(user))) {
 *   const answer = await elicitUrl(ctx, { message: "Connect your bank", url })
 *   if (isConfirmPending(answer)) return answer
 *   if (answer === "unsupported") return `Open ${url} to connect your bank, then try again.`
 *   if (answer === "declined") return "Cancelled."
 *   return "Finish connecting in the browser, then try again."
 * }
 * ```
 *
 * The answer comes from the client and says nothing about the page itself:
 * check your own record of what happened there, as above.
 */
export async function elicitUrl(
  ctx: ToolContext,
  { message, url, key }: ElicitUrlOptions,
): Promise<ElicitUrlResult | ReturnType<typeof inputRequired>> {
  const id = key ?? `dobbykit_elicit_url:${ctx.tool}`
  const view = inputResponse(ctx.mcp.mcpReq.inputResponses, id)
  if (view.kind !== "missing")
    return view.kind === "elicit" && view.action === "accept" ? "accepted" : "declined"
  // `url` is its own capability: a bare `elicitation: {}` means forms only, and
  // the SDK fails the whole call if a URL is sent to such a client.
  if (!ctx.confirmSupport.getClientCapabilities()?.elicitation?.url) return "unsupported"
  return inputRequired({ inputRequests: { [id]: inputRequired.elicitUrl({ message, url }) } })
}

export type ApprovalOptions = {
  /** One line the person approves: "Refund $40 to order 1042". */
  summary: string
  /** What will change, shown under the summary: a short string, or a few key/value pairs. */
  details?: string | Record<string, unknown>
  /**
   * What the answer is bound to (see `confirm`'s `args`): pass the tool's
   * input. Default: `details`.
   */
  args?: unknown
  /** As `confirm`'s `key`. */
  key?: string
}

type ApprovalCode = "APPROVAL_REQUIRED" | "APPROVAL_DECLINED" | "APPROVAL_PENDING"

function approvalResult(
  { code, message }: { code: ApprovalCode; message: string },
  { summary, details }: ApprovalOptions,
  record?: ApprovalRecord,
): CallToolResult {
  // An error result on purpose: nothing happened, and an output schema is
  // not checked against it. `approval` lets an agent show the person what to approve.
  return toolResult({
    isError: true,
    content: [{ type: "text", text: `${code}: ${message}` }],
    structuredContent: {
      success: false,
      error: message,
      code,
      approval: {
        summary,
        ...(details !== undefined ? { details } : {}),
        ...(record
          ? {
              id: record.id,
              status: record.status,
              expiresAt: new Date(record.expiresAt).toISOString(),
            }
          : {}),
      },
    },
  })
}

/**
 * Gate a risky action (a write, money, a delete) on the person's approval.
 * The one approval step every Dobby Kit write tool goes through: route tools
 * (`appTools`), auth and job tools, and — through `approvalGate` — kit-db's
 * and kit-payments' tool factories. Returns undefined when approved — go
 * ahead — and otherwise a result to return as-is:
 *
 * ```ts
 * const gate = await requireApproval(ctx, { summary: `Refund ${amount} to ${orderId}`, args: input })
 * if (gate) return gate
 * await refund(orderId, amount)
 * ```
 *
 * Built on `confirm`: the client is asked through elicitation, and with a
 * `confirm.key` the answer is bound to `args`. With an `approvals` store on
 * `createMcpServer`, a client that cannot ask gets a pending record instead,
 * which the person approves or denies in the app; the same call (tool,
 * principal, `args`) then runs once. The results it returns:
 *   the pending ask   the client answers it and retries the call
 *   APPROVAL_DECLINED the person said no; nothing was done
 *   APPROVAL_PENDING  (with a store) waiting for the person in the app; call
 *                     again with the same arguments once they approve.
 *                     `structuredContent.approval` has the record's `id`
 *   APPROVAL_REQUIRED (no store) the client cannot ask, so nothing was
 *                     done — never acting is the fallback, with the summary
 *                     and details in `structuredContent.approval`
 */
export async function requireApproval(
  ctx: ToolContext,
  options: ApprovalOptions,
): Promise<CallToolResult | ReturnType<typeof inputRequired> | undefined> {
  const { summary, details, args, key } = options
  const declined = () =>
    approvalResult(
      { code: "APPROVAL_DECLINED", message: `Not approved: ${summary}. Nothing was changed.` },
      options,
    )
  // A pending record needs someone to decide it: approvalRoutes lets a person
  // decide only their own, so with no principal nobody could, and the agent
  // would wait until it expired. Anonymous calls ask or refuse instead.
  const store = ctx.principal ? ctx.approvals : undefined
  const call = store && {
    tool: ctx.tool,
    principal: ctx.principal ?? null,
    summary,
    ...(details !== undefined ? { details } : {}),
    fp: await fingerprint(args ?? details),
  }
  if (store && call) {
    const live = await store.find(call)
    if (live?.status === "approved" && (await store.use(live.id))) return undefined
    if (live?.status === "denied") return declined()
    if (live?.status === "pending") return pending(live)
  }
  const detail =
    details === undefined || typeof details === "string"
      ? details
      : Object.entries(details)
          .map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`)
          .join("\n")
  const answer = await confirm(ctx, {
    message: summary,
    ...(detail ? { detail } : {}),
    args: args ?? details,
    ...(key ? { key } : {}),
  })
  if (isConfirmPending(answer)) return answer
  if (answer !== "unsupported") {
    if (store && call) await store.answered(call, answer === "confirmed")
    return answer === "confirmed" ? undefined : declined()
  }
  if (store && call) return pending(await store.request(call))
  return approvalResult(
    {
      code: "APPROVAL_REQUIRED",
      message: `Needs the person's approval: ${summary}. This client cannot ask for it, so nothing was changed. Ask them to approve it in the app, or use a client that supports elicitation.`,
    },
    options,
  )

  function pending(record: ApprovalRecord) {
    return approvalResult(
      {
        code: "APPROVAL_PENDING",
        message: `Waiting for the person to approve: ${summary}. Nothing was changed yet. Once they approve it in the app, call ${ctx.tool} again with the same arguments.`,
      },
      options,
      record,
    )
  }
}

/**
 * `requireApproval` in the shape kit-db's and kit-payments' tool
 * factories take as `approve`, so their write tools use the same step:
 *
 *   entitlementTools({ ..., approve: approvalGate })
 *   paymentTools({ ..., approve: approvalGate })
 */
export const approvalGate = (
  ctx: unknown,
  request: ApprovalOptions,
): Promise<CallToolResult | ReturnType<typeof inputRequired> | undefined> =>
  requireApproval(ctx as ToolContext, request)

/**
 * Report progress on a long-running tool (an import, a bulk export). A no-op
 * when the caller sent no `progressToken` — most callers, including every
 * LLM client today, do not — so a handler can call it unconditionally.
 *
 * `done`/`total` follow the spec's own fields; `message` is optional context
 * ("Row 4,200 of 10,000"). Never throws: a client that dropped the connection
 * mid-import must not fail the import.
 */
export async function progress(
  ctx: ToolContext,
  done: number,
  total?: number,
  message?: string,
): Promise<void> {
  const token = (ctx.mcp.mcpReq._meta as { progressToken?: string | number } | undefined)
    ?.progressToken
  if (token === undefined) return
  try {
    await ctx.mcp.mcpReq.notify({
      method: "notifications/progress",
      params: {
        progressToken: token,
        progress: done,
        ...(total !== undefined ? { total } : {}),
        ...(message ? { message } : {}),
      },
    })
  } catch {
    // The client may have gone away mid-notification; the tool call itself continues.
  }
}
