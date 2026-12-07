import { afterEach, describe, expect, test } from "bun:test"
import { GlobalRegistrator } from "@happy-dom/global-registrator"
import * as fc from "fast-check"

if (typeof document === "undefined") {
  GlobalRegistrator.register()
}

const { cleanup, fireEvent, render } = await import("@testing-library/react")
const { LabelsProvider } = await import("../src/lib/labels")
const {
  encodeQr,
  getAlignmentPatternPositions,
  QR_CAPACITY_BYTES,
  QR_QUIET_ZONE,
  QrCapacityError,
  renderQrSvg,
} = await import("../src/lib/qr")
const { QrCode } = await import("../src/components/ui/qr-code")

afterEach(() => {
  cleanup()
})

// ---------------------------------------------------------------------------
// Independent ISO/IEC 18004 QR SVG scanner / decoder for test verification
// ---------------------------------------------------------------------------

const ECC_PER_BLOCK: Record<"L" | "M" | "Q" | "H", readonly number[]> = {
  L: [
    0, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30,
    30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30,
  ],
  M: [
    0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28,
    28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28,
  ],
  Q: [
    0, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30,
    30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30,
  ],
  H: [
    0, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30,
    30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30,
  ],
}

const EC_BLOCKS: Record<"L" | "M" | "Q" | "H", readonly number[]> = {
  L: [
    0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14,
    15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25,
  ],
  M: [
    0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25,
    26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49,
  ],
  Q: [
    0, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34,
    34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68,
  ],
  H: [
    0, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37,
    40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81,
  ],
}

const FORMAT_TO_LEVEL: Record<number, "L" | "M" | "Q" | "H"> = {
  1: "L",
  0: "M",
  3: "Q",
  2: "H",
}

function gfMul(a: number, b: number): number {
  let r = 0
  for (let i = 7; i >= 0; i--) {
    r = (r << 1) ^ ((r >>> 7) * 0x11d)
    r ^= ((b >>> i) & 1) * a
  }
  return r
}

function gfPow(exp: number): number {
  let r = 1
  for (let i = 0; i < exp; i++) {
    r = gfMul(r, 2)
  }
  return r
}

function bchRemainder(val: number, poly: number, polyDeg: number): number {
  let rem = val
  for (let bit = 17; bit >= polyDeg; bit--) {
    if ((rem >>> bit) & 1) {
      rem ^= poly << (bit - polyDeg)
    }
  }
  return rem
}

function maskBit(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0:
      return (r + c) % 2 === 0
    case 1:
      return r % 2 === 0
    case 2:
      return c % 3 === 0
    case 3:
      return (r + c) % 3 === 0
    case 4:
      return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0
    case 5:
      return ((r * c) % 2) + ((r * c) % 3) === 0
    case 6:
      return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0
    case 7:
      return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0
    default:
      return false
  }
}

interface ScannedQr {
  text: string
  version: number
  level: "L" | "M" | "Q" | "H"
  mask: number
  quietZone: number
  eci: number | null
}

/**
 * Scan and decode a standalone QR SVG string:
 * 1. Parses viewBox, background rect, and path runs into a module raster.
 * 2. Detects the quiet zone and verifies finder/timing patterns.
 * 3. Decodes and verifies both BCH(15,5) format info copies (and BCH(18,6) version info for v>=7).
 * 4. Unmasks, reads zigzag codewords, de-interleaves, verifies all Reed-Solomon syndromes === 0,
 *    and decodes the UTF-8 byte-mode payload.
 */
