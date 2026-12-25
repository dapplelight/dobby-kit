/**
 * Compact schemas and results, kvTaskStore, createInProcessFetch and
 * elicitUrl: each on its own, then through mountMcp where a client sees it.
 */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client"
import { type Context, Hono } from "hono"
import { z } from "zod"
import {
  compactJsonSchema,
  createInProcessFetch,
  defineTool,
  elicitUrl,
  isConfirmPending,
  kvTaskStore,
  omitNulls,
  type TaskKv,
  type TaskRecord,
  toTabular,
  withCompactJsonSchema,
} from "../src/mcp"
import { mountMcp } from "../src/mcp/hono"

let pass = 0,
  fail = 0
const ok = (n: string, c: boolean | undefined, d: unknown = "") => {
  c ? (pass++, console.log("  PASS", n)) : (fail++, console.log("  FAIL", n, d))
}
const eq = (n: string, got: unknown, want: unknown) =>
  ok(n, JSON.stringify(got) === JSON.stringify(want), got)

async function connect(
  app: Hono,
  elicitation?: { form?: Record<string, never>; url?: Record<string, never> },
) {
  const client = new Client(
    { name: "t", version: "0" },
    {
      versionNegotiation: { mode: { pin: "2026-07-28" } },
      ...(elicitation ? { capabilities: { elicitation } } : {}),
    },
  )
  await client.connect(
    new StreamableHTTPClientTransport(new URL("http://t.local/mcp"), {
      fetch: async (u, i) => app.fetch(new Request(u, i)),
    }),
  )
  return client
}
const textOf = (r: unknown) => (r as { content: Array<{ text: string }> }).content[0]?.text

// --- compactJsonSchema ---
{
  const uuid = { type: "string", format: "uuid", pattern: "^x$" }
  const source = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    properties: {
      id: uuid,
      ids: { type: "array", items: uuid },
      either: { anyOf: [uuid, { type: "null" }] },
      code: { type: "string", pattern: "^[A-Z]+$" },
      // properties NAMED like keywords
      pattern: { type: "string" },
      format: { type: "string" },
      $schema: { type: "string" },
      preset: { default: { format: "uuid", pattern: "data" } },
    },
    additionalProperties: false,
  }
  const before = JSON.stringify(source)
  const out = compactJsonSchema(source) as any
  ok("compact: root $schema dropped", !("$schema" in out))
  ok(
    "compact: uuid pattern dropped at any depth",
    !out.properties.id.pattern &&
      !out.properties.ids.items.pattern &&
      !out.properties.either.anyOf[0].pattern,
    out,
  )
  ok("compact: any other pattern stays", out.properties.code.pattern === "^[A-Z]+$")
  ok(
    "compact: properties named like keywords stay",
    !!(out.properties.pattern && out.properties.format && out.properties.$schema),
    out,
  )
  ok("compact: default values are data", out.properties.preset.default.pattern === "data")
  ok("compact: additionalProperties false stays by default", out.additionalProperties === false)
  ok("compact: the source is not changed", JSON.stringify(source) === before)
  const nested = {
    type: "object",
    properties: { a: { type: "object", additionalProperties: false } },
    additionalProperties: { type: "string" },
  }
  eq(
    "compact: only `false` is stripped, at any depth",
    compactJsonSchema(nested, { stripAdditionalProperties: true }),
    {
      type: "object",
      properties: { a: { type: "object" } },
      additionalProperties: { type: "string" },
    },
  )
}

