/**
 * This oracle owns `@dobbykit/server`'s upload security and quota invariants:
 * `assertContentMatches` rejects renamed/spoofed files whose magic bytes contradict their declared
 * MIME type, and `createUploads` enforces size, MIME allowlist, per-user key isolation, and
 * upload/remove quota accounting.
 * Owns: packages/server/src/storage/uploads.ts#assertContentMatches, packages/server/src/storage/uploads.ts#createUploads
 *
 * ```ts
 * assertContentMatches(pngBytes, "image/jpeg") // → throws UploadError("TYPE_MISMATCH")
 * assertContentMatches(htmlBytes, "image/png") // → throws UploadError("TYPE_MISMATCH")
 * await uploads.remove({ userId: "u2" }, u1Key) // → throws UploadError("FORBIDDEN")
 * ```
 *
 * The obvious upload handler trusts the browser's `Content-Type` header and only checks
 * `maxBytes` per file, letting a renamed HTML/script pass as `image/png` or letting a user exceed
 * quota across multiple uploads.
 *
 * Laws. `content type sniffing`: for every pair of (payload kind, declared MIME), `assertContentMatches`
 * accepts only when sniffed magic bytes match the base declared type (or neither is sniffable and
 * declared is not in the sniffable set), and throws `TYPE_MISMATCH` otherwise. `upload access and quota`:
 * across sequences of `acceptUpload` and `remove` for multiple users, zero-byte files throw `EMPTY`,
 * oversized files throw `TOO_LARGE`, cross-user `remove` throws `FORBIDDEN`, and accepted uploads
 * never push a user's live stored bytes over `quota.bytes`.
 *
 * Authority: `packages/server/src/storage/uploads.ts` JSDoc.
 *
 * Limits: exercises `memoryBlobStore()` and `memoryKv()` with synthetic PNG/JPEG/text payloads.
 */

import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { type BlobStore, memoryKv } from "../packages/server/src/adapters/index.ts"

function memBlobStore(): BlobStore {
  const map = new Map<string, { body: Uint8Array; contentType?: string }>()
  return {
    async put(key, body, opts) {
      const bytes = body instanceof Uint8Array ? body : new Uint8Array(body as ArrayBuffer)
      map.set(key, { body: bytes, contentType: opts?.contentType })
    },
    async get(key) {
      const v = map.get(key)
      return v ? { body: v.body, contentType: v.contentType, size: v.body.byteLength } : null
    },
    async head(key) {
      const v = map.get(key)
      return v ? { contentType: v.contentType, size: v.body.byteLength } : null
    },
    async delete(key) {
      map.delete(key)
    },
  }
}

import {
  assertContentMatches,
  createUploads,
  UploadError,
} from "../packages/server/src/storage/uploads.ts"

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1])
const PDF_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34])
const TEXT_BYTES = new TextEncoder().encode("<html><script>alert(1)</script></html>")

const SAMPLES = {
  png: { bytes: PNG_BYTES, actual: "image/png" },
  jpeg: { bytes: JPEG_BYTES, actual: "image/jpeg" },
  pdf: { bytes: PDF_BYTES, actual: "application/pdf" },
  text: { bytes: TEXT_BYTES, actual: null },
} as const

type SampleKind = keyof typeof SAMPLES
const DECLARED = [
  "image/png",
  "image/png; charset=binary",
  "image/jpeg",
  "application/pdf",
  "text/plain",
] as const

type SniffHistory = {
  sample: SampleKind
  declared: (typeof DECLARED)[number]
}

