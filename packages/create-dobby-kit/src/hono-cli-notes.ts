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
