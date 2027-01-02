import { describe, expect, test } from "bun:test"
import fc from "fast-check"
import {
  analyzePixels,
  blurScore,
  brightnessScore,
  fingerprint,
  fingerprintDistance,
  fitWithin,
  MediaError,
  type Pixels,
  preparePhoto,
} from "../src/media"

/** Fixed sample: grey blocks from a small arithmetic pattern. */
function sample(width = 72, height = 64, lift = 0): Pixels {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const v = 20 + ((Math.floor((x * 9) / width) * 37 + Math.floor((y * 8) / height) * 71) % 180)
      data.set([v + lift, v + lift, v + lift, 255], (y * width + x) * 4)
    }
  return { data, width, height }
}

function soften({ data, width, height }: Pixels): Pixels {
  const out = new Uint8ClampedArray(data.length)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      for (let c = 0; c < 4; c++) {
        let sum = 0
        for (let dy = -2; dy <= 2; dy++)
          for (let dx = -2; dx <= 2; dx++) {
            const sx = Math.min(width - 1, Math.max(0, x + dx))
            const sy = Math.min(height - 1, Math.max(0, y + dy))
            sum += data[(sy * width + sx) * 4 + c] as number
          }
        out[(y * width + x) * 4 + c] = sum / 25
      }
  return { data: out, width, height }
}

const solid = (rgba: number[], width = 4, height = 4): Pixels => ({
  data: new Uint8ClampedArray(Array.from({ length: width * height }, () => rgba).flat()),
  width,
  height,
})

describe("fitWithin", () => {
  test("never upscales, stays inside the box and keeps proportions", () => {
    const side = fc.integer({ min: 1, max: 20000 })
    fc.assert(
      fc.property(side, side, side, side, (w, h, maxW, maxH) => {
        const out = fitWithin(w, h, maxW, maxH)
        expect(out.width).toBeLessThanOrEqual(Math.min(w, maxW))
        expect(out.height).toBeLessThanOrEqual(Math.min(h, maxH))
        const scale = Math.min(1, maxW / w, maxH / h)
        // within one pixel of the exact scaled size
        expect(Math.abs(out.width - w * scale)).toBeLessThan(1)
        expect(Math.abs(out.height - h * scale)).toBeLessThan(1)
      }),
    )
    expect(fitWithin(4000, 3000, 2048, 2048)).toEqual({ width: 2048, height: 1536 })
  })

  test("rejects sizes below one pixel", () => {
    expect(() => fitWithin(100, 100, 0, 100)).toThrow(RangeError)
    expect(() => fitWithin(100, 100, Number.NaN, 100)).toThrow(RangeError)
  })
})

describe("fingerprint", () => {
  test("is a stable 64-bit hex string for a fixed sample", () => {
    expect(fingerprint(sample())).toBe("0821441022881142")
    expect(fingerprint(sample(720, 640))).toBe(fingerprint(sample()))
  })

  test("distance counts differing bits", () => {
    expect(fingerprintDistance("0000000000000000", "0000000000000000")).toBe(0)
    expect(fingerprintDistance("0000000000000000", "ffffffffffffffff")).toBe(64)
    expect(fingerprintDistance("8000000000000001", "0000000000000003")).toBe(2)
    expect(() => fingerprintDistance("abc", "0000000000000000")).toThrow(RangeError)
  })

  test("a slightly lighter copy stays close, a mirrored one does not", () => {
    const base = sample()
    const mirrored = sample()
    for (let y = 0; y < base.height; y++)
      for (let x = 0; x < base.width; x++) {
        const from = (y * base.width + base.width - 1 - x) * 4
        mirrored.data.set(base.data.subarray(from, from + 4), (y * base.width + x) * 4)
      }
    expect(fingerprintDistance(fingerprint(base), fingerprint(sample(72, 64, 5)))).toBe(0)
    expect(fingerprintDistance(fingerprint(base), fingerprint(mirrored))).toBeGreaterThan(10)
  })
})

describe("scores", () => {
  test("blur score drops as an image is softened", () => {
    const sharp = sample()
    const soft = soften(sharp)
    expect(blurScore(soft)).toBeLessThan(blurScore(sharp))
    expect(blurScore(soften(soft))).toBeLessThan(blurScore(soft))
    expect(blurScore(solid([90, 90, 90, 255]))).toBe(0)
  })

  test("brightness score rises as an image gets lighter", () => {
    expect(brightnessScore(sample(72, 64, 40))).toBeGreaterThan(brightnessScore(sample()))
    expect(brightnessScore(solid([0, 0, 0, 255]))).toBe(0)
    expect(brightnessScore(solid([255, 255, 255, 255]))).toBe(1)
  })

  test("transparent pixels count as white", () => {
    expect(brightnessScore(solid([0, 0, 0, 0]))).toBe(1)
  })

  test("rejects a buffer that does not match its size", () => {
    expect(() => brightnessScore({ data: new Uint8Array(4), width: 2, height: 2 })).toThrow(
      RangeError,
    )
  })
})

describe("screenshot hint", () => {
  const screen = solid([240, 240, 240, 255], 90, 200)

  test("is off by default", () => {
    expect("screenshot" in analyzePixels(screen, { type: "image/png" })).toBe(false)
  })

  test("needs two of its three signals", () => {
    const hint = (pixels: Pixels, type: string) =>
      analyzePixels(pixels, { screenshotHint: true, type }).screenshot
    expect(hint(screen, "image/png")).toEqual({
      likely: true,
      signals: ["png", "flat-areas", "screen-shape"],
    })
    expect(hint(sample(80, 60), "image/jpeg")?.signals).toEqual(["flat-areas"])
    expect(hint(sample(80, 60), "image/jpeg")?.likely).toBe(false)
  })

  test("takes the shape from the original size when given", () => {
    const out = analyzePixels(solid([1, 2, 3, 255], 10, 10), {
      screenshotHint: true,
      width: 1170,
      height: 2532,
    })
    expect(out.screenshot?.signals).toContain("screen-shape")
  })
})

describe("errors", () => {
  const code = (p: Promise<unknown>) =>
    p.then(
      () => "resolved",
      (e) => (e instanceof MediaError ? e.code : String(e)),
    )

  test("a file that is not an image is unsupported", async () => {
    const pdf = new Blob(["%PDF"], { type: "application/pdf" })
    expect(await code(preparePhoto(pdf))).toBe("unsupported-format")
  })

  test("an image that cannot be decoded fails with decode-failed", async () => {
    const broken = new Blob(["nope"], { type: "image/jpeg" })
    expect(await code(preparePhoto(broken))).toBe("decode-failed")
  })

  test("an output type other than JPEG or WebP is unsupported", async () => {
    const png = new Blob([""], { type: "image/png" })
    expect(await code(preparePhoto(png, { type: "image/png" as "image/jpeg" }))).toBe(
      "unsupported-format",
    )
  })
})