// --- withCompactJsonSchema ---
{
  const schema = z.strictObject({ id: z.uuid() })
  const validate = schema["~standard"].validate
  ok("with: returns the same schema", withCompactJsonSchema(schema) === schema)
  const once = schema["~standard"].jsonSchema
  withCompactJsonSchema(schema, { stripAdditionalProperties: true })
  ok("with: a second call does nothing", schema["~standard"].jsonSchema === once)
  ok("with: validate is the same function", schema["~standard"].validate === validate)
  ok("with: still rejects a bad uuid", !schema.safeParse({ id: "nope" }).success)
  const bare = { "~standard": { version: 1, vendor: "x", validate: () => ({ value: 1 }) } } as const
  const bareStd = bare["~standard"]
  ok("with: no jsonSchema, unchanged", withCompactJsonSchema(bare)["~standard"] === bareStd)

  // A library that builds `~standard` on each read, as a prototype getter.
  class Lazy {
    get "~standard"() {
      return {
        version: 1 as const,
        vendor: "lazy",
        validate: (value: unknown) => ({ value }),
        jsonSchema: { input: () => ({ $schema: "x", type: "object" }), output: () => ({}) },
      }
    }
  }
  const lazy = withCompactJsonSchema(new Lazy())
  eq("with: holds when ~standard is a getter", lazy["~standard"].jsonSchema.input(), {
    type: "object",
  })

  const app = new Hono()
  mountMcp(app, "/mcp", {
    name: "t",
    version: "1",
    tools: [defineTool({ name: "get", description: "Get", input: schema, handler: (i) => i.id })],
  })
  const client = await connect(app)
  const listed = JSON.stringify((await client.listTools()).tools[0]?.inputSchema)
  ok("with: tools/list is compact", !/pattern|\$schema/.test(listed) && /uuid/.test(listed), listed)
  const bad = await client.callTool({ name: "get", arguments: { id: "nope" } }).catch(() => "threw")
  ok("with: a bad call is still refused", bad === "threw" || (bad as any).isError === true, bad)
  const id = crypto.randomUUID()
  const good = await client.callTool({ name: "get", arguments: { id } })
  ok("with: a good call runs", textOf(good) === id, good)
  await client.close()
}

// --- omitNulls / toTabular ---
{
  const at = new Date(0)
  const out = omitNulls({
    a: null as string | null,
    b: undefined as number | undefined,
    c: { d: null, e: 0, f: "" },
    g: [null, { h: null, i: false }],
    at,
  })
  eq("omitNulls: nested keys go, array items and falsy values stay", out, {
    c: { e: 0, f: "" },
    g: [null, { i: false }],
    at,
  })
  ok("omitNulls: undefined keys are gone, not just unprinted", !("b" in out))
  ok("omitNulls: a Date is untouched", out.at === at)
  ok("omitNulls: primitives and null pass", omitNulls(null) === null && omitNulls(3) === 3)
  // Types: a nullable key becomes optional, the others stay required.
  const typed: { a?: string; n: number } = omitNulls({ a: null as string | null, n: 1 })
  // @ts-expect-error `a` may be missing now
  const wrong: { a: string | null } = omitNulls({ a: null as string | null })
  ok("omitNulls: types compile", typed.n === 1 && !("a" in wrong))

  const rows: Array<{ id: number; name?: string; note?: string }> = [
    { id: 1, name: "a" },
    { id: 2, note: "n" },
  ]
  eq("toTabular: every key any row has", toTabular(rows), {
    cols: ["id", "name", "note"],
    rows: [
      [1, "a", null],
      [2, null, "n"],
    ],
  })
  eq("toTabular: chosen columns, in order", toTabular(rows, ["name", "id"]), {
    cols: ["name", "id"],
    rows: [
      ["a", 1],
      [null, 2],
    ],
  })
  eq("toTabular: empty", toTabular(rows.slice(2), ["id"]), { cols: [], rows: [] })
}

