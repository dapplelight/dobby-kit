### signet-server: one-item list filters

- New `./http/query-list`: `queryList(item)` declares a list field in a query
  schema. `?tag=a` and `?tag=a&tag=b` both parse as a list, with `parseQuery`
  and `zValidator`. A bare `z.array` still answers 400 to a one-item filter:
  neither wraps lone values on its own. Needs the `zod` peer.
