### lib: abort stops a retrying request

- `createRpcClient` with `retries`: aborting the caller's signal while a retry waits now rejects at once with the abort reason, instead of after the delay.
