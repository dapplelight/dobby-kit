// Visual QA compare (dev-only, never published): `bun run qa:compare <before-run> <after-run>`.
// Takes two `bun run qa` run folders and compares their screenshots pixel by pixel, zero tolerance,
// on a Playwright canvas (no image library). Writes <after-run>/compare/report.md and one PNG per
// differing shot: before, after, difference. See CONTRIBUTING.md, "Visual QA".
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join, resolve, sep } from "node:path"
import type { Browser, Page } from "../../packages/test/node_modules/@playwright/test"
import { type Entry, esc, SHEET_STYLE, where } from "./sheets"

const ROOT = resolve(import.meta.dir, "../..")
const USAGE = "Usage: bun run qa:compare <before-run> <after-run>"

function fail(code: number, msg: string): never {
  console.error(msg)
  process.exit(code)
}

const key = (e: Entry) => `${e.item}__${e.theme}__${e.mode}__${e.viewport}`

function readRun(label: string) {
  const file = join(resolve(label), "manifest.json")
  if (!existsSync(file)) fail(1, `Compare failed: no manifest.json in ${label}`)
  const shots: Entry[] = JSON.parse(readFileSync(file, "utf8")).shots
  return new Map(shots.map((e) => [key(e), e]))
}

/** The shot's PNG, or null when the run has no good one: absent, errored or deleted. */
function png(dir: string, e: Entry | undefined) {
  if (!e?.png || e.error) return null
  const file = join(resolve(dir), e.png)
  return existsSync(file) ? readFileSync(file) : null
}

/**
 * Any Chromium decodes a PNG to the same pixels, so take the one Playwright expects, else an
 * installed Chrome (CI runners ship it), else another downloaded revision. QA_BROWSER=<path>
 * picks one and only that one.
 */
export async function launch(): Promise<Browser> {
  const { chromium } = createRequire(join(ROOT, "packages/test/package.json"))("@playwright/test")
  const chosen = process.env.QA_BROWSER
  if (chosen) return chromium.launch({ executablePath: chosen })
  try {
    return await chromium.launch()
  } catch (first) {
    const parts: string[] = chromium.executablePath().split(sep)
    const at = parts.findIndex((p) => /^chromium-\d+$/.test(p))
    const cache = at > 0 ? parts.slice(0, at).join(sep) : ""
    const revisions = (name: RegExp) =>
      existsSync(cache)
        ? readdirSync(cache)
            .filter((d) => name.test(d))
            .sort()
            .reverse()
        : []
    const others = [
      // headless shells first: what a headless launch uses, and they start where a full app cannot
      ...revisions(/^chromium_headless_shell-\d+$/).flatMap((d) =>
        readdirSync(join(cache, d)).map((sub) => join(cache, d, sub, "chrome-headless-shell")),
      ),
      ...revisions(/^chromium-\d+$/).map((d) => join(cache, d, ...parts.slice(at + 1))),
    ].filter((p) => existsSync(p))
    const found = others.map((executablePath) => ({ executablePath }))
    // Some OS sandboxes refuse the Mach port a multi-process Chromium registers; one process needs none.
    // ponytail: such a browser dies when its first context closes, so callers keep to one page.
    const alone = found.map((o) => ({ ...o, args: ["--single-process"] }))
    for (const options of [{ channel: "chrome" }, ...found, ...alone]) {
      try {
        return await chromium.launch(options)
      } catch {}
    }
    throw first
  }
}

type Diff = { pixels: number; before: string; after: string; image: string | null }

/** Runs in the page: decodes both PNGs, counts differing pixels and paints them magenta. */
async function pixelDiff([a, b]: string[]): Promise<Diff> {
  const load = async (data: string | undefined) =>
    createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob(), {
      colorSpaceConversion: "none",
      premultiplyAlpha: "none",
    })
  const [before, after] = await Promise.all([load(a), load(b)])
  const width = Math.max(before.width, after.width)
  const height = Math.max(before.height, after.height)
  const canvas = document.createElement("canvas")
  canvas.width = width
  canvas.height = height
  const g = canvas.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D
  const read = (img: ImageBitmap) => {
    g.clearRect(0, 0, width, height)
    g.drawImage(img, 0, 0)
    return g.getImageData(0, 0, width, height).data
  }
  const x = read(before)
  const y = read(after)
  const out = g.createImageData(width, height)
  let pixels = 0
  for (let i = 0; i < out.data.length; i += 4) {
    if (x[i] !== y[i] || x[i + 1] !== y[i + 1] || x[i + 2] !== y[i + 2] || x[i + 3] !== y[i + 3]) {
      pixels++
      out.data.set([255, 0, 255, 255], i)
    } else {
      // unchanged pixels stay as a faint copy, so the change can be located
      for (let c = 0; c < 3; c++) out.data[i + c] = 255 - (255 - (y[i + c] as number)) / 4
      out.data[i + 3] = 255
    }
  }
  g.putImageData(out, 0, 0)
  return {
    pixels,
    before: `${before.width}x${before.height}`,
    after: `${after.width}x${after.height}`,
    image: pixels ? canvas.toDataURL("image/png") : null,
  }
}

