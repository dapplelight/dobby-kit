### db: harden webhook SSRF host/IPv6 checks and add Wave 2 TanStack Oracles

- **@dobbykit/db**: stripped trailing dots from `u.hostname` in `assertWebhookUrl()` so trailing-dot FQDNs like `https://localhost./hook` and `https://service.internal./hook` cannot bypass SSRF protection; rejected malformed IPv6 addresses containing multiple `::` compressions in `isPrivateAddress()`.
- Added 6 new TanStack Oracle suites (`db-webhooks-ssrf`, `db-migrations`, `mcp-migrations`, `server-doctor`, `native-toast`, `ai-extract-failover`), bringing total local coverage to 24 oracle suites (760 tests).
