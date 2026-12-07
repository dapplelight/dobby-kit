### payments, ai, server: oracle-discovered bug fixes

- `@dobbykit/payments`: reject digitless strings (`""`, `"."`, `"-"`, `"-."`) with `PaymentsError("BAD_INPUT")` in `toMinor()` and normalize `-0` to `0`.
- `@dobbykit/ai`: walk Zod 4 `element`, `options`, `items`, and `keyType`/`valueType` in `fingerprintSchema()` to prevent cache-key collisions, and catch synchronous throws in `analyticsUsage()` and `spendUsage()`.
- `@dobbykit/server`: preserve explicit `200` responses in `openApiSpec()` and guard `isGone()` against nullish/non-object errors so `createPusher.sendTo()` never throws.
