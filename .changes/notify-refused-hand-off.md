### signet-server: a refused hand-off no longer leaves a notification stuck

- `jobs.enqueue(input, { key })` frees the key when `queue.send` throws, so the
  same key can be enqueued again instead of answering `enqueued: false`.
- With a job queue, a repeated `notify` with the same `idempotencyKey` hands over
  again a delivery that is still `queued` and was never attempted, and reports it
  `queued` instead of `DUPLICATE`. `notifyJob` keys the job on the delivery id, so
  one already waiting is not queued twice. A custom `enqueue` should dedupe on
  the id.
