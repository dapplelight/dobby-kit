import { strict as assert } from "node:assert"
import { createElement as h, html } from "./rn-stub"

// The vendored renderer needs AppState and native host APIs absent in this stub.
// Keep kit rendering real and replace only its SDK boundary.
const { mock } = await import("bun:test")
mock.module("../src/ui-sdk", () =>
  Object.fromEntries(
    [
      "Button",
      "Field",
      "FieldDescription",
      "FieldError",
      "FieldLabel",
      "Meter",
      "MeterIndicator",
      "MeterLabel",
      "MeterTrack",
      "MeterValue",
      "Progress",
      "ProgressIndicator",
      "ProgressLabel",
      "ProgressTrack",
      "ProgressValue",
      "Switch",
      "Tabs",
      "Separator",
      "SwitchThumb",
      "TabsList",
      "TabsPanel",
      "TabsTab",
    ].map((name) => [
      name,
      ({ children }) =>
        h(
          name === "Button" ? "button" : "div",
          null,
          typeof children === "function" ? children({ selected: true }) : children,
        ),
    ]),
  ),
)
const { Badge, Toast, EmptyState, BottomSheet } = await import("../src/basics")
const { toast, getToasts } = await import("../src/toast-store")

assert.match(
  html(h(Badge, { count: 120, renderContent: ({ text }) => h("b", null, text) })),
  /<b>99\+<\/b>/,
)
assert.match(
  html(h(Badge, { dot: true, labels: { accessibilityLabel: "Unread" } })),
  /aria-label="Unread"/,
)
assert.match(
  html(h(Toast, { message: "Saved", renderTitle: (text) => h("b", null, text) })),
  /<b>Saved<\/b>/,
)
assert.match(
  html(
    h(Toast, {
      labels: { message: "Stored", description: "Ready", close: "Dismiss" },
      onDismiss() {},
    }),
  ),
  /Stored.*Ready.*Dismiss/,
)
assert.match(
  html(h(EmptyState, { renderTitle: (text) => h("b", null, text) })),
  /<b>Nothing here yet<\/b>/,
)
assert.match(
  html(
    h(EmptyState, {
      labels: { title: "No files", description: "Add one", action: "Create" },
      onAction() {},
    }),
  ),
  /No files.*Add one.*Create/,
)
assert.match(
  html(
    h(BottomSheet, {
      open: true,
      onOpenChange() {},
      renderHeader: ({ close }) => h("b", null, typeof close),
    }),
  ),
  /<b>function<\/b>/,
)
assert.match(
  html(
    h(BottomSheet, {
      open: true,
      onOpenChange() {},
      labels: { title: "Options", description: "Choose", close: "Done" },
    }),
  ),
  /Options.*Done.*Choose/,
)
assert.equal(html(h(BottomSheet, { open: false, onOpenChange() {}, title: "Hidden" })), "")
let dismissed = 0
const id = toast.show("First", { duration: 10, onDismiss: () => dismissed++ })
assert.equal(getToasts()[0].message, "First")
await new Promise((resolve) => setTimeout(resolve, 25))
assert.equal(getToasts().length, 0)
assert.equal(dismissed, 1)
toast("Old", { id, duration: 10 })
toast("Updated", { id, duration: Infinity })
await new Promise((resolve) => setTimeout(resolve, 25))
assert.equal(getToasts().length, 1)
assert.equal(getToasts()[0].message, "Updated")
toast.dismiss(id)
assert.equal(getToasts().length, 0)
console.log(
  "13 basics checks passed: render props, labels, hidden sheet, toast show/update/auto-hide/dismiss",
)
