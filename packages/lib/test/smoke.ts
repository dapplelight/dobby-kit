import { createApiClient, createRpcClient, qs, retryAfterSeconds } from "../src/api/client"
import { isErrorEnvelope } from "../src/api/contract"
import { ApiError, AuthError, TimeoutError } from "../src/api/errors"
import { onAuthErrorRedirect, queryDefaults } from "../src/api/query-client"

let pass = 0,
  fail = 0
const ok = (n: string, c: boolean) => {
  c ? (pass++, console.log("  PASS", n)) : (fail++, console.log("  FAIL", n))
}

let lastInit: RequestInit | undefined
let lastUrl = ""
const stub = (status: number, body: unknown, contentType = "application/json") => {
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    lastUrl = String(url)
    lastInit = init
    return new Response(
      body === undefined ? null : typeof body === "string" ? body : JSON.stringify(body),
      { status, headers: contentType ? { "content-type": contentType } : {} },
    )
  }) as typeof fetch
}
const hdr = (k: string) => new Headers(lastInit?.headers).get(k) ?? undefined

// --- res.ok is always checked (ipl bug: 5 of 9 endpoints skipped it) ---
stub(500, "<html>Internal Error</html>", "text/html")
let caught: unknown
try {
  await createApiClient().get("/x")
} catch (e) {
  caught = e
}
ok(
  "500 HTML throws ApiError, never reaches json()",
  caught instanceof ApiError && (caught as ApiError).status === 500,
)
ok("500 HTML is not the message", (caught as ApiError)?.message === "Request failed (HTTP 500)")

// --- custom header must not drop Content-Type (app-a bug) ---
stub(200, { ok: true })
await createApiClient().post("/x", { a: 1 }, { headers: { "X-Foo": "1" } })
ok(
  "custom header keeps Content-Type",
  hdr("Content-Type") === "application/json" && hdr("X-Foo") === "1",
)

// --- a Headers object is merged, not dropped (spread of Headers is {}) ---
stub(200, { ok: true })
await createApiClient().get("/x", { headers: new Headers({ "X-Bar": "2" }) })
ok("Headers object kept", hdr("X-Bar") === "2")

// --- no body, no Content-Type (it forces a CORS preflight on GET / DELETE) ---
stub(200, { ok: true })
await createApiClient().get("/x")
ok("GET sends no Content-Type", hdr("Content-Type") === undefined)
stub(200, { ok: true })
await createApiClient().delete("/x")
ok("body-less DELETE sends no Content-Type", hdr("Content-Type") === undefined)
stub(200, { ok: true })
await createApiClient().delete("/x", { id: 1 })
ok("DELETE with a body sends Content-Type", hdr("Content-Type") === "application/json")
stub(200, { ok: true })
await createApiClient().get("/x", { headers: { "Content-Type": "text/plain" } })
ok("caller Content-Type still wins on GET", hdr("Content-Type") === "text/plain")

// --- FormData must NOT set Content-Type ---
stub(200, { ok: true })
await createApiClient().postForm("/up", new FormData())
ok("FormData sends no Content-Type", hdr("Content-Type") === undefined)

// --- 401 ---
stub(401, { success: false, error: "nope" })
let authHookFired = false
caught = undefined
try {
  await createApiClient({
    onAuthError: () => {
      authHookFired = true
    },
  }).get("/x")
} catch (e) {
  caught = e
}
ok("401 throws AuthError", caught instanceof AuthError)
ok("401 fires onAuthError hook", authHookFired)

// --- error envelope parsed into ApiError ---
stub(422, {
  success: false,
  error: "Validation failed",
  code: "VALIDATION_FAILED",
  details: { formErrors: [], fieldErrors: { email: ["Required"] } },
})
caught = undefined
try {
  await createApiClient().post("/x", {})
} catch (e) {
  caught = e
}
const ae = caught as ApiError
ok("envelope -> ApiError code", ae?.code === "VALIDATION_FAILED")
ok("envelope -> ApiError details", ae?.details?.fieldErrors.email?.[0] === "Required")
ok("envelope -> message", ae?.message === "Validation failed")

