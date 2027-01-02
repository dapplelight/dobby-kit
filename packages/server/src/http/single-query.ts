import type { Context } from "hono"
import { ApiException } from "./errors.js"

/**
 * The query string as one value per key. A repeated key (`?status=a&status=b`)
 * is a 400, not a silent pick of the first value: these routes take no lists.
 */
export function singleQuery(c: Context): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(c.req.queries())) {
    if (v && v.length > 1)
      throw new ApiException(400, `Query "${k}" was given more than once`, "VALIDATION_FAILED")
    out[k] = v?.[0] as string
  }
  return out
}
