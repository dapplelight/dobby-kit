// Pure pixel analysis: no DOM, no decoding. Takes RGBA bytes (an ImageData works).

export interface Pixels {
  data: Uint8Array | Uint8ClampedArray
  width: number
  height: number
}

export interface ScreenshotHint {
  /** True when at least two signals match. A hint, never proof. */
  likely: boolean
  signals: ("png" | "flat-areas" | "screen-shape")[]
}

export interface AnalyzeOptions {
  /** Off by default. */
  screenshotHint?: boolean
  /** MIME type of the source file, for the screenshot hint. */
  type?: string
  /** Size of the original, when `pixels` is a scaled-down copy. */
  width?: number
  height?: number
}

export interface PixelAnalysis {
  /** 64-bit difference hash, 16 hex characters. */
  fingerprint: string
  /** Sharpness: lower means blurrier. */
  blur: number
  /** Mean luma, 0 (black) to 1 (white). */
  brightness: number
  screenshot?: ScreenshotHint
}

/** Longest side of the grid every score is computed on. */
export const ANALYSIS_SIZE = 256

export function fitWithin(width: number, height: number, maxWidth: number, maxHeight: number) {
  for (const n of [width, height, maxWidth, maxHeight])
    if (!(n >= 1)) throw new RangeError(`media: size must be at least 1, got ${n}`)
  const scale = Math.min(1, Math.floor(maxWidth) / width, Math.floor(maxHeight) / height)
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

interface Gray {
  v: Float64Array
  width: number
  height: number
}

/** Box-average `at(x, y)` onto a width x height grid, at most `samples` squared per cell. */
function resample(
  at: (x: number, y: number) => number,
  from: { width: number; height: number },
  width: number,
  height: number,
  samples: number,
): Gray {
  const v = new Float64Array(width * height)
  const span = (i: number, src: number, dst: number) => {
    const start = Math.floor((i * src) / dst)
    const end = Math.max(start + 1, Math.floor(((i + 1) * src) / dst))
    // ponytail: skips pixels on very large inputs (can alias); scale down first for exact averages.
    return { start, end, step: Math.ceil((end - start) / samples) }
  }
  for (let y = 0; y < height; y++) {
    const row = span(y, from.height, height)
    for (let x = 0; x < width; x++) {
      const col = span(x, from.width, width)
      let sum = 0
      let n = 0
      for (let sy = row.start; sy < row.end; sy += row.step)
        for (let sx = col.start; sx < col.end; sx += col.step) {
          sum += at(sx, sy)
          n++
        }
      v[y * width + x] = sum / n
    }
  }
  return { v, width, height }
}

/** Luma over a white background, no larger than ANALYSIS_SIZE on either side. */
function grayscale({ data, width, height }: Pixels): Gray {
  if (!(width >= 1 && height >= 1) || data.length !== width * height * 4)
    throw new RangeError("media: pixels must be RGBA bytes matching width and height")
  const size = fitWithin(width, height, ANALYSIS_SIZE, ANALYSIS_SIZE)
  const luma = (x: number, y: number) => {
    const i = (y * width + x) * 4
    const alpha = (data[i + 3] as number) / 255
    const y601 =
      (299 * (data[i] as number) + 587 * (data[i + 1] as number) + 114 * (data[i + 2] as number)) /
      1000
    return Math.round(y601 * alpha + 255 * (1 - alpha))
  }
  return resample(luma, { width, height }, size.width, size.height, 4)
}

function hash(gray: Gray): string {
  // Every pixel: the grid is already small, and skipping here makes resized copies drift.
  const at = (x: number, y: number) => gray.v[y * gray.width + x] as number
  const small = resample(at, gray, 9, 8, ANALYSIS_SIZE)
  let bits = 0n
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++) {
      const left = Math.round(small.v[y * 9 + x] as number)
      const right = Math.round(small.v[y * 9 + x + 1] as number)
      bits = (bits << 1n) | (left > right ? 1n : 0n)
    }
  return bits.toString(16).padStart(16, "0")
}

/** Variance of the 4-neighbour Laplacian. */
function sharpness({ v, width, height }: Gray): number {
  let sum = 0
  let squares = 0
  let n = 0
  for (let y = 1; y < height - 1; y++)
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x
      const l =
        (v[i - 1] as number) +
        (v[i + 1] as number) +
        (v[i - width] as number) +
        (v[i + width] as number) -
        4 * (v[i] as number)
      sum += l
      squares += l * l
      n++
    }
  return n ? squares / n - (sum / n) ** 2 : 0
}

const mean = ({ v }: Gray) => v.reduce((a, b) => a + b, 0) / v.length / 255

export const fingerprint = (pixels: Pixels): string => hash(grayscale(pixels))
export const blurScore = (pixels: Pixels): number => sharpness(grayscale(pixels))
export const brightnessScore = (pixels: Pixels): number => mean(grayscale(pixels))

/** Number of differing bits, 0 to 64. */
export function fingerprintDistance(a: string, b: string): number {
  for (const f of [a, b])
    if (!/^[0-9a-f]{16}$/i.test(f)) throw new RangeError("media: fingerprint must be 16 hex digits")
  return (BigInt(`0x${a}`) ^ BigInt(`0x${b}`)).toString(2).replaceAll("0", "").length
}

function hint(gray: Gray, options: AnalyzeOptions, pixels: Pixels): ScreenshotHint {
  const signals: ScreenshotHint["signals"] = []
  if (options.type === "image/png") signals.push("png")
  let flat = 0
  let pairs = 0
  for (let y = 0; y < gray.height; y++)
    for (let x = 1; x < gray.width; x++) {
      const i = y * gray.width + x
      if (Math.abs((gray.v[i] as number) - (gray.v[i - 1] as number)) < 1) flat++
      pairs++
    }
  if (pairs && flat / pairs >= 0.6) signals.push("flat-areas")
  const w = options.width ?? pixels.width
  const h = options.height ?? pixels.height
  if (Math.max(w, h) / Math.min(w, h) >= 1.6) signals.push("screen-shape")
  return { likely: signals.length >= 2, signals }
}

export function analyzePixels(pixels: Pixels, options: AnalyzeOptions = {}): PixelAnalysis {
  const gray = grayscale(pixels)
  const result: PixelAnalysis = {
    fingerprint: hash(gray),
    blur: sharpness(gray),
    brightness: mean(gray),
  }
  if (options.screenshotHint) result.screenshot = hint(gray, options, pixels)
  return result
}
