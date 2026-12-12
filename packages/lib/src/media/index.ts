// Photo preparation in the browser (window or worker). Browser APIs are only
// touched inside the functions, so importing this anywhere is safe.
import { ANALYSIS_SIZE, analyzePixels, fitWithin, type PixelAnalysis } from "./analyze"

export {
  type AnalyzeOptions,
  analyzePixels,
  blurScore,
  brightnessScore,
  fingerprint,
  fingerprintDistance,
  fitWithin,
  type PixelAnalysis,
  type Pixels,
  type ScreenshotHint,
} from "./analyze"

export type MediaErrorCode = "unsupported-format" | "decode-failed" | "encode-failed"

export class MediaError extends Error {
  readonly code: MediaErrorCode
  constructor(code: MediaErrorCode, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = "MediaError"
    this.code = code
  }
}

export interface PrepareOptions {
  /** Default 2048. */
  maxWidth?: number
  /** Default 2048. */
  maxHeight?: number
  /** Default "image/jpeg". */
  type?: "image/jpeg" | "image/webp"
  /** 0 to 1, default 0.85. */
  quality?: number
}

async function decode(file: Blob): Promise<ImageBitmap> {
  if (file.type && !file.type.startsWith("image/"))
    throw new MediaError("unsupported-format", `media: not an image: ${file.type}`)
  try {
    // from-image applies the EXIF rotation; an animated file yields one still frame.
    return await createImageBitmap(file, { imageOrientation: "from-image" })
  } catch (cause) {
    throw new MediaError("decode-failed", "media: could not decode the image", { cause })
  }
}

function draw(bitmap: ImageBitmap, width: number, height: number, background?: string) {
  const canvas = new OffscreenCanvas(width, height)
  const context = canvas.getContext("2d")
  if (!context) throw new MediaError("encode-failed", "media: no 2d canvas")
  if (background) {
    context.fillStyle = background
    context.fillRect(0, 0, width, height)
  }
  context.imageSmoothingQuality = "high"
  context.drawImage(bitmap, 0, 0, width, height)
  return { canvas, context }
}

/** Re-encode a photo as JPEG or WebP, scaled down to fit. Never upscales. */
export async function preparePhoto(
  file: Blob,
  { maxWidth = 2048, maxHeight = 2048, type = "image/jpeg", quality = 0.85 }: PrepareOptions = {},
): Promise<{ blob: Blob; width: number; height: number }> {
  if (type !== "image/jpeg" && type !== "image/webp")
    throw new MediaError("unsupported-format", `media: cannot export ${type}`)
  const bitmap = await decode(file)
  try {
    const size = fitWithin(bitmap.width, bitmap.height, maxWidth, maxHeight)
    // JPEG has no alpha: without a background, transparent areas turn black.
    const background = type === "image/jpeg" ? "#fff" : undefined
    const { canvas } = draw(bitmap, size.width, size.height, background)
    let blob: Blob
    try {
      blob = await canvas.convertToBlob({ type, quality })
    } catch (cause) {
      throw new MediaError("encode-failed", "media: could not encode the image", { cause })
    }
    // A browser that cannot encode a type silently returns PNG.
    if (blob.type !== type)
      throw new MediaError("unsupported-format", `media: this browser cannot export ${type}`)
    return { blob, ...size }
  } finally {
    bitmap.close()
  }
}

/** Fingerprint and scores for one photo. `width` and `height` are after EXIF rotation. */
export async function analyzePhoto(
  file: Blob,
  options: { screenshotHint?: boolean } = {},
): Promise<PixelAnalysis & { width: number; height: number }> {
  const bitmap = await decode(file)
  try {
    const { width, height } = bitmap
    const size = fitWithin(width, height, ANALYSIS_SIZE, ANALYSIS_SIZE)
    const { context } = draw(bitmap, size.width, size.height, "#fff")
    const pixels = context.getImageData(0, 0, size.width, size.height)
    const analysis = analyzePixels(pixels, {
      screenshotHint: options.screenshotHint,
      type: file.type,
      width,
      height,
    })
    return { ...analysis, width, height }
  } finally {
    bitmap.close()
  }
}