oracleProperty({
  id: "server-storage/content type sniffing",
  owns: ["packages/server/src/storage/uploads.ts#assertContentMatches"],
  law: {
    statement:
      "assertContentMatches accepts when magic bytes match the declared base MIME type (or unsniffable bytes with an unsniffable declared type) and throws UploadError('TYPE_MISMATCH') whenever they disagree.",
    authority: "packages/server/src/storage/uploads.ts#assertContentMatches JSDoc.",
    limits: "Covers PNG, JPEG, PDF, and plain/HTML bytes.",
  },
  histories: {
    arbitrary: fc.record({
      sample: fc.constantFrom("png" as const, "jpeg" as const, "pdf" as const, "text" as const),
      declared: fc.constantFrom(...DECLARED),
    }),
    states: ["match", "mismatch"],
    measured: [],
    runs: 100,
    fixedSeeds: [20261206],
    constructed: [
      {
        name: "png as png",
        enters: ["match"],
        build: (): SniffHistory => ({ sample: "png", declared: "image/png" }),
      },
      {
        name: "png with params",
        enters: ["match"],
        build: (): SniffHistory => ({ sample: "png", declared: "image/png; charset=binary" }),
      },
      {
        name: "html disguised as png",
        enters: ["mismatch"],
        build: (): SniffHistory => ({ sample: "text", declared: "image/png" }),
      },
      {
        name: "png disguised as text",
        enters: ["mismatch"],
        build: (): SniffHistory => ({ sample: "png", declared: "text/plain" }),
      },
      {
        name: "jpeg disguised as pdf",
        enters: ["mismatch"],
        build: (): SniffHistory => ({ sample: "jpeg", declared: "application/pdf" }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h): "OK" | "TYPE_MISMATCH" => {
    const base = (h.declared.split(";")[0] ?? "").trim().toLowerCase()
    const actual = SAMPLES[h.sample].actual
    if (actual !== null) return actual === base ? "OK" : "TYPE_MISMATCH"
    const sniffable = new Set([
      "image/png",
      "image/jpeg",
      "image/gif",
      "image/webp",
      "application/pdf",
    ])
    return sniffable.has(base) ? "TYPE_MISMATCH" : "OK"
  },
  reached: (h) => {
    const base = (h.declared.split(";")[0] ?? "").trim().toLowerCase()
    const actual = SAMPLES[h.sample].actual
    const ok = actual !== null ? actual === base : base === "text/plain"
    return [ok ? "match" : "mismatch"]
  },
  driver: (h, observe) => {
    try {
      assertContentMatches(SAMPLES[h.sample].bytes, h.declared)
      observe("sniff", "OK")
    } catch (err) {
      observe("sniff", err instanceof UploadError ? err.code : String(err))
    }
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "sniff")?.value
    if (actual !== expected) {
      return violation(
        "sniff",
        `got ${String(actual)}, expected ${expected}`,
        "content type sniffing",
        {
          actual,
          expected,
        },
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "allows HTML disguised as PNG",
      law: "content type sniffing",
      history: { constructed: "html disguised as png" },
      corrupt: (t) => t.map((o) => (o.checkpoint === "sniff" ? { ...o, value: "OK" } : o)),
    },
  ],
})

// ---- law 2: per-user access and quota accounting ----------------------------------------------------

type UploadStep =
  | { op: "upload"; userId: "u1" | "u2"; size: number }
  | { op: "remove-own"; userId: "u1" | "u2" }
  | { op: "remove-other"; actor: "u1" | "u2" }

type QuotaHistory = {
  maxBytes: number
  quotaBytes: number
  steps: UploadStep[]
}

oracleProperty({
  id: "server-storage/upload access and quota",
  owns: ["packages/server/src/storage/uploads.ts#createUploads"],
  law: {
    statement:
      "createUploads rejects empty (EMPTY) and oversized (TOO_LARGE) uploads, rejects cross-user deletes (FORBIDDEN), never lets a user exceed quota.bytes, and releases quota when a user removes their own upload.",
    authority: "packages/server/src/storage/uploads.ts#createUploads JSDoc.",
    limits: "Uses text/plain payloads over memoryBlobStore + memoryKv with stripMetadata: false.",
  },
  histories: {
    arbitrary: fc.record({
      maxBytes: fc.integer({ min: 10, max: 40 }),
      quotaBytes: fc.integer({ min: 20, max: 80 }),
      steps: fc.array(
        fc.oneof<UploadStep>(
          fc.record({
            op: fc.constant("upload" as const),
            userId: fc.constantFrom("u1" as const, "u2" as const),
            size: fc.constantFrom(0, 10, 25, 50),
          }),
          fc.record({
            op: fc.constant("remove-own" as const),
            userId: fc.constantFrom("u1" as const, "u2" as const),
          }),
          fc.record({
            op: fc.constant("remove-other" as const),
            actor: fc.constantFrom("u1" as const, "u2" as const),
          }),
        ),
        { minLength: 1, maxLength: 10 },
      ),
    }),
    states: ["empty", "too-large", "quota-exceeded", "cross-user-forbidden", "remove-frees-quota"],
    measured: [],
    runs: 200,
    fixedSeeds: [20261206],
    constructed: [
      {
        name: "empty and oversized rejected",
        enters: ["empty", "too-large"],
        build: (): QuotaHistory => ({
          maxBytes: 20,
          quotaBytes: 40,
          steps: [
            { op: "upload", userId: "u1", size: 0 },
            { op: "upload", userId: "u1", size: 25 },
          ],
        }),
      },
      {
        name: "quota enforced then freed on remove",
        enters: ["quota-exceeded", "remove-frees-quota"],
        build: (): QuotaHistory => ({
          maxBytes: 30,
          quotaBytes: 30,
          steps: [
            { op: "upload", userId: "u1", size: 25 },
            { op: "upload", userId: "u1", size: 10 },
            { op: "remove-own", userId: "u1" },
            { op: "upload", userId: "u1", size: 25 },
          ],
        }),
      },
      {
        name: "cross-user delete is forbidden",
        enters: ["cross-user-forbidden"],
        build: (): QuotaHistory => ({
          maxBytes: 30,
          quotaBytes: 60,
          steps: [
            { op: "upload", userId: "u1", size: 10 },
            { op: "remove-other", actor: "u2" },
          ],
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h): string[] => {
    const owned: Record<"u1" | "u2", number[]> = { u1: [], u2: [] }
    const used = (u: "u1" | "u2") => owned[u].reduce((a, b) => a + b, 0)
    const out: string[] = []
    for (const s of h.steps) {
      if (s.op === "upload") {
        if (s.size === 0) {
          out.push("EMPTY")
        } else if (s.size > h.maxBytes) {
          out.push("TOO_LARGE")
        } else if (used(s.userId) + s.size > h.quotaBytes) {
          out.push("QUOTA_EXCEEDED")
        } else {
          owned[s.userId].push(s.size)
          out.push("OK")
        }
      } else if (s.op === "remove-own") {
        if (owned[s.userId].length > 0) {
          owned[s.userId].pop()
          out.push("REMOVED")
        } else {
          out.push("SKIP")
        }
      } else {
        const victim = s.actor === "u1" ? "u2" : "u1"
        if (owned[victim].length > 0) {
          out.push("FORBIDDEN")
        } else {
          out.push("SKIP")
        }
      }
    }
    return out
  },
  reached: (h) => {
    const out = new Set<string>()
    const owned: Record<"u1" | "u2", number[]> = { u1: [], u2: [] }
    const used = (u: "u1" | "u2") => owned[u].reduce((a, b) => a + b, 0)
    for (const s of h.steps) {
      if (s.op === "upload") {
        if (s.size === 0) out.add("empty")
        else if (s.size > h.maxBytes) out.add("too-large")
        else if (used(s.userId) + s.size > h.quotaBytes) out.add("quota-exceeded")
        else owned[s.userId].push(s.size)
      } else if (s.op === "remove-own" && owned[s.userId].length > 0) {
        owned[s.userId].pop()
        out.add("remove-frees-quota")
      } else if (s.op === "remove-other") {
        const victim = s.actor === "u1" ? "u2" : "u1"
        if (owned[victim].length > 0) out.add("cross-user-forbidden")
      }
    }
    return [...out]
  },
  driver: async (h, observe) => {
    const uploads = createUploads({
      store: memBlobStore(),
      kv: memoryKv(),
      maxBytes: h.maxBytes,
      allowedTypes: ["text/plain"],
      quota: { bytes: h.quotaBytes },
      stripMetadata: false,
    })
    const keys: Record<"u1" | "u2", string[]> = { u1: [], u2: [] }
    const out: string[] = []
    for (const s of h.steps) {
      if (s.op === "upload") {
        try {
          const body = new Uint8Array(s.size).fill(65)
          const req = new Request("https://upload.test/file", {
            method: "POST",
            body,
            headers: { "content-type": "text/plain", "content-length": String(s.size) },
          })
          const u = await uploads.acceptUpload({ userId: s.userId }, req, { name: "note.txt" })
          keys[s.userId].push(u.key)
          out.push("OK")
        } catch (err) {
          out.push(err instanceof UploadError ? err.code : String(err))
        }
      } else if (s.op === "remove-own") {
        const k = keys[s.userId].pop()
        if (!k) {
          out.push("SKIP")
        } else {
          await uploads.remove({ userId: s.userId }, k)
          out.push("REMOVED")
        }
      } else {
        const victim = s.actor === "u1" ? "u2" : "u1"
        const k = keys[victim][keys[victim].length - 1]
        if (!k) {
          out.push("SKIP")
        } else {
          try {
            await uploads.remove({ userId: s.actor }, k)
            out.push("REMOVED")
          } catch (err) {
            out.push(err instanceof UploadError ? err.code : String(err))
          }
        }
      }
    }
    observe("ops", out)
  },
  check: (_h, obs, expected) => {
    const actual = obs.find((o) => o.checkpoint === "ops")?.value as string[] | undefined
    if (!actual) return violation("ops", "missing ops observation", "upload access and quota")
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return violation(
        "ops",
        "upload/quota outcomes differed from model",
        "upload access and quota",
        {
          actual,
          expected,
        },
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "allows cross-user delete",
      law: "upload access and quota",
      history: { constructed: "cross-user delete is forbidden" },
      corrupt: (t) =>
        t.map((o) => (o.checkpoint === "ops" ? { ...o, value: ["OK", "REMOVED"] } : o)),
    },
  ],
})
