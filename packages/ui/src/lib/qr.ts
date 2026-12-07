/**
 * Pure-TypeScript ISO/IEC 18004 (QR Code Model 2) encoder and SVG serializer.
 *
 * Supports UTF-8 byte-mode encoding across versions 1–40 and all four
 * error-correction levels (L, M, Q, H), with automatic minimum-version
 * selection, all eight mask patterns evaluated with standard penalty scoring,
 * and a four-module quiet zone for reliable scanning and printing.
 */

export type QrErrorCorrectionCode = "L" | "M" | "Q" | "H"
export type QrErrorCorrectionName = "low" | "medium" | "quartile" | "high"
export type QrErrorCorrectionLevel = QrErrorCorrectionCode | QrErrorCorrectionName

/** Standard 4-module quiet zone required by ISO/IEC 18004. */
export const QR_QUIET_ZONE = 4

/**
 * Maximum byte-mode payload per error-correction level (Version 40, ASCII / ISO-8859-1).
 * Non-ASCII UTF-8 payloads emit a 12-bit UTF-8 ECI header (ECI 26), reducing
 * Version 40 capacity by 1 byte per level (2952 / 2330 / 1662 / 1272).
 */
export const QR_CAPACITY_BYTES: Readonly<Record<QrErrorCorrectionCode, number>> = {
  L: 2953,
  M: 2331,
  Q: 1663,
  H: 1273,
}

export interface QrMatrix {
  /** QR version (1–40). */
  readonly version: number
  /** Matrix width and height in modules, excluding the quiet zone. */
  readonly size: number
  /** Normalized error-correction level code. */
  readonly level: QrErrorCorrectionCode
  /** Selected mask pattern (0–7). */
  readonly mask: number
  /** Row-major module buffer (`1` = dark module, `0` = light module). */
  readonly modules: Uint8Array
}

export class QrCapacityError extends Error {
  readonly byteLength: number
  readonly maxBytes: number
  readonly level: QrErrorCorrectionCode

  constructor(byteLength: number, maxBytes: number, level: QrErrorCorrectionCode) {
    super(
      `QR payload is ${byteLength} bytes, which exceeds the ${maxBytes}-byte limit for error-correction level ${level}.`,
    )
    this.name = "QrCapacityError"
    this.byteLength = byteLength
    this.maxBytes = maxBytes
    this.level = level
  }
}

const LEVEL_MAP: Record<QrErrorCorrectionLevel, QrErrorCorrectionCode> = {
  L: "L",
  M: "M",
  Q: "Q",
  H: "H",
  low: "L",
  medium: "M",
  quartile: "Q",
  high: "H",
}

const FORMAT_BITS: Record<QrErrorCorrectionCode, number> = {
  L: 1,
  M: 0,
  Q: 3,
  H: 2,
}

// ISO/IEC 18004 Table 9: EC codewords per block for versions 1..40 (index 0 unused).
const ECC_CODEWORDS_PER_BLOCK: Record<QrErrorCorrectionCode, readonly number[]> = {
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

// ISO/IEC 18004 Table 9: number of EC blocks for versions 1..40 (index 0 unused).
const NUM_EC_BLOCKS: Record<QrErrorCorrectionCode, readonly number[]> = {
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

export function normalizeErrorCorrectionLevel(
  level: QrErrorCorrectionLevel = "medium",
): QrErrorCorrectionCode {
  return LEVEL_MAP[level]
}

export function getAlignmentPatternPositions(version: number): number[] {
  if (version === 1) return []
  const count = Math.floor(version / 7) + 2
  const size = 17 + 4 * version
  const step = version === 32 ? 26 : Math.ceil((size - 13) / (2 * count - 2)) * 2
  const result = [6]
  for (let pos = size - 7; result.length < count; pos -= step) {
    result.splice(1, 0, pos)
  }
  return result
}

function getNumRawDataModules(version: number): number {
  let result = (16 * version + 128) * version + 64
  if (version >= 2) {
    const numAlign = Math.floor(version / 7) + 2
    result -= (25 * numAlign - 10) * numAlign - 55
    if (version >= 7) result -= 36
  }
  return result
}

function getNumDataCodewords(version: number, level: QrErrorCorrectionCode): number {
  const eccPerBlock = ECC_CODEWORDS_PER_BLOCK[level][version] ?? 0
  const numBlocks = NUM_EC_BLOCKS[level][version] ?? 0
  return Math.floor(getNumRawDataModules(version) / 8) - eccPerBlock * numBlocks
}

function gfMultiply(x: number, y: number): number {
  let z = 0
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d)
    z ^= ((y >>> i) & 1) * x
  }
  return z
}

