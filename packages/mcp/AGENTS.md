# Working on @dobbykit/kit-mcp

For an agent changing this package. To use the server, read the README.

- `src/generated/` is written by `bun run gen` (`scripts/build-index.ts`)
  and is gitignored. `build`, `test` and `typecheck` run `gen` first, so
  there is nothing to regenerate or commit after changing a doc, an `exports`
  map, a component or a template. Never edit it by hand.
- Answers come from the repo, never from text written here. A new tool
  reads the index; if the index lacks something, extend the generator.
- Recipes are lists of doc headings in `RECIPES` in the generator. The steps
  are the docs' own sections, so fix a recipe by fixing the doc.
- Tools are built with `@dobbykit/kit-server/mcp`. Do not call the SDK's
  `registerTool` directly.
- `check_app`'s `path` reads the local disk and exists only when `fs: true`
  (the stdio bin). Keep it off for anything hosted.
- Nothing may write to stdout in the bin except the transport.
- Checks: `bun run build && bun run test && bun run typecheck` here, and
  `bun run lint` at the root.

## Adding later

- A new package (for example a database package) is picked up by the
  generator with no change: its README becomes `signet://docs/<dir>`, its exports
  are indexed. Add a recipe for it in `RECIPES`.
- Tools a package ships for agents go in `signetTools()` in `src/tools.ts`,
  or an app passes its own through `signetMcpOptions({ tools })`.
