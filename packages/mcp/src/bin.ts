#!/usr/bin/env node
/**
 * kit-mcp: the Dobby Kit MCP server over stdio.
 *
 *   claude mcp add dobby-kit -- bunx @dobbykit/mcp
 *
 * stdout carries only JSON-RPC; nothing here logs to it.
 */

import { serveStdio } from "@modelcontextprotocol/server/stdio"
import { createDobbyKitMcpServer } from "./index.js"

serveStdio(() => createDobbyKitMcpServer({ fs: true }), {
  onerror: (err) => process.stderr.write(`kit-mcp: ${err.message}\n`),
})
