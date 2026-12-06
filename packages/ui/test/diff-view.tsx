/**
 * DiffView: the parser (add, remove, context, several files, the no-newline
 * marker), an annotation under the right line and side, and a file that opens
 * and closes from its header.
 */
import { GlobalRegistrator } from "@happy-dom/global-registrator"

GlobalRegistrator.register()

const { cleanup, render, screen } = await import("@testing-library/react")
const { default: userEvent } = await import("@testing-library/user-event")
const { DiffView, parseDiff } = await import("../src/components/ui/diff-view")

let pass = 0,
  fail = 0
const ok = (n: string, c: boolean, d: unknown = "") => {
  c ? (pass++, console.log("  PASS", n)) : (fail++, console.log("  FAIL", n, d))
}
async function t(name: string, fn: () => Promise<void> | void) {
  try {
    await fn()
  } catch (e) {
    ok(`${name} (threw: ${(e as Error).message.split("\n")[0]})`, false)
  } finally {
    cleanup()
  }
}

const DIFF = `diff --git a/src/garden/plant.ts b/src/garden/plant.ts
index 1111111..2222222 100644
--- a/src/garden/plant.ts
+++ b/src/garden/plant.ts
@@ -1,4 +1,4 @@ export function water
 const pot = "clay"
-const seeds = 3
+const seeds = 4
+const soil = "loam"
 export { pot }
-// -- old note
\\ No newline at end of file
diff --git a/notes/new-idea.md b/notes/new-idea.md
new file mode 100644
--- /dev/null
+++ b/notes/new-idea.md
@@ -0,0 +1,2 @@
+# Idea
+Grow tomatoes
\\ No newline at end of file
`

await t("parser: files, kinds, numbers, marker", () => {
  const files = parseDiff(DIFF)
  ok("two files", files.length === 2, files.length)
  const [a, b] = files
  ok("paths", a?.path === "src/garden/plant.ts" && b?.path === "notes/new-idea.md")
  ok("statuses", a?.status === "modified" && b?.status === "added", [a?.status, b?.status])
  ok("counts", a?.additions === 2 && a?.deletions === 2, [a?.additions, a?.deletions])
  const lines = a?.hunks[0]?.lines ?? []
  ok("hunk header kept", a?.hunks[0]?.header.startsWith("@@ -1,4 +1,4 @@") === true)
  ok(
    "context numbered on both sides",
    lines[0]?.kind === "context" && lines[0].oldLine === 1 && lines[0].newLine === 1,
  )
  ok(
    "removed has old line only",
    lines[1]?.kind === "del" && lines[1].oldLine === 2 && lines[1].newLine === undefined,
  )
  ok(
    "added has new line only",
    lines[3]?.kind === "add" && lines[3].newLine === 3 && lines[3].oldLine === undefined,
  )
  ok(
    "a removed '-- x' line is not a file header",
    lines[5]?.kind === "del" && lines[5].content === "// -- old note",
  )
  ok(
    "no-newline marker on the line before it",
    lines[5]?.noNewline === true && !lines[4]?.noNewline,
  )
  ok(
    "new file lines start at 1",
    b?.hunks[0]?.lines[1]?.newLine === 2 && b.hunks[0].lines[1].noNewline === true,
  )
  ok("empty input", parseDiff("").length === 0)
})

await t("annotation sits under its line and side", () => {
  const { container } = render(
    <DiffView
      diff={DIFF}
      layout="unified"
      annotations={[
        {
          file: "src/garden/plant.ts",
          line: 3,
          tone: "warn",
          content: "Four seeds may crowd the pot.",
          actions: <button type="button">Accept</button>,
        },
        { file: "src/garden/plant.ts", line: 2, side: "old", tone: "info", content: "Was three." },
      ]}
    />,
  )
  const notes = container.querySelectorAll("[data-slot=diff-view-annotation]")
  ok("two notes", notes.length === 2, notes.length)
  const warn = screen.getByText("Four seeds may crowd the pot.").closest("tr")
  const before = warn?.previousElementSibling
  ok(
    "new-side note follows new line 3",
    before?.textContent?.includes('const soil = "loam"') === true,
    before?.textContent,
  )
  const info = screen.getByText("Was three.").closest("tr")?.previousElementSibling
  ok(
    "old-side note follows old line 2",
    info?.textContent?.includes("const seeds = 3") === true,
    info?.textContent,
  )
  ok(
    "tone on the note",
    notes[0]?.getAttribute("data-tone") === "warn" ||
      notes[1]?.getAttribute("data-tone") === "warn",
  )
  ok("app's button rendered", !!screen.getByRole("button", { name: "Accept" }))
})

await t("a file opens and closes from its header", async () => {
  const user = userEvent.setup()
  const toggled: [string, boolean][] = []
  const { container } = render(
    <DiffView
      diff={DIFF}
      defaultCollapsed={["notes/new-idea.md"]}
      onFileToggle={(p, o) => toggled.push([p, o])}
    />,
  )
  const [first, second] = Array.from(
    container.querySelectorAll("[data-slot=diff-view-trigger]"),
  ) as HTMLElement[]
  ok("first open", first?.getAttribute("aria-expanded") === "true")
  ok("collapsed one starts closed", second?.getAttribute("aria-expanded") === "false")
  await user.click(first as HTMLElement)
  ok("click closes", first?.getAttribute("aria-expanded") === "false")
  ok(
    "callback told",
    toggled[0]?.[0] === "src/garden/plant.ts" && toggled[0]?.[1] === false,
    toggled,
  )
  ;(second as HTMLElement).focus()
  await user.keyboard("{Enter}")
  ok("Enter opens", second?.getAttribute("aria-expanded") === "true")
  await user.keyboard(" ")
  ok("Space closes", second?.getAttribute("aria-expanded") === "false")
  ok("summary line", !!screen.getByText("2 files changed, 4 additions and 2 deletions"))
})

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
