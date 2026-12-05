### payments: processInbox retries failed webhook events

- A webhook whose apply failed (an `onEvent` that threw once, say) stayed
  `failed` for good: the gateway had its 200, a redelivery counted as a
  duplicate, and `processInbox` only read pending events. `processInbox` now
  retries failed events too, after the ones tried fewer times.
- Schedule `processInbox` even with `inline` on, and keep `onEvent` safe to
  repeat. The first run after upgrading also retries events that failed
  earlier.
- A custom `PaymentsStore` should return `failed` events from `pendingEvents`,
  fewest attempts first, to get the same retries.
