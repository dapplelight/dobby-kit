/** mcpApp: a whole MCP-only app with its guards (token, Origin, body size). */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client"
import { z } from "zod"
import { defineTool } from "../src/mcp"
import { mcpApp } from "../src/mcp/hono"

let pass = 0,
  fail = 0
const ok = (n: string, c: boolean | undefined, d: unknown = "") => {
  c ? (pass++, console.log("  PASS", n)) : (fail++, console.log("  FAIL", n, d))
}

const ping = defineTool({
  name: "ping",
  description: "Answers pong.",
  input: z.object({}),
  handler: async () => "pong",
})
const app = mcpApp({
  token: "s3cret",
  tokenHeader: "x-old-token",
  name: "t",
  version: "1",
  tools: [ping],
})
const post = (headers: Record<string, string>, body = "{}") =>
  app.request("http://127.0.0.1:4710/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", host: "127.0.0.1:4710", ...headers },
    body,
  })

const none = await post({})
ok(
  "no token: 401 with a Bearer challenge",
  none.status === 401 && none.headers.get("www-authenticate") === "Bearer",
)
ok("wrong token: 401", (await post({ authorization: "Bearer nope" })).status === 401)
ok("old header carries the token", (await post({ "x-old-token": "s3cret" })).status !== 401)
const auth = { authorization: "Bearer s3cret" }
ok(
  "a foreign Origin: 403",
  (await post({ ...auth, origin: "https://evil.example" })).status === 403,
)
ok(
  "same host, other port: 403",
  (await post({ ...auth, origin: "http://127.0.0.1:3000" })).status === 403,
)
ok("the null origin: 403", (await post({ ...auth, origin: "null" })).status === 403)
ok(
  "own Origin passes the guard",
  (await post({ ...auth, origin: "http://127.0.0.1:4710" })).status !== 403,
)
ok("body over 1 MiB: 413", (await post(auth, "x".repeat(1024 * 1024 + 1))).status === 413)
ok(
  "other paths: 404",
  (await app.request("http://127.0.0.1:4710/", { headers: auth })).status === 404,
)

// A real client with the token gets the tool through.
const client = new Client({ name: "c", version: "1" })
await client.connect(
  new StreamableHTTPClientTransport(new URL("http://127.0.0.1:4710/mcp"), {
    fetch: async (url, init) => app.request(String(url), init),
    requestInit: { headers: auth },
  }),
)
const res = await client.callTool({ name: "ping", arguments: {} })
ok("tool call works with the token", JSON.stringify(res).includes("pong"), res)
await client.close()

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
