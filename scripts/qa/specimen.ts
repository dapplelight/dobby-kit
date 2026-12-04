// Specimen sheet (dev-only, never published): `bun run specimen <theme>`. See CONTRIBUTING.md, "Visual QA".
// Builds apps/showcase, shoots every QA item in light and dark at three widths (as it loads, with hover,
// focus and pressed forced, and in each state of states.ts), records one short video of the components
// that move, and writes a static page over them: specimen-out/<theme>/index.html.
import { mkdirSync, readdirSync, rmSync } from "node:fs"
import { join, resolve } from "node:path"
import { QA_ITEMS, QA_MODES, QA_SKIP, QA_UNPICTURED } from "../../apps/showcase/src/qa-items"
import type { Browser, Page } from "../../packages/test/node_modules/@playwright/test"
import { launch } from "./compare"
import { serve } from "./run"
import { esc, SHEET_STYLE } from "./sheets"
import { reach, STATES, type State } from "./states"

const ROOT = resolve(import.meta.dir, "../..")
const SHOWCASE = join(ROOT, "apps/showcase")
const THEMES = readdirSync(join(SHOWCASE, "src/themes"))
  .map((f) => f.replace(/\.css$/, ""))
  .sort()
const USAGE = "Usage: bun run specimen <theme>"
const VIEWPORTS = [
  { width: 375, height: 812 },
  { width: 768, height: 1024 },
  { width: 1280, height: 800 },
]
const WORKERS = 4
const READY_MS = 15_000
const STEP_MS = 8_000
const SLOW_MS = 30_000
/** What makes an item worth shooting with the pointer and keyboard styles forced. */
const INTERACTIVE =
  "a[href],button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),summary,[tabindex]:not([tabindex='-1']),[role=tab],[role=option],[role=menuitem]"
/** What can hold focus. Forced on a wrapper too, `:focus-visible` would ring every box on the page. */
const FOCUSABLE =
  "a[href],button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),summary,[tabindex]"
/** Name, what every element gets, what a focusable one gets on top. */
const FORCED = [
  ["hover", ["hover"], []],
  ["focus", ["focus-within"], ["focus", "focus-visible"]],
  ["pressed", ["active"], []],
] as const

export type Shot = {
  item: string
  /** Absent for the item as it loads. */
  state?: string
  mode: string
  width: number
  png: string | null
  error: string | null
}
export type Motion = { clips: string[]; error: string | null }

const click = async (page: Page, role: "button" | "switch", name: string | RegExp) =>
  page.getByRole(role, { name }).first().click({ timeout: 5000 })

/** A dialog that starts open: shut it with Escape, open it again from its trigger. */
const reopen = (trigger: string) => async (page: Page) => {
  await page.waitForTimeout(800)
  await page.keyboard.press("Escape")
  await page.waitForTimeout(800)
  await click(page, "button", trigger)
  await page.waitForTimeout(1000)
}

const CLIPS: { item: string; label: string; act: (page: Page) => Promise<void> }[] = [
  { item: "spinner", label: "spinner turning", act: (p) => p.waitForTimeout(1500) },
  { item: "skeleton", label: "skeleton pulsing", act: (p) => p.waitForTimeout(2500) },
  { item: "progress", label: "progress bar filling", act: (p) => p.waitForTimeout(2000) },
  {
    item: "switch",
    label: "switch toggled on and off",
    act: async (page) => {
      for (let i = 0; i < 2; i++) {
        await page.waitForTimeout(500)
        await click(page, "switch", "Email receipts")
      }
      await page.waitForTimeout(700)
    },
  },
  { item: "dialog", label: "dialog closing and opening", act: reopen("Open dialog") },
  { item: "drawer", label: "drawer closing and opening", act: reopen("Open drawer") },
  {
    item: "toast",
    label: "toasts arriving, one dismissed",
    act: async (page) => {
      await page.waitForTimeout(1200)
      await click(page, "button", /^(close|dismiss)/i)
      await page.waitForTimeout(1000)
    },
  },
]

