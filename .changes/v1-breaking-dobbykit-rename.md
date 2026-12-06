### db (major): BREAKING — rename SignetDb and signet_* tables/prefixes to DobbyKit

- Renamed `SignetDb`, `SignetDbError`, `SignetDbErrorCode`, and `isSignetDbError` to `DobbyKitDb`, `DobbyKitDbError`, `DobbyKitDbErrorCode`, and `isDobbyKitDbError`.
- Renamed internal SQL tables and actor/key prefixes from `signet_*` / `signet-*` to `dobbykit_*` / `dobbykit-*`, and dropped the legacy `signet-db-check` bin alias (use `dobby-kit-db-check`).

### server (major): BREAKING — rename Signet headers, prefixes, MCP helpers, and drop signet-doctor alias

- Renamed `x-signet-*` / `X-Signet-*` headers, `Signet-Webhooks` user agent, `signet-*` KV/job/session/upload prefixes, `SignetMcpOptions`/`createSignetMcpServer`/`signetMcpFetch`/`signetTools`/`signetResources`/`signetPrompts`, and `signetTrace` to `dobbykit` / `DobbyKit` equivalents.
- Dropped the legacy `signet-doctor` bin alias (use `dobby-kit-doctor`).

### ai (major): BREAKING — rename useSignetChat and signet.* telemetry attributes to DobbyKit

- Renamed `useSignetChat` / `UseSignetChatOptions` to `useDobbyKitChat` / `UseDobbyKitChatOptions`, `signet-ai-*` store prefixes to `dobbykit-ai-*`, and `signet.*` OpenTelemetry attributes to `dobbykit.*`.
- Fixed a race condition in `packages/ai/test/extract.ts` where concurrent `cacheKey` hashing could invert leader/follower order.

### cli (major): BREAKING — rename signet.json, .signet/, and SignetCliError to DobbyKit

- Renamed `signet.json` to `dobbykit.json`, `.signet/` to `.dobbykit/`, default component directory `src/components/signet` to `src/components/dobbykit`, and `SignetCliError` to `DobbyKitCliError`.

### mcp (major): BREAKING — rename signet:// URIs, SignetIndex, and drop signet-mcp alias

- Renamed `signet://` resource URIs to `dobbykit://`, `SignetIndex` to `DobbyKitIndex`, and dropped the legacy `signet-mcp` bin alias (use `dobby-kit-mcp` or `kit-mcp`).

### lib (major): BREAKING — rename signet-* storage/session/analytics keys to dobbykit-*

- Renamed default storage/cookie/session/analytics/offline keys from `signet-*` / `signet:*` to `dobbykit-*` / `dobbykit:*`.

### ui (major): BREAKING — rename SignetMention and signet-* storage keys to DobbyKit

- Renamed `SignetMention` to `DobbyKitMention` and default localStorage keys (`signet-theme`, `signet-privacy-mask`, `signet:local-storage`) to `dobbykit-*` / `dobbykit:*`.

### test (major): BREAKING — rename /__signet/ dev routes, SIGNET_DEMO, and overlay markers to DobbyKit

- Renamed `/__signet/*` dev routes to `/__dobbykit/*`, `SIGNET_DEMO` to `DOBBYKIT_DEMO`, and `data-signet-dev-overlay` to `data-dobbykit-dev-overlay`.