async function sideBySide(page: Page, title: string, images: [string, string][], file: string) {
  const tiles = images.map(
    ([label, src]) =>
      `<div class="tile"><div class="label">${esc(label)}</div><img src="${src}" alt="${esc(`${label}: ${title}`)}"></div>`,
  )
  await page.setContent(
    `<!doctype html><html><head><meta charset="utf-8"><style>${SHEET_STYLE}
body{width:max-content}
h1{contain:inline-size}
.grid{grid-template-columns:repeat(3,max-content)}
.label{contain:inline-size}
</style></head><body><h1>${esc(title)}</h1><div class="grid">${tiles.join("")}</div></body></html>`,
    { waitUntil: "load" },
  )
  await page.screenshot({ path: file, fullPage: true })
}

async function main() {
  const args = process.argv.slice(2)
  if (args.length !== 2 || args.some((a) => a.startsWith("--"))) fail(2, USAGE)
  const [beforeDir, afterDir] = args as [string, string]
  const before = readRun(beforeDir)
  const after = readRun(afterDir)
  const keys = [...new Set([...before.keys(), ...after.keys()])].sort()
  if (!keys.length) fail(1, "Compare failed: no shots to compare")

  const browser = await launch().catch((e) =>
    fail(
      1,
      `Compare failed: browser launch failed: ${e instanceof Error ? e.message.split("\n")[0] : e}`,
    ),
  )
  const outDir = join(resolve(afterDir), "compare")
  rmSync(outDir, { recursive: true, force: true })
  mkdirSync(outDir, { recursive: true })

  const differences: { line: string; file?: string }[] = []
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 600 } })
    for (const [i, k] of keys.entries()) {
      const entry = (after.get(k) ?? before.get(k)) as Entry
      const a = png(beforeDir, before.get(k))
      const b = png(afterDir, after.get(k))
      let result = ""
      let file: string | undefined
      if (!a || !b) result = `missing in ${!a && !b ? "before and after" : a ? "after" : "before"}`
      else if (!a.equals(b)) {
        const data = [a.toString("base64"), b.toString("base64")]
        const d = await page.evaluate(pixelDiff, data)
        if (d.before !== d.after) result = `size changed ${d.before} to ${d.after}`
        else if (d.pixels) result = `${d.pixels} pixels`
        if (result) {
          file = `${k.replace(/[^\w.-]+/g, "--")}.png`
          mkdirSync(dirname(join(outDir, file)), { recursive: true })
          await sideBySide(
            page,
            `${where(entry)}: ${result}`,
            [
              ["Before", `data:image/png;base64,${data[0]}`],
              ["After", `data:image/png;base64,${data[1]}`],
              ["Difference (changed pixels in magenta)", d.image as string],
            ],
            join(outDir, file),
          )
        }
      }
      if (result) differences.push({ line: `${where(entry)}: ${result}`, file })
      console.log(`[${i + 1}/${keys.length}] ${k}  ${result || "same"}`)
    }
  } finally {
    await browser.close()
  }

  const summary = differences.length
    ? `${differences.length} of ${keys.length} shots differ.`
    : `No differences in ${keys.length} shots.`
  const list = differences.map(
    (d) =>
      `- ${d.line}${d.file ? `\n\n  ![${d.line}. Before, after, difference](${d.file})\n` : ""}`,
  )
  await Bun.write(
    join(outDir, "report.md"),
    `# QA compare\n\n- Before: ${beforeDir}\n- After: ${afterDir}\n\n${summary}\n${list.length ? `\n${list.join("\n")}\n` : ""}`,
  )
  console.log(summary)
  for (const d of differences) console.log(d.line)
  console.log(`Wrote ${join(afterDir, "compare", "report.md")}`)
  if (differences.length) process.exit(1)
}

if (import.meta.main)
  await main().catch((e) => fail(1, `Compare failed: ${e instanceof Error ? e.message : e}`))
