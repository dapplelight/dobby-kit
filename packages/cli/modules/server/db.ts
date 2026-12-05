/**
 * The database, from kit-db. Added by `dobby-kit add db`.
 *
 * Cloudflare D1 by default: add a `d1_databases` entry with binding "DB" to
 * wrangler.jsonc and call `dbFor(c.env.DB)` per request. On Bun use
 * `createDb` from @dobbykit/kit-db/sqlite; on Postgres, from
 * @dobbykit/kit-db/postgres.
 */

import { createDb } from "@dobbykit/kit-db/d1"
import type { AnyD1Database } from "drizzle-orm/d1"
import * as schema from "./schema.ts"

export { schema }

/** Per request: never at import, since Workers have no bindings then. */
export const dbFor = (binding: AnyD1Database) => createDb(binding, { schema, audit: schema.audit })