// --- non-envelope error body falls back ---
stub(400, "plain text problem", "text/plain")
caught = undefined
try {
  await createApiClient().get("/x")
} catch (e) {
  caught = e
}
ok(
  "plain-text error body gets a generic message, not the text",
  caught instanceof ApiError && (caught as ApiError).message === "Request failed (HTTP 400)",
)

// --- a proxy's HTML 502 (Cloudflare) must not become the message ---
globalThis.fetch = (async () =>
  new Response(
    "<!DOCTYPE html><html><head><title>502 Bad Gateway</title></head><body>cloudflare</body></html>",
    { status: 502, statusText: "Bad Gateway", headers: { "content-type": "text/html" } },
  )) as typeof fetch
caught = undefined
try {
  await createApiClient().get("/x")
} catch (e) {
  caught = e
}
ok(
  "HTML 502 -> 'Request failed (502 Bad Gateway)'",
  (caught as ApiError)?.message === "Request failed (502 Bad Gateway)",
)
ok(
  "HTML 502 keeps status, body undefined",
  (caught as ApiError)?.status === 502 && (caught as ApiError)?.body === undefined,
)

globalThis.fetch = (async () =>
  new Response("upstream connect error", {
    status: 503,
    statusText: "Service Unavailable",
    headers: { "content-type": "text/plain" },
  })) as typeof fetch
caught = undefined
try {
  await createApiClient().get("/x")
} catch (e) {
  caught = e
}
ok(
  "plain-text 503 with statusText -> generic message",
  (caught as ApiError)?.message === "Request failed (503 Service Unavailable)",
)

stub(500, undefined, "")
caught = undefined
try {
  await createApiClient().get("/x")
} catch (e) {
  caught = e
}
ok(
  "empty error body -> generic message",
  (caught as ApiError)?.message === "Request failed (HTTP 500)",
)

// --- empty / non-JSON success (app-c handled, app-a did not) ---
stub(204, undefined, "")
ok("204 returns undefined", (await createApiClient().delete("/x")) === undefined)
stub(200, "%PDF-1.4", "application/pdf")
caught = undefined
await createApiClient()
  .get("/x")
  .catch((e) => {
    caught = e
  })
ok("non-JSON 200 throws instead of returning undefined", caught instanceof ApiError)
stub(200, "", "text/html")
ok("empty 200 returns undefined", (await createApiClient().get("/x")) === undefined)
stub(200, { title: "ok" }, "application/problem+json")
ok(
  "+json content type is parsed",
  ((await createApiClient().get("/x")) as { title: string }).title === "ok",
)

// --- 401 keeps the server's message (wrong passcode is not "Session expired") ---
stub(401, { success: false, error: "Wrong passcode", code: "invalid_passcode" })
let hookErr: AuthError | undefined
caught = undefined
await createApiClient({ onAuthError: (e) => (hookErr = e) })
  .post("/login", { passcode: "x" })
  .catch((e) => {
    caught = e
  })
ok(
  "401 envelope message and code kept",
  caught instanceof AuthError &&
    (caught as AuthError).message === "Wrong passcode" &&
    (caught as AuthError).code === "invalid_passcode",
)
ok("onAuthError gets the error", hookErr === caught)
stub(401, undefined, "")
caught = undefined
await createApiClient()
  .get("/me")
  .catch((e) => {
    caught = e
  })
ok("bare 401 still says Session expired", (caught as AuthError)?.message === "Session expired")

// --- baseUrl + trailing slash ---
stub(200, { ok: true })
await createApiClient({ baseUrl: "https://api.example.com/" }).get("/v1/x")
ok("baseUrl trailing slash stripped", lastUrl === "https://api.example.com/v1/x")

// --- async auth headers ---
stub(200, { ok: true })
await createApiClient({ headers: async () => ({ Authorization: "Bearer t" }) }).get("/x")
ok("async headers applied", hdr("Authorization") === "Bearer t")

// --- credentials default ---
ok("credentials include by default", lastInit?.credentials === "include")

// --- raw() for binaries ---
stub(200, "%PDF", "application/pdf")
ok("raw() returns Response", (await createApiClient().raw("/pdf")) instanceof Response)