function reedSolomonGenerator(degree: number): Uint8Array {
  const result = new Uint8Array(degree)
  result[degree - 1] = 1
  let root = 1
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      const cur = result[j] ?? 0
      result[j] = gfMultiply(cur, root)
      if (j + 1 < degree) {
        result[j] = (result[j] ?? 0) ^ (result[j + 1] ?? 0)
      }
    }
    root = gfMultiply(root, 0x02)
  }
  return result
}

function reedSolomonRemainder(data: Uint8Array, divisor: Uint8Array): Uint8Array {
  const result = new Uint8Array(divisor.length)
  for (const byte of data) {
    const factor = byte ^ (result[0] ?? 0)
    result.copyWithin(0, 1)
    result[result.length - 1] = 0
    for (let i = 0; i < divisor.length; i++) {
      result[i] = (result[i] ?? 0) ^ gfMultiply(divisor[i] ?? 0, factor)
    }
  }
  return result
}

const ECI_MODE_INDICATOR = 0b0111
const BYTE_MODE_INDICATOR = 0b0100
const UTF8_ECI_ASSIGNMENT = 26
const UTF8_ECI_HEADER_BITS = 12

function needsUtf8Eci(bytes: Uint8Array): boolean {
  for (const byte of bytes) {
    if (byte >= 0x80) return true
  }
  return false
}

function getSegmentHeaderBits(version: number, useUtf8Eci: boolean): number {
  return (useUtf8Eci ? UTF8_ECI_HEADER_BITS : 0) + 4 + (version < 10 ? 8 : 16)
}

function getMaxByteCapacity(
  version: number,
  level: QrErrorCorrectionCode,
  useUtf8Eci: boolean,
): number {
  const capacityBits = getNumDataCodewords(version, level) * 8
  return Math.floor((capacityBits - getSegmentHeaderBits(version, useUtf8Eci)) / 8)
}

function buildDataCodewords(
  bytes: Uint8Array,
  version: number,
  level: QrErrorCorrectionCode,
  useUtf8Eci: boolean,
): Uint8Array {
  const dataCapacity = getNumDataCodewords(version, level)
  const capacityBits = dataCapacity * 8
  const bits: number[] = []
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) {
      bits.push((val >>> i) & 1)
    }
  }

  if (useUtf8Eci) {
    // ECI mode indicator (0111) + UTF-8 assignment number (26 = 00011010)
    pushBits(ECI_MODE_INDICATOR, 4)
    pushBits(UTF8_ECI_ASSIGNMENT, 8)
  }

  // Byte mode indicator (0100) + character count indicator (8 bits for v1–9, 16 bits for v10–40)
  pushBits(BYTE_MODE_INDICATOR, 4)
  pushBits(bytes.length, version < 10 ? 8 : 16)
  for (const b of bytes) {
    pushBits(b, 8)
  }

  // Terminator (up to 4 zero bits)
  const terminatorLen = Math.min(4, capacityBits - bits.length)
  pushBits(0, terminatorLen)

  // Pad to byte boundary
  while (bits.length % 8 !== 0) {
    bits.push(0)
  }

  // Pack bits into bytes and add alternating pad bytes (0xEC, 0x11)
  const codewords = new Uint8Array(dataCapacity)
  let byteIndex = 0
  for (let i = 0; i < bits.length; i += 8) {
    let val = 0
    for (let j = 0; j < 8; j++) {
      val = (val << 1) | (bits[i + j] ?? 0)
    }
    codewords[byteIndex++] = val
  }
  for (let pad = 0xec; byteIndex < dataCapacity; pad ^= 0xec ^ 0x11) {
    codewords[byteIndex++] = pad
  }
  return codewords
}

