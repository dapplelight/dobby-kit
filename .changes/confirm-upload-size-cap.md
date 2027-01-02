### server: confirmUpload no longer loads a huge file into memory

- `confirmUpload` (and `completeMultipart`) now read the stored file through `getStream` when the store has one and stop once it passes `maxBytes`, then delete it and answer `TOO_LARGE`. Stores without `getStream` still read the whole body.
