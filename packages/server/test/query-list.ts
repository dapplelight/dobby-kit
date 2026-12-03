import { Hono } from "hono"
import { z } from "zod"
import { errorHandler } from "../src/http/errors"
import { openApiSpec } from "../src/http/openapi"
import { queryList } from "../src/http/query-list"
import { parseQuery, zValidator } from "../src/http/validate"

let pass = 0,
  fail = 0
const ok = (n: string, c: boolean, d: unknown = "") => {
  c ? (pass++, console.log("  PASS", n)) : (fail++, console.log("  FAIL", n, d))
}

const Filter = z.object({ tag: queryList(z.string()) })

// Checked by `typecheck`: a typed client may send one string or several, and may
// leave out an optional or defaulted list.
const _typed: z.input<typeof Filter>[] = [{ tag: "a" }, { tag: ["a", "b"] }]
const _omitted: z.input<
  z.ZodObject<{
    a: z.ZodOptional<ReturnType<typeof queryList<z.ZodString>>>
    b: z.ZodDefault<ReturnType<typeof queryList<z.ZodString>>>
  }>
> = {}
const _parsed: string[] = {} as z.output<typeof Filter>["tag"]
const app = new Hono()
  .get("/parse", (c) => c.json(parseQuery(c, Filter)))
  .get("/validator", zValidator("query", Filter), (c) => c.json(c.req.valid("query")))
  .get("/optional", (c) =>
    c.json(parseQuery(c, z.object({ tag: queryList(z.string()).optional() }))),
  )
  .get("/default", (c) =>
    c.json(parseQuery(c, z.object({ tag: queryList(z.string()).default([]) }))),
  )
  .get("/id", (c) => c.json(parseQuery(c, z.object({ id: queryList(z.coerce.number()) }))))
  .onError(errorHandler({ isProduction: () => true }))

const body = async (path: string) => JSON.stringify(await (await app.request(path)).json())

for (const route of ["/parse", "/validator"]) {
  const one = await body(`${route}?tag=a`)
  ok(`queryList ${route}: a one-item filter is a one-item list`, one === '{"tag":["a"]}', one)
  const two = await body(`${route}?tag=a&tag=b`)
  ok(`queryList ${route}: two items stay a list`, two === '{"tag":["a","b"]}', two)
  ok(
    `queryList ${route}: a missing required list is 400`,
    (await app.request(route)).status === 400,
  )
}
ok("queryList: .optional() allows a missing key", (await body("/optional")) === "{}")
ok("queryList: .default([]) fills a missing key", (await body("/default")) === '{"tag":[]}')
ok("queryList: the item schema applies to a lone value", (await body("/id?id=7")) === '{"id":[7]}')
const bad = await body("/id?id=7&id=x")
ok("queryList: an item error is keyed by its index", bad.includes('"id.1"'), bad)

const spec = openApiSpec(app, { info: { title: "t", version: "1" } })
const params = JSON.stringify((spec.paths as any)["/validator"].get.parameters)
ok(
  "queryList: OpenAPI describes the field as a required list of strings",
  params.includes('"required":true') && params.includes('"type":"array","items":{"type":"string"}'),
  params,
)

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
