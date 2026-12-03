/**
 * `bun run qa:compare` (scripts/qa/compare.ts): a component captured twice compares to zero
 * differences, a copy changed by one colour step or one pixel fails and is named, and nothing
 * (no browser, no shots, no manifest) ever passes silently. Needs a Chromium; temp folders only.
 */
import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { renderToStaticMarkup } from "react-dom/server"
import { Button } from "../src/components/ui/button"

const COMPARE = new URL("../../../scripts/qa/compare.ts", import.meta.url).pathname
// A path in a variable: the script's Bun types stay out of this package's typecheck.
const { launch } = await import(COMPARE)

let pass = 0,
  fail = 0
const ok = (n: string, c: boolean, d: unknown = "") => {
  c ? (pass++, console.log("  PASS", n)) : (fail++, console.log("  FAIL", n, d))
}

const tmp = mkdtempSync(join(tmpdir(), "qa-compare-"))
const ITEM = "northwind-button"
const SIZES = { mobile: [390, 844], desktop: [1280, 800] } as const
type Viewport = keyof typeof SIZES
const name = (vp: Viewport) => `${ITEM} / editorial / light / ${vp}`

const page = (style: string) =>
  `<!doctype html><body style="margin:0;background:#fff"><style>button{background:#336699;color:#fff;border:0;padding:8px 16px;${style}}</style>${renderToStaticMarkup(<Button>Save invoice</Button>)}`

const browser = await launch().catch((e: Error) => {
  console.error(`qa-compare: no browser to capture with: ${e.message.split("\n")[0]}`)
  console.error("Install one with: cd packages/test && bunx playwright install chromium")
  process.exit(1)
})

// One page for every shot: a single-process browser (see launch) cannot open a second context.
const camera = await browser.newPage()

async function shoot(vp: Viewport, style = "", wider = 0) {
  const [width, height] = SIZES[vp]
  await camera.setViewportSize({ width: width + wider, height })
  await camera.setContent(page(style))
  const png: Buffer = await camera.screenshot({ fullPage: true })
  return png
}

/** A run folder shaped like `bun run qa` output. A null shot is an errored one. */
function run(label: string, shots: Partial<Record<Viewport, Buffer | null>>) {
  const dir = join(tmp, label)
  mkdirSync(join(dir, "shots"), { recursive: true })
  const entries = Object.entries(shots).map(([viewport, png]) => {
    const file = `shots/${ITEM}__editorial__light__${viewport}.png`
    if (png) writeFileSync(join(dir, file), png)
    return {
      item: ITEM,
      theme: "editorial",
      mode: "light",
      viewport,
      png: png ? file : null,
      error: png ? null : "timed out",
    }
  })
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({ shots: entries }))
  return dir
}

function compare(args: string[], env: Record<string, string> = {}) {
  const r = spawnSync(process.execPath, ["run", COMPARE, ...args], {
    encoding: "utf8",
    env: { ...process.env, ...env },
  })
  return { code: r.status, out: r.stdout, err: r.stderr }
}

const mobile = await shoot("mobile")
const desktop = await shoot("desktop")
const before = run("before", { mobile, desktop })

console.log("unchanged component, captured again")
{
  const after = run("same", { mobile: await shoot("mobile"), desktop: await shoot("desktop") })
  const r = compare([before, after])
  ok("exits 0", r.code === 0, r.out + r.err)
  ok("reports zero differences", r.out.includes("No differences in 2 shots."), r.out)
  const report = readFileSync(join(after, "compare", "report.md"), "utf8")
  ok("writes a report", report.includes("No differences in 2 shots."), report)
}

for (const [label, style] of [
  ["colour one step off", "background:#33669a"],
  ["moved by one pixel", "margin-left:1px"],
] as const) {
  console.log(`changed component: ${label}`)
  const after = run(label.replace(/ /g, "-"), {
    mobile: await shoot("mobile", style),
    desktop,
  })
  const r = compare([before, after])
  ok("exits 1", r.code === 1, r.out + r.err)
  ok("counts one differing shot", r.out.includes("1 of 2 shots differ."), r.out)
  const line = new RegExp(`^${name("mobile")}: [1-9]\\d* pixels$`, "m")
  ok("names the shot and its pixels", line.test(r.out), r.out)
  ok("does not name the unchanged one", !r.out.includes(`${name("desktop")}:`), r.out)
  const image = `${ITEM}__editorial__light__mobile.png`
  ok("writes the side-by-side image", existsSync(join(after, "compare", image)))
  const report = readFileSync(join(after, "compare", "report.md"), "utf8")
  ok("the report shows it with alt text", report.includes(`![${name("mobile")}: `), report)
}

console.log("size change, missing and errored shots")
{
  const wider = run("wider", { mobile: await shoot("mobile", "", 1), desktop })
  const size = compare([before, wider])
  ok(
    "size change is named",
    size.code === 1 && size.out.includes(`${name("mobile")}: size changed 390x844 to 391x844`),
    size.out + size.err,
  )
  const gone = compare([before, run("gone", { mobile })])
  ok(
    "a shot missing after fails",
    gone.code === 1 && gone.out.includes(`${name("desktop")}: missing in after`),
    gone.out + gone.err,
  )
  const errored = compare([run("errored", { mobile: null, desktop }), before])
  ok(
    "a shot errored before fails",
    errored.code === 1 && errored.out.includes(`${name("mobile")}: missing in before`),
    errored.out + errored.err,
  )
}

console.log("never a silent pass")
{
  const empty = run("empty", {})
  const none = compare([empty, empty])
  ok(
    "no shots fails",
    none.code === 1 && none.err.includes("Compare failed: no shots to compare"),
    none.out + none.err,
  )
  const nowhere = join(tmp, "nowhere")
  const bad = compare([before, nowhere])
  ok(
    "a folder without a manifest fails",
    bad.code === 1 && bad.err.includes(`Compare failed: no manifest.json in ${nowhere}`),
    bad.out + bad.err,
  )
  const usage = compare([before])
  ok(
    "wrong arguments exit 2 with the usage line",
    usage.code === 2 && usage.err.includes("Usage: bun run qa:compare <before-run> <after-run>"),
    usage.out + usage.err,
  )
  // identical runs, so only the browser check can fail this
  const blind = compare([before, before], { QA_BROWSER: join(tmp, "no-such-browser") })
  ok(
    "a missing browser fails clearly",
    blind.code === 1 &&
      blind.err.includes("Compare failed: browser launch failed") &&
      !blind.out.includes("No differences"),
    blind.out + blind.err,
  )
}

await browser.close()
rmSync(tmp, { recursive: true, force: true })
console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
