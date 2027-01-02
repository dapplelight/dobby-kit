// Entry for Hono CLI: the app with an in-memory rate-limit store, no server.
// `npx hono request /api/health src/hono-cli.ts` (see AGENTS.md).
import { memoryStore } from "@dobbykit/server/middleware/rate-limit"
import { createApp } from "./app.ts"

export default createApp<Record<string, never>>({ store: memoryStore(), trust: { forwardedHops: 1 } })
