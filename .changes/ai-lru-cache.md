### ai: memoryCache evicts the least recently used entry

- `memoryCache` now moves an entry to the back on every hit, so a full cache drops the entry read least recently, not the one inserted first. Overwriting an existing key no longer evicts another entry.
