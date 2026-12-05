/**
 * The shared trace definition runs with no DOM at all, the precondition for
 * drawing it in React Native: the tree nests and survives bad parents, folded
 * parents hide their children, bars land on the run's time with a floor, the
 * axis falls on round steps, and the row part carries the tree's aria state.
 */
import {
  buildTraceTree,
  descendants,
  formatTraceDuration,
  traceTiming,
  traceWaterfall,
  visibleRows,
} from "../../ui/src/behaviors/trace-waterfall"

let pass = 0,
  fail = 0
const ok = (n: string, c: boolean, d: unknown = "") => {
  c ? (pass++, console.log("  PASS", n)) : (fail++, console.log("  FAIL", n, d))
}

ok("no DOM here", typeof (globalThis as { document?: unknown }).document === "undefined")

const spans = [
  { id: "b", parentId: "a", name: "B", start: 2000, end: 6000, status: "done" as const },
  { id: "a", name: "A", start: 0, end: 10_000, status: "done" as const },
  { id: "c", parentId: "a", name: "C", start: 1000, end: 1050, status: "failed" as const },
  { id: "d", parentId: "gone", name: "D", start: 8000, status: "running" as const },
  { id: "x", parentId: "y", name: "X", start: 0, end: 1, status: "done" as const },
  { id: "y", parentId: "x", name: "Y", start: 0, end: 1, status: "done" as const },
]
const tree = buildTraceTree(spans)
ok(
  "orphans and cycles become roots",
  tree
    .map((n) => n.span.id)
    .sort()
    .join() === "a,d,x,y",
)
const a = tree.find((n) => n.span.id === "a")!
ok(
  "children in start order, depth set",
  a.children.map((n) => n.span.id).join() === "c,b" && a.children[0].depth === 1,
)
ok("descendants depth first", descendants(a).length === 2)
ok(
  "folding hides children",
  visibleRows(tree, new Set(["a"])).length === 4 && visibleRows(tree, new Set()).length === 6,
)

const tm = traceTiming(spans, 12_000)
ok("running bar reaches now", tm.endOf(spans[3]) === 12_000 && tm.total === 12_000)
const p = tm.place(spans[2])
ok("tiny bar keeps its floor", p.width === 0.6 && Math.abs(p.left - 100 / 12) < 1e-9, p)
ok("last bar stays on the track", tm.place(spans[3]).left + tm.place(spans[3]).width <= 100.0000001)
ok("axis on round steps", tm.ticks.length === 3 && tm.ticks[1] === 5000 / 12_000)
ok(
  "durations",
  formatTraceDuration(50) === "< 0.1s" &&
    formatTraceDuration(400) === "0.4s" &&
    formatTraceDuration(414_000) === "6m 54s",
)

const v = traceWaterfall({ id: "t", defaultCollapsed: ["a"] })
ok("starts collapsed as asked", v.get().collapsed.has("a"))
v.api.toggle("a")
ok("toggle flips", !v.get().collapsed.has("a"))
v.api.toggle("a", true)
ok("toggle to", v.get().collapsed.has("a"))
v.api.choose("b", true)
ok("choose opens", v.get().open === "b" && v.get().active === "b")
v.api.choose("b", true)
ok("choose again closes", v.get().open === null)
v.api.choose("c", false)
ok("not inline: selects only", v.get().open === null && v.get().active === "c")
const row = v.part("row", { id: "a", level: 1, expanded: false, selected: true, label: "A" }).attrs
ok(
  "row aria",
  row.role === "treeitem" &&
    row["aria-level"] === "1" &&
    row["aria-expanded"] === "false" &&
    row["aria-selected"] === "true" &&
    row["aria-label"] === "A",
  row,
)
ok(
  "leaf has no expanded",
  v.part("row", { id: "c", level: 2, label: "C" }).attrs["aria-expanded"] === undefined,
)

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