// --- kvTaskStore ---
{
  let clock = Date.parse("2026-01-01T00:00:00Z")
  let failPuts = 0
  let onFail = () => {}
  const data = new Map<string, string>()
  const ttls: Array<number | undefined> = []
  const kv: TaskKv = {
    get: async (k) => data.get(k) ?? null,
    put: async (k, v, o) => {
      if (failPuts > 0) {
        failPuts--
        onFail()
        throw new Error("KV PUT failed: 429 Too Many Requests")
      }
      data.set(k, v)
      ttls.push(o?.expirationTtl)
    },
    delete: async (k) => void data.delete(k),
  }
  const store = kvTaskStore(kv, { now: () => clock })
  const task = (taskId: string, ttlMs: number | null): TaskRecord => ({
    taskId,
    owner: "u",
    status: "working",
    createdAt: new Date(clock).toISOString(),
    lastUpdatedAt: new Date(clock).toISOString(),
    ttlMs,
  })
  const done = { status: "completed" as const, result: { content: [] } }

  await store.create(task("a", 600_000))
  ok("kv: default prefix", data.has("mcp:task:a"))
  ok("kv: ttl in seconds", ttls.at(-1) === 600, ttls)
  ok("kv: get returns the task", (await store.get("a"))?.status === "working")
  ok("kv: an unknown task is undefined", (await store.get("zz")) === undefined)

  clock += 100_000
  const ended = await store.settle("a", done)
  ok("kv: settle ends it", ended?.status === "completed" && ended.lastUpdatedAt !== ended.createdAt)
  ok("kv: settle does not extend the life", ttls.at(-1) === 500, ttls)
  ok("kv: the first settle wins", (await store.settle("a", { status: "cancelled" })) === undefined)
  ok("kv: and its result stays", (await store.get("a"))?.status === "completed")
  clock += 500_000
  ok("kv: expired at ttlMs", (await store.get("a")) === undefined)
  ok("kv: expired is deleted", !data.has("mcp:task:a"))

  await store.create(task("short", 5000))
  ok("kv: never under KV's 60 second minimum", ttls.at(-1) === 60, ttls)
  clock += 5000
  ok("kv: an expired task cannot settle", (await store.settle("short", done)) === undefined)
  ok("kv: ttlMs still holds on read", (await store.get("short")) === undefined)

  await store.create(task("keep", null))
  ok("kv: null ttl sets no expiry", ttls.at(-1) === undefined)
  clock += 10 ** 12
  ok("kv: null ttl never expires", (await store.get("keep")) !== undefined)

  failPuts = 1
  const retried = await store.settle("keep", done)
  ok("kv: settle retries a refused write", retried?.status === "completed", retried)
  const race = task("race", null)
  await store.create(race)
  failPuts = 1
  onFail = () => data.set("mcp:task:race", JSON.stringify({ ...race, status: "cancelled" }))
  ok("kv: the retry sees a cancel", (await store.settle("race", done)) === undefined)
  ok("kv: and leaves it", (await store.get("race"))?.status === "cancelled")

  const plain = kvTaskStore({ get: kv.get, put: kv.put }, { prefix: "p:", now: () => clock })
  await plain.create(task("b", 1000))
  clock += 1000
  ok("kv: custom prefix, delete is optional", data.has("p:b") && !(await plain.get("b")))
}

