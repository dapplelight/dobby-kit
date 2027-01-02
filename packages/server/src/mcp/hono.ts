/**
 * Serve MCP over streamable HTTP from a Hono route. Requires `hono` and
 * `@modelcontextprotocol/server` (v2) as optional peers.
 *
 * Built on the SDK's `createMcpHandler`, which serves the 2026-07-28 revision
 * (stateless: no initialize, no session, `server/discover`) and, through its
 * default `legacy: 'stateless'`, 2025-era clients too — one factory, both
 * eras, chosen per request. GET and DELETE, the 2025 session operations, get
 * the SDK's 405.
 *
 * A handler is created per request, with a factory that closes over that
 * request's Hono context and verified token — what app-b arrived at
 * on Workers, where one isolate serves many users. The SDK's factory only
 * sees the raw `Request` (a clone, on the legacy leg), so a closure is the one
 * way to hand a tool its `c`. The tools are what is shared — a module-scope
 * array of `defineTool`s — and building a server from them is a loop of
 * `registerTool` calls.
 *
 * Not `@modelcontextprotocol/hono`: its `createMcpHonoApp` builds an app of its
 * own rather than a route on yours, and its Host/Origin middleware (DNS
 * rebinding protection, for servers bound to localhost) wraps helpers
 * `@modelcontextprotocol/server` already exports. Pass it in `middleware` if a
 * local server needs it.
 */

import {
  type CreateMcpHandlerOptions,
  createMcpHandler,
  type McpRequestContext,
  type McpServer,
  type ServerEvent,
  type ServerEventBus,
} from "@modelcontextprotocol/server"
import { type Context, type Handler, Hono, type MiddlewareHandler } from "hono"
import { bodyLimit } from "hono/body-limit"
import { verifySharedToken } from "../auth/bearer.js"
import { timingSafeEqual } from "../auth/session.js"
import type { VerifiedToken } from "../oauth-rs/verify.js"
import { type ResolveMcpServerOptions, resolveMcpServer } from "./server.js"

/**
 * Tell connected clients a list changed, so they re-list. 2026-07-28 clients
 * hear it on their open `subscriptions/listen` stream; 2025-era clients over
 * stateless HTTP have no stream and simply re-list when they next do.
 */
export type McpChanges = {
  /** `notifications/tools/list_changed` to every listener, or only `principal`'s. */
  toolsChanged(principal?: string): void
  promptsChanged(principal?: string): void
  resourcesChanged(principal?: string): void
  /** The bus one request's listen stream subscribes to: `mcpHandler` calls this. */
  bus(principal: string | undefined): ServerEventBus
}

/**
 * An in-process `McpChanges`. Create it once at module scope and pass it as
 * `changes`; call `toolsChanged(userId)` when that user's tools change.
 *
 * ponytail: in-process only. Where publishers and listen streams live in
 * different processes or isolates, implement `McpChanges` over your own
 * pub/sub (a Durable Object, Redis) — it is four methods.
 */
export function createMcpChanges(): McpChanges {
  const listeners = new Set<{ principal: string | undefined; fn: (e: ServerEvent) => void }>()
  const publish = (event: ServerEvent, principal?: string) => {
    for (const l of [...listeners]) {
      if (principal !== undefined && l.principal !== principal) continue
      try {
        l.fn(event)
      } catch {} // one broken stream must not stop delivery to the rest
    }
  }
  return {
    toolsChanged: (p) => publish({ kind: "tools_list_changed" }, p),
    promptsChanged: (p) => publish({ kind: "prompts_list_changed" }, p),
    resourcesChanged: (p) => publish({ kind: "resources_list_changed" }, p),
    bus: (principal) => ({
      publish: (event) => publish(event, principal),
      subscribe: (fn) => {
        const entry = { principal, fn }
        listeners.add(entry)
        return () => {
          listeners.delete(entry)
        }
      },
    }),
  }
}

export type McpHandlerOptions = (
  | (Omit<ResolveMcpServerOptions, "context"> & {
      /**
       * Deliver `list_changed` to 2026-07-28 clients' listen streams, per
       * principal (`principal`, default the token's `sub`). Turns on `listChanged`.
       */
      changes?: McpChanges
    })
  | {
      /**
       * Build the server yourself, per request — for what createMcpServer does
       * not wrap (subscriptions, completions). Must return a NEW server each call.
       * `req.era` says which protocol era it will serve.
       */
      server: (c: Context, req: McpRequestContext) => McpServer | Promise<McpServer>
    }
) & {
  /**
   * Passed to the SDK's `createMcpHandler`. `legacy: 'reject'` refuses
   * 2025-era clients; `responseMode: 'sse'` always streams (the default,
   * `'auto'`, answers with one JSON body unless a tool sends progress first).
   * `'json'` and a `bus` are left out: the handler lives for one request;
   * pass `changes` (above) for list-changed notifications instead.
   */
  http?: Omit<CreateMcpHandlerOptions, "bus" | "maxSubscriptions" | "responseMode"> & {
    responseMode?: "auto" | "sse"
  }
}

