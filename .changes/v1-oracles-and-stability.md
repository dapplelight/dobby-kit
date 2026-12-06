### server, lib, ai, db, create-dobby-kit: TanStack Oracles suite and v1 stability fixes

- Added `@tanstack/oracles` + `fast-check` + `vitest` (`bun run test:oracles`) and CI job with 11 oracle suites (289 tests).
- `server`: rolled back `kvNotifyStore.createDelivery` claim and record on KV write failures (#3015); marked deliveries `failed` (`PAYLOAD_STORE_FAILED`) when `putPayload` fails (#3011).
- `lib`: added leak-free `AbortSignal` fallback when `AbortSignal.any` is absent (#3124); added `NetworkError` (`NETWORK_ERROR`) and offline `errorCopy` so offline failures do not blame the server (#3123).
- `ai`: fixed IEEE-754 float drift in `memoryBudgetStore.reserve` / `canSpend` at exact spend caps; handled legacy boolean `canSpend` ledgers in `createExtractor` (#3068).
- `db` & `create-dobby-kit`: updated scaffolded `@dobbykit/*` dependency ranges to current workspace versions (#3125), added `dobby-kit-db-check` bin, and switched scaffold `db:check` to `dobby-kit-db-check`.