// --- createInProcessFetch ---
{
  const app = new Hono<{ Bindings: { FLAG?: string } }>()
  let action: (inner: typeof fetch) => Promise<Response>
  app.all("/echo", async (c) => {
    try {
      c.executionCtx.waitUntil(Promise.resolve())
    } catch {}
    return c.json({
      method: c.req.method,
      url: c.req.url,
      q: c.req.query("q"),
      auth: c.req.header("authorization"),
      cookie: c.req.header("cookie"),
      ip: c.req.header("cf-connecting-ip"),
      xff: c.req.header("x-forwarded-for"),
      other: c.req.header("x-private"),
      type: c.req.header("content-type"),
      flag: c.env?.FLAG,
      body: await c.req.text(),
    })
  })
  // The route a tool handler stands in for: it calls the app itself.
  app.get("/outer", (c) => action(createInProcessFetch(app, c as unknown as Context)))
  const run = async (use: typeof action, executionCtx?: any): Promise<any> => {
    action = use
    const req = new Request("https://app.test/outer", {
      headers: {
        authorization: "Bearer me",
        cookie: "s=1",
        "cf-connecting-ip": "1.2.3.4",
        "x-forwarded-for": "5.6.7.8",
        "x-private": "no",
      },
    })
    return (await app.fetch(req, { FLAG: "on" }, executionCtx)).json()
  }

  const rel = await run((f) => f("/echo?q=1"))
  ok(
    "fetch: a path runs in-process as the caller",
    rel.q === "1" &&
      rel.auth === "Bearer me" &&
      rel.cookie === "s=1" &&
      rel.ip === "1.2.3.4" &&
      rel.xff === "5.6.7.8" &&
      rel.flag === "on",
    rel,
  )
  ok("fetch: no other header is forwarded", rel.other === undefined)
  ok("fetch: keeps the caller's origin", rel.url === "https://app.test/echo?q=1", rel.url)

  const post = await run((f) =>
    f(new URL("https://app.test/echo#frag"), {
      method: "POST",
      body: JSON.stringify({ a: 1 }),
      headers: { "content-type": "application/json", authorization: "Bearer other" },
    }),
  )
  ok(
    "fetch: URL input, method and body; an explicit header wins",
    post.method === "POST" && post.body === '{"a":1}' && post.auth === "Bearer other",
    post,
  )
  const put = await run((f) =>
    f(new Request("https://app.test/echo", { method: "PUT", body: new URLSearchParams("a=1") })),
  )
  ok(
    "fetch: a Request input keeps its method, body and type",
    put.method === "PUT" && put.body === "a=1" && /x-www-form-urlencoded/.test(put.type),
    put,
  )

  let waited = 0
  await run((f) => f("/echo"), { waitUntil: () => waited++, passThroughOnException() {} })
  ok("fetch: executionCtx reaches the route", waited === 1, waited)

  // Another origin: the network, with nothing of the caller's.
  const real = globalThis.fetch
  const sent: unknown[][] = []
  globalThis.fetch = (async (...args: unknown[]) => {
    sent.push(args)
    return new Response("{}")
  }) as typeof fetch
  try {
    await run((f) => f("https://evil.test/echo"))
    await run((f) => f("//evil.test/echo"))
  } finally {
    globalThis.fetch = real
  }
  ok(
    "fetch: another origin gets no credentials",
    sent.length === 2 && sent.every(([, init]) => init === undefined),
    sent,
  )

  const bare = createInProcessFetch(app)
  const alone = (await (await bare("echo")).json()) as any
  ok("fetch: works without a context", alone.url === "http://localhost/echo" && !alone.auth, alone)
  const aborted = await bare("/echo", { signal: AbortSignal.abort() }).catch((e) => e.name)
  ok("fetch: an aborted signal rejects", aborted === "AbortError", aborted)
}

// --- elicitUrl ---
{
  const app = new Hono()
  mountMcp(app, "/mcp", {
    name: "t",
    version: "1",
    tools: [
      defineTool({
        name: "link",
        description: "Link",
        handler: async (_i, ctx) => {
          const answer = await elicitUrl(ctx, { message: "Connect", url: "https://x.test/connect" })
          return isConfirmPending(answer) ? answer : `answer: ${answer}`
        },
      }),
    ],
  })
  for (const [action, want] of [
    ["accept", "accepted"],
    ["decline", "declined"],
    ["cancel", "declined"],
  ] as const) {
    const client = await connect(app, { url: {} })
    let asked: any
    client.setRequestHandler("elicitation/create", async (req) => {
      asked = req.params
      return { action }
    })
    const r = await client.callTool({ name: "link", arguments: {} })
    ok(`elicitUrl: ${action} reads as ${want}`, textOf(r) === `answer: ${want}`, r)
    ok(
      `elicitUrl: the client got the url (${action})`,
      asked?.mode === "url" &&
        asked.url === "https://x.test/connect" &&
        asked.message === "Connect",
      asked,
    )
    await client.close()
  }
  for (const [name, caps] of [
    ["no elicitation", undefined],
    ["forms only", { form: {} }],
  ] as const) {
    const client = await connect(app, caps)
    const r = await client.callTool({ name: "link", arguments: {} })
    ok(`elicitUrl: ${name} is "unsupported"`, textOf(r) === "answer: unsupported", r)
    await client.close()
  }
}

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
