### ai: a cached answer must still fit the current schema

- `extract` checks every cached answer, and every answer shared between
  overlapping calls, against the caller's schema. One that no longer passes (a
  changed field inside a list, a tighter number limit) is treated as not cached
  and the model is asked again.
- `CacheEntry` has a new optional `raw`: the answer as the provider returned it,
  so schemas with transforms are still served from cache. Entries written
  earlier are checked by their `value`; with a transforming schema they are
  asked again once.
