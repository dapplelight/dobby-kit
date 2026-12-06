/**
 * The native PinComment draws through the render props: renderPin replaces the
 * marker, pinIcon replaces its number, labels replace its text. Rendered in memory, so no device is needed.
 */
import { createRequire } from "node:module"

const req = createRequire(import.meta.url)
const { createElement } = req("../../ui/node_modules/react")
const { renderToStaticMarkup } = req("../../ui/node_modules/react-dom/server")
// A stand-in for react-native: each part becomes a tag, so the markup can be read.
const part = (tag: string) => (p: Record<string, unknown>) =>
  createElement(tag, { "aria-label": p["aria-label"] ?? p.accessibilityLabel }, p.children as never)
Bun.plugin({
  name: "rn-stub",
  setup(b) {
    b.module("react-native", () => ({
      exports: {
        View: part("div"),
        Text: part("span"),
        Pressable: part("button"),
        Image: part("img"),
        ScrollView: part("div"),
        KeyboardAvoidingView: part("div"),
        TextInput: part("input"),
        Modal: (p: { visible?: boolean; children?: unknown }) =>
          p.visible ? (p.children as never) : null,
        Platform: { OS: "android" },
        useColorScheme: () => "light",
        AccessibilityInfo: {
          isReduceMotionEnabled: () => Promise.resolve(false),
          addEventListener: () => ({ remove() {} }),
        },
      },
      loader: "object",
    }))
  },
})
const { PinComment } = await import("../src/pin-comment")

let pass = 0,
  fail = 0
const ok = (n: string, c: boolean, d: unknown = "") => {
  c ? (pass++, console.log("  PASS", n)) : (fail++, console.log("  FAIL", n, d))
}

const pins = [
  {
    id: "a",
    x: 0.2,
    y: 0.3,
    comments: [{ id: "1", author: "Ann", text: "Move this button left a bit" }],
  },
  { id: "b", x: 0.8, y: 0.6, resolved: true },
]
const base = { source: { uri: "x.png" }, pins, onAddPin: () => {}, scheme: "light" as const }
const html = (extra = {}) => renderToStaticMarkup(<PinComment {...base} {...extra} />)

const def = html()
ok("default marker shows numbers", def.includes(">1<"))
ok("pin label has first words", def.includes("Pin 1, Move this button left…"), def)
ok("resolved pin is a tick", def.includes("✓"))
const custom = html({ renderPin: (_p: unknown, s: { index: number }) => <b>MARK{s.index}</b> })
ok(
  "renderPin replaces the marker",
  custom.includes("MARK0") && custom.includes("MARK1") && !custom.includes(">1<"),
)
ok("pinIcon replaces the number", html({ pinIcon: <i>ICON</i> }).includes("ICON"))
ok("labels replace text", html({ labels: { addPin: "Drop one" } }).includes("Drop one"))
ok("hideHint hides the hint", !html({ hideHint: true }).includes("Tap a pin to read its thread"))
console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
