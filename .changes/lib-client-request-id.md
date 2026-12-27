### lib: plain API client sets x-request-id

- `request()` and `send()` now send an `x-request-id` when the caller did not, and a thrown `ApiError` carries it as `requestId` when the response has none.
