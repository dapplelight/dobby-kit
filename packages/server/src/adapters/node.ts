/**
 * Filesystem `BlobStore` for Node, Bun and Docker (mount a volume at `dir`).
 *
 * Its own subpath because it imports `node:`. Keys map to files under `dir`;
 * a key with `..`, a leading `/` or a backslash is rejected, so a key taken
 * from a request cannot reach outside it. `contentType` is not stored: serve
 * by extension, or keep it beside the key in your own records.
 */

import { mkdir, open, readFile, rename, rm, writeFile } from "node:fs/promises"
import { dirname, resolve, sep } from "node:path"
import { Readable } from "node:stream"
import { assertBlobKey, type StreamingBlobStore } from "./index.js"

export function fsBlobStore(dir: string): StreamingBlobStore {
  const root = resolve(dir)
  const pathOf = (key: string) => {
    assertBlobKey(key)
    const path = resolve(root, key)
    if (!path.startsWith(root + sep)) throw new Error(`Invalid blob key: ${JSON.stringify(key)}`)
    return path
  }
  return {
    async put(key, body) {
      const path = pathOf(key)
      await mkdir(dirname(path), { recursive: true })
      // Keep the rename on the same filesystem without lengthening the blob name.
      const tmp = resolve(dirname(path), `.${crypto.randomUUID()}.tmp`)
      try {
        await writeFile(tmp, typeof body === "string" ? body : new Uint8Array(body))
        await rename(tmp, path)
      } catch (err) {
        await rm(tmp, { force: true }).catch(() => {})
        throw err
      }
    },
    async get(key) {
      try {
        const buf = await readFile(pathOf(key))
        return {
          body: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer,
        }
      } catch (err) {
        if ((err as { code?: string }).code === "ENOENT") return null
        throw err
      }
    },
    async getStream(key) {
      let fh: Awaited<ReturnType<typeof open>>
      try {
        fh = await open(pathOf(key), "r")
      } catch (err) {
        if ((err as { code?: string }).code === "ENOENT") return null
        throw err
      }
      try {
        const info = await fh.stat()
        if (info.isDirectory()) {
          await fh.close()
          const err = new Error(
            "EISDIR: illegal operation on a directory, read",
          ) as NodeJS.ErrnoException
          err.code = "EISDIR"
          throw err
        }
        return {
          body: Readable.toWeb(
            fh.createReadStream({ autoClose: true }),
          ) as unknown as ReadableStream<Uint8Array>,
        }
      } catch (err) {
        await fh.close().catch(() => {})
        throw err
      }
    },
    async delete(key) {
      await rm(pathOf(key), { force: true })
    },
  }
}
