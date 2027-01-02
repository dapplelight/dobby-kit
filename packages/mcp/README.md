# @dobbykit/mcp

An MCP server that gives an AI agent (Claude Code, Cursor, Claude Desktop, any
MCP client) everything in Dobby Kit: the docs, every export with its signature,
the components, the themes and their contract, scaffolding, convention checks,
recipes, migration notes and workflow skills. With it, an agent can build, check and fix a
Dobby Kit app without reading the repo.

Everything it answers comes from an index built from this repo when the
package is built, and that index ships inside the package. It makes no network
calls and cannot fall behind the version it was built with.

Docs for the installed version ship inside the package: start at
`node_modules/@dobbykit/mcp/docs/index.md`.

## Install

Published on npm as `@dobbykit/mcp`. The server runs on Node 20+ or
Bun; `bunx` needs Bun installed, `npx` needs only Node. Pick the runner you
have; each client below shows both.

Claude Code:

```bash
claude mcp add dobby-kit -- bunx @dobbykit/mcp
# Node only:
claude mcp add dobby-kit -- npx -y @dobbykit/mcp
```

Cursor, in `.cursor/mcp.json` (project) or `~/.cursor/mcp.json` (global):

```json
{
  "mcpServers": {
    "dobby-kit": { "command": "bunx", "args": ["@dobbykit/mcp"] }
  }
}
```

Node only, the same file with `npx`:

```json
{
  "mcpServers": {
    "dobby-kit": { "command": "npx", "args": ["-y", "@dobbykit/mcp"] }
  }
}
```

Claude Desktop, in `claude_desktop_config.json` (Settings, Developer, Edit
Config). Desktop does not always see a shell's `PATH`, so `npx` is the safer
choice there (use `bunx` with `"args": ["@dobbykit/mcp"]` if Bun is
on the `PATH` Desktop sees):

```json
{
  "mcpServers": {
    "dobby-kit": { "command": "npx", "args": ["-y", "@dobbykit/mcp"] }
  }
}
```

Its peers, `@modelcontextprotocol/server` and `zod`, are installed alongside it
by npm and bun.

## Workflow skills

The stdio and HTTP servers ship four skills with each version of
`@dobbykit/mcp`. A client that supports the
[MCP Skills extension](https://skills.extensions.modelcontextprotocol.io/specification/beta/skills)
can discover them alongside the tools. No separate installation is needed.

| Skill | When to use it |
|---|---|
| `scaffold-app` | Choose a web, API or composed starter and verify its first route |
| `theme-colors` | Set up theme imports, derive brand colors and check contrast in both modes |
| `verify-visuals` | Test a page with Playwright across themes and review screenshot differences |
| `upgrade-server` | Check a server upgrade against the lockfile, release notes and persisted state |

The server advertises `io.modelcontextprotocol/skills` and `resources`.
`skills/list` returns frontmatter and a file manifest with a SHA-256 digest
and byte size per skill. `skills/get` takes a URI and returns one such entry.
Only `resources/read` loads the selected Markdown. For example, pass
`{"uri":"skill://theme-colors/SKILL.md"}` to read the theme workflow.
Clients without the extension can find the same files in `resources/list`.
Reading a resource returns text. The client decides whether to apply it.

All callers see the same public catalog, including when database tools are
scoped per user. Skill requests can only select bundled files. The server
never scans a project for skills, installs files into agent directories or
executes the workflow steps.

### Adopt in a new or existing app

The `create-dobby-kit` option `--mcp` exposes the app's own API routes at
`/mcp`. Keep that endpoint and any existing domain servers. Add the Dobby Kit
server separately in your coding client, once per developer or project.
For example, in Claude Code run the following after the release.

```bash
claude mcp add dobby-kit -- bunx @dobbykit/mcp@latest
```

If `dobby-kit` is already configured, update its package pin if needed and
reconnect. Check for `scaffold-app` in `skills/list` or look for
`skill://scaffold-app/SKILL.md` in `resources/list`. No app dependency,
database access or copied skill files are required.

## Tools

All read-only.

| Tool | What it returns |
|---|---|
| `search_docs(query, limit?)` | Doc sections, exports, components and recipes that match, each with a ref to follow |
| `read_doc(name, section?)` | A doc, whole or one section; the same text as the `dobbykit://docs/<name>` resource |
| `list_exports(package?)` | Every import path, its summary and its symbol names |
| `get_export(path, symbol)` | The symbol's declaration signature, its JSDoc, its source file, and every other path that exports it |
| `list_components()` | Each `@dobbykit/ui` component, its import path and exports |
| `get_component(name)` | Props (parameter list and `…Props` types), cva variants and defaults, a usage example, the contract variables its classes read |
| `plan_page({ description, target? })` | Components, screens, server modules, recipe and files to create for a page described in words |
| `list_themes()` / `get_theme(name, include_css?)` | Shipped themes, how to import one, and the CSS to copy |
| `list_tokens(kind?)` | The theme contract: 83 required and 16 optional variables, grouped |
| `check_theme(css)` | Findings against `CONTRACT.md`: missing variables, optional slots not set in both modes, a repainted stock palette, `@source` in a theme, and WCAG contrast in light and dark (reads hex, `oklch()` and `hsl()`; a colour it cannot read is an error) |
| `scaffold_app({ name, template, theme })` | The exact `create-dobby-kit` command, the files it will create, and the next steps |
| `scaffold_files({ name, template, theme })` | Every file `create-dobby-kit` would write, with contents, for an agent without a shell |
| `check_app({ files } or { path })` | Findings with fixes: env read at module scope in a server module, rate limiting and its `trust`, `dobby-kit-doctor`'s Durable Object checks, CSRF, the error handler, the env schema against wrangler vars, Tailwind `@source` for the components, domain vocabulary in base packages |
| `recipe(task)` | Install line, the doc sections that do the job (with their code), and how to verify. Tasks: add-auth, add-rate-limit, add-csrf, add-error-envelope, add-env, add-api-client, add-web-push, add-ai-extraction, add-analytics, add-portability-adapters, add-db, add-mcp-tools, mcp-by-default, add-oauth, add-logging, add-theme |
| `migration(from, to?, package?)` | CHANGELOG entries in the range with the breaking bullets pulled out, the README's "Migrating from" notes, current versions, and a `warning` when `to` is newer than this server |

`check_app({ path })` reads a directory from disk, so it is offered only by the
stdio bin, which runs on your machine as you. A hosted HTTP server offers
`files` alone.

## Resources and prompts

Every doc is a resource at `dobbykit://docs/<name>`: `signet` (the root README),
`api`, `conventions`, `migration`, `changelog`, `contributing`, `publishing`,
`repo-guide`, `contract`, `analytics`, and one per package README (`tokens`,
`ui`, `lib`, `server`, `ai`, `config`, `create-dobby-kit`, `mcp`, ...).

Prompts: `build-dobbykit-app` (idea, template), `review-against-signet`
(target), `add-dobbykit-feature` (feature, app).

## Host it over HTTP

On any fetch host (Workers, Bun, Deno):

```ts
import { dobbyKitMcpFetch } from "@dobbykit/mcp"

export default { fetch: dobbyKitMcpFetch() }
```

Or as a route on a Hono app, with Dobby Kit's own MCP kit:

```ts
import { dobbyKitMcpOptions } from "@dobbykit/mcp"
import { mountMcp } from "@dobbykit/server/mcp/hono"

mountMcp(app, "/mcp", dobbyKitMcpOptions())
```

Both serve 2026-07-28 and 2025-era clients. `dobbyKitMcpOptions({ tools,
resources, prompts })` adds your own beside Dobby Kit's.

### Your database, as tools

Pass a kit-db instance and the tables an agent may reach (each needs a
`userId` column) and the server adds `<table>_list`, `<table>_get` and
`<table>_search` after Dobby Kit's own tools:

```ts
import { agentTools } from "@dobbykit/db/agent"

mountMcp(app, "/mcp", {
  ...dobbyKitMcpOptions({ db: { db, agentTools, tables: [orders, notes] } }),
  middleware: [requireToken({ verifier, resourceMetadataUrl })],
})
```

The tools are built per request for the caller, so each user sees only their
own rows. The user is the verified token's `sub` (`userId: (caller) => …` picks
another); with no identity there are no db tools at all. Writes are off:
`allowWrites: true` adds `<table>_insert` and `<table>_update`, which take
`dryRun: true`. `maxRows` caps rows per call (default 100). Scopes are not
checked unless you set `scopes: { read: ["db:read"], write: ["db:write"] }`:
`read` gates the read-only tools, `write` the insert and update tools, so
without it any caller with a verified `sub` can run every db tool. Once you set
`scopes`, name each group explicitly: `read` always, and `write` when
`allowWrites` is true. `dobbyKitMcpOptions` throws if one is missing or empty,
so a half-configured gate cannot leave the writes open. A table without a
`userId` column throws when `dobbyKitMcpOptions` is called. `agentTools` is
passed in because kit-db is not a dependency of this package. Because the
list depends on the caller, use `mountMcp` or `resolveMcpServer`, not
`dobbyKitMcpFetch`.

