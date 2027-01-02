// Entry for Hono CLI: the app over a fresh in-memory database, no server.
// Run from this folder (see AGENTS.md). Hono CLI bundles this file, so the
// migrations are found from the working directory, not from db/open.ts.
import { createApp } from "./app.ts"
import { sqlKv } from "./db/kv.ts"
import { openDb } from "./db/open.ts"

const { db, query } = openDb(":memory:", "drizzle")
export default createApp({ db, query, kv: sqlKv(db.orm) })
