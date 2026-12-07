/**
 * This oracle owns `@dobbykit/lib`'s fail-closed field decryption (`decryptFields`) and key-value
 * storage adapters (`memoryStorage`, `webStorage`, `chromeStorage`, `tauriStorage`, `fileStorage`).
 * Owns: packages/lib/src/crypto/index.ts#decryptFields, packages/lib/src/storage/index.ts#memoryStorage, packages/lib/src/storage/index.ts#webStorage, packages/lib/src/storage/index.ts#chromeStorage, packages/lib/src/storage/index.ts#tauriStorage, packages/lib/src/storage/file.ts#fileStorage
 *
 * ```ts
 * await decryptFields(row, ["merchant.name"], { decrypt: aesGcmDecrypt }) // → valid decrypts, tampered/wrong-key becomes null + listed in undecrypted
 * await storage.set("k", "v"); await storage.get("k") // → "v"; remove("k") → null
 * ```
 *
 * The obvious field decryptor falls back to returning raw ciphertext on failure (leaking encrypted
 * blobs to UI/LLM tools), mutates its input object in place, or detaches nested copies when
 * multiple paths share a container. The obvious storage adapter leaks non-string values or drops
 * writes when concurrent `fileStorage` updates race.
 *
 * Laws. `fail-closed field decryption`: for every nested record with real AES-GCM ciphertext,
 * tampered ciphertext, wrong-key ciphertext, legacy plaintext (gated by `isCiphertext`), throwing
 * `isCiphertext`, empty strings, and non-strings across shared containers and arrays: valid
 * ciphertexts round-trip to plaintext, any failed decryption becomes `null` (never ciphertext) and
 * its concrete indexed path is reported in sorted `undecrypted`, `isCiphertext` throwing fails
 * closed, and the input object graph is never mutated. `storage adapter invariants`: for every
 * sequence of `set`, `get`, and `remove` operations across `memoryStorage`, `webStorage`,
 * `chromeStorage`, `tauriStorage`, and `fileStorage`, every `get` matches the independent `Map`
 * model, non-string backend values coerce to `null`, `tauriStorage` saves after every mutation,
 * and `fileStorage` persists atomically with `0600` permissions.
 *
 * Authority: `packages/lib/src/crypto/index.ts`, `packages/lib/src/storage/index.ts`, and
 * `packages/lib/src/storage/file.ts` JSDoc.
 *
 * Limits: exercises Web Crypto AES-256-GCM with deterministic keys and stubbed browser/Tauri
 * backends plus real temp files for `fileStorage`.
 */

import { mkdtemp, rm, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { decryptFields } from "../packages/lib/src/crypto/index.ts"
import { fileStorage } from "../packages/lib/src/storage/file.ts"
import {
  type ChromeStorageAreaLike,
  chromeStorage,
  memoryStorage,
  type StorageAdapter,
  type TauriStoreLike,
  tauriStorage,
  webStorage,
} from "../packages/lib/src/storage/index.ts"

// ---------------------------------------------------------------- AES-256-GCM helpers

const enc = new TextEncoder()
const dec = new TextDecoder()

const KEY_A_BYTES = new Uint8Array(32).fill(0x41)
const KEY_B_BYTES = new Uint8Array(32).fill(0x42)

let keyAPromise: Promise<CryptoKey> | undefined
let keyBPromise: Promise<CryptoKey> | undefined

const getKeyA = () => {
  keyAPromise ??= crypto.subtle.importKey("raw", KEY_A_BYTES, { name: "AES-GCM" }, false, [
    "encrypt",
    "decrypt",
  ])
  return keyAPromise
}

const getKeyB = () => {
  keyBPromise ??= crypto.subtle.importKey("raw", KEY_B_BYTES, { name: "AES-GCM" }, false, [
    "encrypt",
    "decrypt",
  ])
  return keyBPromise
}

function toB64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64")
}

function fromB64(s: string): Uint8Array<ArrayBuffer> {
  const buf = Buffer.from(s, "base64")
  const out = new Uint8Array(new ArrayBuffer(buf.length))
  out.set(buf)
  return out
}