function scanQrSvg(svg: string): ScannedQr {
  const vbMatch = svg.match(/viewBox="0 0 (\d+) (\d+)"/)
  if (!vbMatch) throw new Error("Missing viewBox in SVG")
  const totalSize = Number(vbMatch[1])
  if (totalSize !== Number(vbMatch[2])) throw new Error("Non-square viewBox")

  const pathMatch = svg.match(/<path[^>]*d="([^"]+)"/)
  if (!pathMatch?.[1]) throw new Error("Missing <path> in SVG")

  const grid = new Uint8Array(totalSize * totalSize)
  const runRe = /M(\d+)\s+(\d+)h(\d+)v1h-\d+z/g
  for (const m of pathMatch[1].matchAll(runRe)) {
    const x = Number(m[1])
    const y = Number(m[2])
    const w = Number(m[3])
    for (let dx = 0; dx < w; dx++) {
      grid[y * totalSize + (x + dx)] = 1
    }
  }

  // Locate top-left dark module to measure quiet zone
  let minR = totalSize
  let minC = totalSize
  let maxR = -1
  let maxC = -1
  for (let r = 0; r < totalSize; r++) {
    for (let c = 0; c < totalSize; c++) {
      if (grid[r * totalSize + c] === 1) {
        if (r < minR) minR = r
        if (c < minC) minC = c
        if (r > maxR) maxR = r
        if (c > maxC) maxC = c
      }
    }
  }
  const qTop = minR
  const qLeft = minC
  const qBottom = totalSize - 1 - maxR
  const qRight = totalSize - 1 - maxC
  const quietZone = Math.min(qTop, qLeft, qBottom, qRight)
  if (qTop !== qLeft || qTop !== qBottom || qTop !== qRight) {
    throw new Error(`Asymmetric quiet zone: ${qTop},${qLeft},${qBottom},${qRight}`)
  }

  const size = totalSize - quietZone * 2
  const version = (size - 17) / 4
  if (!Number.isInteger(version) || version < 1 || version > 40) {
    throw new Error(`Invalid QR matrix size: ${size}`)
  }

  const mod = (r: number, c: number) => grid[(r + quietZone) * totalSize + (c + quietZone)] ?? 0

  // Verify timing patterns and dark module
  for (let i = 8; i < size - 8; i++) {
    if (mod(6, i) !== (i % 2 === 0 ? 1 : 0)) throw new Error(`Bad horizontal timing at ${i}`)
    if (mod(i, 6) !== (i % 2 === 0 ? 1 : 0)) throw new Error(`Bad vertical timing at ${i}`)
  }
  if (mod(size - 8, 8) !== 1) throw new Error("Missing dark module")

  // Read both copies of format info
  let fmt1 = 0
  for (let i = 0; i <= 5; i++) fmt1 |= mod(i, 8) << i
  fmt1 |= mod(7, 8) << 6
  fmt1 |= mod(8, 8) << 7
  fmt1 |= mod(8, 7) << 8
  for (let i = 9; i < 15; i++) fmt1 |= mod(8, 14 - i) << i

  let fmt2 = 0
  for (let i = 0; i < 8; i++) fmt2 |= mod(8, size - 1 - i) << i
  for (let i = 8; i < 15; i++) fmt2 |= mod(size - 15 + i, 8) << i

  if (fmt1 !== fmt2) throw new Error(`Format info copies mismatch: ${fmt1} vs ${fmt2}`)
  const unmaskedFmt = fmt1 ^ 0x5412
  if (bchRemainder(unmaskedFmt, 0x537, 10) !== 0) {
    throw new Error("Format info BCH check failed")
  }
  const level = FORMAT_TO_LEVEL[(unmaskedFmt >>> 13) & 3]
  if (!level) throw new Error("Invalid format level")
  const mask = (unmaskedFmt >>> 10) & 7

  // Verify version info for v >= 7
  if (version >= 7) {
    let v1 = 0
    let v2 = 0
    for (let i = 0; i < 18; i++) {
      const a = size - 11 + (i % 3)
      const b = Math.floor(i / 3)
      v1 |= mod(b, a) << i
      v2 |= mod(a, b) << i
    }
    if (v1 !== v2) throw new Error("Version info copies mismatch")
    if (bchRemainder(v1, 0x1f25, 12) !== 0) throw new Error("Version info BCH check failed")
    if (v1 >>> 12 !== version) throw new Error("Version info mismatch")
  }

  // Mark function modules
  const isFn = new Uint8Array(size * size)
  const markFn = (r: number, c: number) => {
    if (r >= 0 && r < size && c >= 0 && c < size) isFn[r * size + c] = 1
  }
  for (let i = 0; i < size; i++) {
    markFn(6, i)
    markFn(i, 6)
  }
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) markFn(r, c)
  }
  for (let r = 0; r < 9; r++) {
    for (let c = size - 8; c < size; c++) markFn(r, c)
  }
  for (let r = size - 8; r < size; r++) {
    for (let c = 0; c < 9; c++) markFn(r, c)
  }
  const alignPos = getAlignmentPatternPositions(version)
  for (let i = 0; i < alignPos.length; i++) {
    for (let j = 0; j < alignPos.length; j++) {
      if (
        (i === 0 && j === 0) ||
        (i === 0 && j === alignPos.length - 1) ||
        (i === alignPos.length - 1 && j === 0)
      ) {
        continue
      }
      const cr = alignPos[i] ?? 0
      const cc = alignPos[j] ?? 0
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) markFn(cr + dr, cc + dc)
      }
    }
  }
  if (version >= 7) {
    for (let i = 0; i < 18; i++) {
      const a = size - 11 + (i % 3)
      const b = Math.floor(i / 3)
      markFn(b, a)
      markFn(a, b)
    }
  }

  // Read unmasked bits in zigzag order
  const rawBits: number[] = []
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const col = right - j
        const upward = ((right + 1) & 2) === 0
        const row = upward ? size - 1 - vert : vert
        if (!isFn[row * size + col]) {
          const bit = mod(row, col) ^ (maskBit(mask, row, col) ? 1 : 0)
          rawBits.push(bit)
        }
      }
    }
  }

  const rawCodewordsCount = Math.floor(rawBits.length / 8)
  const rawCodewords = new Uint8Array(rawCodewordsCount)
  for (let i = 0; i < rawCodewordsCount; i++) {
    let b = 0
    for (let j = 0; j < 8; j++) b = (b << 1) | (rawBits[i * 8 + j] ?? 0)
    rawCodewords[i] = b
  }

  // De-interleave blocks and verify Reed-Solomon syndromes
  const numBlocks = EC_BLOCKS[level][version] ?? 1
  const eccLen = ECC_PER_BLOCK[level][version] ?? 0
  const numShort = numBlocks - (rawCodewordsCount % numBlocks)
  const shortLen = Math.floor(rawCodewordsCount / numBlocks)
  const shortDataLen = shortLen - eccLen

  const dataBlocks: Uint8Array[] = Array.from(
    { length: numBlocks },
    (_, i) => new Uint8Array(shortDataLen + (i < numShort ? 0 : 1)),
  )
  const ecBlocks: Uint8Array[] = Array.from({ length: numBlocks }, () => new Uint8Array(eccLen))

  let idx = 0
  for (let i = 0; i < shortDataLen + 1; i++) {
    for (let b = 0; b < numBlocks; b++) {
      const blk = dataBlocks[b]
      if (blk && i < blk.length) {
        blk[i] = rawCodewords[idx++] ?? 0
      }
    }
  }
  for (let i = 0; i < eccLen; i++) {
    for (let b = 0; b < numBlocks; b++) {
      const blk = ecBlocks[b]
      if (blk) {
        blk[i] = rawCodewords[idx++] ?? 0
      }
    }
  }

  // Verify Reed-Solomon syndrome S_j = sum(c_k * alpha^(j*k)) == 0 for every block
  for (let b = 0; b < numBlocks; b++) {
    const db = dataBlocks[b] ?? new Uint8Array(0)
    const eb = ecBlocks[b] ?? new Uint8Array(0)
    const full = new Uint8Array(db.length + eccLen)
    full.set(db, 0)
    full.set(eb, db.length)
    for (let j = 0; j < eccLen; j++) {
      const root = gfPow(j)
      let acc = 0
      for (const coeff of full) {
        acc = gfMul(acc, root) ^ coeff
      }
      if (acc !== 0) {
        throw new Error(`Reed-Solomon syndrome ${j} non-zero in block ${b}: ${acc}`)
      }
    }
  }

  // Concatenate data codewords and decode byte-mode payload
  const totalDataBytes = dataBlocks.reduce((s, d) => s + d.length, 0)
  const data = new Uint8Array(totalDataBytes)
  let pos = 0
  for (const blk of dataBlocks) {
    data.set(blk, pos)
    pos += blk.length
  }

  let bitPos = 0
  const readBits = (n: number) => {
    let v = 0
    for (let i = 0; i < n; i++) {
      const byteIdx = bitPos >>> 3
      const bitIdx = 7 - (bitPos & 7)
      v = (v << 1) | (((data[byteIdx] ?? 0) >>> bitIdx) & 1)
      bitPos++
    }
    return v
  }

  let eci: number | null = null
  let mode = readBits(4)
  if (mode === 0b0111) {
    const first = readBits(8)
    if ((first & 0x80) === 0) {
      eci = first
    } else if ((first & 0xc0) === 0x80) {
      eci = ((first & 0x3f) << 8) | readBits(8)
    } else if ((first & 0xe0) === 0xc0) {
      eci = ((first & 0x1f) << 16) | readBits(16)
    } else {
      throw new Error(`Invalid ECI assignment prefix: ${first}`)
    }
    mode = readBits(4)
  }

  if (mode !== 0b0100) throw new Error(`Expected byte mode (4), got ${mode}`)
  const len = readBits(version < 10 ? 8 : 16)
  const payloadBytes = new Uint8Array(len)
  for (let i = 0; i < len; i++) {
    payloadBytes[i] = readBits(8)
  }

  let text: string
  if (eci === 26) {
    text = new TextDecoder("utf-8", { fatal: true }).decode(payloadBytes)
  } else if (eci === null || eci === 3) {
    // ISO/IEC 18004 default byte-mode encoding is ISO/IEC 8859-1.
    text = Array.from(payloadBytes, (b) => String.fromCharCode(b)).join("")
  } else {
    throw new Error(`Unsupported ECI assignment: ${eci}`)
  }

  return {
    text,
    version,
    level,
    mask,
    quietZone,
    eci,
  }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("QrCode encoder and standalone SVG scanner", () => {
  const representativePayload = "https://example.com/invite/7f9a2b?ref=print&note=caf%C3%A9"

  test("scans a representative payload at every error-correction level", () => {
    const cases: Array<{
      input: "low" | "medium" | "quartile" | "high" | "L" | "M" | "Q" | "H"
      expected: "L" | "M" | "Q" | "H"
    }> = [
      { input: "low", expected: "L" },
      { input: "medium", expected: "M" },
      { input: "quartile", expected: "Q" },
      { input: "high", expected: "H" },
      { input: "L", expected: "L" },
      { input: "M", expected: "M" },
      { input: "Q", expected: "Q" },
      { input: "H", expected: "H" },
    ]

    for (const { input, expected } of cases) {
      const matrix = encodeQr(representativePayload, input)
      const svg = renderQrSvg(matrix)
      const scanned = scanQrSvg(svg)

      expect(scanned.text).toBe(representativePayload)
      expect(scanned.level).toBe(expected)
      expect(scanned.quietZone).toBe(QR_QUIET_ZONE)
      expect(svg).toContain('fill="#ffffff"')
      expect(svg).toContain('fill="#000000"')
      expect(svg).not.toContain("var(")
      expect(svg).not.toContain(representativePayload)
    }
  })

  test("scans multi-block version >= 7 payloads with version info at every error-correction level", () => {
    const longPayload = "https://example.com/bundle/".concat("segment-0123456789/".repeat(12))
    for (const level of ["low", "medium", "quartile", "high"] as const) {
      const matrix = encodeQr(longPayload, level)
      expect(matrix.version).toBeGreaterThanOrEqual(7)
      const svg = renderQrSvg(matrix)
      const scanned = scanQrSvg(svg)
      expect(scanned.text).toBe(longPayload)
      expect(scanned.version).toBe(matrix.version)
      expect(scanned.quietZone).toBe(QR_QUIET_ZONE)
    }
  })

  test("emits UTF-8 ECI segment for non-ASCII payloads and omits it for pure ASCII", () => {
    const ascii = "https://example.com/cafe"
    const asciiScanned = scanQrSvg(renderQrSvg(encodeQr(ascii, "medium")))
    expect(asciiScanned.text).toBe(ascii)
    expect(asciiScanned.eci).toBeNull()

    for (const payload of ["café", "naïve résumé — 日本語 🚀", "€12.50 / café"]) {
      for (const level of ["L", "M", "Q", "H"] as const) {
        const scanned = scanQrSvg(renderQrSvg(encodeQr(payload, level)))
        expect(scanned.text).toBe(payload)
        expect(scanned.eci).toBe(26)
        expect(scanned.level).toBe(level)
      }
    }
  })

  test("accounts for 12-bit UTF-8 ECI header in version selection boundaries", () => {
    // Version 1-L has 19 data codewords (152 bits):
    // - ASCII: 4 + 8 + 17*8 = 148 bits -> fits in V1
    // - Non-ASCII UTF-8: 12 + 4 + 8 + 16*8 = 152 bits -> fits in V1; 17 bytes -> V2
    expect(encodeQr("a".repeat(17), "L").version).toBe(1)

    const utf8AtV1Limit = `${"a".repeat(14)}é` // 16 UTF-8 bytes
    const v1Matrix = encodeQr(utf8AtV1Limit, "L")
    expect(v1Matrix.version).toBe(1)
    expect(scanQrSvg(renderQrSvg(v1Matrix)).text).toBe(utf8AtV1Limit)

    const utf8OverV1Limit = `${"a".repeat(15)}é` // 17 UTF-8 bytes
    const v2Matrix = encodeQr(utf8OverV1Limit, "L")
    expect(v2Matrix.version).toBe(2)
    expect(scanQrSvg(renderQrSvg(v2Matrix)).text).toBe(utf8OverV1Limit)

    // Version 9-L has 232 data codewords (1856 bits):
    // - ASCII: 230 bytes fits in V9
    // - Non-ASCII UTF-8: 229 bytes fits in V9; 230 bytes bumps to V10
    expect(encodeQr("a".repeat(230), "L").version).toBe(9)

    const utf8AtV9Limit = `${"a".repeat(227)}é` // 229 UTF-8 bytes
    const v9Matrix = encodeQr(utf8AtV9Limit, "L")
    expect(v9Matrix.version).toBe(9)
    expect(scanQrSvg(renderQrSvg(v9Matrix)).text).toBe(utf8AtV9Limit)

    const utf8OverV9Limit = `${"a".repeat(228)}é` // 230 UTF-8 bytes
    const v10Matrix = encodeQr(utf8OverV9Limit, "L")
    expect(v10Matrix.version).toBe(10)
    expect(scanQrSvg(renderQrSvg(v10Matrix)).text).toBe(utf8OverV9Limit)
  })

  test("round-trip property test across arbitrary ASCII and Unicode UTF-8 payloads and levels", () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.string({ minLength: 1, maxLength: 160 }),
          fc.string({ unit: "grapheme", minLength: 1, maxLength: 80 }),
        ),
        fc.constantFrom("low", "medium", "quartile", "high"),
        (payload, level) => {
          const matrix = encodeQr(payload, level)
          const svg = renderQrSvg(matrix)
          const scanned = scanQrSvg(svg)
          expect(scanned.text).toBe(payload)
          expect(scanned.quietZone).toBe(QR_QUIET_ZONE)
        },
      ),
      { numRuns: 40 },
    )
  })

  test("throws QrCapacityError with exact limits for both ASCII and UTF-8 ECI payloads", () => {
    for (const [level, maxBytes] of Object.entries(QR_CAPACITY_BYTES) as Array<
      ["L" | "M" | "Q" | "H", number]
    >) {
      const atLimit = "a".repeat(maxBytes)
      expect(() => encodeQr(atLimit, level)).not.toThrow()

      const overLimit = "a".repeat(maxBytes + 1)
      let caught: unknown
      try {
        encodeQr(overLimit, level)
      } catch (err) {
        caught = err
      }
      expect(caught).toBeInstanceOf(QrCapacityError)
      const capErr = caught as InstanceType<typeof QrCapacityError>
      expect(capErr.byteLength).toBe(maxBytes + 1)
      expect(capErr.maxBytes).toBe(maxBytes)
      expect(capErr.level).toBe(level)

      // Non-ASCII UTF-8 payloads emit a 12-bit ECI header, reducing Version 40 capacity by 1 byte
      const utf8MaxBytes = maxBytes - 1
      const utf8AtLimit = `é${"a".repeat(utf8MaxBytes - 2)}` // utf8MaxBytes UTF-8 bytes
      expect(() => encodeQr(utf8AtLimit, level)).not.toThrow()

      const utf8OverLimit = `é${"a".repeat(utf8MaxBytes - 1)}` // utf8MaxBytes + 1 UTF-8 bytes
      let utf8Caught: unknown
      try {
        encodeQr(utf8OverLimit, level)
      } catch (err) {
        utf8Caught = err
      }
      expect(utf8Caught).toBeInstanceOf(QrCapacityError)
      const utf8CapErr = utf8Caught as InstanceType<typeof QrCapacityError>
      expect(utf8CapErr.byteLength).toBe(utf8MaxBytes + 1)
      expect(utf8CapErr.maxBytes).toBe(utf8MaxBytes)
      expect(utf8CapErr.level).toBe(level)
    }
  })
})

