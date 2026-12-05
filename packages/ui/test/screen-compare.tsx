/**
 * CompareSlider, ScreenTile, PinComment: arrow keys move the split, a pin's
 * fraction survives a resize, and reduced motion drops the animation classes.
 */
import { GlobalRegistrator } from "@happy-dom/global-registrator"

GlobalRegistrator.register()

const { cleanup, fireEvent, render } = await import("@testing-library/react")
const { CompareSlider } = await import("../src/components/ui/compare-slider")
const { ScreenTile } = await import("../src/components/ui/screen-tile")
const { PinComment, pointToFraction } = await import("../src/components/ui/pin-comment")

let pass = 0,
  fail = 0
const ok = (n: string, c: boolean, d: unknown = "") => {
  c ? (pass++, console.log("  PASS", n)) : (fail++, console.log("  FAIL", n, d))
}
async function t(name: string, fn: () => Promise<void> | void) {
  try {
    await fn()
  } catch (e) {
    ok(`${name} (threw: ${(e as Error).message.split("\n")[0]})`, false)
  } finally {
    cleanup()
  }
}

const svg = (fill: string) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="160" height="100"><rect width="160" height="100" fill="${fill}"/></svg>`)}`
const A = svg("#cde")
const B = svg("#edc")

function reduceMotion(on: boolean) {
  window.matchMedia = ((q: string) => ({
    matches: on && q.includes("prefers-reduced-motion"),
    media: q,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia
}

await t("arrow keys move the split", () => {
  reduceMotion(false)
  const { container } = render(<CompareSlider before={A} after={B} />)
  const h = container.querySelector("[role=slider]") as HTMLElement
  const now = () => h.getAttribute("aria-valuenow")
  ok("role slider, starts at 50", h.getAttribute("role") === "slider" && now() === "50")
  fireEvent.keyDown(h, { key: "ArrowRight" })
  ok("right arrow +1", now() === "51", now())
  fireEvent.keyDown(h, { key: "ArrowLeft" })
  fireEvent.keyDown(h, { key: "ArrowLeft" })
  ok("left arrow -1", now() === "49", now())
  fireEvent.keyDown(h, { key: "ArrowRight", shiftKey: true })
  ok("shift+arrow +10", now() === "59", now())
  fireEvent.keyDown(h, { key: "Home" })
  ok("Home goes to 0", now() === "0", now())
  fireEvent.keyDown(h, { key: "ArrowLeft" })
  ok("stops at 0", now() === "0", now())
  fireEvent.keyDown(h, { key: "End" })
  ok("End goes to 100", now() === "100", now())
})

await t("the split reports changes and can be controlled", () => {
  const seen: number[] = []
  const { container } = render(
    <CompareSlider before={A} after={B} value={30} onValueChange={(v) => seen.push(v)} />,
  )
  const h = container.querySelector("[role=slider]") as HTMLElement
  fireEvent.keyDown(h, { key: "ArrowRight", shiftKey: true })
  ok("onValueChange(40)", seen[0] === 40, seen)
  ok("controlled value holds", h.getAttribute("aria-valuenow") === "30")
})

await t("a pin's fraction survives a resize", () => {
  reduceMotion(false)
  const added: { x: number; y: number }[] = []
  const rect = (w: number, h: number) =>
    ({ left: 10, top: 20, width: w, height: h, right: 10 + w, bottom: 20 + h }) as DOMRect
  const { container, rerender } = render(
    <PinComment src={A} pins={[]} onAddPin={(p) => added.push(p)} />,
  )
  const frame = container.querySelector("[data-slot=pin-comment-frame]") as HTMLElement
  frame.getBoundingClientRect = () => rect(200, 100)
  fireEvent.click(frame, { clientX: 60, clientY: 45 })
  ok("first click is a fraction", added[0]?.x === 0.25 && added[0]?.y === 0.25, added)

  rerender(
    <PinComment
      src={A}
      pins={[
        { id: "a", ...added[0], note: "Logo is cut off" },
        { id: "b", x: 0.9, y: 0.1 },
      ]}
      onAddPin={(p) => added.push(p)}
    />,
  )
  const pins = () => [...container.querySelectorAll("[data-pin]")] as HTMLElement[]
  ok("pin drawn at 25% / 25%", pins()[0].style.left === "25%" && pins()[0].style.top === "25%")
  ok(
    "numbers follow order",
    pins()
      .map((p) => p.textContent)
      .join() === "1,2",
  )

  frame.getBoundingClientRect = () => rect(400, 200)
  fireEvent.click(frame, { clientX: 110, clientY: 70 })
  ok("same spot after resize gives the same fraction", added[1].x === 0.25 && added[1].y === 0.25)
  ok("pin still at 25% after resize", pins()[0].style.left === "25%")
  const out = pointToFraction(-50, 999, rect(200, 100))
  ok("clamped to the box", out.x === 0 && out.y === 1, out)
})

await t("a pin opens its note and reports the selection", () => {
  const picked: (string | null)[] = []
  const { container } = render(
    <PinComment
      src={A}
      pins={[{ id: "a", x: 0.5, y: 0.5, note: "Logo is cut off" }]}
      onAddPin={() => {}}
      onSelectPin={(id) => picked.push(id)}
    />,
  )
  const pin = container.querySelector("[data-pin]") as HTMLElement
  fireEvent.click(pin)
  ok("onSelectPin('a')", picked[0] === "a", picked)
})

await t("reduced motion drops the animation classes", () => {
  const classes = () => {
    const slider = render(<CompareSlider before={A} after={B} />)
    const tile = render(<ScreenTile src={A} title="Home" device="phone" theme="dark" />)
    const pin = render(
      <PinComment src={A} pins={[{ id: "a", x: 0.2, y: 0.2 }]} onAddPin={() => {}} />,
    )
    const all = [slider, tile, pin].map((r) => r.container.innerHTML).join("\n")
    cleanup()
    return all
  }
  reduceMotion(false)
  const moving = classes()
  ok("motion classes present", /motion-safe:transition|motion-safe:animate-in/.test(moving))
  reduceMotion(true)
  const still = classes()
  ok(
    "no transition classes",
    !/transition/.test(still.replace(/transition-colors/g, "")),
    still.match(/\S*transition\S*/g),
  )
  ok("no animate classes", !/animate-in/.test(still))
})

await t("a tile shows its device and theme tags", () => {
  reduceMotion(false)
  const { container } = render(<ScreenTile src={A} title="Home" device="tablet" theme="dark" />)
  const text = container.textContent ?? ""
  ok("tablet tag", text.includes("Tablet"))
  ok("dark tag", text.includes("Dark"))
  ok("button names the screen", !!container.querySelector("[aria-label='Open Home']"))
})

console.log(`${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