function addEccAndInterleave(
  data: Uint8Array,
  version: number,
  level: QrErrorCorrectionCode,
): Uint8Array {
  const numBlocks = NUM_EC_BLOCKS[level][version] ?? 1
  const blockEccLen = ECC_CODEWORDS_PER_BLOCK[level][version] ?? 0
  const rawCodewords = Math.floor(getNumRawDataModules(version) / 8)
  const numShortBlocks = numBlocks - (rawCodewords % numBlocks)
  const shortBlockLen = Math.floor(rawCodewords / numBlocks)

  const blocks: Uint8Array[] = []
  const generator = reedSolomonGenerator(blockEccLen)
  let offset = 0
  for (let i = 0; i < numBlocks; i++) {
    const dataLen = shortBlockLen - blockEccLen + (i < numShortBlocks ? 0 : 1)
    const dat = data.subarray(offset, offset + dataLen)
    offset += dataLen
    const ecc = reedSolomonRemainder(dat, generator)
    const block = new Uint8Array(shortBlockLen + 1)
    block.set(dat, 0)
    block.set(ecc, shortBlockLen - blockEccLen + 1)
    blocks.push(block)
  }

  const result = new Uint8Array(rawCodewords)
  let out = 0
  const maxDataLen = shortBlockLen - blockEccLen + 1
  for (let i = 0; i < maxDataLen; i++) {
    for (let j = 0; j < blocks.length; j++) {
      if (i !== shortBlockLen - blockEccLen || j >= numShortBlocks) {
        result[out++] = blocks[j]?.[i] ?? 0
      }
    }
  }
  for (let i = 0; i < blockEccLen; i++) {
    for (let j = 0; j < blocks.length; j++) {
      result[out++] = blocks[j]?.[maxDataLen + i] ?? 0
    }
  }
  return result
}

function applyMaskPredicate(mask: number, row: number, col: number): boolean {
  switch (mask) {
    case 0:
      return (row + col) % 2 === 0
    case 1:
      return row % 2 === 0
    case 2:
      return col % 3 === 0
    case 3:
      return (row + col) % 3 === 0
    case 4:
      return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0
    case 5:
      return ((row * col) % 2) + ((row * col) % 3) === 0
    case 6:
      return (((row * col) % 2) + ((row * col) % 3)) % 2 === 0
    case 7:
      return (((row + col) % 2) + ((row * col) % 3)) % 2 === 0
    default:
      return false
  }
}

