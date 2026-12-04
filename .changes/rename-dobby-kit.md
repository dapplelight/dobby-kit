### kit-tokens, kit-ui, kit-lib, kit-server, kit-ai, kit-db, kit-payments, kit-spec, kit-config, kit-mcp, kit-cli, kit-test and create-dobby-kit: Signet is renamed to Dobby Kit

- **Breaking:** every package has a new name. `@dapplelight/signet-*` is now
  `@dobby-ai/kit-*` and `create-signet-app` is now `create-dobby-kit`. The
  `signet` command is now `dobby-kit`, and the repository is
  `dapplelight/dobby-kit`.
- Migration: replace `@dapplelight/signet-` with `@dobby-ai/kit-` in your app, set
  each of those ranges to the first version published under the new name, and
  reinstall. See "Signet is now Dobby Kit" in MIGRATION.md.
- Nothing an app has stored or calls changed: storage keys, cookies, headers,
  tables, exported identifiers and the existing bins keep their names.
