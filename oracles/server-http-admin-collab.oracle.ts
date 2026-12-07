/**
 * This oracle owns `@dobbykit/server`'s HTTP admin and collaboration route modules:
 * `adminRoutes`, `collabRoutes`, `mentionTemplates`, and `notifyMentions`.
 * Owns: packages/server/src/http/admin.ts#adminRoutes, packages/server/src/http/collab.ts#collabRoutes, packages/server/src/http/collab.ts#mentionTemplates, packages/server/src/http/collab.ts#notifyMentions
 *
 * ```ts
 * // adminRoutes: missing ctx -> 401 before db() or handle() runs; DobbyKitDbError -> ApiException
 * await app.request("/admin/users", { method: "POST", body: "{" }) // -> 400 INVALID_JSON
 * // collabRoutes: missing userId -> 401; missing tenant -> 404; bad int/body -> 400 VALIDATION_FAILED
 * await app.request("/collab/notes/1/comments", { method: "POST", body: JSON.stringify({ body: "hi" }) }) // -> 201
 * // mentionTemplates: HTML-escapes byName, excerpt, and url in email HTML
 * // notifyMentions: forwards mention.key as idempotencyKey
 * ```
 *
 * Laws.
 * `adminRoutes auth, routing, JSON parsing, and error mapping`: for every combination of auth
 * context, HTTP method/route shape, JSON payload, and handler outcome, `adminRoutes` rejects null
 * or undefined contexts with 401 before calling `db()` or `handle()`, rejects invalid JSON on
 * POST/PATCH with 400 `INVALID_JSON`, forwards route params and query accurately, maps
 * `DobbyKitDbError` instances to `ApiException` preserving status/code/details, and leaves unknown
 * errors as 500 `INTERNAL_ERROR`.
 * `collabRoutes tenant/auth gating, validation, and error mapping`: for every route in
 * `collabRoutes`, missing `userId` yields 401 and missing tenant yields 404 before calling the
 * store, malformed JSON or invalid integer/text parameters yield 400, valid requests forward
 * `{ orgId, userId }` and normalized arguments, and `DobbyKitDbError` maps to its HTTP status/code.
 * `mentionTemplates HTML escaping and notifyMentions idempotency`: `mentionTemplates` escapes
 * `<`, `>`, `&`, `"`, and `'` in email HTML, prioritizes `d.url` over `o.url(d)`, omits the anchor
 * when no URL exists, and `notifyMentions` passes `m.key` as `idempotencyKey`.
 *
 * Authority: `packages/server/src/http/admin.ts` and `packages/server/src/http/collab.ts` JSDoc.
 *
 * Limits: exercises Hono routes via `app.request(...)` with deterministic in-memory fake handlers
 * and `errorHandler({ isProduction: () => true })`.
 */

import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { Hono } from "../packages/server/node_modules/hono/dist/index.js"
import {
  type AdminHandler,
  type AdminHttpRequest,
  adminRoutes,
} from "../packages/server/src/http/admin.ts"
import {
  type CollabStore,
  collabRoutes,
  type MentionData,
  mentionTemplates,
  notifyMentions,
} from "../packages/server/src/http/collab.ts"
import { type ApiErrorStatus, errorHandler } from "../packages/server/src/http/errors.ts"

// ---- helpers ----------------------------------------------------------------------------------------

function makeDbError(
  status: ApiErrorStatus,
  code: string,
  message: string,
  details?: { formErrors: string[]; fieldErrors: Record<string, string[]> },
): Error {
  const err = new Error(message) as Error & {
    status: ApiErrorStatus
    code: string
    details?: { formErrors: string[]; fieldErrors: Record<string, string[]> }
  }
  err.name = "DobbyKitDbError"
  err.status = status
  err.code = code
  if (details) err.details = details
  return err
}

// ---- law 1: adminRoutes auth, routing, JSON parsing, and error mapping ------------------------------

type AdminCaseKind =
  | "unauth-null"
  | "unauth-undefined"
  | "invalid-json"
  | "ok-root-get"
  | "ok-table-post"
  | "ok-row-patch-empty"
  | "ok-action-post"
  | "admin-error"
  | "unknown-error"

type AdminHistory = {
  kind: AdminCaseKind
  table: "users" | "orders" | "notes"
  rowId: "r1" | "r2"
  action: "approve" | "archive"
  errorStatus: 400 | 403 | 404 | 409
}

