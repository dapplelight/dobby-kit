/**
 * An MCP server that gives agents everything Dobby Kit has: docs, exports,
 * components, themes, scaffolding, convention checks, recipes and migration
 * notes, from an index built from the repo at release time.
 */

import {
  type AnyTool,
  type CreateMcpServerOptions,
  createMcpServer,
  type McpCaller,
  type McpPrompt,
  type McpResource,
  type PlainTool,
  type ResolveMcpServerOptions,
} from "@dobbykit/server/mcp"
import { createMcpHandler, type McpServer } from "@modelcontextprotocol/server"
import { INDEX } from "./generated/index.js"
import { skills } from "./skills.js"
import {
  dobbyKitPrompts,
  dobbyKitResources,
  dobbyKitTools,
  INSTRUCTIONS,
  mapError,
  type ToolOptions,
} from "./tools.js"

export { type CheckResult, checkApp, checkTheme, type Finding } from "./checks.js"
export { INDEX } from "./generated/index.js"
export {
  DobbyKitMcpError,
  dobbyKitPrompts,
  dobbyKitResources,
  dobbyKitTools,
  INSTRUCTIONS,
} from "./tools.js"
export type { DobbyKitIndex } from "./types.js"

/** This package's version, from its package.json via the index. */
export const VERSION = INDEX.packages.find((p) => p.name === "@dobbykit/mcp")?.version ?? "0.0.0"

/**
 * A kit-db instance and the tables an agent may reach. `agentTools` is
 * `agentTools` from `@dobbykit/db/agent`, passed in because db
 * is not a dependency of this package.
 */
export type DbToolsOptions<D, T> = {
  db: D
  agentTools: (
    db: D,
    options: { tables: T; userId: string; allowWrites?: boolean; maxRows?: number },
  ) => readonly PlainTool[]
  /** Tables to expose, as a list or a schema module. Each needs a `userId` column. */
  tables: T
  /** Whose rows the tools reach. Default: the verified token's `sub`; with none, no db tools. */
  userId?: (caller: McpCaller) => string | undefined
  /** Add `<table>_insert` and `<table>_update`. Default false. */
  allowWrites?: boolean
  /** Most rows any call returns. Default 100. */
  maxRows?: number
  /**
   * Scopes a token must carry to call the db tools: `read` for tools annotated
   * `readOnlyHint` (the selects), `write` for the rest (`_insert`, `_update`).
   * Without `scopes` no scope is checked: any caller with a verified `sub` gets every db tool.
   * Once set, each group in use must be named (`write` only with `allowWrites`), or this throws.
   */
  scopes?: { read?: string[]; write?: string[] }
}

export type DobbyKitMcpOptions<D = unknown, T = unknown> = ToolOptions & {
  /** More tools, resources or prompts to serve beside Dobby Kit's (e.g. an app's own). */
  tools?: readonly AnyTool[]
  resources?: readonly McpResource[]
  prompts?: readonly McpPrompt[]
  /**
   * Serve the caller's rows through kit-db's agent tools, after Dobby Kit's
   * own tools. Built per request for the caller, so host it with `mountMcp`
   * or `resolveMcpServer` and a verified token, not `dobbyKitMcpFetch`.
   */
  db?: DbToolsOptions<D, T>
}

type StaticOptions = Omit<DobbyKitMcpOptions, "db">

/**
 * Options for kit-server's `createMcpServer`, or for `mountMcp(app, "/mcp", ...)`
 * from `@dobbykit/server/mcp/hono` to host it on a Hono app. With
 * `db` the tool list is a function of the caller: pass it to `mountMcp` or
 * `resolveMcpServer`.
 */
export function dobbyKitMcpOptions(options?: StaticOptions): CreateMcpServerOptions
export function dobbyKitMcpOptions<D, T>(
  options: DobbyKitMcpOptions<D, T> & { db: DbToolsOptions<D, T> },
): ResolveMcpServerOptions
export function dobbyKitMcpOptions<D, T>(
  options: DobbyKitMcpOptions<D, T> = {},
): CreateMcpServerOptions | ResolveMcpServerOptions {
  const base = {
    name: "dobby-kit",
    version: VERSION,
    instructions: INSTRUCTIONS,
    skills,
    resources: [...dobbyKitResources(), ...(options.resources ?? [])],
    prompts: [...dobbyKitPrompts(), ...(options.prompts ?? [])],
    mapError,
  }
  const own = dobbyKitTools(options)
  const mine = options.tools ?? []
  const { db } = options
  if (!db) return { ...base, tools: [...own, ...mine] }
  const { agentTools, tables, allowWrites = false, maxRows } = db
  if (db.scopes) {
    // a group left out would get no gate at all, so each one in use must be named
    for (const group of allowWrites ? (["read", "write"] as const) : (["read"] as const)) {
      if (!db.scopes[group]?.length) {
        throw new Error(
          `db.scopes.${group} is required when db.scopes is set: leaving it out would leave those tools open`,
        )
      }
    }
  }
  const forUser = (userId: string) =>
    agentTools(db.db, { tables, userId, allowWrites, ...(maxRows ? { maxRows } : {}) }).map(
      (tool): PlainTool => {
        const scopes = tool.annotations?.readOnlyHint ? db.scopes?.read : db.scopes?.write
        return scopes?.length ? { ...tool, scopes } : tool
      },
    )
  forUser("setup-check") // a table with no userId column throws here, not on a tool call
  const who = db.userId ?? ((c: McpCaller) => c.token?.claims.sub)
  return {
    ...base,
    tools: (caller: McpCaller) => {
      const userId = who(caller)
      return [...own, ...(userId ? forUser(userId) : []), ...mine]
    },
  }
}

/** A new McpServer with every Dobby Kit tool, resource and prompt. Cheap; one per connection or request. */
export function createDobbyKitMcpServer(options: StaticOptions = {}): McpServer {
  return createMcpServer(dobbyKitMcpOptions(options))
}

/**
 * A fetch handler serving the server over streamable HTTP (2026-07-28 and
 * 2025-era clients), for Workers, Bun.serve, Deno or any fetch host:
 * `export default { fetch: dobbyKitMcpFetch() }`. File-system access is off.
 */
export function dobbyKitMcpFetch(
  options: Omit<StaticOptions, "fs"> = {},
): (req: Request) => Promise<Response> {
  const handler = createMcpHandler(() => createDobbyKitMcpServer({ ...options, fs: false }))
  return (req) => handler.fetch(req)
}
