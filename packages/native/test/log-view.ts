/**
 * The shared log definition runs with no DOM at all, the precondition for
 * drawing it in React Native: following flips on scroll, search helpers count
 * and mark matches, copy text keeps times.
 */
import {
  countMatches,
  isFollowing,
  joinLines,
  logView,
  queryRegex,
  splitMatches,
  toLine,
} from "../../ui/src/behaviors/log-view"

let pass = 0,
  fail = 0
const ok = (n: string, c: boolean, d: unknown = "") => {
  c ? (pass++, console.log("  PASS", n)) : (fail++, console.log("  FAIL", n, d))
}

ok("no DOM here", typeof (globalThis as { document?: unknown }).document === "undefined")

const v = logView({ id: "a" })
ok("starts following", isFollowing(v.get()) && v.part("root").attrs["data-following"] === "")
v.api.measure(1000, 100, 200)
ok(
  "scrolled up: paused",
  !isFollowing(v.get()) && v.part("root").attrs["data-following"] === undefined,
)
v.api.measure(1000, 790, 200)
ok("near the bottom: following again", isFollowing(v.get()))
v.setOptions({ id: "a", follow: false })
ok("follow off never follows", !isFollowing(v.get()))

const rows = ["Kettle on", { text: "kettle (3s) paused", time: "09:00:03" }].map(toLine)
const re = queryRegex("kettle")
ok("matches counted, case-insensitive", countMatches(rows, re) === 2)
ok("regex characters are literal", countMatches(rows, queryRegex("(3s)")) === 1)
ok("odd parts are matches", splitMatches("a Kettle b", re)[1] === "Kettle")
ok("empty query: no regex", queryRegex("") === null && countMatches(rows, null) === 0)
ok("copy text keeps times", joinLines(rows) === "Kettle on\n09:00:03 kettle (3s) paused")

v.api.setQuery("x")
ok("query set and cleared", v.get().query === "x" && (v.api.clear(), v.get().query === ""))

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