type AdminObs = {
  status: number
  code: string | null
  dbCalled: boolean
  handleCalled: boolean
  forwarded: {
    method: string
    table: string | null
    id: string | null
    action: string | null
    hasBody: boolean
    queryLimit: string | null
  } | null
  hasFieldDetails: boolean
}

function buildAdminRequest(h: AdminHistory): {
  path: string
  method: string
  body: string | undefined
} {
  switch (h.kind) {
    case "unauth-null":
    case "unauth-undefined":
      return { path: `/admin/${h.table}?limit=10`, method: "GET", body: undefined }
    case "invalid-json":
      return { path: `/admin/${h.table}`, method: "POST", body: "{not-json" }
    case "ok-root-get":
      return { path: "/admin?limit=5", method: "GET", body: undefined }
    case "ok-table-post":
      return { path: `/admin/${h.table}?limit=20`, method: "POST", body: JSON.stringify({ x: 1 }) }
    case "ok-row-patch-empty":
      return { path: `/admin/${h.table}/${h.rowId}`, method: "PATCH", body: "" }
    case "ok-action-post":
      return {
        path: `/admin/${h.table}/${h.rowId}/${h.action}`,
        method: "POST",
        body: JSON.stringify({ force: true }),
      }
    case "admin-error":
    case "unknown-error":
      return { path: `/admin/${h.table}/${h.rowId}`, method: "GET", body: undefined }
  }
}