// --- qs ---
ok(
  "qs drops empty/null/undefined",
  qs({ a: 1, b: "", c: null, d: undefined, e: false }) === "?a=1&e=false",
)
ok("qs empty -> empty string", qs({ a: undefined }) === "")
ok("qs array appends each value", qs({ tag: ["a", "b"] }) === "?tag=a&tag=b")
ok(
  "qs array skips null/undefined/empty",
  qs({ tag: ["a", null, undefined, "", "b"], n: [1] }) === "?tag=a&tag=b&n=1",
)
ok("qs empty array adds nothing", qs({ tag: [] }) === "")
// A one-item array is the same URL as a scalar; the server cannot tell them apart.
ok("qs one-item array is the same as a scalar", qs({ tag: ["a"] }) === qs({ tag: "a" }))

// --- contract guard ---
ok("isErrorEnvelope true", isErrorEnvelope({ success: false, error: "x" }))
ok(
  "isErrorEnvelope false",
  !isErrorEnvelope({ success: true }) && !isErrorEnvelope(null) && !isErrorEnvelope("x"),
)

// --- query defaults ---
const d = queryDefaults()
ok("never retries AuthError", d.queries.retry(0, new AuthError()) === false)
ok("retries other errors", d.queries.retry(0, new ApiError("x", 500)) === true)
ok("stops after maxRetries", d.queries.retry(2, new ApiError("x", 500)) === false)
ok("backoff capped at 30s", d.queries.retryDelay(20) === 30_000 && d.queries.retryDelay(0) === 1000)
ok("mutations never retry", d.mutations.retry === false)
// A 4xx is an answer, not a blip — retrying it only delays the error.
ok("does not retry a 404", d.queries.retry(0, new ApiError("x", 404)) === false)
ok("does not retry a 422", d.queries.retry(0, new ApiError("x", 422)) === false)
ok(
  "retries a 429 and a 408",
  d.queries.retry(0, new ApiError("x", 429)) && d.queries.retry(0, new ApiError("x", 408)),
)
ok("retries a network failure", d.queries.retry(0, new TypeError("Failed to fetch")) === true)
ok(
  "429 waits the server's Retry-After",
  d.queries.retryDelay(0, new ApiError("x", 429, "RATE_LIMITED", undefined, undefined, 7)) === 7000,
)
ok(
  "Retry-After capped at 30s too",
  d.queries.retryDelay(0, new ApiError("x", 429, undefined, undefined, undefined, 600)) === 30_000,
)
ok(
  "429 with Retry-After past 30s is not retried",
  d.queries.retry(0, new ApiError("x", 429, undefined, undefined, undefined, 120)) === false,
)
ok(
  "429 with Retry-After of exactly 30s is retried",
  d.queries.retry(0, new ApiError("x", 429, undefined, undefined, undefined, 30)) === true,
)
{
  // Rpc client with retries: a 429 asking for 120s must throw at once, not retry at 30s.
  let calls = 0
  const rpc = createRpcClient(
    (_b, o: { fetch: typeof fetch }) => ({ get: () => o.fetch("http://x/a") }),
    {
      retries: 2,
      fetch: (async () => {
        calls++
        return new Response(JSON.stringify({ success: false, error: "slow down" }), {
          status: 429,
          headers: { "content-type": "application/json", "retry-after": "120" },
        })
      }) as unknown as typeof fetch,
    },
  )
  const t0 = Date.now()
  const e = await rpc.get().catch((x: unknown) => x)
  ok("rpc: Retry-After 120 is not retried", calls === 1 && Date.now() - t0 < 5000)
  ok("rpc: the 429 carries retryAfter 120", e instanceof ApiError && e.retryAfter === 120)
}
ok(
  "shouldRetry overrides the filter",
  queryDefaults({ shouldRetry: () => true }).queries.retry(0, new ApiError("x", 404)) === true,
)
ok(
  "custom maxRetries honoured",
  queryDefaults({ maxRetries: 5 }).queries.retry(4, new ApiError("x", 500)) === true,
)

