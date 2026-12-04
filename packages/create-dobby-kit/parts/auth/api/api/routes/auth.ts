import { signInClient } from "@dobby-ai/kit-server/auth/client-login" // @mobile
import { requireStoredSession } from "@dobby-ai/kit-server/auth/hono"
import {
  maskPhone,
  type OtpVerifyResult,
  requestPhoneOtp,
  verifyPhoneOtp,
} from "@dobby-ai/kit-server/auth/otp"
import {
  clearCookie,
  readSessionCookie,
  sessionCookie,
} from "@dobby-ai/kit-server/auth/session"
import {
  startSession,
  type ValidSession,
  validateSession,
} from "@dobby-ai/kit-server/auth/sessions"
import { ApiException } from "@dobby-ai/kit-server/http"
import { orgCookie } from "@dobby-ai/kit-server/http/orgs" // @orgs
import { zValidator } from "@dobby-ai/kit-server/http/validate"
import { clientIp } from "@dobby-ai/kit-server/middleware/rate-limit"
import { eq } from "drizzle-orm"
import { Hono, type MiddlewareHandler } from "hono"
import { z } from "zod"
import type { AppEnv } from "../app.ts"
import { type User, users } from "../db/schema.ts"
import { env } from "../env.ts"
import { type Services, TRUST } from "../services.ts"

/** The user fields the web app sees. */
export const publicUser = ({ id, phone, name, email, role }: User) => ({
  id,
  phone,
  name,
  email,
  role,
})

const VERIFY_ERRORS: Record<Exclude<OtpVerifyResult, { ok: true }>["code"], string> = {
  INVALID_PHONE: "Enter a valid phone number.",
  CODE_EXPIRED: "That code has expired. Send a new one.",
  INVALID_CODE: "That code is not right.",
  TOO_MANY_ATTEMPTS: "Too many tries. Send a new code.",
}

/** Gate on a live stored session, then load its user into `c.get("user")`. */
export function requireUser(s: Services): MiddlewareHandler<AppEnv> {
  const gate = requireStoredSession(s.sessions)
  return (c, next) =>
    gate(c, async () => {
      const session = c.get("session" as never) as ValidSession
      const user = s.orm.select().from(users).where(eq(users.id, session.record.sub)).get()
      if (!user) throw new ApiException(401, "Sign in again.", "UNAUTHORIZED")
      c.set("user", user)
      await next()
    })
}

/**
 * Phone one-time-code sign-in. A first sign-in creates the user and their
 * personal org (they own it); numbers in ADMIN_PHONES get the platform admin
 * role, which opens /admin across every org.
 *
 *   POST /otp        { phone }          sends a code (printed to the console in development)
 *   POST /verify     { phone, code }    sets the session cookie, returns the user
 // mobile:begin
 *   POST /verify?client_id=mobile       no cookie: returns the user and a token
 *                                       pair (refresh and revoke in routes/mobile.ts)
 // mobile:end
 *   POST /sign-out                      revokes this session
 */
export const authRoutes = (s: Services) =>
  new Hono<AppEnv>()
    .post("/otp", zValidator("json", z.object({ phone: z.string().min(6).max(20) })), async (c) => {
      const r = await requestPhoneOtp(s.otp, {
        phone: c.req.valid("json").phone,
        ip: clientIp(c, TRUST),
      })
      if (!r.ok)
        throw r.code === "RATE_LIMITED"
          ? new ApiException(429, "Too many codes. Try again later.", "RATE_LIMITED")
          : new ApiException(400, VERIFY_ERRORS.INVALID_PHONE, r.code)
      return c.json({ to: maskPhone(r.phone), expiresInSeconds: r.expiresInSeconds })
    })
    .post(
      "/verify",
      zValidator("json", z.object({ phone: z.string().min(6).max(20), code: z.string().min(4) })),
      async (c) => {
        const { phone, code } = c.req.valid("json")
        // mobile:begin
        // Checked before the code, so a typo here does not use it up.
        const clientId = c.req.query("client_id")
        if (clientId !== undefined && !s.clientLogin.clients[clientId])
          throw new ApiException(400, "Unknown client.", "VALIDATION_FAILED")
        // mobile:end
        const r = await verifyPhoneOtp(s.otp, { phone, code, ip: clientIp(c, TRUST) })
        if (!r.ok) throw new ApiException(400, VERIFY_ERRORS[r.code], r.code)

        const admin = env.ADMIN_PHONES.split(",")
          .map((p) => p.trim())
          .includes(r.phone)
        let user = s.orm.select().from(users).where(eq(users.phone, r.phone)).get()
        const isNew = !user // @notifications
        if (!user)
          user = s.orm
            .insert(users)
            .values({ phone: r.phone, role: admin ? "admin" : "user" })
            .returning()
            .get()
        else if (admin && user.role !== "admin")
          user = s.orm
            .update(users)
            .set({ role: "admin" })
            .where(eq(users.id, user.id))
            .returning()
            .get()
        if (!user) throw new Error("Could not create the account.")
        // orgs:begin
        // Everyone has an org: a personal one on first sign-in (or for an
        // account from before orgs). Sign-in lands in the first one.
        const mine = await s.orgs.listForUser(user.id)
        const org =
          mine[0]?.org ??
          (await s.orgs.create({ name: "Personal", ownerId: user.id, personal: true }))
        // orgs:end
        if (isNew) await s.notifier.notify(user.id, "account.welcome", { name: maskPhone(r.phone) }) // @notifications
        // mobile:begin
        // The mobile app has no cookie jar: a token pair for the phone's secure
        // store instead, refreshed at /api/mobile/token. // @!orgs
        // store instead, refreshed at /api/mobile/token. It picks an org with // @orgs
        // the x-org header. // @orgs
        if (clientId !== undefined) {
          const tokens = await signInClient(s.clientLogin, user.id, clientId, {
            userAgent: c.req.header("user-agent"),
            ip: clientIp(c, TRUST),
          })
          return c.json({ user: publicUser(user), tokens })
        }
        // mobile:end
        const { token } = await startSession(s.sessions, {
          sub: user.id,
          userAgent: c.req.header("user-agent"),
          previousToken: readSessionCookie(c.req.header("cookie"), s.sessions),
        })
        c.header("Set-Cookie", sessionCookie(token, s.sessions))
        c.header("Set-Cookie", orgCookie(org.id, s.orgCookie), { append: true }) // @orgs
        return c.json({ user: publicUser(user) })
      },
    )
    .post("/sign-out", async (c) => {
      const session = await validateSession(
        readSessionCookie(c.req.header("cookie"), s.sessions),
        s.sessions,
      )
      if (session) await s.sessions.store.revoke(session.record.id)
      c.header("Set-Cookie", clearCookie(s.sessions))
      return c.json({ ok: true })
    })
