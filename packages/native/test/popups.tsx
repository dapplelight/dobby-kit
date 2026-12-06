import { strict as assert } from "node:assert"
import { createElement as h, html } from "./rn-stub"

// React DOM's test renderer expects a server snapshot. The native host only
// needs the client snapshot because it never renders on the server.
const react = await import("react")
const { mock } = await import("bun:test")
mock.module("react", () => ({
  ...react,
  useSyncExternalStore: (_subscribe: unknown, snapshot: () => unknown) => snapshot(),
}))

const { Menu, MenuTrigger, Popover, PopoverContent, PopoverTitle, PopoverTrigger, PopupHost } =
  await import("@dobbykit/native/primitives")

// The public entry point must load the real fork driver and primitives, without
// a mock core or a patched renderer.
const preview = (open: boolean) =>
  html(
    h(
      PopupHost,
      null,
      h(
        Popover,
        { open },
        h(PopoverTrigger, { accessibilityLabel: "Inspect" }, "Inspect"),
        h(PopoverContent, { inline: true }, h(PopoverTitle, null, "Change details")),
      ),
      h(Menu, { open: false }, h(MenuTrigger, { accessibilityLabel: "Actions" }, "Actions")),
    ),
  )

assert.match(preview(false), /aria-label="Inspect"/)
assert.match(preview(false), /aria-label="Actions"/)
assert.doesNotMatch(preview(false), /Change details/)
assert.match(preview(true), /Change details/)
console.log("PASS popup primitives render through the public native kit entry")