// --- redirect fires exactly once ---
let redirects = 0
const listeners: Array<(e: unknown) => void> = []
const fakeClient = {
  getQueryCache: () => ({
    subscribe: (f: (e: unknown) => void) => {
      listeners.push(f)
      return () => {}
    },
  }),
  getMutationCache: () => ({ subscribe: () => () => {} }),
}
onAuthErrorRedirect(fakeClient as never, () => {
  redirects++
})
const evt = { type: "updated", action: { type: "error", error: new AuthError() } }
listeners[0]?.(evt)
listeners[0]?.(evt)
listeners[0]?.(evt)
ok("parallel 401s redirect exactly once", redirects === 1)

// --- requestId carried to ApiError, so a user's report can be traced ---
stub(500, {
  success: false,
  error: "Internal server error",
  code: "INTERNAL_ERROR",
  requestId: "req-body",
})
caught = undefined
try {
  await createApiClient().get("/x")
} catch (e) {
  caught = e
}
ok("envelope requestId -> ApiError.requestId", (caught as ApiError)?.requestId === "req-body")
globalThis.fetch = (async () =>
  new Response("<html>bad gateway</html>", {
    status: 502,
    headers: { "x-request-id": "req-hdr" },
  })) as typeof fetch
caught = undefined
try {
  await createApiClient().get("/x")
} catch (e) {
  caught = e
}
ok(
  "non-envelope error falls back to X-Request-Id header",
  (caught as ApiError)?.requestId === "req-hdr",
)

// --- plain client sends x-request-id, and a failed call's ApiError carries it ---
const sentIds: (string | null)[] = []
globalThis.fetch = (async (_u: unknown, init?: RequestInit) => {
  sentIds.push(new Headers(init?.headers).get("x-request-id"))
  return new Response("<html>bad gateway</html>", { status: 502 })
}) as typeof fetch
caught = undefined
try {
  await createApiClient().get("/x")
} catch (e) {
  caught = e
}
const sentRid = sentIds[0]
ok(
  "request() sends x-request-id; the thrown ApiError carries it",
  !!sentRid && (caught as ApiError)?.requestId === sentRid,
)
await createApiClient().send("/x")
ok("send() sends x-request-id", !!sentIds[1])
caught = undefined
try {
  await createApiClient().get("/x", { headers: { "x-request-id": "mine" } })
} catch (e) {
  caught = e
}
ok(
  "caller's x-request-id is kept",
  sentIds[2] === "mine" && (caught as ApiError)?.requestId === "mine",
)

// no crypto.randomUUID (React Native, insecure http): still sends an id
const realCrypto = Object.getOwnPropertyDescriptor(globalThis, "crypto")
Object.defineProperty(globalThis, "crypto", { value: undefined, configurable: true })
try {
  await createApiClient().send("/x")
} finally {
  if (realCrypto) Object.defineProperty(globalThis, "crypto", realCrypto)
}
ok("x-request-id falls back when crypto is missing", !!sentIds[3])

// --- retryAfter: tell the user when a 429 lifts ---
globalThis.fetch = (async () =>
  new Response(
    JSON.stringify({ success: false, error: "Too many requests", code: "RATE_LIMITED" }),
    { status: 429, headers: { "content-type": "application/json", "retry-after": "30" } },
  )) as typeof fetch
caught = undefined
try {
  await createApiClient().get("/x")
} catch (e) {
  caught = e
}
ok(
  "429 Retry-After -> ApiError.retryAfter",
  (caught as ApiError)?.retryAfter === 30 && (caught as ApiError).code === "RATE_LIMITED",
)
const now = 1_700_000_000_000
ok(
  "Retry-After as HTTP date",
  retryAfterSeconds(new Headers({ "retry-after": new Date(now + 45_000).toUTCString() }), now) ===
    45,
)
ok(
  "RateLimit-Reset as delta seconds",
  retryAfterSeconds(new Headers({ "ratelimit-reset": "12" }), now) === 12,
)
ok(
  "X-RateLimit-Reset as epoch seconds",
  retryAfterSeconds(new Headers({ "x-ratelimit-reset": String(now / 1000 + 20) }), now) === 20,
)
ok(
  "Retry-After wins over the others",
  retryAfterSeconds(new Headers({ "retry-after": "5", "ratelimit-reset": "99" }), now) === 5,
)
ok("no headers -> undefined", retryAfterSeconds(new Headers(), now) === undefined)
ok(
  "garbage -> undefined",
  retryAfterSeconds(new Headers({ "retry-after": "soon" }), now) === undefined,
)

