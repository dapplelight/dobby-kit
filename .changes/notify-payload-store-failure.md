### signet-server: notifications

- `notify()` no longer leaves a delivery stuck as `queued` with no payload when the payload store fails. The delivery is marked `failed` (reason `PAYLOAD_NOT_STORED`) and the error still throws; a repeat with the same `idempotencyKey` now stores the payload and sends, instead of being refused as `DUPLICATE`.