async function encryptAesGcm(plain: string, key: CryptoKey, ivSeed: number): Promise<string> {
  const iv = new Uint8Array(12)
  iv[0] = ivSeed & 0xff
  iv[1] = (ivSeed >> 8) & 0xff
  iv[2] = (ivSeed >> 16) & 0xff
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(plain))
  return `enc:${toB64(iv)}.${toB64(new Uint8Array(ct))}`
}

async function decryptAesGcm(ciphertext: string, key: CryptoKey): Promise<string> {
  if (!ciphertext.startsWith("enc:")) throw new Error("not encrypted")
  const rest = ciphertext.slice(4)
  const dot = rest.indexOf(".")
  if (dot <= 0) throw new Error("malformed")
  const iv = fromB64(rest.slice(0, dot))
  const ct = fromB64(rest.slice(dot + 1))
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ct)
  return dec.decode(pt)
}

function tamperCiphertext(token: string): string {
  const dot = token.indexOf(".")
  const ctBytes = fromB64(token.slice(dot + 1))
  if (ctBytes.length > 0) ctBytes[0] = (ctBytes[0] ?? 0) ^ 0xff
  return `${token.slice(0, dot + 1)}${toB64(ctBytes)}`
}

// ---------------------------------------------------------------- Property 1: fail-closed field decryption

type FieldMode = "valid" | "tampered" | "wrong-key" | "plaintext" | "empty" | "number"

type CryptoHistory = {
  merchantClean: FieldMode
  merchantRaw: FieldMode
  items: FieldMode[]
  isCiphertextThrows: boolean
  seed: number
}

