/** The example replay script: a switch, pressed and then toggled back with Space. */
import assert from "node:assert/strict"
import { GlobalRegistrator } from "@happy-dom/global-registrator"

GlobalRegistrator.register()

const { switchPrimitive } = await import("@ui-sdk/core/switch")
const { replay } = await import("./replay")
type Step = import("./replay").Step

// Plain JSON: another platform's runner can read the same script.
const script: Step[] = [{ press: { part: "root" } }, { keys: ["Space"] }]
const markup = `<root aria-label="Reminders"><thumb></thumb></root>`

const records = await replay(switchPrimitive, {}, markup, script)
assert.deepEqual(
  records.map((r) => (r.state as { checked: boolean }).checked),
  [true, false],
  "on after the press, off after Space",
)
assert.deepEqual(
  records.map((r) => r.changes.map((c) => [c.key, c.value, c.reason])),
  [[["checked", true, "press"]], [["checked", false, "press"]]],
)
assert.deepEqual(records[1]?.focused, { part: "root" })
assert.deepEqual(JSON.parse(JSON.stringify(records)), records, "records are plain JSON")
console.log("  PASS switch: press on, Space off")

await assert.rejects(
  replay(switchPrimitive, {}, markup, [{ keys: ["Tab"] }, { press: { part: "knob" } }]),
  { message: 'Step 2: no part "knob"' },
)
assert.equal(document.body.children.length, 0, "unmounted, after a failure too")
console.log("  PASS an unknown part names the step, and the mount is removed")

await GlobalRegistrator.unregister()