function drawFunctionPatterns(
  version: number,
  size: number,
  modules: Uint8Array,
  isFunction: Uint8Array,
): void {
  const setFn = (row: number, col: number, dark: boolean) => {
    const idx = row * size + col
    modules[idx] = dark ? 1 : 0
    isFunction[idx] = 1
  }

  // Timing patterns
  for (let i = 0; i < size; i++) {
    setFn(6, i, i % 2 === 0)
    setFn(i, 6, i % 2 === 0)
  }

  // Three finder patterns + 1-module white separators
  const drawFinder = (centerRow: number, centerCol: number) => {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const r = centerRow + dy
        const c = centerCol + dx
        if (r >= 0 && r < size && c >= 0 && c < size) {
          const dist = Math.max(Math.abs(dx), Math.abs(dy))
          setFn(r, c, dist !== 2 && dist !== 4)
        }
      }
    }
  }
  drawFinder(3, 3)
  drawFinder(3, size - 4)
  drawFinder(size - 4, 3)

  // Alignment patterns
  const alignPos = getAlignmentPatternPositions(version)
  const numAlign = alignPos.length
  for (let i = 0; i < numAlign; i++) {
    for (let j = 0; j < numAlign; j++) {
      if (
        (i === 0 && j === 0) ||
        (i === 0 && j === numAlign - 1) ||
        (i === numAlign - 1 && j === 0)
      ) {
        continue
      }
      const cr = alignPos[i] ?? 0
      const cc = alignPos[j] ?? 0
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          setFn(cr + dy, cc + dx, Math.max(Math.abs(dx), Math.abs(dy)) !== 1)
        }
      }
    }
  }

  // Reserve format info modules (overwritten once mask is chosen)
  drawFormatBits(size, modules, isFunction, "M", 0)

  // Version info for version >= 7
  if (version >= 7) {
    let rem = version
    for (let i = 0; i < 12; i++) {
      rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25)
    }
    const bits = (version << 12) | rem
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >>> i) & 1) !== 0
      const a = size - 11 + (i % 3)
      const b = Math.floor(i / 3)
      setFn(b, a, dark)
      setFn(a, b, dark)
    }
  }
}

function drawFormatBits(
  size: number,
  modules: Uint8Array,
  isFunction: Uint8Array,
  level: QrErrorCorrectionCode,
  mask: number,
): void {
  const data = (FORMAT_BITS[level] << 3) | mask
  let rem = data
  for (let i = 0; i < 10; i++) {
    rem = (rem << 1) ^ ((rem >>> 9) * 0x537)
  }
  const bits = ((data << 10) | rem) ^ 0x5412

  const setFn = (row: number, col: number, dark: boolean) => {
    const idx = row * size + col
    modules[idx] = dark ? 1 : 0
    isFunction[idx] = 1
  }

  // First copy (top-left)
  for (let i = 0; i <= 5; i++) setFn(i, 8, ((bits >>> i) & 1) !== 0)
  setFn(7, 8, ((bits >>> 6) & 1) !== 0)
  setFn(8, 8, ((bits >>> 7) & 1) !== 0)
  setFn(8, 7, ((bits >>> 8) & 1) !== 0)
  for (let i = 9; i < 15; i++) setFn(8, 14 - i, ((bits >>> i) & 1) !== 0)

  // Second copy (top-right and bottom-left)
  for (let i = 0; i < 8; i++) setFn(8, size - 1 - i, ((bits >>> i) & 1) !== 0)
  for (let i = 8; i < 15; i++) setFn(size - 15 + i, 8, ((bits >>> i) & 1) !== 0)
  // Always-dark module
  setFn(size - 8, 8, true)
}

function drawCodewords(
  size: number,
  modules: Uint8Array,
  isFunction: Uint8Array,
  codewords: Uint8Array,
): void {
  let bitIndex = 0
  const totalBits = codewords.length * 8
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const col = right - j
        const upward = ((right + 1) & 2) === 0
        const row = upward ? size - 1 - vert : vert
        const idx = row * size + col
        if (!isFunction[idx] && bitIndex < totalBits) {
          modules[idx] = ((codewords[bitIndex >>> 3] ?? 0) >>> (7 - (bitIndex & 7))) & 1
          bitIndex++
        }
      }
    }
  }
}

function toggleMask(size: number, modules: Uint8Array, isFunction: Uint8Array, mask: number): void {
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const idx = r * size + c
      if (!isFunction[idx] && applyMaskPredicate(mask, r, c)) {
        modules[idx] = (modules[idx] ?? 0) ^ 1
      }
    }
  }
}