## How it is built

The server is built with Dobby Kit's own toolkit (`defineTool`,
`defineResource`, `definePrompt`, `createMcpServer` from
`@dobbykit/server/mcp`), served over stdio by the SDK's
`serveStdio`.

`bun run gen` runs `scripts/build-index.ts`, which writes `src/generated/`:

- `index.ts`: the docs, every export path with symbol signatures and JSDoc
  (read from source, following barrels), components with their cva variants
  and the contract variables they use, themes, contract tokens, recipes cut from
  doc sections, and `create-dobby-kit`'s templates and package.json.
- `skills.ts` and `skill-*.ts` hold the native SDK manifests and one lazy
  module per workflow. To add one, put a `SKILL.md` with matching `name`
  and a `description` under `skills/<name>/` and add the directory name to
  `skillNames` in the generator. The SDK's `skillEntry` validates and hashes
  the file at build time. The server uses `SkillsExtension` from
  `@modelcontextprotocol/server/ext/skills` through the kit-server `skills` option.
- `doctor-check.ts`, `contrast.ts`, `theme.ts`: copies of
  `packages/server/src/doctor/check.ts`, `packages/tokens/test/contrast.ts` and
  `packages/tokens/src/theme.ts`, verbatim but for `contrast.ts`'s import path,
  so `check_app` and `check_theme` run the repo's own logic.

`src/generated/` is gitignored. `build`, `test` and `typecheck` regenerate it
first, so it always matches the repo and never shows up in a diff; the
published tarball carries it compiled into `dist/`. A recipe whose doc heading
was renamed fails the generator.

## Test

```bash
bun run build && bun run test
```

The end-to-end test spawns the built bin under Node and talks to it over stdio
with kit-server's MCP client (every tool, resources, prompts and skills), calls the
HTTP handler, then serves kit-db's agent tools for two users and checks
neither sees the other's rows and that writes stay off by default. The unit tests check `check_theme` and `check_app` against the
shipped themes and the scaffolder's own output, mutated to break each rule,
and check that `scaffold_files` matches running `create-dobby-kit` byte for
byte. Skill tests check lazy loading, manifest integrity, rejection of unknown
and unsafe URIs and an unchanged project and home directory.

## License

MIT
