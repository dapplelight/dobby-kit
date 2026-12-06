/**
 * Each of the first five native parts draws through its render props and its
 * labels object: a render prop replaces the default drawing, a label override
 * shows, and the default text is unchanged. Rendered in memory with a stand-in
 * for react-native, so no device is needed.
 */
import { createElement as h, html } from "./rn-stub"

const { HoldButton } = await import("../src/hold-button")
const { LogView } = await import("../src/log-view")
const { DiffView } = await import("../src/diff-view")
const { TraceWaterfall } = await import("../src/trace-waterfall")
const { ScreenTile } = await import("../src/screen-tile")

let pass = 0,
  fail = 0
const ok = (n: string, c: boolean, d: unknown = "") => {
  c ? (pass++, console.log("  PASS", n)) : (fail++, console.log("  FAIL", n, d))
}

// HoldButton
const hb = (extra = {}) => html(h(HoldButton, { scheme: "light", ...extra }, "Hold to delete"))
ok("HoldButton default label", hb().includes("Hold to delete"))
ok(
  "HoldButton renderLabel is used",
  hb({ renderLabel: (s: { done: boolean }) => h("b", null, `MINE ${s.done}`) }).includes(
    "MINE false",
  ) && !hb({ renderLabel: () => h("b", null, "X") }).includes("Hold to delete"),
)
ok(
  "HoldButton labels.hint shows",
  hb({ labels: { hint: "Keep pressing" } }).includes("Keep pressing"),
)

// LogView
const lines = [{ time: "09:00:00", level: "error", text: "boom happened" }, { text: "fine" }]
const lv = (extra = {}) => html(h(LogView, { lines, scheme: "light", ...extra }))
ok("LogView default row and text", lv().includes("boom happened") && lv().includes("Live"))
const row = lv({
  renderRow: (l: { text: string }, s: { index: number }) => h("i", null, `ROW${s.index}:${l.text}`),
})
ok(
  "LogView renderRow is used",
  row.includes("ROW0:boom happened") && row.includes("ROW1:fine"),
  row,
)
ok("LogView labels show", lv({ labels: { live: "En vivo" } }).includes("En vivo"))

// DiffView
const diff = `diff --git a/a.ts b/a.ts
index 1..2 100644
--- a/a.ts
+++ b/a.ts
@@ -1,2 +1,2 @@
 keep
-old line
+new line
`
const dv = (extra = {}) => html(h(DiffView, { diff, scheme: "light", ...extra }))
ok("DiffView default shows code", dv().includes("new line") && dv().includes("1 file changed"))
const dl = dv({
  renderLine: (l: { content: string }, s: { side: string }) =>
    h("u", null, `LINE:${s.side}:${l.content}`),
})
ok(
  "DiffView renderLine is used",
  dl.includes("LINE:old:old line") &&
    dl.includes("LINE:new:new line") &&
    !dl.includes("accessible"),
  dl,
)
ok(
  "DiffView renderFileHeader is used",
  dv({ renderFileHeader: (f: { path: string }) => h("h1", null, `HEAD ${f.path}`) }).includes(
    "HEAD a.ts",
  ),
)
ok("DiffView labels show", dv({ labels: { summary: () => "resumen" } }).includes("resumen"))

// TraceWaterfall
const spans = [
  { id: "r", name: "Run", start: 0, end: 1000, status: "done" },
  { id: "c", parentId: "r", name: "Child", start: 100, end: 500, status: "failed" },
]
const tw = (extra = {}) => html(h(TraceWaterfall, { spans, scheme: "light", ...extra }))
ok("TraceWaterfall default rows", tw().includes("Child") && tw().includes("Run timeline"))
const tr = tw({
  renderRow: (s: { name: string }, st: { depth: number }) =>
    h("em", null, `TR${st.depth}:${s.name}`),
})
ok(
  "TraceWaterfall renderRow is used",
  tr.includes("TR0:Run") && tr.includes("TR1:Child") && !tr.includes(">Child<"),
  tr,
)
ok(
  "TraceWaterfall renderBar is used",
  tw({
    renderBar: (_s: unknown, b: { status: string }) => h("s", null, `BAR:${b.status}`),
  }).includes("BAR:failed"),
)
ok(
  "TraceWaterfall labels show",
  tw({ labels: { title: "Linea de tiempo" } }).includes("Linea de tiempo"),
)

// ScreenTile
const st = (extra = {}) =>
  html(
    h(ScreenTile, {
      source: { uri: "x" },
      title: "Run",
      caption: "/runs",
      device: "phone",
      theme: "dark",
      scheme: "light",
      ...extra,
    }),
  )
ok(
  "ScreenTile default caption and chips",
  st().includes("/runs") && st().includes("Phone") && st().includes("Dark"),
)
ok(
  "ScreenTile renderCaption is used",
  st({ renderCaption: (i: { title: string }) => h("q", null, `CAP:${i.title}`) }).includes(
    "CAP:Run",
  ) && !st({ renderCaption: () => h("q", null, "z") }).includes("/runs"),
)
ok(
  "ScreenTile renderViewerControls is used",
  st({
    defaultOpen: true,
    renderViewerControls: (c: { percent: number }) => h("p", null, `CTRL:${c.percent}`),
  }).includes("CTRL:100"),
)
ok("ScreenTile labels show", st({ labels: { phone: "Telefono" } }).includes("Telefono"))

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
