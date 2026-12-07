/**
 * Stream several stored files as a single uncompressed (STORE) classic ZIP
 * archive over Web Streams, using bounded working memory.
 *
 * Authorization stays with the caller: verify that the requester may read each
 * storage key before passing entries to `streamZip`.
 */

import { assertBlobKey, type BlobStore } from "../adapters/index.js"
import { CRC32_INIT, crc32Finish, crc32Update } from "./crc32.js"

/** Classic (non-ZIP64) maximum number of entries in an archive (16-bit). */
export const ZIP_MAX_ENTRIES = 0xffff
/** Classic ZIP maximum UTF-8 encoded filename length in bytes (16-bit). */
export const ZIP_MAX_NAME_BYTES = 0xffff
/** Classic ZIP maximum uncompressed file size in bytes (32-bit). */
export const ZIP_MAX_FILE_BYTES = 0xffffffff
/** Classic ZIP maximum archive size / central directory offset in bytes (32-bit). */
export const ZIP_MAX_ARCHIVE_BYTES = 0xffffffff

const LOCAL_HEADER_SIG = 0x04034b50
const DATA_DESCRIPTOR_SIG = 0x08074b50
const CENTRAL_HEADER_SIG = 0x02014b50
const EOCD_SIG = 0x06054b50

const VERSION_20 = 20
/** Bit 3 (data descriptor) | Bit 11 (UTF-8 filename). */
const FLAGS_DESCRIPTOR_UTF8 = 0x0808
const METHOD_STORE = 0

const DEFAULT_DOS_TIME = 0x0000
const DEFAULT_DOS_DATE = 0x0021 // 1980-01-01

const LOCAL_HEADER_SIZE = 30
const DATA_DESCRIPTOR_SIZE = 16
const CENTRAL_HEADER_SIZE = 46
const EOCD_SIZE = 22

const te = new TextEncoder()

export type ZipEntry = {
  /** Storage key in `BlobStore`. Caller must authorize access before calling `streamZip`. */
  key: string
  /** Relative filename or path inside the ZIP archive (UTF-8, forward slashes). */
  name: string
  /** Optional modification time written to the ZIP header (defaults to 1980-01-01 00:00:00 UTC). */
  lastModified?: Date
}

export type StreamZipOptions = {
  /** Max bytes per file. Defaults to `ZIP_MAX_FILE_BYTES` (4,294,967,295). */
  maxFileBytes?: number
  /** Max total archive bytes. Defaults to `ZIP_MAX_ARCHIVE_BYTES` (4,294,967,295). */
  maxArchiveBytes?: number
  /** Max entries in the archive. Defaults to `ZIP_MAX_ENTRIES` (65,535). */
  maxEntries?: number
}

export class ZipError extends Error {
  constructor(
    readonly code:
      | "STREAM_UNSUPPORTED"
      | "BAD_KEY"
      | "INVALID_NAME"
      | "DUPLICATE_NAME"
      | "INVALID_LIMIT"
      | "TOO_MANY_ENTRIES"
      | "FILE_TOO_LARGE"
      | "ARCHIVE_TOO_LARGE"
      | "NOT_FOUND",
    message: string,
    /** Suggested HTTP status when the failure happens before streaming starts. */
    readonly status: 400 | 404 | 413 | 501,
  ) {
    super(message)
    this.name = "ZipError"
  }
}

type ValidatedEntry = {
  key: string
  name: string
  nameBytes: Uint8Array
  dosTime: number
  dosDate: number
}

type CentralRecord = {
  nameBytes: Uint8Array
  crc: number
  size: number
  offset: number
  dosTime: number
  dosDate: number
}

function toDosDateTime(date?: Date): { dosTime: number; dosDate: number } {
  if (!date || Number.isNaN(date.getTime())) {
    return { dosTime: DEFAULT_DOS_TIME, dosDate: DEFAULT_DOS_DATE }
  }
  const year = Math.min(2107, Math.max(1980, date.getUTCFullYear()))
  const month = date.getUTCMonth() + 1
  const day = date.getUTCDate()
  const hours = date.getUTCHours()
  const minutes = date.getUTCMinutes()
  const seconds = date.getUTCSeconds()
  return {
    dosTime: (hours << 11) | (minutes << 5) | (seconds >> 1),
    dosDate: ((year - 1980) << 9) | (month << 5) | day,
  }
}

