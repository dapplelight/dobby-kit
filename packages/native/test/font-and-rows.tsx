import { strict as assert } from "node:assert"
import { createElement as h, html } from "./rn-stub"

const { mock } = await import("bun:test")
const tag =
  (name: string) =>
  ({ children, style }: { children?: unknown; style?: unknown }) => {
    const state = { selected: false, checked: false, disabled: false, percent: 1 }
    const s = (typeof style === "function" ? style(state) : style) as Record<string, unknown>[]
    const flat = Array.isArray(s) ? Object.assign({}, ...s) : (s ?? {})
    return h(
      name,
      {
        "data-font": flat.fontFamily,
        "data-height": flat.height,
        "data-min-height": flat.minHeight,
      },
      typeof children === "function"
        ? children(state)
        : (children ?? (name === "value" ? "4%" : undefined)),
    )
  }
mock.module("../src/ui-sdk", () =>
  Object.fromEntries(
    "Field FieldDescription FieldError FieldLabel Meter MeterIndicator MeterLabel MeterTrack MeterValue Progress ProgressIndicator ProgressLabel ProgressTrack ProgressValue Switch Tabs Separator SwitchThumb TabsList TabsPanel TabsTab Button"
      .split(" ")
      .map((n) => [n, tag(n === "Button" ? "button" : n.endsWith("Value") ? "value" : "div")]),
  ),
)
const { Button, EmptyState, ListRow, MeterBar, Tabs, TextField, Toast } = await import(
  "../src/basics"
)
const { FilterChipBar, MoneyAmount } = await import("../src/finance")
const { LogView } = await import("../src/log-view")
const { FontProvider, Text } = await import("../src/text")

const inFont = (el: unknown, fontFamily?: string) => html(h(FontProvider, { fontFamily }, el))

// Every word a part draws is inside an element that carries the font.
const parts: [string, unknown][] = [
  ["Button", h(Button, null, "Save")],
  ["Tabs", h(Tabs, { items: [{ value: "a", label: "Meera" }] })],
  ["TextField", h(TextField, { label: "Amount", description: "In rupees", error: "Needed" })],
  ["MeterBar", h(MeterBar, { label: "Food", value: 4 })],
  ["ListRow", h(ListRow, { title: "Alerts", subtitle: "Bills" })],
  ["Toast", h(Toast, { message: "Saved", description: "Just now", onDismiss() {} })],
  ["EmptyState", h(EmptyState, { title: "Nothing" })],
  ["MoneyAmount", h(MoneyAmount, { value: 5, smallerDecimals: true })],
  [
    "FilterChipBar",
    h(FilterChipBar, {
      filters: [{ id: "1", label: "Month", value: "May" }],
      onRemove() {},
      onAdd() {},
      summary: "9 payments",
    }),
  ],
]
/** Text that no ancestor gives a font to. */
function bare(markup: string): string[] {
  const open: boolean[] = []
  const out: string[] = []
  for (const [, close, attrs, text] of markup.matchAll(/<(\/?)\w+([^>]*)>|([^<]+)/g)) {
    if (text !== undefined) {
      if (!open.includes(true)) out.push(text)
    } else if (close) open.pop()
    else if (!/^input/.test(attrs ?? "")) open.push(/data-font="AnekTamil"/.test(attrs ?? ""))
  }
  return out
}
for (const [name, el] of parts) {
  const out = inFont(el, "AnekTamil").replace(/<input[^>]*>/g, "")
  assert.deepEqual(bare(out), [], `${name} drew text without the font`)
  assert.doesNotMatch(inFont(el), /data-font/, `${name} sets a font nobody asked for`)
}
assert.match(inFont(h(TextField, { label: "Amount" }), "AnekTamil"), /<input data-font="AnekTamil"/)

// Code stays monospace, and words inside it do not switch back.
const log = inFont(h(LogView, { lines: [{ text: "GET /health 200" }] }), "AnekTamil")
assert.match(log, /data-font="monospace"[^>]*>[^<]*(<span[^>]*>)?[^<]*GET/)
assert.equal(
  inFont(h(Text, { style: { fontFamily: "monospace" } }, h(Text, null, "x")), "AnekTamil"),
  '<span data-font="monospace"><span>x</span></span>',
)

// Double-size text needs room: nothing that holds words has a fixed height.
for (const el of [
  h(Button, null, "Save"),
  h(Tabs, { items: [{ value: "a", label: "Meera" }] }),
  h(TextField, { label: "Amount" }),
]) {
  assert.doesNotMatch(html(el), /data-height/)
  assert.match(html(el), /data-min-height/)
}

// A row is a button only when pressing it does something.
assert.doesNotMatch(html(h(ListRow, { title: "Alerts" })), /<button/)
assert.match(html(h(ListRow, { title: "Alerts", onPress() {} })), /<button/)

console.log("font, large text and rows: ok")
