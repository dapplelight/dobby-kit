/**
 * The shared diff definition runs with no DOM at all, the precondition for
 * drawing it in React Native: the parser numbers lines, split pairing lines up
 * removals with additions, notes land on the right side, and files open and
 * close once per change.
 */
import { diffView, notesAt, pairLines, parseDiff, splitPath } from "../../ui/src/behaviors/diff"

let pass = 0,
  fail = 0
const ok = (n: string, c: boolean, d: unknown = "") => {
  c ? (pass++, console.log("  PASS", n)) : (fail++, console.log("  FAIL", n, d))
}

ok("no DOM here", typeof (globalThis as { document?: unknown }).document === "undefined")

const DIFF = `diff --git a/src/a.ts b/src/a.ts
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,3 +1,4 @@
 keep
-old
+new
+extra
 end
diff --git a/b.md b/b.md
new file mode 100644
--- /dev/null
+++ b/b.md
@@ -0,0 +1 @@
+hi
`
const files = parseDiff(DIFF)
ok(
  "two files, statuses",
  files.length === 2 && files[0]?.status === "modified" && files[1]?.status === "added",
)
ok("counts", files[0]?.additions === 2 && files[0]?.deletions === 1)
const lines = files[0]?.hunks[0]?.lines ?? []
ok("numbers", lines[1]?.oldLine === 2 && lines[2]?.newLine === 2 && lines[4]?.newLine === 4)
const pairs = pairLines(lines)
ok(
  "split pairs a removal with the first addition",
  pairs[1]?.left?.content === "old" && pairs[1]?.right?.content === "new",
)
ok(
  "extra addition has an empty left",
  pairs[2]?.left === undefined && pairs[2]?.right?.content === "extra",
)
const notes = [{ line: 2, side: "old" as const }, { line: 2 }]
ok(
  "notes by side",
  notesAt(notes, "old", 2).length === 1 &&
    notesAt(notes, "new", 2).length === 1 &&
    notesAt(notes, "new", undefined).length === 0,
)
ok("split path", splitPath("src/a.ts").dir === "src/" && splitPath("a.ts").dir === "")

const toggled: [string, boolean][] = []
const v = diffView({
  id: "d",
  defaultCollapsed: ["b.md"],
  onFileToggle: (p, o) => toggled.push([p, o]),
})
ok("collapsed starts closed", !v.api.isOpen("b.md") && v.api.isOpen("src/a.ts"))
ok("trigger reflects it", v.part("trigger", { path: "b.md" }).attrs["aria-expanded"] === "false")
v.api.toggle("b.md")
v.api.setOpen("b.md", true)
v.api.setOpen("src/a.ts", false)
ok(
  "open once, callback per change",
  v.api.isOpen("b.md") && !v.api.isOpen("src/a.ts") && toggled.length === 2,
  toggled,
)

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
