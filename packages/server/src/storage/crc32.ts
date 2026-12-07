/**
 * Standard IEEE 802.3 CRC-32 (polynomial 0xedb88320), shared by PNG metadata
 * rewriting and streaming ZIP archive generation.
 */

const CRC_TABLE = new Uint32Array(256)
for (let n = 0; n < 256; n++) {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  CRC_TABLE[n] = c >>> 0
}

export const CRC32_INIT = 0xffffffff

export function crc32Update(state: number, bytes: Uint8Array): number {
  let c = state >>> 0
  for (let i = 0; i < bytes.length; i++) {
    c = (CRC_TABLE[(c ^ (bytes[i] as number)) & 0xff] as number) ^ (c >>> 8)
  }
  return c >>> 0
}

export function crc32Finish(state: number): number {
  return ((state >>> 0) ^ 0xffffffff) >>> 0
}

export function crc32(bytes: Uint8Array): number {
  return crc32Finish(crc32Update(CRC32_INIT, bytes))
}
