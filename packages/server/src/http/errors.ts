/**
 * Server half of the error envelope. Requires `hono` as an optional peer.
 *
 * Pairs with `@dobbykit/lib/api` on the client: what `errorHandler` writes is
 * exactly what `createApiClient` parses.
 */

import type { Context, ErrorHandler } from "hono"
import { HTTPException } from "hono/http-exception"
import { STATUS_CODES as CODES } from "./status-codes.js"

export type ErrorHandlerOptions = {
  /**
   * True in production. Unhandled error messages are replaced with a generic
   * string — they can carry connection strings, file paths and query text.
   * Read this per request; on Workers a module-scope `process.env` read is
   * unreliable.
   */
  isProduction: () => boolean
  /**
   * Report an unhandled error. Sentry, a logger, anything. A returned promise
   * is passed to `executionCtx.waitUntil` on Workers, so the report is not cut
   * off when the response is sent. Return it: `(e) => { sentry.captureException(e) }`
   * drops it, and on Workers the report is lost.
   */
  onError?: (
    err: Error,
    meta: { path: string; method: string; reqId?: string },
    // biome-ignore lint/suspicious/noConfusingVoidType: `void` lets a callback that returns nothing type-check; `undefined` would reject `() => { log() }`
  ) => void | Promise<unknown>
  /**
   * Where the request id lives. Default: `c.get("reqId")`, set by Dobby Kit's
   * requestId middleware. Pass this when the app has its own.
   */
  getRequestId?: (c: Context) => string | undefined
}

/** The request id Dobby Kit's requestId middleware sets. */
export const defaultRequestId = (c: Context): string | undefined =>
  c.get("reqId") as string | undefined

/**
 * Statuses a route is expected to raise deliberately. Includes 502/503/504 for
 * a dependency being down ("the store is unreachable"), which a client should
 * be able to tell apart from our own 500.
 */
export type ApiErrorStatus = 400 | 401 | 403 | 404 | 405 | 409 | 410 | 422 | 429 | 502 | 503 | 504

/** Throw from a route to return a specific status with a stable code. */
export class ApiException extends HTTPException {
  constructor(
    status: ApiErrorStatus,
    message: string,
    readonly code?: string,
    readonly details?: { formErrors: string[]; fieldErrors: Record<string, string[]> },
  ) {
    super(status as never, { message })
  }
}

/**
 * The code for an HTTPException thrown without one (auth's 401s, Hono's own).
 * Defined in a hono-free module so `/mcp` can read it without importing hono.
 */
export const STATUS_CODES: Record<number, string> = CODES

export function errorHandler(opts: ErrorHandlerOptions): ErrorHandler {
  return (err, c) => {
    // On every error, so a user's report can be traced to the log line. Set by
    // the requestId middleware; absent without it.
    const reqId = (opts.getRequestId ?? defaultRequestId)(c)
    const requestId = reqId ? { requestId: reqId } : {}

    if (err instanceof ApiException) {
      return c.json(
        {
          success: false as const,
          error: err.message,
          ...(err.code ? { code: err.code } : {}),
          ...(err.details ? { details: err.details } : {}),
          ...requestId,
        },
        err.status,
      )
    }

    if (err instanceof HTTPException) {
      const code = STATUS_CODES[err.status] ?? "HTTP_ERROR"
      return c.json({ success: false as const, error: err.message, code, ...requestId }, err.status)
    }

    // kit-ai's budget refusals (matched by code, so this package does not
    // depend on kit-ai): a cap reached inside the handler, e.g. concurrent
    // calls that all passed requireAiSpend, is a 429 the client can act on.
    const aiCode = (err as { code?: unknown }).code
    if (aiCode === "AI_BUDGET_EXCEEDED" || aiCode === "AI_BUDGET_STORE_FAILED") {
      const over = aiCode === "AI_BUDGET_EXCEEDED"
      const retryAfter = (err as { retryAfter?: unknown }).retryAfter
      if (over && typeof retryAfter === "number" && retryAfter > 0)
        c.header("Retry-After", String(Math.ceil(retryAfter)))
      return over
        ? c.json(
            {
              success: false as const,
              error: "The AI usage limit is used up.",
              code: "AI_SPEND_CAP_EXCEEDED",
              ...requestId,
            },
            429,
          )
        : c.json(
            {
              success: false as const,
              error: "AI usage could not be checked. Try again.",
              code: "AI_SPEND_UNAVAILABLE",
              ...requestId,
            },
            503,
          )
    }

    const report = opts.onError?.(err, {
      path: c.req.path,
      method: c.req.method,
      reqId,
    })
    if (report instanceof Promise) {
      // Hono's executionCtx getter throws outside Workers; there the process
      // outlives the response and the promise completes on its own.
      try {
        c.executionCtx.waitUntil(report.catch(() => {}))
      } catch {}
    }

    return c.json(
      {
        success: false as const,
        error: opts.isProduction() ? "Internal server error" : err.message,
        code: "INTERNAL_ERROR",
        ...requestId,
      },
      500,
    )
  }
}
