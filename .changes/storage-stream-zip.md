### server: stream stored files as a ZIP download

- `@dobbykit/server/adapters`: added optional `BlobStore.getStream` (and `StreamingBlobStore`) implemented over native streams in `fsBlobStore`, `r2BlobStore`, `s3BlobStore` and `supabaseBlobStore`.
- `@dobbykit/server/storage`: exported `streamZip(store, entries, opts?)`, `ZipError`, `ZipEntry`, `StreamZipOptions`, and classic ZIP limit constants to stream multiple stored objects as an uncompressed (STORE) UTF-8 ZIP archive with incremental CRC-32 and bounded working memory.