oracleProperty({
  id: "server-http-admin-collab/adminRoutes auth, routing, JSON parsing, and error mapping",
  owns: ["packages/server/src/http/admin.ts#adminRoutes"],
  law: {
    statement:
      "adminRoutes rejects missing ctx with 401 before invoking db() or handle(), rejects malformed POST/PATCH JSON with 400 INVALID_JSON, forwards route params/query/body accurately, maps DobbyKitDbError to ApiException with details, and leaves non-admin errors as 500 INTERNAL_ERROR.",
    authority: "packages/server/src/http/admin.ts#adminRoutes JSDoc.",
    limits: "Uses Hono app.request() with errorHandler({ isProduction: () => true }).",
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom<AdminCaseKind>(
        "unauth-null",
        "unauth-undefined",
        "invalid-json",
        "ok-root-get",
        "ok-table-post",
        "ok-row-patch-empty",
        "ok-action-post",
        "admin-error",
        "unknown-error",
      ),
      table: fc.constantFrom("users" as const, "orders" as const, "notes" as const),
      rowId: fc.constantFrom("r1" as const, "r2" as const),
      action: fc.constantFrom("approve" as const, "archive" as const),
      errorStatus: fc.constantFrom(400 as const, 403 as const, 404 as const, 409 as const),
    }),
    states: ["unauthenticated", "invalid-json", "ok-200", "ok-201", "admin-error", "unknown-error"],
    measured: [],
    runs: 150,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "null ctx returns 401 before db or handle",
        enters: ["unauthenticated"],
        build: (): AdminHistory => ({
          kind: "unauth-null",
          table: "users",
          rowId: "r1",
          action: "approve",
          errorStatus: 403,
        }),
      },
      {
        name: "malformed JSON returns 400 INVALID_JSON",
        enters: ["invalid-json"],
        build: (): AdminHistory => ({
          kind: "invalid-json",
          table: "users",
          rowId: "r1",
          action: "approve",
          errorStatus: 400,
        }),
      },
      {
        name: "root GET returns 200 with query",
        enters: ["ok-200"],
        build: (): AdminHistory => ({
          kind: "ok-root-get",
          table: "users",
          rowId: "r1",
          action: "approve",
          errorStatus: 404,
        }),
      },
      {
        name: "table POST returns 201 with parsed body",
        enters: ["ok-201"],
        build: (): AdminHistory => ({
          kind: "ok-table-post",
          table: "orders",
          rowId: "r2",
          action: "archive",
          errorStatus: 404,
        }),
      },
      {
        name: "DobbyKitDbError maps to ApiException status and details",
        enters: ["admin-error"],
        build: (): AdminHistory => ({
          kind: "admin-error",
          table: "notes",
          rowId: "r1",
          action: "approve",
          errorStatus: 409,
        }),
      },
      {
        name: "non-admin error returns 500 INTERNAL_ERROR",
        enters: ["unknown-error"],
        build: (): AdminHistory => ({
          kind: "unknown-error",
          table: "notes",
          rowId: "r1",
          action: "approve",
          errorStatus: 400,
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h): AdminObs => {
    if (h.kind === "unauth-null" || h.kind === "unauth-undefined") {
      return {
        status: 401,
        code: "UNAUTHORIZED",
        dbCalled: false,
        handleCalled: false,
        forwarded: null,
        hasFieldDetails: false,
      }
    }
    if (h.kind === "invalid-json") {
      return {
        status: 400,
        code: "INVALID_JSON",
        dbCalled: false,
        handleCalled: false,
        forwarded: null,
        hasFieldDetails: false,
      }
    }
    if (h.kind === "admin-error") {
      return {
        status: h.errorStatus,
        code: `ADMIN_${h.errorStatus}`,
        dbCalled: true,
        handleCalled: true,
        forwarded: {
          method: "GET",
          table: h.table,
          id: h.rowId,
          action: null,
          hasBody: false,
          queryLimit: null,
        },
        hasFieldDetails: h.errorStatus === 400,
      }
    }
    if (h.kind === "unknown-error") {
      return {
        status: 500,
        code: "INTERNAL_ERROR",
        dbCalled: true,
        handleCalled: true,
        forwarded: {
          method: "GET",
          table: h.table,
          id: h.rowId,
          action: null,
          hasBody: false,
          queryLimit: null,
        },
        hasFieldDetails: false,
      }
    }
    if (h.kind === "ok-root-get") {
      return {
        status: 200,
        code: null,
        dbCalled: true,
        handleCalled: true,
        forwarded: {
          method: "GET",
          table: null,
          id: null,
          action: null,
          hasBody: false,
          queryLimit: "5",
        },
        hasFieldDetails: false,
      }
    }
    if (h.kind === "ok-table-post") {
      return {
        status: 201,
        code: null,
        dbCalled: true,
        handleCalled: true,
        forwarded: {
          method: "POST",
          table: h.table,
          id: null,
          action: null,
          hasBody: true,
          queryLimit: "20",
        },
        hasFieldDetails: false,
      }
    }
    if (h.kind === "ok-row-patch-empty") {
      return {
        status: 200,
        code: null,
        dbCalled: true,
        handleCalled: true,
        forwarded: {
          method: "PATCH",
          table: h.table,
          id: h.rowId,
          action: null,
          hasBody: false,
          queryLimit: null,
        },
        hasFieldDetails: false,
      }
    }
    return {
      status: 200,
      code: null,
      dbCalled: true,
      handleCalled: true,
      forwarded: {
        method: "POST",
        table: h.table,
        id: h.rowId,
        action: h.action,
        hasBody: true,
        queryLimit: null,
      },
      hasFieldDetails: false,
    }
  },
  reached: (h) => {
    switch (h.kind) {
      case "unauth-null":
      case "unauth-undefined":
        return ["unauthenticated"]
      case "invalid-json":
        return ["invalid-json"]
      case "ok-table-post":
        return ["ok-201"]
      case "ok-root-get":
      case "ok-row-patch-empty":
      case "ok-action-post":
        return ["ok-200"]
      case "admin-error":
        return ["admin-error"]
      case "unknown-error":
        return ["unknown-error"]
    }
  },
  driver: async (h, observe) => {
    let dbCalled = false
    let handleCalled = false
    let seenReq: AdminHttpRequest | null = null

    const handler: AdminHandler<{ tag: string }, { role: string }> = {
      async handle(_db, _ctx, req) {
        handleCalled = true
        seenReq = req
        if (h.kind === "admin-error") {
          throw makeDbError(
            h.errorStatus,
            `ADMIN_${h.errorStatus}`,
            "Admin failure",
            h.errorStatus === 400
              ? { formErrors: [], fieldErrors: { name: ["Required"] } }
              : undefined,
          )
        }
        if (h.kind === "unknown-error") {
          throw new Error("secret db connection string leaked")
        }
        return {
          status: h.kind === "ok-table-post" ? 201 : 200,
          body: { ok: true },
        }
      },
    }

    const app = new Hono()
    app.onError(errorHandler({ isProduction: () => true }))
    app.route(
      "/admin",
      adminRoutes(handler, {
        db: () => {
          dbCalled = true
          return { tag: "db" }
        },
        ctx: () =>
          h.kind === "unauth-null"
            ? null
            : h.kind === "unauth-undefined"
              ? undefined
              : { role: "admin" },
      }),
    )

    const spec = buildAdminRequest(h)
    const init: RequestInit = { method: spec.method }
    if (spec.body !== undefined) {
      init.body = spec.body
      init.headers = { "content-type": "application/json" }
    }
    const res = await app.request(spec.path, init)
    const json = (await res.json()) as {
      code?: string
      details?: { fieldErrors?: Record<string, string[]> }
    }
    const req = seenReq as AdminHttpRequest | null

    observe("admin", {
      status: res.status,
      code: json.code ?? null,
      dbCalled,
      handleCalled,
      forwarded: req
        ? {
            method: req.method,
            table: req.table ?? null,
            id: req.id ?? null,
            action: req.action ?? null,
            hasBody: req.body !== undefined,
            queryLimit: req.query?.limit ?? null,
          }
        : null,
      hasFieldDetails: Boolean(json.details?.fieldErrors?.name),
    })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "admin")?.value as AdminObs | undefined
    if (!actual) return violation("admin", "missing admin observation", "adminRoutes invariants")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation("admin", "adminRoutes diverged from model", "adminRoutes invariants", {
        actual,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "calls db before checking ctx on 401",
      law: "adminRoutes invariants",
      history: { constructed: "null ctx returns 401 before db or handle" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "admin"
            ? { ...o, value: { ...(o.value as AdminObs), dbCalled: true } }
            : o,
        ),
    },
  ],
})