// --- send(): the Response untouched; raw() gets headers and the envelope ---
{
  let seenAuth: string | undefined
  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    seenAuth = new Headers(init?.headers).get("Authorization") ?? undefined
    const res = new Response(
      JSON.stringify({ success: false, error: "Nope", code: "OFFER_GONE" }),
      {
        status: 410,
        headers: { "content-type": "application/json" },
      },
    )
    Object.defineProperty(res, "redirected", { value: true })
    return res
  }) as typeof fetch
  const client = createApiClient({ headers: () => ({ Authorization: "Bearer t" }) })
  const sent = await client.send("/open")
  ok("send returns a 4xx instead of throwing", sent.status === 410)
  ok("send keeps response.redirected", sent.redirected === true)
  ok("send sends the configured headers", seenAuth === "Bearer t")
  seenAuth = undefined
  caught = undefined
  try {
    await client.raw("/file")
  } catch (e) {
    caught = e
  }
  ok("raw sends the configured headers (it used to skip them)", seenAuth === "Bearer t")
  ok(
    "raw's error carries the envelope code",
    (caught as ApiError)?.code === "OFFER_GONE" && (caught as ApiError).status === 410,
  )
  globalThis.fetch = (async () => new Response("", { status: 401 })) as typeof fetch
  let authFired = false
  caught = undefined
  try {
    await createApiClient({
      onAuthError: () => {
        authFired = true
      },
    }).send("/x")
  } catch (e) {
    caught = e
  }
  ok("send still turns a 401 into AuthError", caught instanceof AuthError && authFired)
}

// --- ApiError.body: any JSON body kept, bare { error } used as the message ---
{
  const conflict = { warning: "overlap", message: "Overlaps March", overlapPct: 80, proceed: true }
  stub(409, conflict)
  caught = undefined
  try {
    await createApiClient().post("/imports", {})
  } catch (e) {
    caught = e
  }
  const b = (caught as ApiError)?.body as typeof conflict | undefined
  ok("non-envelope JSON body kept on ApiError.body", b?.overlapPct === 80 && b.proceed === true)
  ok("non-envelope 409 still an ApiError with status", (caught as ApiError)?.status === 409)

  stub(403, { error: "Not your household" })
  caught = undefined
  try {
    await createApiClient().get("/x")
  } catch (e) {
    caught = e
  }
  ok(
    "bare { error } body uses the string as message, not raw JSON",
    (caught as ApiError)?.message === "Not your household",
  )
  ok(
    "bare { error } body kept too",
    ((caught as ApiError)?.body as { error?: string })?.error === "Not your household",
  )

  stub(403, { error: 42 })
  caught = undefined
  try {
    await createApiClient().get("/x")
  } catch (e) {
    caught = e
  }
  ok(
    "non-string error gets the generic message, not the JSON text",
    (caught as ApiError)?.message === "Request failed (HTTP 403)" &&
      ((caught as ApiError)?.body as { error?: number })?.error === 42,
  )

  stub(422, { success: false, error: "Bad", code: "VALIDATION_FAILED" })
  caught = undefined
  try {
    await createApiClient().get("/x")
  } catch (e) {
    caught = e
  }
  ok(
    "envelope body kept on ApiError.body",
    ((caught as ApiError)?.body as { code?: string })?.code === "VALIDATION_FAILED",
  )

  stub(500, "<html>boom</html>", "text/html")
  caught = undefined
  try {
    await createApiClient().get("/x")
  } catch (e) {
    caught = e
  }
  ok("non-JSON body leaves ApiError.body undefined", (caught as ApiError)?.body === undefined)

  stub(409, conflict)
  caught = undefined
  try {
    await createApiClient().raw("/file")
  } catch (e) {
    caught = e
  }
  ok(
    "raw() carries the body too",
    ((caught as ApiError)?.body as typeof conflict)?.overlapPct === 80,
  )

  const legacy = new ApiError("x", 429, "RATE_LIMITED", undefined, "req", 5)
  ok(
    "constructor stays positional-compatible",
    legacy.retryAfter === 5 && legacy.requestId === "req" && legacy.body === undefined,
  )
}

