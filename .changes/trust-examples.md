### signet-server, signet-lib, signet-mcp and create-signet-app: examples no longer hardcode the client IP trust setting

- The docs, READMEs, doc comments and the MCP rate-limit fix now pass one named `TRUST` value instead of `"cloudflare"`, with a comment on when to pick each option. It starts at `"none"`, which believes no header, so set it for your host. No code behaviour changes.
