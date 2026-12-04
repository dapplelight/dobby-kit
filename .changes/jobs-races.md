### signet-server: jobs no longer lose waits or approvals under load

- Runs that started waiting on the same event, or asked for approval, at the
  same moment could overwrite each other: only one was woken or listed. Those
  lists are now locked: across processes with a store that has `incr`, within
  one store object without it.
- A `concurrency` limit on a store without `incr` now holds among runs sharing
  one store object. Across processes it is still approximate (see the warning
  in the Jobs guide).
