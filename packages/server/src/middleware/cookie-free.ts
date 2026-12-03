/**
 * Marks route handlers that never read a cookie, so `csrfMiddleware` has
 * nothing to protect there. Internal: only for handlers whose credential comes
 * in the request body and that set no cookie.
 */

import type { Context } from "hono"

const MARK = "__signetCookieFree"

export function cookieFree<R>(handler: (c: Context) => R) {
  return Object.assign(handler, { [MARK]: true })
}

export function isCookieFree(handler: unknown): boolean {
  if (typeof handler !== "function") return false
  const h = handler as { [MARK]?: boolean; __COMPOSED_HANDLER?: unknown }
  // `app.route()` wraps the handlers of a sub-app that has its own `onError`.
  return h[MARK] === true || isCookieFree(h.__COMPOSED_HANDLER)
}
