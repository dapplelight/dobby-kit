### lib: a long Retry-After is not retried early

- A 429 whose `Retry-After` is over 30 seconds is now thrown at once with `ApiError.retryAfter` set, by `queryDefaults` and by `createRpcClient({ retries })`. Before, both waited 30 seconds and hit the server again while it was still refusing. No migration; show the wait from `retryAfter`.