// A non-envelope body whose text is in `message` (app-a's 409 overlap warning)
globalThis.fetch = (async () =>
  new Response(
    JSON.stringify({
      warning: "overlap",
      message: "Looks like a duplicate import",
      overlapPct: 92,
    }),
    { status: 409, headers: { "content-type": "application/json" } },
  )) as typeof fetch
caught = undefined
try {
  await createApiClient().post("/import", {})
} catch (e) {
  caught = e
}
ok(
  "non-envelope `message` becomes the ApiError message",
  (caught as ApiError)?.message === "Looks like a duplicate import",
)
ok(
  "…and the full body is still on .body",
  ((caught as ApiError)?.body as { overlapPct?: number })?.overlapPct === 92,
)

// --- timeoutMs (opt-in) ---
const hang = () => {
  globalThis.fetch = (() => new Promise<Response>(() => {})) as typeof fetch
}
hang()
caught = undefined
try {
  await createApiClient({ timeoutMs: 20 }).get("/slow")
} catch (e) {
  caught = e
}
ok(
  "timeoutMs: a fetch that never resolves rejects with TimeoutError",
  caught instanceof TimeoutError && (caught as TimeoutError).status === 408,
)
const pending = await Promise.race([
  createApiClient()
    .get("/slow")
    .then(
      () => "settled",
      () => "settled",
    ),
  new Promise((r) => setTimeout(() => r("pending"), 100)),
])
ok("timeoutMs unset: the same stub is still pending", pending === "pending")

const ctl = new AbortController()
setTimeout(() => ctl.abort(), 10)
caught = undefined
try {
  await createApiClient({ timeoutMs: 1000 }).get("/slow", { signal: ctl.signal })
} catch (e) {
  caught = e
}
ok(
  "caller abort stays an abort, not TimeoutError",
  !(caught instanceof TimeoutError) && (caught as Error)?.name === "AbortError",
)

stub(200, { a: 1 })
await createApiClient({ timeoutMs: 1000 }).get("/fast")
ok("timeoutMs: a fast response passes through", true)
const mine = new AbortController()
await createApiClient().get("/x", { signal: mine.signal })
ok("timeoutMs unset: caller signal reaches fetch untouched", lastInit?.signal === mine.signal)

stub(200, "{not json")
caught = undefined
try {
  await createApiClient().get("/bad")
} catch (e) {
  caught = e
}
ok(
  "malformed JSON body on a 200 throws ApiError without the text",
  caught instanceof ApiError &&
    (caught as ApiError).status === 200 &&
    (caught as ApiError).message === "Response was not valid JSON",
)

// --- combineSignals fallback (without AbortSignal.any / WeakRef) ---
{
  const origAny = AbortSignal.any
  const origWeakRef = globalThis.WeakRef
  try {
    ;(AbortSignal as unknown as { any: unknown }).any = undefined
    ;(globalThis as unknown as { WeakRef: unknown }).WeakRef = undefined

    let capturedSignal: AbortSignal | undefined
    globalThis.fetch = (async (_url, init) => {
      capturedSignal = init?.signal ?? undefined
      return new Response(null, { status: 204 })
    }) as typeof fetch

    const callerNoWeakRef = new AbortController()
    await createApiClient({ timeoutMs: 1000 }).delete("/no-weakref", {
      signal: callerNoWeakRef.signal,
    })
    ok(
      "combineSignals fallback works without AbortSignal.any and WeakRef",
      capturedSignal instanceof AbortSignal && !capturedSignal.aborted,
    )

    // Caller abort still propagates without WeakRef
    let streamSignal: AbortSignal | undefined
    globalThis.fetch = (async (_url, init) => {
      streamSignal = init?.signal ?? undefined
      return new Response(new ReadableStream({ start() {} }), { status: 200 })
    }) as typeof fetch
    const callerAbortNoWeakRef = new AbortController()
    const streamRes = await createApiClient({ timeoutMs: 1000 }).send("/stream-no-weakref", {
      signal: callerAbortNoWeakRef.signal,
    })
    callerAbortNoWeakRef.abort("stop")
    ok(
      "combineSignals without WeakRef still propagates caller abort to streaming response",
      streamSignal?.aborted === true && streamSignal?.reason === "stop",
    )
    void streamRes
  } finally {
    ;(AbortSignal as unknown as { any: unknown }).any = origAny
    ;(globalThis as unknown as { WeakRef: unknown }).WeakRef = origWeakRef
  }
}

