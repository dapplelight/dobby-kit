### signet-ai: identical overlapping extract() calls share one provider call

- `createExtractor().extract()` now runs one call per cache key at a time. Identical calls that overlap (same schema, instructions, input and provider chain, with a cache set) wait for the first and return its result as a cache hit instead of each paying for the model. `cache: false` calls are never shared, and each caller applies its own `fallback`.
