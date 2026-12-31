### server, lib: default Sentry client name is dobbykit

- `createSentry` now reports `sentry_client=dobbykit/1.0` by default instead of `signet/1.0`. Migration: none needed; set `clientName` to keep the old value.
- `indexedDbStorage` keeps its default database name `"signet"` on purpose, because renaming it would hide data already saved in users' browsers. Set `db` to your app's name in a new app; the storage docs explain how to choose it.