/**
 * The route handler. Put oauth-rs `requireToken` before it; the verified
 * claims reach each tool as `ctx.token`.
 */
export function mcpHandler(options: McpHandlerOptions): Handler {
  const { http, ...rest } = options
  return (c) => {
    const token = c.get("token") as VerifiedToken | undefined
    let bus: ServerEventBus | undefined
    if (!("server" in rest) && rest.changes) {
      const caller = { c, ...(token ? { token } : {}) }
      bus = rest.changes.bus(rest.principal ? rest.principal(caller) : token?.claims.sub)
    }
    const handler = createMcpHandler(
      (req) => {
        if ("server" in rest) return rest.server(c, req)
        const { changes, ...serverOptions } = rest
        return resolveMcpServer({
          ...serverOptions,
          ...(changes && serverOptions.listChanged === undefined ? { listChanged: true } : {}),
          context: { c, ...(token ? { token } : {}) },
        })
      },
      { ...http, ...(bus ? { bus } : {}) },
    )
    return handler.fetch(c.req.raw)
  }
}

/**
 * `app.on(["GET", "POST", "DELETE"], path, ...middleware, mcpHandler(options))`.
 * GET and DELETE are routed so they get the SDK's 405 rather than a 404,
 * after the middleware (so an unauthenticated one still gets a 401).
 */
export function mountMcp(
  // biome-ignore lint/suspicious/noExplicitAny: accepts any app's Env; Hono<Env> is invariant, so a named Env would reject callers' concrete types
  app: Hono<any>,
  path: string,
  options: McpHandlerOptions & { middleware?: MiddlewareHandler[] },
): void {
  const { middleware = [], ...rest } = options
  const methods = ["GET", "POST", "DELETE"]
  // Registered one by one; Hono runs same-route handlers in registration order.
  for (const m of middleware) app.on(methods, path, m)
  app.on(methods, path, mcpHandler(rest as McpHandlerOptions))
}

/**
 * A whole app that serves MCP at `path` (default `/mcp`) and nothing else, for
 * a process whose only HTTP surface is MCP, like a CLI's `mcp --http`. Serve
 * `app.fetch` with any adapter. Every request is guarded:
 *
 * - the shared `token` as a bearer, on loopback too (401 otherwise);
 *   `tokenHeader` names a second header that may carry it, for older clients;
 * - a browser `Origin` must be this server's own host and port (403 otherwise):
 *   the DNS-rebinding guard the MCP transport spec asks of a local server.
 *   A request with no Origin (any non-browser client) passes;
 * - bodies over `maxBodyBytes` (default 1 MiB) get 413.
 */
export function mcpApp(
  options: McpHandlerOptions & {
    token: string
    path?: string
    maxBodyBytes?: number
    tokenHeader?: string
  },
): Hono {
  const { token, path = "/mcp", maxBodyBytes = 1024 * 1024, tokenHeader, ...rest } = options
  const text = (status: number, body: string, headers: Record<string, string> = {}) =>
    new Response(body, { status, headers: { "content-type": "text/plain", ...headers } })
  const guard: MiddlewareHandler = async (c, next) => {
    const h = c.req.raw.headers
    const alt = tokenHeader ? (h.get(tokenHeader) ?? "") : ""
    if (!verifySharedToken(h, token) && !(alt && timingSafeEqual(alt, token)))
      return text(401, "token required: send Authorization: Bearer <token>", {
        "www-authenticate": "Bearer",
      })
    const origin = h.get("origin")
    if (origin !== null) {
      let ours = false
      try {
        ours = new URL(origin).host === h.get("host")
      } catch {}
      if (!ours) return text(403, "forbidden origin")
    }
    await next()
  }
  const app = new Hono()
  app.onError((e) => text(500, `mcp error: ${e.message}`))
  mountMcp(app, path, {
    ...(rest as McpHandlerOptions),
    middleware: [
      guard,
      bodyLimit({ maxSize: maxBodyBytes, onError: () => text(413, "body too large") }),
    ],
  })
  app.all("*", () => text(404, `not found: the only path is ${path}`))
  return app
}
