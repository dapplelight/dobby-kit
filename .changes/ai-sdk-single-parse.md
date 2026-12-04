### signet-ai: schema transforms run once with `aiSdkProvider`

- `aiSdkProvider` (and `workersAiProvider`) now returns the model's JSON as
  written, and `extract` does the only Zod parse. Before, a schema such as
  `z.number().transform((n) => n * 100)` was applied twice, fresh and from cache.
- If you call `provider.generate` yourself, `value` is now unvalidated: parse it
  with your schema.
- An answer that does not fit the schema now fails with `AI_SCHEMA_INVALID`
  instead of the AI SDK's `NoObjectGeneratedError`, and its cost is counted by
  `onUsage` and the budget ledger.
- Answers cached by the previous version keep the doubled value until they expire.
