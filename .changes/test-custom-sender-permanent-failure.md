### test: preserve permanent failures from custom notification senders

- With `@dobbykit/server` installed, a permanent failure queued on the outbox ends delivery on the first attempt, even when a custom sender records the message directly.
