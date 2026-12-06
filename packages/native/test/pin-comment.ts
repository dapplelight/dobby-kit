/**
 * The shared pin-comment helpers run with no DOM: a press maps to 0..1 fractions
 * clamped to the box, fractions print as percentages, labels use the first words.
 */
import {
  clampUnit,
  firstWords,
  pinPercent,
  pointToFraction,
} from "../../ui/src/behaviors/pin-comment"

let pass = 0,
  fail = 0
const ok = (n: string, c: boolean, d: unknown = "") => {
  c ? (pass++, console.log("  PASS", n)) : (fail++, console.log("  FAIL", n, d))
}

ok("no DOM here", typeof (globalThis as { document?: unknown }).document === "undefined")
const rect = { left: 10, top: 20, width: 200, height: 100 }
const mid = pointToFraction(110, 70, rect)
ok("press maps to fractions", mid.x === 0.5 && mid.y === 0.5, mid)
const out = pointToFraction(-50, 999, rect)
ok("clamps to the box", out.x === 0 && out.y === 1, out)
const none = pointToFraction(5, 5, { left: 0, top: 0, width: 0, height: 0 })
ok("zero box gives 0", none.x === 0 && none.y === 0)
ok("percent", pinPercent(0.25) === "25%" && pinPercent(2) === "100%")
ok("clampUnit", clampUnit(-1) === 0 && clampUnit(0.3) === 0.3)
ok("first words cut", firstWords("The label wraps onto two lines here") === "The label wraps onto…")
ok("first words short", firstWords("  Nice  ") === "Nice" && firstWords(undefined) === "")
console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
