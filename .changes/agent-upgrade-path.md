### mcp, cli, tokens: agents get the right upgrade notes and a current copy

- `migration` finds entries again. Since the rename it matched only old package names, so `ui` 1.0.0 to 1.1.2 came back empty. Each CHANGELOG entry now records the versions it shipped in, and past entries were filled in from the release history.
- `migration` returns a `warning` when the target is newer than the server or the package is unknown, instead of an empty list. Without `package`, an entry's `version` names every package it shipped in, e.g. `ui 1.3.0, lib 1.1.0`.
- `@dobbykit/mcp` and `@dobbykit/cli` are released with every release. Both are built from the other packages, so npm had served an index and component source from `ui` 1.1.2.
- The docs, recipes and generated theme files say `bunx @dobbykit/cli` instead of running the CLI from a clone, and links to the old docs domain are fixed.
