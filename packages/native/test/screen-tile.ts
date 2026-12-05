/**
 * The shared screen-tile definition runs with no DOM at all, the precondition for
 * drawing it in React Native: zoom steps and clamps, panning only works while
 * zoomed in, and going back to 100% centres the picture.
 */
import { clampZoom, screenTile, zoomPercent } from "../../ui/src/behaviors/screen-tile"

let pass = 0,
  fail = 0
const ok = (n: string, c: boolean, d: unknown = "") => {
  c ? (pass++, console.log("  PASS", n)) : (fail++, console.log("  FAIL", n, d))
}

ok("no DOM here", typeof (globalThis as { document?: unknown }).document === "undefined")

const v = screenTile({ id: "s" })
ok("starts at 100%, centred", v.get().zoom === 1 && v.get().pan.x === 0)
v.api.panTo(10, 10)
ok("no pan at 100%", v.get().pan.x === 0)
v.api.zoomIn()
ok("zoom in steps by a quarter", v.get().zoom === 1.25 && zoomPercent(v.get().zoom) === 125)
v.api.panTo(30, -20)
ok("pans while zoomed", v.get().pan.x === 30 && v.get().pan.y === -20)
v.api.zoomOut()
ok("back to 100% centres", v.get().zoom === 1 && v.get().pan.x === 0 && v.get().pan.y === 0)
for (let i = 0; i < 30; i++) v.api.zoomIn()
ok("clamps at 400%", v.get().zoom === 4)
for (let i = 0; i < 30; i++) v.api.zoomOut()
ok("clamps at 50%", v.get().zoom === 0.5)
v.api.zoomIn()
v.api.panTo(5, 5)
v.api.reset()
ok("reset", v.get().zoom === 1 && v.get().pan.x === 0)
ok("clampZoom", clampZoom(9) === 4 && clampZoom(0) === 0.5)

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
