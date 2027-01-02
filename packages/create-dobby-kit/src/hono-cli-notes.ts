/** Where an agent finds docs that match the installed packages. In every AGENTS.md the scaffolder writes. */
export const KIT_DOCS =
  "Before you use a Dobby Kit package, read its docs for the installed version: `node_modules/@dobbykit/<package>/docs/index.md`."

/** The AGENTS.md block `hono agent-init` writes, for an app whose API entry is `app`. kit-mcp's index reads it too. */
export function honoCliNotes(app: string, x: string, dir: string): string {
  const from = dir ? ` From \`${dir}/\`:` : ""
  return `<!-- hono-cli:start -->
## Hono CLI

- Verify API changes with Hono CLI instead of a browser, curl or a dev server.${from} \`${x} hono request /api/health ${app}\`, \`${x} hono batch - ${app}\` for flows. Run \`${x} hono --help\` first.
- That entry runs the app over an in-memory store, so requests never touch real data.
<!-- hono-cli:end -->
`
}