// ---- law 2: collabRoutes tenant/auth gating, validation, and error mapping --------------------------

type CollabCaseKind =
  | "no-user"
  | "no-tenant"
  | "comment-array-json"
  | "comment-blank-body"
  | "comment-ok"
  | "mentions-bad-limit"
  | "mentions-ok"
  | "diff-missing-to"
  | "diff-ok"
  | "restore-bad-n"
  | "undo-bad-expected"
  | "undo-ok"
  | "db-status-error"

type CollabHistory = {
  kind: CollabCaseKind
  orgId: "org_a" | "org_b"
  userId: "u_1" | "u_2"
  parentId: "" | "c_parent"
  dbStatus: 403 | 404 | 409
}

type CollabObs = {
  status: number
  code: string | null
  storeCalled: boolean
  whoOrg: string | null
  whoUser: string | null
  parentNormalizedNull: boolean | null
}

oracleProperty({
  id: "server-http-admin-collab/collabRoutes tenant/auth gating, validation, and error mapping",
  owns: ["packages/server/src/http/collab.ts#collabRoutes"],
  law: {
    statement:
      "collabRoutes enforces userId (401) and tenant (404) before invoking the store, rejects non-object JSON with 400 INVALID_JSON and invalid body/int/expected params with 400 VALIDATION_FAILED, normalizes empty parentId to null, and maps DobbyKitDbError to its HTTP status and code.",
    authority: "packages/server/src/http/collab.ts#collabRoutes JSDoc.",
    limits: "Uses Hono app.request() with a deterministic fake CollabStore.",
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom<CollabCaseKind>(
        "no-user",
        "no-tenant",
        "comment-array-json",
        "comment-blank-body",
        "comment-ok",
        "mentions-bad-limit",
        "mentions-ok",
        "diff-missing-to",
        "diff-ok",
        "restore-bad-n",
        "undo-bad-expected",
        "undo-ok",
        "db-status-error",
      ),
      orgId: fc.constantFrom("org_a" as const, "org_b" as const),
      userId: fc.constantFrom("u_1" as const, "u_2" as const),
      parentId: fc.constantFrom("" as const, "c_parent" as const),
      dbStatus: fc.constantFrom(403 as const, 404 as const, 409 as const),
    }),
    states: [
      "unauthenticated",
      "no-tenant",
      "invalid-json",
      "validation-failed",
      "ok-read",
      "ok-write",
      "db-status-error",
    ],
    measured: [],
    runs: 150,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "missing userId returns 401 before store",
        enters: ["unauthenticated"],
        build: (): CollabHistory => ({
          kind: "no-user",
          orgId: "org_a",
          userId: "u_1",
          parentId: "",
          dbStatus: 404,
        }),
      },
      {
        name: "missing tenant returns 404 before store",
        enters: ["no-tenant"],
        build: (): CollabHistory => ({
          kind: "no-tenant",
          orgId: "org_a",
          userId: "u_1",
          parentId: "",
          dbStatus: 404,
        }),
      },
      {
        name: "JSON array body rejected with 400 INVALID_JSON",
        enters: ["invalid-json"],
        build: (): CollabHistory => ({
          kind: "comment-array-json",
          orgId: "org_a",
          userId: "u_1",
          parentId: "",
          dbStatus: 404,
        }),
      },
      {
        name: "blank comment body rejected with 400 VALIDATION_FAILED",
        enters: ["validation-failed"],
        build: (): CollabHistory => ({
          kind: "comment-blank-body",
          orgId: "org_a",
          userId: "u_1",
          parentId: "",
          dbStatus: 404,
        }),
      },
      {
        name: "valid mentions query succeeds with 200",
        enters: ["ok-read"],
        build: (): CollabHistory => ({
          kind: "mentions-ok",
          orgId: "org_b",
          userId: "u_2",
          parentId: "",
          dbStatus: 404,
        }),
      },
      {
        name: "valid comment POST returns 201 and normalizes empty parentId",
        enters: ["ok-write"],
        build: (): CollabHistory => ({
          kind: "comment-ok",
          orgId: "org_a",
          userId: "u_1",
          parentId: "",
          dbStatus: 404,
        }),
      },
      {
        name: "DobbyKitDbError maps to status and code",
        enters: ["db-status-error"],
        build: (): CollabHistory => ({
          kind: "db-status-error",
          orgId: "org_a",
          userId: "u_1",
          parentId: "",
          dbStatus: 409,
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h): CollabObs => {
    switch (h.kind) {
      case "no-user":
        return {
          status: 401,
          code: "UNAUTHORIZED",
          storeCalled: false,
          whoOrg: null,
          whoUser: null,
          parentNormalizedNull: null,
        }
      case "no-tenant":
        return {
          status: 404,
          code: "NOT_FOUND",
          storeCalled: false,
          whoOrg: null,
          whoUser: null,
          parentNormalizedNull: null,
        }
      case "comment-array-json":
        return {
          status: 400,
          code: "INVALID_JSON",
          storeCalled: false,
          whoOrg: null,
          whoUser: null,
          parentNormalizedNull: null,
        }
      case "comment-blank-body":
      case "mentions-bad-limit":
      case "diff-missing-to":
      case "restore-bad-n":
      case "undo-bad-expected":
        return {
          status: 400,
          code: "VALIDATION_FAILED",
          storeCalled: false,
          whoOrg: null,
          whoUser: null,
          parentNormalizedNull: null,
        }
      case "comment-ok":
        return {
          status: 201,
          code: null,
          storeCalled: true,
          whoOrg: h.orgId,
          whoUser: h.userId,
          parentNormalizedNull: h.parentId === "",
        }
      case "mentions-ok":
      case "diff-ok":
      case "undo-ok":
        return {
          status: 200,
          code: null,
          storeCalled: true,
          whoOrg: h.orgId,
          whoUser: h.userId,
          parentNormalizedNull: null,
        }
      case "db-status-error":
        return {
          status: h.dbStatus,
          code: `DB_${h.dbStatus}`,
          storeCalled: true,
          whoOrg: h.orgId,
          whoUser: h.userId,
          parentNormalizedNull: null,
        }
    }
  },
  reached: (h) => {
    switch (h.kind) {
      case "no-user":
        return ["unauthenticated"]
      case "no-tenant":
        return ["no-tenant"]
      case "comment-array-json":
        return ["invalid-json"]
      case "comment-blank-body":
      case "mentions-bad-limit":
      case "diff-missing-to":
      case "restore-bad-n":
      case "undo-bad-expected":
        return ["validation-failed"]
      case "mentions-ok":
      case "diff-ok":
        return ["ok-read"]
      case "comment-ok":
      case "undo-ok":
        return ["ok-write"]
      case "db-status-error":
        return ["db-status-error"]
    }
  },
  driver: async (h, observe) => {
    let storeCalled = false
    let whoOrg: string | null = null
    let whoUser: string | null = null
    let parentNormalizedNull: boolean | null = null

    const recordWho = (who: { orgId: string; userId: string }) => {
      storeCalled = true
      whoOrg = who.orgId
      whoUser = who.userId
    }

    const store: CollabStore = {
      async comments(who) {
        recordWho(who)
        if (h.kind === "db-status-error") {
          throw makeDbError(h.dbStatus, `DB_${h.dbStatus}`, "Store error")
        }
        return []
      },
      async addComment(who, _ref, input) {
        recordWho(who)
        parentNormalizedNull = input.parentId === null
        return { id: "c1", body: input.body, parentId: input.parentId }
      },
      async editComment(who, id, input) {
        recordWho(who)
        return { id, body: input.body }
      },
      async deleteComment(who) {
        recordWho(who)
      },
      async mentionable(who) {
        recordWho(who)
        return []
      },
      async timeline(who) {
        recordWho(who)
        return { items: [], nextCursor: null }
      },
      async versions(who) {
        recordWho(who)
        return []
      },
      async diff(who, _ref, from, to) {
        recordWho(who)
        return { from, to, changes: [] }
      },
      async restore(who, _ref, n) {
        recordWho(who)
        return { restored: n }
      },
      async undo(who, _ref, opts) {
        recordWho(who)
        return { undone: true, expected: opts?.expected ?? null }
      },
    }

    const app = new Hono()
    app.onError(errorHandler({ isProduction: () => true }))
    if (h.kind !== "no-tenant") {
      app.use("*", async (c, next) => {
        c.set(
          "tenant" as never,
          {
            id: h.orgId,
            name: "Org",
            slug: h.orgId,
            domain: null,
            theme: null,
            brandColor: null,
          } as never,
        )
        await next()
      })
    }
    app.route(
      "/collab",
      collabRoutes({
        collab: store,
        userId: () => (h.kind === "no-user" ? undefined : h.userId),
      }),
    )

    let res: Response
    switch (h.kind) {
      case "no-user":
      case "no-tenant":
      case "db-status-error":
        res = await app.request("/collab/notes/n1/comments")
        break
      case "comment-array-json":
        res = await app.request("/collab/notes/n1/comments", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(["not", "an", "object"]),
        })
        break
      case "comment-blank-body":
        res = await app.request("/collab/notes/n1/comments", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ body: "   " }),
        })
        break
      case "comment-ok":
        res = await app.request("/collab/notes/n1/comments", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ body: "Looks good", parentId: h.parentId }),
        })
        break
      case "mentions-bad-limit":
        res = await app.request("/collab/mentions?q=al&limit=-5")
        break
      case "mentions-ok":
        res = await app.request("/collab/mentions?q=al&limit=10")
        break
      case "diff-missing-to":
        res = await app.request("/collab/notes/n1/versions/diff?from=1")
        break
      case "diff-ok":
        res = await app.request("/collab/notes/n1/versions/diff?from=1&to=2")
        break
      case "restore-bad-n":
        res = await app.request("/collab/notes/n1/versions/abc/restore", { method: "POST" })
        break
      case "undo-bad-expected":
        res = await app.request("/collab/notes/n1/undo", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ expected: 0 }),
        })
        break
      case "undo-ok":
        res = await app.request("/collab/notes/n1/undo", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ expected: 3 }),
        })
        break
    }

    const json = (await res.json()) as { code?: string }
    observe("collab", {
      status: res.status,
      code: json.code ?? null,
      storeCalled,
      whoOrg,
      whoUser,
      parentNormalizedNull,
    })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "collab")?.value as CollabObs | undefined
    if (!actual) return violation("collab", "missing collab observation", "collabRoutes invariants")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation("collab", "collabRoutes diverged from model", "collabRoutes invariants", {
        actual,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "calls store even when userId is missing",
      law: "collabRoutes invariants",
      history: { constructed: "missing userId returns 401 before store" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "collab"
            ? { ...o, value: { ...(o.value as CollabObs), storeCalled: true } }
            : o,
        ),
    },
  ],
})