function finderPenaltyCountPatterns(runHistory: number[], size: number): number {
  const n = runHistory[1] ?? 0
  const core =
    n > 0 &&
    runHistory[2] === n &&
    runHistory[3] === n * 3 &&
    runHistory[4] === n &&
    runHistory[5] === n
  return (
    (core && (runHistory[0] ?? 0) >= n * 4 && (runHistory[6] ?? 0) >= n ? 1 : 0) +
    (core && (runHistory[6] ?? 0) >= n * 4 && (runHistory[0] ?? 0) >= n ? 1 : 0) +
    (size < 0 ? 0 : 0)
  )
}

function finderPenaltyTerminateAndCount(
  currentRunColor: boolean,
  currentRunLength: number,
  runHistory: number[],
  size: number,
): number {
  if (currentRunColor) {
    finderPenaltyAddHistory(currentRunLength, runHistory, size)
    currentRunLength = 0
  }
  currentRunLength += size
  finderPenaltyAddHistory(currentRunLength, runHistory, size)
  return finderPenaltyCountPatterns(runHistory, size)
}

function finderPenaltyAddHistory(
  currentRunLength: number,
  runHistory: number[],
  size: number,
): void {
  if (runHistory[0] === 0) currentRunLength += size
  runHistory.pop()
  runHistory.unshift(currentRunLength)
}

function computePenaltyScore(size: number, modules: Uint8Array): number {
  let score = 0

  // Rule 1 & Rule 3: horizontal runs
  for (let r = 0; r < size; r++) {
    let runColor = false
    let runX = 0
    const runHistory = [0, 0, 0, 0, 0, 0, 0]
    for (let c = 0; c < size; c++) {
      const dark = modules[r * size + c] === 1
      if (dark === runColor) {
        runX++
        if (runX === 5) score += 3
        else if (runX > 5) score += 1
      } else {
        finderPenaltyAddHistory(runX, runHistory, size)
        if (!runColor) score += finderPenaltyCountPatterns(runHistory, size) * 40
        runColor = dark
        runX = 1
      }
    }
    score += finderPenaltyTerminateAndCount(runColor, runX, runHistory, size) * 40
  }

  // Rule 1 & Rule 3: vertical runs
  for (let c = 0; c < size; c++) {
    let runColor = false
    let runY = 0
    const runHistory = [0, 0, 0, 0, 0, 0, 0]
    for (let r = 0; r < size; r++) {
      const dark = modules[r * size + c] === 1
      if (dark === runColor) {
        runY++
        if (runY === 5) score += 3
        else if (runY > 5) score += 1
      } else {
        finderPenaltyAddHistory(runY, runHistory, size)
        if (!runColor) score += finderPenaltyCountPatterns(runHistory, size) * 40
        runColor = dark
        runY = 1
      }
    }
    score += finderPenaltyTerminateAndCount(runColor, runY, runHistory, size) * 40
  }

  // Rule 2: 2x2 blocks of same color
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const color = modules[r * size + c]
      if (
        color === modules[r * size + c + 1] &&
        color === modules[(r + 1) * size + c] &&
        color === modules[(r + 1) * size + c + 1]
      ) {
        score += 3
      }
    }
  }

  // Rule 4: balance of dark and light modules
  let darkCount = 0
  for (let i = 0; i < modules.length; i++) {
    if (modules[i] === 1) darkCount++
  }
  const total = size * size
  const k = Math.ceil(Math.abs(darkCount * 20 - total * 10) / total) - 1
  score += Math.max(0, k) * 10

  return score
}

/**
 * Encode a UTF-8 string into an ISO/IEC 18004 QR Code matrix.
 * Throws `QrCapacityError` if the encoded byte length exceeds version 40 capacity.
 */
