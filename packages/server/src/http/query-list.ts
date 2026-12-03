/**
 * A list field for query schemas. Requires `zod` as an optional peer.
 *
 * Its own module, so `./http` and `./http/validate` do not load zod at runtime.
 */
import { z } from "zod"

/**
 * `?tag=a` arrives as a string and `?tag=a&tag=b` as an array; this reads both
 * as a list. A missing key stays missing: add `.optional()` or `.default([])`.
 *
 *   parseQuery(c, z.object({ tag: queryList(z.string()).default([]) }))
 */
export function queryList<T extends z.ZodType>(item: T) {
  return z.preprocess((v: string | string[]) => (typeof v === "string" ? [v] : v), z.array(item))
}