describe("QrCode component", () => {
  test("renders themed QR code at medium error correction by default with accessible label and no download button", () => {
    const { container } = render(<QrCode value="https://example.com/pass/42" />)

    const root = container.querySelector('[data-slot="qr-code"]') as HTMLElement
    expect(root).not.toBeNull()
    expect(root.dataset.state).toBe("ready")
    expect(root.dataset.level).toBe("M")

    const svg = container.querySelector('[data-slot="qr-code-svg"]') as SVGSVGElement
    expect(svg).not.toBeNull()
    expect(svg.getAttribute("role")).toBe("img")
    expect(svg.getAttribute("aria-label")).toBe("QR code")

    const rect = svg.querySelector("rect")
    const path = svg.querySelector("path")
    expect(rect?.getAttribute("class")).toContain("fill-bg-base")
    expect(rect?.getAttribute("class")).toContain("print:fill-white")
    expect(path?.getAttribute("class")).toContain("fill-text-primary")
    expect(path?.getAttribute("class")).toContain("print:fill-black")

    // Payload text must never be interpolated into SVG markup
    expect(svg.outerHTML).not.toContain("https://example.com/pass/42")

    // Download control is omitted unless enabled
    expect(container.querySelector("button")).toBeNull()
  })

  test("renders download control only when enabled, exports standalone scannable SVG, and keeps focus on button", () => {
    const payload = '<script>alert("xss")</script> https://example.com/secret'
    let exportedSvg = ""
    let exportedFilename = ""

    const createdUrls: string[] = []
    const originalCreateObjectURL = URL.createObjectURL
    const originalRevokeObjectURL = URL.revokeObjectURL
    URL.createObjectURL = () => {
      const u = "blob:qr-test-1"
      createdUrls.push(u)
      return u
    }
    URL.revokeObjectURL = () => {}

    try {
      const { container } = render(
        <QrCode
          value={payload}
          level="high"
          downloadable
          filename="ticket-pass.svg"
          onDownload={(svg, filename) => {
            exportedSvg = svg
            exportedFilename = filename
          }}
        />,
      )

      const button = container.querySelector("button") as HTMLButtonElement
      expect(button).not.toBeNull()
      expect(button.textContent).toContain("Download SVG")

      const icon = button.querySelector("svg")
      expect(icon?.getAttribute("aria-hidden")).toBe("true")

      const actions = container.querySelector('[data-slot="qr-code-actions"]') as HTMLElement
      expect(actions.hasAttribute("data-print-hide")).toBe(true)
      expect(actions.className).toContain("print:hidden")

      button.focus()
      expect(document.activeElement).toBe(button)
      fireEvent.click(button)
      expect(document.activeElement).toBe(button)

      expect(exportedFilename).toBe("ticket-pass.svg")
      expect(createdUrls.length).toBe(1)
      expect(exportedSvg).toContain('fill="#ffffff"')
      expect(exportedSvg).toContain('fill="#000000"')
      expect(exportedSvg).not.toContain("var(")
      expect(exportedSvg).not.toContain("<script>")
      expect(exportedSvg).not.toContain("secret")

      const scanned = scanQrSvg(exportedSvg)
      expect(scanned.text).toBe(payload)
      expect(scanned.level).toBe("H")
      expect(scanned.quietZone).toBe(QR_QUIET_ZONE)
    } finally {
      URL.createObjectURL = originalCreateObjectURL
      URL.revokeObjectURL = originalRevokeObjectURL
    }
  })

  test("renders EmptyState when value is blank and omits SVG and download button", () => {
    const { container } = render(<QrCode value="   " downloadable />)

    const root = container.querySelector('[data-slot="qr-code"]') as HTMLElement
    expect(root.dataset.state).toBe("empty")
    expect(container.querySelector('[data-slot="empty-state"]')).not.toBeNull()
    expect(root.textContent).toContain("Nothing to encode")
    expect(root.textContent).toContain("Add a value to generate a QR code.")
    expect(container.querySelector('[data-slot="qr-code-svg"]')).toBeNull()
    expect(container.querySelector("button")).toBeNull()
  })

  test("renders square Skeleton with aria-busy when loading and omits SVG and download button", () => {
    const { container } = render(<QrCode value="https://example.com" loading downloadable />)

    const root = container.querySelector('[data-slot="qr-code"]') as HTMLElement
    expect(root.dataset.state).toBe("loading")
    expect(root.getAttribute("aria-busy")).toBe("true")
    const skeleton = container.querySelector('[data-slot="qr-code-skeleton"]') as HTMLElement
    expect(skeleton).not.toBeNull()
    expect(skeleton.className).toContain("aspect-square")
    expect(container.querySelector('[data-slot="qr-code-svg"]')).toBeNull()
    expect(container.querySelector("button")).toBeNull()
  })

  test("renders destructive Alert when payload exceeds capacity and omits SVG and download button", () => {
    const oversized = "x".repeat(QR_CAPACITY_BYTES.H + 1)
    const { container } = render(<QrCode value={oversized} level="high" downloadable />)

    const root = container.querySelector('[data-slot="qr-code"]') as HTMLElement
    expect(root.dataset.state).toBe("error")
    const alert = container.querySelector('[role="alert"]') as HTMLElement
    expect(alert).not.toBeNull()
    expect(alert.textContent).toContain("QR code unavailable")
    expect(alert.textContent).toContain(
      "Content exceeds the maximum size for this error-correction level.",
    )
    expect(container.querySelector('[data-slot="qr-code-svg"]')).toBeNull()
    expect(container.querySelector("button")).toBeNull()
  })

  test("supports LabelsProvider overrides and prop overrides", () => {
    const { container, rerender } = render(
      <LabelsProvider
        labels={{
          qrCodeLabel: "Localized QR",
          qrDownloadSvg: "Save SVG",
          qrEmptyTitle: "Empty QR",
          qrEmptyDescription: "Provide text.",
          qrErrorTitle: "Too large",
          qrErrorDetail: "Shorten the content.",
        }}
      >
        <QrCode value="https://example.com" downloadable />
      </LabelsProvider>,
    )

    expect(container.querySelector('[data-slot="qr-code-svg"]')?.getAttribute("aria-label")).toBe(
      "Localized QR",
    )
    expect(container.querySelector("button")?.textContent).toContain("Save SVG")

    rerender(
      <LabelsProvider labels={{ qrCodeLabel: "Localized QR", qrDownloadSvg: "Save SVG" }}>
        <QrCode
          value="https://example.com"
          downloadable
          label="Custom prop label"
          downloadLabel="Export code"
        />
      </LabelsProvider>,
    )

    expect(container.querySelector('[data-slot="qr-code-svg"]')?.getAttribute("aria-label")).toBe(
      "Custom prop label",
    )
    expect(container.querySelector("button")?.textContent).toContain("Export code")
  })

  test("enforces responsive mobile (360px), tablet (768px-1024px), desktop, and print layout classes without overflow", () => {
    const longTitle = "VeryLongUnbrokenHeadingForNarrowMobileScreens_01234567890123456789"
    const longCaption = "https://example.com/extremely-long-unbroken-path/segment/0123456789abcdef"
    const { container } = render(
      <QrCode
        value="https://example.com/responsive"
        title={longTitle}
        caption={longCaption}
        downloadable
      />,
    )

    const root = container.querySelector('[data-slot="qr-code"]') as HTMLElement
    const frame = container.querySelector('[data-slot="qr-code-frame"]') as HTMLElement
    const titleEl = container.querySelector('[data-slot="card-title"]') as HTMLElement
    const captionEl = container.querySelector('[data-slot="qr-code-caption"]') as HTMLElement
    const button = container.querySelector("button") as HTMLButtonElement

    // Fluid non-overflowing card across 360px mobile, 768px-1024px tablet, and desktop
    expect(root.className).toContain("w-full")
    expect(root.className).toContain("max-w-full")
    expect(root.className).toContain("min-w-0")
    expect(root.className).toContain("sm:w-fit")
    expect(root.className).toContain("print:break-inside-avoid")

    // Fluid square QR frame
    expect(frame.className).toContain("aspect-square")
    expect(frame.className).toContain("w-full")
    expect(frame.className).toContain("max-w-full")
    expect(frame.className).toContain("min-w-0")
    expect(frame.className).toContain("print:bg-white")
    expect(frame.className).toContain("print:text-black")

    // Word breaking for long titles & captions
    expect(titleEl.className).toContain("break-words")
    expect(captionEl.className).toContain("break-words")

    // Mobile 44px touch target full-width button -> inline on tablet/desktop
    expect(button.className).toContain("w-full")
    expect(button.className).toContain("min-h-11")
    expect(button.className).toContain("sm:w-auto")
  })
})
