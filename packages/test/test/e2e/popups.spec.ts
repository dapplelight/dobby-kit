// kit-ui's Base UI popups inside its Dialog, in real Chromium. The Dialog is in
// the browser's top layer: a popup portalled to <body> would paint behind it and
// could not be clicked, which no DOM emulator notices.
import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, type Locator, type Page, test } from "@playwright/test"

const OUT = mkdtempSync(join(tmpdir(), "dobbykit-popups-"))
const HTML = `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/popups.css"></head><body><div id="root"></div><script type="module" src="/popups-page.js"></script></body></html>`
let origin = ""
const server = createServer((req, res) => {
  const file = ["popups-page.js", "popups.css"].find((f) => req.url === `/${f}`)
  res.setHeader(
    "content-type",
    file?.endsWith(".js") ? "text/javascript" : file ? "text/css" : "text/html",
  )
  res.end(file ? readFileSync(join(OUT, file)) : HTML)
})

function run(command: string, args: string[]) {
  const done = spawnSync(command, args, { encoding: "utf8" })
  if (done.status !== 0) throw new Error(`${command} failed: ${done.stderr || done.error}`)
}

test.beforeAll(async () => {
  const here = import.meta.dirname
  run("bun", [
    "build",
    join(here, "popups-page.tsx"),
    "--outdir",
    OUT,
    "--target",
    "browser",
    "--production",
  ])
  run(join(here, "../../../../node_modules/.bin/tailwindcss"), [
    "-i",
    join(here, "popups.css"),
    "-o",
    join(OUT, "popups.css"),
  ])
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
test.afterAll(() => {
  server.close()
  rmSync(OUT, { recursive: true, force: true })
})

test.use({ viewport: { width: 1000, height: 700 }, actionTimeout: 5000 })

const dialog = (page: Page) => page.getByRole("dialog", { name: "Form" })
const drawer = (page: Page) => page.getByRole("dialog", { name: "Drawer" })
const input = (page: Page, name: string) => page.getByRole("combobox", { name, exact: true })
const picked = (page: Page, name: string) => page.locator(`output[aria-label="${name} picked"]`)
const option = (page: Page, name: string) => page.getByRole("option", { name })

async function open(page: Page, query = "") {
  await page.goto(`${origin}/${query}`)
  await page.getByRole("button", { name: "Open dialog" }).click()
  await expect(dialog(page)).toBeVisible()
}

// Waits until no finite animation on the page is running (a cancelled one counts as done, and
// one that starts while waiting is waited for too), then taps the element's centre without
// Playwright's scroll-into-view.
async function tapWhenStill(page: Page, target: Locator) {
  await expect(target).toBeVisible()
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const running = document
          .getAnimations()
          // Time-based only: the sheet's scroll-driven effects (ScrollTimeline) stay "running" forever.
          .filter(
            (a) =>
              a.timeline === document.timeline &&
              a.playState === "running" &&
              a.effect?.getTiming().iterations !== Infinity,
          )
        await Promise.all(running.map((a) => a.finished.catch(() => {})))
        return running.length
      }),
    )
    .toBe(0)
  const box = await target.boundingBox()
  if (!box) throw new Error("tap target has no box")
  expect(box.y).toBeGreaterThanOrEqual(0)
  expect(box.y + box.height).toBeLessThanOrEqual(page.viewportSize()?.height ?? Infinity)
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2)
}

async function pickByClick(page: Page, combobox: string, item: string) {
  await input(page, combobox).click()
  await option(page, item).click()
  await expect(picked(page, combobox)).toHaveText(item)
}

test("a combobox item inside a dialog can be clicked", async ({ page }) => {
  await open(page)
  await pickByClick(page, "Fruit", "Cherry")
  await expect(dialog(page)).toBeVisible()
})

test("the combobox list is not clipped by the dialog", async ({ page }) => {
  await open(page)
  await input(page, "Fruit").click()
  const list = await page.locator("[data-slot=combobox-content]").boundingBox()
  const box = await dialog(page).boundingBox()
  expect(list!.y + list!.height).toBeGreaterThan(box!.y + box!.height)
  await option(page, "Hazelnut").click()
  await expect(picked(page, "Fruit")).toHaveText("Hazelnut")
})

test("keyboard picks an item; Escape closes the list before the dialog", async ({ page }) => {
  await open(page)
  await input(page, "Fruit").click()
  await page.keyboard.press("ArrowDown")
  await page.keyboard.press("Enter")
  await expect(picked(page, "Fruit")).toHaveText("Apple")
  await input(page, "Fruit").press("ArrowDown")
  await expect(option(page, "Banana")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(option(page, "Banana")).toBeHidden()
  await expect(dialog(page)).toBeVisible()
})

test("a drawer inside a dialog covers the screen and works", async ({ page }) => {
  await open(page)
  await page.getByRole("button", { name: "Open drawer" }).click()
  const popup = page.locator("[data-slot=drawer-popup]")
  await expect
    .poll(async () => {
      const b = await popup.boundingBox()
      return b && [Math.round(b.x), Math.round(b.width), Math.round(b.y + b.height)]
    })
    .toEqual([0, 1000, 700])
  await pickByClick(page, "Drawer fruit", "Fig")
  await expect(drawer(page)).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(drawer(page)).toBeHidden()
  await expect(dialog(page)).toBeVisible()
  // Opening it a second time works too, and a press on its dim closes only the drawer.
  await page.getByRole("button", { name: "Open drawer" }).click()
  await pickByClick(page, "Drawer fruit", "Grape")
  await page.mouse.click(20, 20)
  await expect(drawer(page)).toBeHidden()
  await expect(dialog(page)).toBeVisible()
})

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 740 }, hasTouch: true, isMobile: true })

  test("a combobox item inside a sheet dialog can be tapped", async ({ page }) => {
    await open(page, "?auto")
    await expect(dialog(page)).toHaveAttribute("data-presentation", "sheet")
    await expect
      .poll(async () => {
        const b = await dialog(page).boundingBox()
        return b && Math.round(b.y + b.height)
      })
      .toBe(740)
    // Taps go to fixed points once nothing moves: locator.tap() on a sheet still springing in
    // auto-scrolls the sheet's viewport, and the scroll-snap sheet reads that scroll as a swipe
    // and dismisses itself (ticket #3226).
    await tapWhenStill(page, input(page, "Fruit"))
    await tapWhenStill(page, option(page, "Cherry"))
    await expect(picked(page, "Fruit")).toHaveText("Cherry")
    await expect(dialog(page)).toBeVisible()
  })
})
