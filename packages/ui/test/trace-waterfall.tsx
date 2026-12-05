/**
 * TraceWaterfall: tree from parentId, collapse and expand, keyboard moves,
 * onSelect, the "< 0.1s" floor, and the running state.
 */
import { GlobalRegistrator } from "@happy-dom/global-registrator"

GlobalRegistrator.register()

const { cleanup, fireEvent, render } = await import("@testing-library/react")
const { TraceWaterfall, buildTraceTree, formatTraceDuration } = await import(
  "../src/components/domain/trace-waterfall"
)
type Span = import("../src/components/domain/trace-waterfall").TraceSpan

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

const SPANS: Span[] = [
  { id: "brew", name: "Brew tea", start: 0, end: 9000, status: "done" },
  { id: "boil", parentId: "brew", name: "Boil kettle", start: 0, end: 6000, status: "done" },
  { id: "steep", parentId: "brew", name: "Steep leaves", start: 6000, end: 9000, status: "done" },
  { id: "pour", parentId: "steep", name: "Pour", start: 6000, end: 6040, status: "done" },
  { id: "serve", name: "Serve", start: 9000, end: 9500, status: "failed" },
  { id: "lost", parentId: "nobody", name: "Wipe table", start: 9500, status: "running" },
]

const rowsOf = (c: HTMLElement) =>
  [...c.querySelectorAll<HTMLElement>("[data-slot=trace-waterfall-row]")].map((r) => r.dataset.id)
const row = (c: HTMLElement, id: string) =>
  c.querySelector(`[data-slot=trace-waterfall-row][data-id=${id}]`) as HTMLElement

await t("builds the tree from parentId", () => {
  const tree = buildTraceTree([...SPANS].reverse())
  ok(
    "roots in start order, orphan at top level",
    tree.map((n) => n.span.id).join() === "brew,serve,lost",
    tree.map((n) => n.span.id),
  )
  ok("children in start order", tree[0].children.map((n) => n.span.id).join() === "boil,steep")
  ok("grandchild depth 2", tree[0].children[1].children[0].depth === 2)
  const loop = buildTraceTree([
    { id: "a", parentId: "b", name: "A", start: 0, end: 1, status: "done" },
    { id: "b", parentId: "a", name: "B", start: 0, end: 1, status: "done" },
  ])
  ok("a parent loop does not drop spans", loop.length === 2)
})

await t("collapse and expand", () => {
  const { container } = render(
    <TraceWaterfall spans={SPANS} layout="bars" defaultCollapsed={["steep"]} />,
  )
  ok("collapsed parent hides its child", !rowsOf(container).includes("pour"), rowsOf(container))
  const steep = row(container, "steep")
  ok("aria-expanded false", steep.getAttribute("aria-expanded") === "false")
  ok("summary says what is hidden", !!steep.getAttribute("aria-label")?.includes("1 step hidden"))
  fireEvent.click(steep.querySelector("[data-slot=trace-waterfall-chevron]") as HTMLElement)
  ok("chevron expands", rowsOf(container).includes("pour"))
  fireEvent.click(row(container, "brew").querySelector("[data-slot=trace-waterfall-chevron]")!)
  ok("collapsing the root hides all below", rowsOf(container).join() === "brew,serve,lost")
  ok("child count badge", row(container, "brew").textContent?.includes("2"))
})

await t("keyboard moves", () => {
  const selected: string[] = []
  const { container } = render(
    <TraceWaterfall spans={SPANS} layout="bars" onSelect={(s) => selected.push(s.id)} />,
  )
  const brew = row(container, "brew")
  ok("first row is the tab stop", brew.tabIndex === 0 && row(container, "boil").tabIndex === -1)
  brew.focus()
  fireEvent.keyDown(brew, { key: "ArrowDown" })
  ok("Down moves", document.activeElement === row(container, "boil"))
  fireEvent.keyDown(document.activeElement!, { key: "ArrowLeft" })
  ok("Left on a leaf goes to the parent", document.activeElement === row(container, "brew"))
  fireEvent.keyDown(brew, { key: "ArrowLeft" })
  ok("Left on an open parent collapses", !rowsOf(container).includes("boil"))
  fireEvent.keyDown(brew, { key: "ArrowRight" })
  ok("Right expands", rowsOf(container).includes("boil"))
  fireEvent.keyDown(brew, { key: "ArrowRight" })
  ok(
    "Right on an open parent goes to the first child",
    document.activeElement === row(container, "boil"),
  )
  fireEvent.keyDown(document.activeElement!, { key: "End" })
  ok("End goes last", document.activeElement === row(container, "lost"))
  fireEvent.keyDown(document.activeElement!, { key: "Enter" })
  ok("Enter selects", selected.join() === "lost", selected)
  fireEvent.click(row(container, "serve"))
  ok("click selects", selected.join() === "lost,serve", selected)
})

await t("screen reader label and the < 0.1s floor", () => {
  ok("40ms reads < 0.1s", formatTraceDuration(40) === "< 0.1s")
  ok("100ms reads 0.1s", formatTraceDuration(100) === "0.1s")
  ok("minutes", formatTraceDuration(414000) === "6m 54s")
  const { container } = render(<TraceWaterfall spans={SPANS} layout="bars" />)
  const pour = row(container, "pour")
  ok("label: name, duration, status", pour.getAttribute("aria-label") === "Pour, < 0.1s, done")
  const bar = pour.querySelector("[data-slot=trace-waterfall-bar]") as HTMLElement
  ok("tiny bar keeps a minimum width", Number(bar.dataset.width) >= 0.6, bar.dataset.width)
  const label = pour.querySelector("[data-slot=trace-waterfall-label]") as HTMLElement
  ok("thin bar puts the duration outside", !label.className.includes("text-primary-foreground"))
})

await t("running state", () => {
  const { container, rerender } = render(<TraceWaterfall spans={SPANS} layout="bars" now={11500} />)
  const lost = row(container, "lost")
  ok("running label", lost.getAttribute("aria-label") === "Wipe table, 2.0s, running")
  const bar = () =>
    row(container, "lost").querySelector("[data-slot=trace-waterfall-bar]") as HTMLElement
  ok("running bar pulses", bar().className.includes("animate-pulse"))
  ok("pulse stops under reduced motion", bar().className.includes("motion-reduce:animate-none"))
  const w1 = Number(bar().dataset.width)
  rerender(<TraceWaterfall spans={SPANS} layout="bars" now={14500} />)
  ok("bar grows as now moves", Number(bar().dataset.width) > w1)
})

await t("phone list: tap opens the detail inline", () => {
  const selected: string[] = []
  const spans = SPANS.map((s) => (s.id === "serve" ? { ...s, detail: "Cup was cold" } : s))
  const { container } = render(
    <TraceWaterfall spans={spans} layout="list" onSelect={(s) => selected.push(s.id)} />,
  )
  ok("list layout", container.querySelector("[data-layout=list]") !== null)
  fireEvent.click(row(container, "serve"))
  ok("detail shows", container.textContent?.includes("Cup was cold"))
  ok("onSelect still called", selected.join() === "serve")
  fireEvent.click(row(container, "serve"))
  ok("second tap closes", !container.textContent?.includes("Cup was cold"))
})

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
