### cli, create-dobby-kit, ui: deep TanStack Oracles and setup bug fixes

- **@dobbykit/cli**: replaced `Bun.which`/`Bun.spawnSync` in `merge3`/`upgrade` with `node:child_process` `spawnSync` so `npx dobby-kit upgrade` works under Node.js; added `yarn.lock` detection in `packageManager()`; added dependency-cycle detection in `resolve()`; cleared `res.refused` when `add(..., { force: true })` overwrites files; wrapped malformed `dobbykit.json` parse errors in `DobbyKitCliError`; ignored `undefined` keys in `add(..., { config })`.
- **create-dobby-kit**: enforced matching begin/end marker names in `applyBlocks()` and sanitized generated `package.json` `name` to a valid lowercase npm slug.
- **@dobbykit/ui**: guarded `clampZoom`, `clampSplit`, and `clampUnit` against `NaN` inputs.
- Added 7 deep TanStack Oracle suites (`setup-compose`, `setup-scaffolder-cli`, `setup-cli-registry`, `setup-cli-modules`, `server-session`, `ui-behaviors`, `tokens-theme`) bringing total coverage to 18 oracle suites (631 tests).