oracleProperty({
  id: "lib-crypto-storage/fail-closed field decryption and immutability",
  owns: ["packages/lib/src/crypto/index.ts#decryptFields"],
  law: {
    statement:
      "decryptFields decrypts valid AES-GCM fields, replaces tampered/wrong-key ciphertexts with null and records sorted concrete paths in undecrypted, fails closed when isCiphertext throws, preserves empty/non-string/plaintext values, handles multiple paths through shared containers, and never mutates input.",
    authority: "packages/lib/src/crypto/index.ts JSDoc.",
    limits: "Exercises AES-256-GCM over nested objects and arrays of transaction items.",
  },
  histories: {
    arbitrary: fc.record({
      merchantClean: fc.constantFrom<FieldMode>(
        "valid",
        "tampered",
        "wrong-key",
        "plaintext",
        "empty",
        "number",
      ),
      merchantRaw: fc.constantFrom<FieldMode>(
        "valid",
        "tampered",
        "wrong-key",
        "plaintext",
        "empty",
      ),
      items: fc.array(
        fc.constantFrom<FieldMode>(
          "valid",
          "tampered",
          "wrong-key",
          "plaintext",
          "empty",
          "number",
        ),
        { minLength: 1, maxLength: 3 },
      ),
      isCiphertextThrows: fc.boolean(),
      seed: fc.integer({ min: 1, max: 50_000 }),
    }),
    states: [
      "aes-gcm-roundtrip",
      "tampered-ciphertext",
      "wrong-key",
      "plaintext-bypass",
      "isCiphertext-throws",
      "empty-and-nonstring",
      "multi-path-shared-container",
    ],
    measured: [],
    runs: 180,
    fixedSeeds: [20261212],
    constructed: [
      {
        name: "all valid AES-GCM roundtrip across shared container",
        enters: ["aes-gcm-roundtrip", "multi-path-shared-container"],
        build: (): CryptoHistory => ({
          merchantClean: "valid",
          merchantRaw: "valid",
          items: ["valid", "valid"],
          isCiphertextThrows: false,
          seed: 101,
        }),
      },
      {
        name: "tampered ciphertext fails closed to null",
        enters: ["tampered-ciphertext"],
        build: (): CryptoHistory => ({
          merchantClean: "tampered",
          merchantRaw: "valid",
          items: ["tampered"],
          isCiphertextThrows: false,
          seed: 102,
        }),
      },
      {
        name: "wrong key fails closed to null",
        enters: ["wrong-key"],
        build: (): CryptoHistory => ({
          merchantClean: "wrong-key",
          merchantRaw: "valid",
          items: ["wrong-key"],
          isCiphertextThrows: false,
          seed: 103,
        }),
      },
      {
        name: "plaintext bypass via isCiphertext",
        enters: ["plaintext-bypass"],
        build: (): CryptoHistory => ({
          merchantClean: "plaintext",
          merchantRaw: "plaintext",
          items: ["plaintext"],
          isCiphertextThrows: false,
          seed: 104,
        }),
      },
      {
        name: "throwing isCiphertext fails closed",
        enters: ["isCiphertext-throws"],
        build: (): CryptoHistory => ({
          merchantClean: "plaintext",
          merchantRaw: "valid",
          items: ["plaintext"],
          isCiphertextThrows: true,
          seed: 105,
        }),
      },
      {
        name: "empty and non-string preserved",
        enters: ["empty-and-nonstring"],
        build: (): CryptoHistory => ({
          merchantClean: "number",
          merchantRaw: "empty",
          items: ["empty", "number"],
          isCiphertextThrows: false,
          seed: 106,
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => {
    const evalMode = (
      mode: FieldMode,
      label: string,
      path: string,
      outUndec: string[],
    ): unknown => {
      if (mode === "empty") return ""
      if (mode === "number") return 42
      if (mode === "plaintext") {
        if (h.isCiphertextThrows) {
          outUndec.push(path)
          return null
        }
        return `plain:${label}`
      }
      if (mode === "valid") return `secret:${label}`
      outUndec.push(path)
      return null
    }
    const expectedUndec: string[] = []
    const expectedData = {
      merchant: {
        cleanName: evalMode(h.merchantClean, "clean", "merchant.cleanName", expectedUndec),
        rawId: evalMode(h.merchantRaw, "raw", "merchant.rawId", expectedUndec),
      },
      items: h.items.map((m, i) => ({
        description: evalMode(m, `item-${i}`, `items.${i}.description`, expectedUndec),
      })),
    }
    expectedUndec.sort()
    return { ...h, expectedData, expectedUndec }
  },
  reached: (h) => {
    const modes: FieldMode[] = [h.merchantClean, h.merchantRaw, ...h.items]
    const out: string[] = []
    if (modes.includes("valid")) out.push("aes-gcm-roundtrip")
    if (modes.includes("tampered")) out.push("tampered-ciphertext")
    if (modes.includes("wrong-key")) out.push("wrong-key")
    if (!h.isCiphertextThrows && modes.includes("plaintext")) out.push("plaintext-bypass")
    if (h.isCiphertextThrows) out.push("isCiphertext-throws")
    if (modes.includes("empty") || modes.includes("number")) out.push("empty-and-nonstring")
    if (h.merchantClean === "valid" && h.merchantRaw === "valid") {
      out.push("multi-path-shared-container")
    }
    return out
  },
  driver: async (h, observe) => {
    const [keyA, keyB] = await Promise.all([getKeyA(), getKeyB()])
    let ivCounter = h.seed
    const buildVal = async (mode: FieldMode, label: string): Promise<unknown> => {
      ivCounter++
      if (mode === "empty") return ""
      if (mode === "number") return 42
      if (mode === "plaintext") return `plain:${label}`
      if (mode === "valid") return encryptAesGcm(`secret:${label}`, keyA, ivCounter)
      if (mode === "wrong-key") return encryptAesGcm(`secret:${label}`, keyB, ivCounter)
      const ct = await encryptAesGcm(`secret:${label}`, keyA, ivCounter)
      return tamperCiphertext(ct)
    }

    const input = {
      merchant: {
        cleanName: await buildVal(h.merchantClean, "clean"),
        rawId: await buildVal(h.merchantRaw, "raw"),
      },
      items: await Promise.all(
        h.items.map(async (mode, i) => ({
          description: await buildVal(mode, `item-${i}`),
        })),
      ),
    }
    const beforeSnapshot = JSON.stringify(input)

    const result = await decryptFields(
      input,
      ["merchant.cleanName", "merchant.rawId", "items.description"],
      {
        decrypt: (ct) => decryptAesGcm(ct, keyA),
        isCiphertext: (val) => {
          if (h.isCiphertextThrows) throw new Error("classifier failed")
          return val.startsWith("enc:")
        },
      },
    )

    const afterSnapshot = JSON.stringify(input)
    observe("decrypt", {
      data: result.data,
      undecrypted: result.undecrypted,
      mutated: beforeSnapshot !== afterSnapshot,
    })
  },
  check: (_h, obs, m) => {
    const res = obs.find((o) => o.checkpoint === "decrypt")?.value as {
      data: unknown
      undecrypted: string[]
      mutated: boolean
    }
    if (res.mutated) {
      return violation("decrypt", "decryptFields mutated its input object", "immutability")
    }
    if (JSON.stringify(res.data) !== JSON.stringify(m.expectedData)) {
      return violation("decrypt", "decrypted data mismatch", "fail-closed decryption", {
        expected: m.expectedData,
        actual: res.data,
      })
    }
    if (JSON.stringify(res.undecrypted) !== JSON.stringify(m.expectedUndec)) {
      return violation("decrypt", "undecrypted path list mismatch", "fail-closed decryption", {
        expected: m.expectedUndec,
        actual: res.undecrypted,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "tampered ciphertext passes through instead of null",
      law: "fail-closed decryption",
      history: { constructed: "tampered ciphertext fails closed to null" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "decrypt"
            ? {
                ...o,
                value: {
                  ...(o.value as Record<string, unknown>),
                  data: {
                    merchant: { cleanName: "enc:leaked", rawId: "secret:raw" },
                    items: [{ description: "enc:leaked" }],
                  },
                },
              }
            : o,
        ),
    },
    {
      name: "mutates input object",
      law: "immutability",
      history: { constructed: "all valid AES-GCM roundtrip across shared container" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "decrypt"
            ? { ...o, value: { ...(o.value as Record<string, unknown>), mutated: true } }
            : o,
        ),
    },
  ],
})

// ---------------------------------------------------------------- Property 2: storage adapters

type AdapterKind = "memory" | "web" | "chrome" | "tauri" | "file"
type StorageOp =
  | { op: "set"; key: "k1" | "k2" | "k3"; value: string }
  | { op: "get"; key: "k1" | "k2" | "k3" }
  | { op: "remove"; key: "k1" | "k2" | "k3" }

type StorageHistory = {
  adapter: AdapterKind
  ops: StorageOp[]
  seedNonString: boolean
}

oracleProperty({
  id: "lib-crypto-storage/storage adapters put get remove invariants",
  owns: [
    "packages/lib/src/storage/index.ts#memoryStorage",
    "packages/lib/src/storage/index.ts#webStorage",
    "packages/lib/src/storage/index.ts#chromeStorage",
    "packages/lib/src/storage/index.ts#tauriStorage",
    "packages/lib/src/storage/file.ts#fileStorage",
  ],
  law: {
    statement:
      "Every StorageAdapter (memory, web, chrome, tauri, file) satisfies Map semantics for set/get/remove, coerces non-string stored values to null, persists tauri writes via save(), and writes fileStorage with 0600 mode.",
    authority: "packages/lib/src/storage/index.ts and packages/lib/src/storage/file.ts JSDoc.",
    limits:
      "Sequential operations over 3 keys with stubbed web/chrome/tauri backends and temp-dir fileStorage.",
  },
  histories: {
    arbitrary: fc.record({
      adapter: fc.constantFrom<AdapterKind>("memory", "web", "chrome", "tauri", "file"),
      ops: fc.array(
        fc.oneof(
          fc.record({
            op: fc.constant("set" as const),
            key: fc.constantFrom<"k1" | "k2" | "k3">("k1", "k2", "k3"),
            value: fc.constantFrom("", "alpha", "beta-123", '{"tok":"abc"}'),
          }),
          fc.record({
            op: fc.constant("get" as const),
            key: fc.constantFrom<"k1" | "k2" | "k3">("k1", "k2", "k3"),
          }),
          fc.record({
            op: fc.constant("remove" as const),
            key: fc.constantFrom<"k1" | "k2" | "k3">("k1", "k2", "k3"),
          }),
        ),
        { minLength: 1, maxLength: 12 },
      ),
      seedNonString: fc.boolean(),
    }),
    states: [
      "memory",
      "web",
      "chrome",
      "tauri",
      "file",
      "overwrite",
      "remove-missing",
      "non-string-coerced",
    ],
    measured: [],
    runs: 150,
    fixedSeeds: [20261213],
    constructed: [
      {
        name: "memory overwrite and remove",
        enters: ["memory", "overwrite", "remove-missing"],
        build: (): StorageHistory => ({
          adapter: "memory",
          ops: [
            { op: "remove", key: "k1" },
            { op: "set", key: "k1", value: "alpha" },
            { op: "set", key: "k1", value: "beta-123" },
            { op: "get", key: "k1" },
            { op: "remove", key: "k1" },
            { op: "get", key: "k1" },
          ],
          seedNonString: false,
        }),
      },
      {
        name: "web storage roundtrip",
        enters: ["web"],
        build: (): StorageHistory => ({
          adapter: "web",
          ops: [
            { op: "set", key: "k2", value: "alpha" },
            { op: "get", key: "k2" },
          ],
          seedNonString: false,
        }),
      },
      {
        name: "chrome coerces non-string to null",
        enters: ["chrome", "non-string-coerced"],
        build: (): StorageHistory => ({
          adapter: "chrome",
          ops: [
            { op: "get", key: "k3" },
            { op: "set", key: "k3", value: "beta-123" },
            { op: "get", key: "k3" },
          ],
          seedNonString: true,
        }),
      },
      {
        name: "tauri saves after mutations",
        enters: ["tauri", "non-string-coerced"],
        build: (): StorageHistory => ({
          adapter: "tauri",
          ops: [
            { op: "get", key: "k3" },
            { op: "set", key: "k1", value: "alpha" },
            { op: "remove", key: "k1" },
            { op: "get", key: "k1" },
          ],
          seedNonString: true,
        }),
      },
      {
        name: "file storage persists with 0600 permissions",
        enters: ["file"],
        build: (): StorageHistory => ({
          adapter: "file",
          ops: [
            { op: "get", key: "k1" },
            { op: "set", key: "k1", value: '{"tok":"abc"}' },
            { op: "get", key: "k1" },
            { op: "remove", key: "k1" },
            { op: "get", key: "k1" },
          ],
          seedNonString: false,
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: (h) => {
    const map = new Map<string, string>()
    const gets: Array<string | null> = []
    let mutations = 0
    let hadOverwrite = false
    let hadRemoveMissing = false
    for (const op of h.ops) {
      if (op.op === "set") {
        if (map.has(op.key)) hadOverwrite = true
        map.set(op.key, op.value)
        mutations++
      } else if (op.op === "remove") {
        if (!map.has(op.key)) hadRemoveMissing = true
        map.delete(op.key)
        mutations++
      } else {
        gets.push(map.get(op.key) ?? null)
      }
    }
    return {
      ...h,
      expectedGets: gets,
      expectedMutations: mutations,
      hadOverwrite,
      hadRemoveMissing,
      coercesNonString: h.seedNonString && (h.adapter === "chrome" || h.adapter === "tauri"),
    }
  },
  reached: (h) => {
    const seen = new Set<string>()
    let hadOverwrite = false
    let hadRemoveMissing = false
    for (const op of h.ops) {
      if (op.op === "set") {
        if (seen.has(op.key)) hadOverwrite = true
        seen.add(op.key)
      } else if (op.op === "remove") {
        if (!seen.has(op.key)) hadRemoveMissing = true
        seen.delete(op.key)
      }
    }
    const out: string[] = [h.adapter]
    if (hadOverwrite) out.push("overwrite")
    if (hadRemoveMissing) out.push("remove-missing")
    if (h.seedNonString && (h.adapter === "chrome" || h.adapter === "tauri")) {
      out.push("non-string-coerced")
    }
    return out
  },
  driver: async (h, observe) => {
    let dir: string | undefined
    let filePath: string | undefined
    let tauriSaves = 0
    let adapter: StorageAdapter

    if (h.adapter === "memory") {
      adapter = memoryStorage()
    } else if (h.adapter === "web") {
      const m = new Map<string, string>()
      adapter = webStorage({
        getItem: (k) => m.get(k) ?? null,
        setItem: (k, v) => {
          m.set(k, v)
        },
        removeItem: (k) => {
          m.delete(k)
        },
      })
    } else if (h.adapter === "chrome") {
      const m = new Map<string, unknown>()
      if (h.seedNonString) m.set("k3", { nonString: 123 })
      const area: ChromeStorageAreaLike = {
        get: async (k) => ({ [k]: m.get(k) }),
        set: async (items) => {
          for (const [k, v] of Object.entries(items)) m.set(k, v)
        },
        remove: async (k) => {
          m.delete(k)
        },
      }
      adapter = chromeStorage(area)
    } else if (h.adapter === "tauri") {
      const m = new Map<string, unknown>()
      if (h.seedNonString) m.set("k3", 999)
      const store: TauriStoreLike = {
        get: async (k) => m.get(k),
        set: async (k, v) => {
          m.set(k, v)
        },
        delete: async (k) => m.delete(k),
        save: async () => {
          tauriSaves++
        },
      }
      adapter = tauriStorage(store)
    } else {
      dir = await mkdtemp(join(tmpdir(), "dobby-oracle-storage-"))
      filePath = join(dir, "store.json")
      adapter = fileStorage(filePath)
    }

    try {
      const gets: Array<string | null> = []
      for (const op of h.ops) {
        if (op.op === "set") await adapter.set(op.key, op.value)
        else if (op.op === "remove") await adapter.remove(op.key)
        else gets.push(await adapter.get(op.key))
      }
      let fileMode: number | null = null
      if (filePath && h.ops.some((o) => o.op !== "get")) {
        const s = await stat(filePath)
        fileMode = s.mode & 0o777
      }
      observe("storage", { gets, tauriSaves, fileMode })
    } finally {
      if (dir) await rm(dir, { recursive: true, force: true })
    }
  },
  check: (_h, obs, m) => {
    const res = obs.find((o) => o.checkpoint === "storage")?.value as {
      gets: Array<string | null>
      tauriSaves: number
      fileMode: number | null
    }
    if (JSON.stringify(res.gets) !== JSON.stringify(m.expectedGets)) {
      return violation(
        "storage",
        `${m.adapter} get results diverged from Map model`,
        "storage map semantics",
        {
          expected: m.expectedGets,
          actual: res.gets,
        },
      )
    }
    if (m.adapter === "tauri" && res.tauriSaves !== m.expectedMutations) {
      return violation(
        "storage",
        `tauriStorage called save() ${res.tauriSaves} times, expected ${m.expectedMutations}`,
        "tauri persistence",
      )
    }
    if (m.adapter === "file" && res.fileMode !== null && res.fileMode !== 0o600) {
      return violation(
        "storage",
        `fileStorage wrote mode ${res.fileMode.toString(8)}, expected 600`,
        "fileStorage permissions",
      )
    }
    return pass
  },
  calibrations: [
    {
      name: "get returns stale value after remove",
      law: "storage map semantics",
      history: { constructed: "memory overwrite and remove" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "storage"
            ? {
                ...o,
                value: { ...(o.value as Record<string, unknown>), gets: ["beta-123", "beta-123"] },
              }
            : o,
        ),
    },
    {
      name: "tauriStorage skips save()",
      law: "tauri persistence",
      history: { constructed: "tauri saves after mutations" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "storage"
            ? { ...o, value: { ...(o.value as Record<string, unknown>), tauriSaves: 0 } }
            : o,
        ),
    },
  ],
})