function checkLimit(name: string, value: number | undefined, max: number): number {
  if (value === undefined) return max
  if (!Number.isInteger(value) || value < 0 || value > max) {
    throw new ZipError("INVALID_LIMIT", `${name} must be an integer between 0 and ${max}.`, 400)
  }
  return value
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: rejecting ASCII control characters in ZIP filenames is intentional
const CONTROL_CHARS = /[\x00-\x1f\x7f]/

function validateArchiveName(name: string): Uint8Array {
  if (
    typeof name !== "string" ||
    !name ||
    name.startsWith("/") ||
    name.endsWith("/") ||
    name.includes("\\") ||
    CONTROL_CHARS.test(name) ||
    /^[A-Za-z]:/.test(name)
  ) {
    throw new ZipError("INVALID_NAME", `Invalid archive filename: ${JSON.stringify(name)}.`, 400)
  }
  const segments = name.split("/")
  if (segments.some((s) => s === "" || s === "." || s === "..")) {
    throw new ZipError("INVALID_NAME", `Invalid archive filename: ${JSON.stringify(name)}.`, 400)
  }
  const encoded = te.encode(name)
  if (encoded.byteLength > ZIP_MAX_NAME_BYTES) {
    throw new ZipError(
      "INVALID_NAME",
      `Archive filename exceeds ${ZIP_MAX_NAME_BYTES} UTF-8 bytes: ${JSON.stringify(name.slice(0, 80))}.`,
      400,
    )
  }
  return encoded
}

function localHeader(entry: ValidatedEntry): Uint8Array {
  const buf = new Uint8Array(LOCAL_HEADER_SIZE + entry.nameBytes.byteLength)
  const v = new DataView(buf.buffer)
  v.setUint32(0, LOCAL_HEADER_SIG, true)
  v.setUint16(4, VERSION_20, true)
  v.setUint16(6, FLAGS_DESCRIPTOR_UTF8, true)
  v.setUint16(8, METHOD_STORE, true)
  v.setUint16(10, entry.dosTime, true)
  v.setUint16(12, entry.dosDate, true)
  v.setUint32(14, 0, true) // crc32 in data descriptor
  v.setUint32(18, 0, true) // compressed size in data descriptor
  v.setUint32(22, 0, true) // uncompressed size in data descriptor
  v.setUint16(26, entry.nameBytes.byteLength, true)
  v.setUint16(28, 0, true) // extra field length
  buf.set(entry.nameBytes, LOCAL_HEADER_SIZE)
  return buf
}

function dataDescriptor(crc: number, size: number): Uint8Array {
  const buf = new Uint8Array(DATA_DESCRIPTOR_SIZE)
  const v = new DataView(buf.buffer)
  v.setUint32(0, DATA_DESCRIPTOR_SIG, true)
  v.setUint32(4, crc >>> 0, true)
  v.setUint32(8, size >>> 0, true)
  v.setUint32(12, size >>> 0, true)
  return buf
}

function centralHeader(rec: CentralRecord): Uint8Array {
  const buf = new Uint8Array(CENTRAL_HEADER_SIZE + rec.nameBytes.byteLength)
  const v = new DataView(buf.buffer)
  v.setUint32(0, CENTRAL_HEADER_SIG, true)
  v.setUint16(4, VERSION_20, true) // version made by
  v.setUint16(6, VERSION_20, true) // version needed
  v.setUint16(8, FLAGS_DESCRIPTOR_UTF8, true)
  v.setUint16(10, METHOD_STORE, true)
  v.setUint16(12, rec.dosTime, true)
  v.setUint16(14, rec.dosDate, true)
  v.setUint32(16, rec.crc >>> 0, true)
  v.setUint32(20, rec.size >>> 0, true)
  v.setUint32(24, rec.size >>> 0, true)
  v.setUint16(28, rec.nameBytes.byteLength, true)
  v.setUint16(30, 0, true) // extra length
  v.setUint16(32, 0, true) // comment length
  v.setUint16(34, 0, true) // disk number start
  v.setUint16(36, 0, true) // internal attributes
  v.setUint32(38, 0, true) // external attributes
  v.setUint32(42, rec.offset >>> 0, true)
  buf.set(rec.nameBytes, CENTRAL_HEADER_SIZE)
  return buf
}

function endOfCentralDirectory(count: number, cdSize: number, cdOffset: number): Uint8Array {
  const buf = new Uint8Array(EOCD_SIZE)
  const v = new DataView(buf.buffer)
  v.setUint32(0, EOCD_SIG, true)
  v.setUint16(4, 0, true) // disk number
  v.setUint16(6, 0, true) // start disk
  v.setUint16(8, count, true)
  v.setUint16(10, count, true)
  v.setUint32(12, cdSize >>> 0, true)
  v.setUint32(16, cdOffset >>> 0, true)
  v.setUint16(20, 0, true) // comment length
  return buf
}

/**
 * Stream several objects from `store` as a single uncompressed (STORE) ZIP
 * archive. Requires `store.getStream` (bundled in `fsBlobStore`, `r2BlobStore`,
 * `s3BlobStore` and `supabaseBlobStore`).
 *
 * Validation of adapter support, keys, filenames, duplicates and upfront limits
 * throws synchronously before the stream is returned. Missing objects, read
 * failures and per-file or archive size limits encountered after streaming
 * begins error the returned `ReadableStream`.
 */
export function streamZip(
  store: BlobStore,
  entries: readonly ZipEntry[],
  opts: StreamZipOptions = {},
): ReadableStream<Uint8Array> {
  if (typeof store.getStream !== "function") {
    throw new ZipError(
      "STREAM_UNSUPPORTED",
      "This BlobStore does not support streaming reads (getStream). Use fsBlobStore, r2BlobStore, s3BlobStore, supabaseBlobStore, or implement getStream.",
      501,
    )
  }
  const getStream = store.getStream.bind(store)

  const maxEntries = checkLimit("maxEntries", opts.maxEntries, ZIP_MAX_ENTRIES)
  const maxFileBytes = checkLimit("maxFileBytes", opts.maxFileBytes, ZIP_MAX_FILE_BYTES)
  const maxArchiveBytes = checkLimit("maxArchiveBytes", opts.maxArchiveBytes, ZIP_MAX_ARCHIVE_BYTES)

  if (entries.length > maxEntries) {
    throw new ZipError(
      "TOO_MANY_ENTRIES",
      `Archive has ${entries.length} entries, exceeding the limit of ${maxEntries}.`,
      413,
    )
  }

  const seenFiles = new Set<string>()
  const seenDirs = new Set<string>()
  const validated: ValidatedEntry[] = []
  let totalCdBytes = 0
  let totalFixedLocalBytes = 0

  for (const entry of entries) {
    try {
      assertBlobKey(entry.key)
    } catch {
      throw new ZipError("BAD_KEY", `Invalid storage key: ${JSON.stringify(entry.key)}.`, 400)
    }
    const nameBytes = validateArchiveName(entry.name)
    if (seenFiles.has(entry.name) || seenDirs.has(entry.name)) {
      throw new ZipError(
        "DUPLICATE_NAME",
        `Duplicate or conflicting archive filename: ${JSON.stringify(entry.name)}.`,
        400,
      )
    }
    const parts = entry.name.split("/")
    for (let i = 1; i < parts.length; i++) {
      const dir = parts.slice(0, i).join("/")
      if (seenFiles.has(dir)) {
        throw new ZipError(
          "DUPLICATE_NAME",
          `Archive filename conflicts with directory prefix: ${JSON.stringify(entry.name)}.`,
          400,
        )
      }
      seenDirs.add(dir)
    }
    seenFiles.add(entry.name)

    const { dosTime, dosDate } = toDosDateTime(entry.lastModified)
    validated.push({ key: entry.key, name: entry.name, nameBytes, dosTime, dosDate })
    totalCdBytes += CENTRAL_HEADER_SIZE + nameBytes.byteLength
    totalFixedLocalBytes += LOCAL_HEADER_SIZE + nameBytes.byteLength + DATA_DESCRIPTOR_SIZE
  }

  if (totalCdBytes > ZIP_MAX_ARCHIVE_BYTES) {
    throw new ZipError(
      "ARCHIVE_TOO_LARGE",
      `Central directory size (${totalCdBytes} bytes) exceeds classic ZIP limit.`,
      413,
    )
  }
  if (totalFixedLocalBytes + totalCdBytes + EOCD_SIZE > maxArchiveBytes) {
    throw new ZipError(
      "ARCHIVE_TOO_LARGE",
      `Archive headers alone exceed maxArchiveBytes (${maxArchiveBytes}).`,
      413,
    )
  }

  // Max allowed byte offset at the start of the central directory.
  const maxCdOffset = Math.min(ZIP_MAX_ARCHIVE_BYTES, maxArchiveBytes - totalCdBytes - EOCD_SIZE)

  // Remaining fixed overhead (local headers + data descriptors) for entries after `index`.
  let remainingFutureFixedBytes = totalFixedLocalBytes

  let index = 0
  let phase: "open" | "read" | "central" | "done" = validated.length > 0 ? "open" : "central"
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null
  let activeEntry: ValidatedEntry | null = null
  let entryOffset = 0
  let entrySize = 0
  let entryCrc = CRC32_INIT
  let offset = 0
  let cdIndex = 0
  let cdSize = 0
  let cancelled = false
  const records: CentralRecord[] = []

  const closeReader = async (reason?: unknown) => {
    const r = reader
    reader = null
    if (r) await r.cancel(reason).catch(() => {})
  }

  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        try {
          if (phase === "open") {
            const entry = validated[index] as ValidatedEntry
            const entryFixed = LOCAL_HEADER_SIZE + entry.nameBytes.byteLength + DATA_DESCRIPTOR_SIZE
            remainingFutureFixedBytes -= entryFixed

            const obj = await getStream(entry.key)
            if (cancelled) {
              if (obj) await obj.body.cancel().catch(() => {})
              return
            }
            if (!obj) {
              throw new ZipError("NOT_FOUND", `Stored object not found: ${entry.key}.`, 404)
            }

            const header = localHeader(entry)
            if (
              offset + header.byteLength + DATA_DESCRIPTOR_SIZE + remainingFutureFixedBytes >
              maxCdOffset
            ) {
              await obj.body.cancel().catch(() => {})
              throw new ZipError(
                "ARCHIVE_TOO_LARGE",
                `Archive exceeds maxArchiveBytes (${maxArchiveBytes}).`,
                413,
              )
            }

            activeEntry = entry
            entryOffset = offset
            entrySize = 0
            entryCrc = CRC32_INIT
            reader = obj.body.getReader()
            offset += header.byteLength
            phase = "read"
            controller.enqueue(header)
            return
          }

          if (phase === "read") {
            const active = activeEntry as ValidatedEntry
            const currentReader = reader as ReadableStreamDefaultReader<Uint8Array>
            for (;;) {
              const { done, value } = await currentReader.read()
              if (cancelled) return
              if (done) {
                currentReader.releaseLock()
                reader = null
                const finalCrc = crc32Finish(entryCrc)
                const desc = dataDescriptor(finalCrc, entrySize)
                offset += desc.byteLength
                records.push({
                  nameBytes: active.nameBytes,
                  crc: finalCrc,
                  size: entrySize,
                  offset: entryOffset,
                  dosTime: active.dosTime,
                  dosDate: active.dosDate,
                })
                activeEntry = null
                index++
                phase = index < validated.length ? "open" : "central"
                controller.enqueue(desc)
                return
              }
              const chunk = value instanceof Uint8Array ? value : new Uint8Array(value)
              if (chunk.byteLength === 0) continue

              entrySize += chunk.byteLength
              if (entrySize > maxFileBytes) {
                throw new ZipError(
                  "FILE_TOO_LARGE",
                  `File ${JSON.stringify(active.name)} exceeds maxFileBytes (${maxFileBytes}).`,
                  413,
                )
              }
              if (
                offset + chunk.byteLength + DATA_DESCRIPTOR_SIZE + remainingFutureFixedBytes >
                maxCdOffset
              ) {
                throw new ZipError(
                  "ARCHIVE_TOO_LARGE",
                  `Archive exceeds maxArchiveBytes (${maxArchiveBytes}).`,
                  413,
                )
              }
              entryCrc = crc32Update(entryCrc, chunk)
              offset += chunk.byteLength
              controller.enqueue(chunk)
              return
            }
          }

          if (phase === "central") {
            if (cdIndex < records.length) {
              const header = centralHeader(records[cdIndex++] as CentralRecord)
              cdSize += header.byteLength
              controller.enqueue(header)
              return
            }
            const eocd = endOfCentralDirectory(records.length, cdSize, offset)
            phase = "done"
            controller.enqueue(eocd)
            controller.close()
          }
        } catch (err) {
          phase = "done"
          await closeReader(err)
          throw err
        }
      },
      async cancel(reason) {
        cancelled = true
        phase = "done"
        await closeReader(reason)
      },
    },
    { highWaterMark: 0 },
  )
}