export function encodeQr(value: string, level: QrErrorCorrectionLevel = "medium"): QrMatrix {
  const ecc = normalizeErrorCorrectionLevel(level)
  const bytes = new TextEncoder().encode(value)
  const useUtf8Eci = needsUtf8Eci(bytes)
  const maxBytes = getMaxByteCapacity(40, ecc, useUtf8Eci)
  if (bytes.length > maxBytes) {
    throw new QrCapacityError(bytes.length, maxBytes, ecc)
  }

  let version = 1
  for (; version <= 40; version++) {
    const headerBits = getSegmentHeaderBits(version, useUtf8Eci)
    const dataBits = bytes.length * 8
    const capacityBits = getNumDataCodewords(version, ecc) * 8
    if (headerBits + dataBits <= capacityBits) {
      break
    }
  }
  if (version > 40) {
    throw new QrCapacityError(bytes.length, maxBytes, ecc)
  }

  const size = 17 + 4 * version
  const modules = new Uint8Array(size * size)
  const isFunction = new Uint8Array(size * size)

  drawFunctionPatterns(version, size, modules, isFunction)
  const dataCodewords = buildDataCodewords(bytes, version, ecc, useUtf8Eci)
  const allCodewords = addEccAndInterleave(dataCodewords, version, ecc)
  drawCodewords(size, modules, isFunction, allCodewords)

  let bestMask = 0
  let bestPenalty = Number.POSITIVE_INFINITY
  for (let mask = 0; mask < 8; mask++) {
    toggleMask(size, modules, isFunction, mask)
    drawFormatBits(size, modules, isFunction, ecc, mask)
    const penalty = computePenaltyScore(size, modules)
    if (penalty < bestPenalty) {
      bestPenalty = penalty
      bestMask = mask
    }
    toggleMask(size, modules, isFunction, mask)
  }

  toggleMask(size, modules, isFunction, bestMask)
  drawFormatBits(size, modules, isFunction, ecc, bestMask)

  return {
    version,
    size,
    level: ecc,
    mask: bestMask,
    modules,
  }
}

/**
 * Convert a QR matrix into a compact SVG path (`M x y h w v 1 h -w z`) offset by `quietZone`.
 * Adjacent horizontal dark modules are merged into a single run to keep markup small.
 */
export function qrMatrixToPath(matrix: QrMatrix, quietZone = QR_QUIET_ZONE): string {
  const { size, modules } = matrix
  const parts: string[] = []
  for (let r = 0; r < size; r++) {
    let c = 0
    while (c < size) {
      if (modules[r * size + c] === 1) {
        const start = c
        while (c < size && modules[r * size + c] === 1) {
          c++
        }
        const run = c - start
        parts.push(`M${start + quietZone} ${r + quietZone}h${run}v1h-${run}z`)
      } else {
        c++
      }
    }
  }
  return parts.join("")
}

export interface RenderQrSvgOptions {
  /** Quiet zone in modules around the matrix (minimum 4 recommended; defaults to 4). */
  quietZone?: number
  /** Explicit foreground color for standalone export (defaults to `#000000`). */
  foreground?: string
  /** Explicit background color for standalone export (defaults to `#ffffff`). */
  background?: string
  /** Output width/height in pixels for the standalone SVG attribute (defaults to `256`). */
  size?: number
}

/**
 * Serialize a QR matrix as a standalone, printable SVG string with explicit
 * high-contrast colors, an intact quiet zone, no CSS variables, and no payload
 * text interpolated into the markup.
 */
export function renderQrSvg(matrix: QrMatrix, options: RenderQrSvgOptions = {}): string {
  const quietZone = Math.max(QR_QUIET_ZONE, Math.floor(options.quietZone ?? QR_QUIET_ZONE))
  const foreground = options.foreground ?? "#000000"
  const background = options.background ?? "#ffffff"
  const dimension = matrix.size + quietZone * 2
  const pixelSize = Math.max(dimension, Math.floor(options.size ?? 256))
  const pathData = qrMatrixToPath(matrix, quietZone)

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dimension} ${dimension}" width="${pixelSize}" height="${pixelSize}" shape-rendering="crispEdges">`,
    `<rect width="${dimension}" height="${dimension}" fill="${background}"/>`,
    `<path d="${pathData}" fill="${foreground}"/>`,
    "</svg>",
  ].join("")
}
