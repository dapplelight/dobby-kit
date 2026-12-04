### ai: a cached answer must still fit the current schema

- `extract` checks every cached answer, and every answer shared between
  overlapping calls, against the caller's schema. One that no longer passes (a
  changed field inside a list, a tighter number limit) is treated as not cached
  and the model is asked again.
- `CacheEntry` has a new optional `raw`: the answer as the provider returned it,
  so schemas with transforms are still served from cache. An entry without it
  (written earlier, or by a custom cache that drops the field) is served only
  when the schema accepts its `value` and leaves it unchanged, so a value is
  never transformed twice. Otherwise the model is asked again: once for an
  earlier entry, every time for a cache that drops `raw`.
