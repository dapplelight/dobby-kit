### create-signet-app and signet-db: CI fails when a migration is missing

- A signet-db update can add a column, such as `experiment` on `placements`.
  An app without the migration could pass its tests and still read that column
  wrong, or fail on the next write. The CI of a new app with a database now
  fails until the migration is committed.
- Already have an app? Add this step to its CI, using your package manager, then
  run `db:generate` and commit `drizzle/` whenever it fails:
  `bun run db:generate 2>&1 | tee db-generate.log && grep "No schema changes" db-generate.log`
