### lib: a synced row takes a fifth of the space

- `./devices`: `createReplica` writes each time in a stored row once and leaves empty fields out. A row with 24 fields goes from about 2 KB to about 400 bytes. Rows stored by earlier versions are still read, and are rewritten when they next change. Messages and backups are unchanged. **An app that has run this version cannot go back to an earlier one with the same database.**
