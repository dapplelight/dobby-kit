### payments: a replayed or retried event no longer undoes a later one with the same timestamp

- When a payment's "failed" and "authorized" events carry the same time,
  applying the earlier one again (`payments.replay`, or `processInbox` retrying
  an `onEvent` that threw) flipped the status back. The event that arrived
  later now keeps the status. Ledger entries were never affected.
- No schema change. Payments that already have the wrong status are not
  corrected; replay the later event to fix one.
