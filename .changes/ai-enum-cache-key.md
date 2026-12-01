### signet-ai: cache key follows enum values

- `fingerprintSchema` now includes a Zod enum's allowed values, so changing `["a","b"]` to `["a","c"]` is a cache miss instead of serving an old `"b"`. Existing cached entries for schemas with enums are keyed differently and will be re-fetched once. Min/max limits are still not part of the key.