const STYLE = `${SHEET_STYLE}
h1,h2,a,li,.label{overflow-wrap:anywhere}
h2{font-size:16px;margin:32px 0 8px}
h3{font-size:14px;margin:12px 0 6px}
nav ul{columns:14rem;padding-left:20px}
.grid{grid-template-columns:repeat(auto-fit,minmax(min(260px,100%),1fr))}
.tile{box-sizing:border-box;min-width:0}
img,video{display:block;max-width:100%;height:auto;margin:0 auto}
`

const anchor = (item: string) => `item-${item.replace(/\//g, "-")}`

export function specimenHtml(theme: string, shots: Shot[], motion: Motion) {
  const items = [...new Set(shots.map((s) => s.item))]
  const tile = (s: Shot) => {
    const body = s.png
      ? `<a href="${esc(s.png)}"><img src="${esc(s.png)}" alt="${esc([s.item, s.state, s.mode, `${s.width} px`].filter(Boolean).join(", "))}" loading="lazy"></a>`
      : `<div class="none">${esc(`No shot: ${s.error ?? "unknown error"}`)}</div>`
    return `<div class="tile"><div class="label">${esc(`${s.mode} · ${s.width}`)}</div>${body}</div>`
  }
  const section = (item: string) => {
    const own = shots.filter((s) => s.item === item)
    const rows = [...new Set(own.map((s) => s.state))].flatMap((state) =>
      QA_MODES.map((mode) => {
        const row = own.filter((s) => s.state === state && s.mode === mode)
        const heading = `${mode === "light" ? "Light" : "Dark"}${state ? `, ${state}` : ""}`
        return row.length
          ? `<h3>${esc(heading)}</h3><div class="grid">${row.map(tile).join("")}</div>`
          : ""
      }),
    )
    return `<h2 id="${esc(anchor(item))}">${esc(item)}</h2>${rows.join("")}`
  }
  const list = (lines: string[]) => `<ul>${lines.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>`
  const video = motion.error
    ? `<p>${esc(`No video: ${motion.error}`)}</p>`
    : `<video src="motion.webm" controls preload="metadata" width="1280"></video>`
  const skipped = QA_SKIP.map(
    (s) =>
      `${s.source.split("/").pop()}${s.export ? ` ${s.export}` : ""}: not rendered, ${s.reason}`,
  )
  const unpictured = QA_UNPICTURED.map((u) => `${u.item}: ${u.states}`)
  const links = [
    ...items.map((i) => [anchor(i), i]),
    ["motion", "Motion"],
    ["not-shown", "Not shown"],
  ]
  const title = `Dobby Kit specimen: ${theme}`
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title><style>${STYLE}</style></head><body>
<h1>${esc(title)}</h1>
<p>Hover and pressed are forced on every element at once, and focus on every control, so one shot shows each style wherever there is one.</p>
<nav aria-label="Contents"><ul>${links.map(([id, text]) => `<li><a href="#${esc(id as string)}">${esc(text as string)}</a></li>`).join("")}</ul></nav>
${items.map(section).join("\n")}
<h2 id="motion">Motion</h2>${video}${list(motion.clips)}
<h2 id="not-shown">Not shown</h2>
<p>What no shot can show, and why. Found by reading the components, so it is not proof that everything else is pictured.</p>
${list([...skipped, ...unpictured, "motion: only the clips listed under Motion move; popover, menu, select, tooltip and the rest are not filmed"])}
</body></html>
`
}

const firstLine = (e: unknown) => (e instanceof Error ? e.message : String(e)).split("\n")[0] ?? ""

async function visit(page: Page, url: string, waitUntil: "load" | "domcontentloaded" = "load") {
  await page.goto(url, { waitUntil })
  await page.waitForFunction(() => (window as { __qaReady?: boolean }).__qaReady === true, null, {
    timeout: READY_MS,
  })
}

type Url = (item: string, mode: string, query?: string) => string
/** One page load: an item as it comes up (then forced styles), or one of its states. */
type Job = { item: string; mode: string; width: number; state?: State; shots: Shot[] }

async function stills(url: Url, out: string) {
  const jobs: Job[] = QA_ITEMS.flatMap(({ id: item }) =>
    [undefined, ...STATES.filter((s) => s.item === item)].flatMap((state) =>
      QA_MODES.flatMap((mode) =>
        VIEWPORTS.map(({ width }) => ({ item, mode, width, state, shots: [] as Shot[] })),
      ),
    ),
  )
  const queue = [...jobs]
  let done = 0
  // One browser with one page per worker: the single-process fallback in launch() (some OS
  // sandboxes) cannot hold more. A failed shot gets a fresh browser, so it cannot fail the next one.
  const open = async () => {
    const browser = await launch()
    const page = await browser.newPage()
    page.setDefaultTimeout(STEP_MS)
    page.setDefaultNavigationTimeout(SLOW_MS)
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"])
    // Every load starts from nothing: what an earlier state stored must not reach it.
    await page.addInitScript(() => {
      localStorage.clear()
      sessionStorage.clear()
    })
    return { browser, page }
  }
  const capture = async (page: Page, job: Job, state: string | undefined) => {
    const { item, mode, width } = job
    const name = [item.replace(/\//g, "__"), state?.replace(/[^a-z0-9]+/gi, "-")]
      .filter(Boolean)
      .join("--")
    const png = `shots/${name}__${mode}__${width}.png`
    const path = join(out, png)
    await page.screenshot({ path, fullPage: true, animations: "disabled", timeout: SLOW_MS })
    job.shots.push({ item, state, mode, width, png, error: null })
  }
  const shoot = async (page: Page, job: Job, now: { state?: string }) => {
    const { item, mode, width, state } = job
    await page.setViewportSize(VIEWPORTS.find((v) => v.width === width) as never)
    // The pointer stays where the last state pressed: park it, so nothing is hovered by accident.
    await page.mouse.move(-1, -1)
    if (state?.hang) await page.route(state.hang, () => {})
    await visit(page, url(item, mode, state?.query), state?.hang ? "domcontentloaded" : "load")
    if (state) {
      await reach(page, state)
      if (!state.held) await page.mouse.move(-1, -1)
    }
    await capture(page, job, state?.state)
    if (state?.held) await page.mouse.up()
    if (state?.hang) await page.unroute(state.hang)
    if (state || !(await page.locator(INTERACTIVE).count())) return
    const cdp = await page.context().newCDPSession(page)
    await cdp.send("DOM.enable")
    await cdp.send("CSS.enable")
    const { root } = await cdp.send("DOM.getDocument", { depth: -1, pierce: true })
    const find = (selector: string) =>
      cdp.send("DOM.querySelectorAll", { nodeId: root.nodeId, selector }).then((r) => r.nodeIds)
    const [nodeIds, focusable] = [await find("body *"), new Set(await find(FOCUSABLE))]
    for (const [name, every, controls] of FORCED) {
      now.state = name
      await Promise.all(
        nodeIds.map((nodeId) => {
          const forcedPseudoClasses = [...every, ...(focusable.has(nodeId) ? controls : [])]
          return cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses }).catch((e) => {
            // A chart redraws itself: a node that has since gone has nothing to show.
            if (!firstLine(e).includes("Could not find node")) throw e
          })
        }),
      )
      await capture(page, job, name)
    }
    await cdp.detach()
  }
  const worker = async () => {
    let tab = await open()
    for (let job = queue.shift(); job; job = queue.shift()) {
      const { item, mode, width, state } = job
      const errors: string[] = []
      const onError = (e: Error) => errors.push(firstLine(e))
      const now = { state: state?.state }
      try {
        tab.page.on("pageerror", onError)
        await shoot(tab.page, job, now)
        tab.page.off("pageerror", onError)
      } catch (e) {
        const error = errors[0] ?? firstLine(e)
        job.shots.push({ item, state: now.state, mode, width, png: null, error })
        await tab.browser.close().catch(() => {})
        tab = await open()
      }
      console.log(`[${++done}/${jobs.length}] ${label(item, state?.state)} ${mode} ${width}`)
    }
    await tab.browser.close()
  }
  await Promise.all(Array.from({ length: WORKERS }, worker))
  return jobs.flatMap((j) => j.shots)
}

const label = (item: string, state?: string) => (state ? `${item} (${state})` : item)

async function film(url: (item: string, mode: string) => string, out: string): Promise<Motion> {
  const motion: Motion = { clips: [], error: null }
  const failed: string[] = []
  let browser: Browser | undefined
  try {
    browser = await launch()
    const size = { width: 1280, height: 800 }
    const context = await browser.newContext({
      viewport: size,
      reducedMotion: "no-preference",
      recordVideo: { dir: join(out, "video-tmp"), size },
    })
    const page = await context.newPage()
    for (const clip of CLIPS) {
      try {
        await visit(page, `${url(clip.item, "light")}&motion=1`)
        await clip.act(page)
        motion.clips.push(`${clip.item}: ${clip.label}`)
      } catch (e) {
        failed.push(`${clip.item}: ${firstLine(e)}`)
      }
    }
    const video = page.video()
    await page.close()
    await video?.saveAs(join(out, "motion.webm"))
    if (failed.length) motion.clips.push(...failed.map((f) => `Not clipped, ${f}`))
    if (failed.length) console.error(`Motion clips failed:\n${failed.join("\n")}`)
    if (failed.length) process.exitCode = 1
  } catch (e) {
    motion.error = firstLine(e)
    console.error(`Motion failed: ${motion.error}`)
    process.exitCode = 1
  } finally {
    await browser?.close().catch(() => {})
    rmSync(join(out, "video-tmp"), { recursive: true, force: true })
  }
  return motion
}

async function main(args: string[]) {
  const [theme, ...rest] = args
  if (!theme || rest.length) {
    console.error(USAGE)
    process.exit(2)
  }
  if (!THEMES.includes(theme)) {
    console.error(`Unknown theme "${theme}". Themes: ${THEMES.join(", ")}`)
    process.exit(2)
  }
  console.log("Building showcase…")
  const build = Bun.spawnSync(["bun", "run", "build"], {
    cwd: SHOWCASE,
    stdout: "pipe",
    stderr: "pipe",
  })
  if (build.exitCode !== 0) {
    const tail = `${build.stdout}${build.stderr}`.trim().split("\n").slice(-8).join("\n")
    throw new Error(`showcase build exited ${build.exitCode}\n${tail}`)
  }
  const out = join(ROOT, "specimen-out", theme)
  rmSync(out, { recursive: true, force: true })
  mkdirSync(join(out, "shots"), { recursive: true })
  const server = serve(join(SHOWCASE, "dist"))
  const url: Url = (item, mode, query) =>
    `http://127.0.0.1:${server.port}/qa.html?item=${encodeURIComponent(item)}&theme=${theme}&mode=${mode}${query ? `&${query}` : ""}`
  try {
    const shots = await stills(url, out)
    const motion = await film(url, out)
    await Bun.write(join(out, "index.html"), specimenHtml(theme, shots, motion))
    console.log(`Wrote specimen-out/${theme}/index.html`)
    const bad = shots.filter((s) => s.error)
    if (bad.length) {
      console.error(`${bad.length} shots failed`)
      for (const s of bad)
        console.error(`${label(s.item, s.state)} ${s.mode} ${s.width}: ${s.error}`)
      process.exitCode = 1
    }
  } finally {
    server.stop(true)
  }
}

if (import.meta.main)
  await main(process.argv.slice(2)).catch((e) => {
    console.error(`Specimen failed: ${e instanceof Error ? e.message : e}`)
    process.exit(1)
  })
