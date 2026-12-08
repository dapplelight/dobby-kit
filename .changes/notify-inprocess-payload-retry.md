### server: retrying a notification recovers a failed payload write without a queue

On a notifier with no external queue, calling `notify` again with the same
idempotency key now delivers a notification whose payload could not be saved
the first time. Before, the retry was reported as `DUPLICATE` and nothing was
sent. Only that failure is recovered, and only when no send was attempted.