// --- combineSignals fallback keeps caller abort alive after Response wrapper GC ---
{
  const origAny = AbortSignal.any
  try {
    ;(AbortSignal as unknown as { any: unknown }).any = undefined

    let readerSignal: AbortSignal | undefined
    globalThis.fetch = (async (_url, init) => {
      readerSignal = init?.signal ?? undefined
      return new Response(new ReadableStream({ start() {} }), { status: 200 })
    }) as typeof fetch

    const callerForReader = new AbortController()
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
    {
      const res = await createApiClient({ timeoutMs: 1000 }).send("/stream-reader", {
        signal: callerForReader.signal,
      })
      reader = res.body?.getReader()
    }
    const bunGc = (globalThis as { Bun?: { gc?: (sync?: boolean) => void } }).Bun?.gc
    if (typeof bunGc === "function") {
      bunGc(true)
      await new Promise((r) => setTimeout(r, 20))
      bunGc(true)
    }
    callerForReader.abort("reader-stop")
    ok(
      "combineSignals keeps caller abort wired for active body reader after Response GC",
      readerSignal?.aborted === true && readerSignal?.reason === "reader-stop" && Boolean(reader),
    )

    let cloneSignal: AbortSignal | undefined
    globalThis.fetch = (async (_url, init) => {
      cloneSignal = init?.signal ?? undefined
      return new Response(new ReadableStream({ start() {} }), { status: 200 })
    }) as typeof fetch

    const callerForClone = new AbortController()
    let cloned: Response | undefined
    {
      const res = await createApiClient({ timeoutMs: 1000 }).send("/stream-clone", {
        signal: callerForClone.signal,
      })
      cloned = res.clone()
    }
    if (typeof bunGc === "function") {
      bunGc(true)
      await new Promise((r) => setTimeout(r, 20))
      bunGc(true)
    }
    callerForClone.abort("clone-stop")
    ok(
      "combineSignals keeps caller abort wired for cloned Response after original wrapper GC",
      cloneSignal?.aborted === true && cloneSignal?.reason === "clone-stop" && Boolean(cloned),
    )
  } finally {
    ;(AbortSignal as unknown as { any: unknown }).any = origAny
  }
}

// Give the in-memory fetch and response parsing a turn to enter backoff.
// An abort must settle before the next timer, even on a busy CI host.
for (const failure of ["503", "network"] as const) {
  let calls = 0
  const ctl = new AbortController()
  const rpc = createRpcClient((_b, o) => ({ get: () => o.fetch("/x", { signal: ctl.signal }) }), {
    retries: 2,
    fetch: (async () => {
      calls++
      if (failure === "network") throw new TypeError("offline")
      return new Response("busy", { status: 503 })
    }) as typeof fetch,
  })
  const nextTurn = () => new Promise<void>((resolve) => setTimeout(resolve, 0))
  const result = rpc.get().catch((e: unknown) => e)
  await nextTurn()
  if (failure === "network") ctl.abort(new Error("left screen"))
  else ctl.abort()
  const error = await Promise.race([result, nextTurn()])
  ok(
    `rpc: abort during ${failure} retry wait rejects at once with caller's reason`,
    error === ctl.signal.reason && calls === 1,
  )
}

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
