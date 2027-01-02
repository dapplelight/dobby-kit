// kit-lib's media module in real Chromium: no DOM emulator decodes or encodes images.
import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, test } from "@playwright/test"

const OUT = mkdtempSync(join(tmpdir(), "dobbykit-media-"))

test.beforeAll(() => {
  const source = join(import.meta.dirname, "../../../lib/src/media/index.ts")
  const done = spawnSync(
    "bun",
    ["build", source, "--outfile", join(OUT, "media.js"), "--target", "browser", "--format", "esm"],
    { encoding: "utf8" },
  )
  if (done.status !== 0) throw new Error(`bun build failed: ${done.stderr || done.error}`)
})
test.afterAll(() => rmSync(OUT, { recursive: true, force: true }))

test("exports real JPEG and WebP, scaled down and never up", async ({ page }) => {
  await page.route("http://media.test/**", (route) =>
    route.request().url().endsWith(".js")
      ? route.fulfill({ contentType: "text/javascript", body: readFileSync(join(OUT, "media.js")) })
      : route.fulfill({ contentType: "text/html", body: "<!doctype html>" }),
  )
  await page.goto("http://media.test/")

  const result = await page.evaluate(async () => {
    const url = "/media.js"
    const media: typeof import("../../../lib/src/media") = await import(url)
    const canvas = new OffscreenCanvas(1200, 800)
    const context = canvas.getContext("2d") as OffscreenCanvasRenderingContext2D
    context.fillStyle = "#000"
    context.fillRect(0, 0, 600, 800) // left half black, right half transparent
    const png = await canvas.convertToBlob({ type: "image/png" })

    const read = async (options: Parameters<typeof media.preparePhoto>[1]) => {
      const out = await media.preparePhoto(png, options)
      const head = new Uint8Array(await out.blob.slice(0, 12).arrayBuffer())
      const bitmap = await createImageBitmap(out.blob)
      const check = new OffscreenCanvas(bitmap.width, bitmap.height).getContext(
        "2d",
      ) as OffscreenCanvasRenderingContext2D
      check.drawImage(bitmap, 0, 0)
      const right = check.getImageData(bitmap.width - 2, 2, 1, 1).data
      return {
        type: out.blob.type,
        magic: String.fromCharCode(...head),
        size: [out.width, out.height],
        decoded: [bitmap.width, bitmap.height],
        right: [right[0], right[3]],
      }
    }
    const broken = await media
      .preparePhoto(new Blob(["nope"], { type: "image/jpeg" }))
      .catch((e) => e.code)
    return {
      jpeg: await read({ maxWidth: 300, maxHeight: 300 }),
      webp: await read({ type: "image/webp", maxWidth: 5000, maxHeight: 5000 }),
      analysis: await media.analyzePhoto(png, { screenshotHint: true }),
      broken,
    }
  })

  expect(result.jpeg.type).toBe("image/jpeg")
  expect(result.jpeg.magic.startsWith("\xff\xd8\xff")).toBe(true)
  expect(result.jpeg.size).toEqual([300, 200])
  expect(result.jpeg.decoded).toEqual([300, 200])
  expect(result.jpeg.right[0]).toBeGreaterThan(250) // transparent became white
  expect(result.webp.type).toBe("image/webp")
  expect(result.webp.magic).toMatch(/^RIFF[\s\S]{4}WEBP$/)
  expect(result.webp.decoded).toEqual([1200, 800])
  expect(result.webp.right[1]).toBe(0) // alpha kept
  expect(result.analysis.fingerprint).toMatch(/^[0-9a-f]{16}$/)
  expect([result.analysis.width, result.analysis.height]).toEqual([1200, 800])
  expect(result.analysis.brightness).toBeCloseTo(0.5, 1)
  expect(result.analysis.screenshot?.likely).toBe(true)
  expect(result.broken).toBe("decode-failed")
})
