### db: a billing event cannot step back from a newer one at the same time

- Two events with the same time (Stripe counts whole seconds) applied in
  whatever order they arrived, so a retried `incomplete` could replace
  `active` and drop a paying customer to the default plan. At an equal time,
  `pending` no longer replaces any other status, and a live status no longer
  replaces `cancelled` or `expired`. Such an event returns `reason: "stale"`.
