### server: smaller MCP schemas and results, tasks in KV, in-process fetch, URL elicitation

- `./mcp` adds `withCompactJsonSchema` and `compactJsonSchema` (advertise a tool's schema without `$schema`, uuid patterns and, if asked, `additionalProperties: false`; validation is unchanged), `omitNulls`, and `toTabular` for lists.
- `kvTaskStore(kv)`: a `TaskStore` on Workers KV or anything with the same `get` / `put`.
- `createInProcessFetch(app, c)`: a `fetch` that runs calls to the app itself through `app.request` as the caller. Other origins go to the network with no credentials added.
- `elicitUrl(ctx, { message, url })`: ask the person to open a page. `"unsupported"` when the client did not declare `elicitation.url`.