// ---- law 3: mentionTemplates HTML escaping and notifyMentions idempotency ---------------------------

type MentionHistory = {
  byName: string
  excerpt: string
  urlMode: "data" | "option" | "none"
  key: string
}

type MentionObs = {
  hasRawScriptTag: boolean
  hasAnchor: boolean
  inAppLink: string
  idempotencyKey: string
  eventName: string
}

oracleProperty({
  id: "server-http-admin-collab/mentionTemplates HTML escaping and notifyMentions idempotency",
  owns: [
    "packages/server/src/http/collab.ts#mentionTemplates",
    "packages/server/src/http/collab.ts#notifyMentions",
  ],
  law: {
    statement:
      "mentionTemplates HTML-escapes byName, excerpt, and url in email HTML, prefers data.url over option url, omits the link when absent, and notifyMentions forwards mention.key as idempotencyKey.",
    authority: "packages/server/src/http/collab.ts#mentionTemplates and #notifyMentions JSDoc.",
    limits: "Renders English template directly and captures notifier.notify arguments.",
  },
  histories: {
    arbitrary: fc.record({
      byName: fc.constantFrom("Alice", "<script>alert(1)</script>", 'Bob & "Friends"'),
      excerpt: fc.constantFrom("Check this", "<img src=x onerror=alert(1)>", "a < b & c > d"),
      urlMode: fc.constantFrom("data" as const, "option" as const, "none" as const),
      key: fc.constantFrom("k1", "mention:org1:c1:u2"),
    }),
    states: ["with-data-url", "with-option-url", "without-url", "html-special-chars"],
    measured: [],
    runs: 100,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "data url overrides option url and escapes HTML",
        enters: ["with-data-url", "html-special-chars"],
        build: (): MentionHistory => ({
          byName: "<script>alert(1)</script>",
          excerpt: "<img src=x onerror=alert(1)>",
          urlMode: "data",
          key: "mention:org1:c1:u2",
        }),
      },
      {
        name: "option url used when data url absent",
        enters: ["with-option-url"],
        build: (): MentionHistory => ({
          byName: "Alice",
          excerpt: "Check this",
          urlMode: "option",
          key: "k1",
        }),
      },
      {
        name: "no url omits anchor tag",
        enters: ["without-url"],
        build: (): MentionHistory => ({
          byName: "Alice",
          excerpt: "Check this",
          urlMode: "none",
          key: "k1",
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h): MentionObs => ({
    hasRawScriptTag: false,
    hasAnchor: h.urlMode !== "none",
    inAppLink:
      h.urlMode === "data"
        ? "https://app.example/from-data"
        : h.urlMode === "option"
          ? "https://app.example/notes/n1"
          : "",
    idempotencyKey: h.key,
    eventName: "comment.mention",
  }),
  reached: (h) => {
    const out: string[] = []
    if (h.urlMode === "data") out.push("with-data-url")
    else if (h.urlMode === "option") out.push("with-option-url")
    else out.push("without-url")
    if (/[<>&"']/.test(h.byName) || /[<>&"']/.test(h.excerpt)) out.push("html-special-chars")
    return out
  },
  driver: async (h, observe) => {
    const templates = mentionTemplates(
      h.urlMode === "none" ? {} : { url: (m) => `https://app.example/${m.table}/${m.rowId}` },
    )
    const tpl = templates["comment.mention"]
    const mention: MentionData = {
      to: "u_target",
      by: "u_author",
      byName: h.byName,
      orgId: "org_1",
      table: "notes",
      rowId: "n1",
      commentId: "c1",
      excerpt: h.excerpt,
      key: h.key,
    }
    const payload =
      h.urlMode === "data" ? { ...mention, url: "https://app.example/from-data" } : mention
    const html = tpl.en.email.html(payload)
    const inAppLink = tpl.en.inApp.link(payload)

    let capturedEvent = ""
    let capturedKey = ""
    const notify = notifyMentions({
      async notify(_userId, event, _data, opts) {
        capturedEvent = event
        capturedKey = opts.idempotencyKey
      },
    })
    await notify(mention.to, mention)

    observe("mention", {
      hasRawScriptTag: html.includes("<script>") || html.includes("<img "),
      hasAnchor: html.includes('<a href="'),
      inAppLink,
      idempotencyKey: capturedKey,
      eventName: capturedEvent,
    })
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "mention")?.value as MentionObs | undefined
    if (!actual) return violation("mention", "missing mention observation", "mentionTemplates")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation("mention", "mentionTemplates diverged from model", "mentionTemplates", {
        actual,
        expected,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "leaves raw script tag unescaped in email HTML",
      law: "mentionTemplates",
      history: { constructed: "data url overrides option url and escapes HTML" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "mention"
            ? { ...o, value: { ...(o.value as MentionObs), hasRawScriptTag: true } }
            : o,
        ),
    },
  ],
})
