### server: recognize HEIC, HEIF and AVIF and strip metadata on direct upload confirmation

- `@dobbykit/server/storage`: `sniffType` and `assertContentMatches` now recognize `image/heic`, `image/heif` and `image/avif` from valid ISO BMFF `ftyp` headers (detection only; `allowedTypes` still controls acceptance).
- `@dobbykit/server/storage`: `confirmUpload` (including `completeMultipart`) now strips EXIF/XMP/IPTC/text metadata from JPEG, PNG and WebP by default (`stripMetadata: false` to keep original bytes), preserving orientation and colour profiles, persisting cleaned bytes before quota/dedupe bookkeeping and `afterUpload`, and preserving pending state on a failed rewrite so retries succeed without double-counting.
