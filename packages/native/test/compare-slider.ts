/**
 * The shared compare-slider definition runs with no DOM: the split starts at 50,
 * rounds, clamps to 0..100, steps by 1 (10 with shift) and maps a press x to a share.
 */
import { clampSplit, compareSlider, splitForKey } from "../../ui/src/behaviors/compare-slider"

let pass = 0,
  fail = 0
const ok = (n: string, c: boolean, d: unknown = "") => {
  c ? (pass++, console.log("  PASS", n)) : (fail++, console.log("  FAIL", n, d))
}

ok("no DOM here", typeof (globalThis as { document?: unknown }).document === "undefined")
const v = compareSlider({ id: "c" })
ok("starts in the middle", v.get().pos === 50)
v.api.increment()
ok("steps by 1", v.get().pos === 51)
v.api.decrement(true)
ok("big step is 10", v.get().pos === 41)
v.api.setFromX(150, 300)
ok("press x maps to a share", v.get().pos === 50)
v.api.setFromX(1, 0)
ok("zero width ignored", v.get().pos === 50)
v.api.setPos(250)
ok("clamps high", v.get().pos === 100)
v.api.setPos(-5)
ok("clamps low", v.get().pos === 0)
v.api.setPos(33.6)
ok("rounds", v.get().pos === 34)
ok("default value", compareSlider({ id: "d", defaultValue: 80 }).get().pos === 80)
ok(
  "keys",
  splitForKey("ArrowRight", false, 5) === 6 &&
    splitForKey("ArrowLeft", true, 5) === 0 &&
    splitForKey("End", false, 5) === 100 &&
    splitForKey("Home", false, 5) === 0 &&
    splitForKey("x", false, 5) === null,
)
ok("clampSplit", clampSplit(120) === 100)
console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
