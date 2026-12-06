/**
 * The shared hold definition runs with no DOM at all (no window, no document),
 * the precondition for drawing it in React Native: a full hold confirms once,
 * an early release does not, disabled never does.
 */
import { holdButton } from "../../ui/src/behaviors/hold"

let pass = 0,
  fail = 0
const ok = (n: string, c: boolean, d: unknown = "") => {
  c ? (pass++, console.log("  PASS", n)) : (fail++, console.log("  FAIL", n, d))
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

ok("no DOM here", typeof (globalThis as { document?: unknown }).document === "undefined")

let fired = 0
const a = holdButton({ id: "a", holdMs: 40, onConfirm: () => fired++ })
ok("press starts a hold", a.api.press() && a.get().holding)
ok("data-holding while held", a.part("root").attrs["data-holding"] === "")
await wait(70)
ok("confirms once at holdMs", fired === 1 && a.get().done, fired)
ok("press after done is refused", !a.api.press())

let early = 0
const b = holdButton({ id: "b", holdMs: 40, onConfirm: () => early++ })
b.api.press()
await wait(10)
b.api.release()
await wait(60)
ok("early release: nothing fired", early === 0 && !b.get().holding && !b.get().done)

const c = holdButton({ id: "c", holdMs: 10, disabled: true, onConfirm: () => early++ })
ok("disabled refuses press", !c.api.press())

let afterDestroy = 0
const d = holdButton({ id: "d", holdMs: 30, onConfirm: () => afterDestroy++ })
d.api.press()
d.destroy()
await wait(60)
ok("destroy cancels pending hold timer", afterDestroy === 0, afterDestroy)

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
