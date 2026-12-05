"use client"
import { Button } from "@dobby-ai/kit-ui/components/button"
import { DiffView } from "@dobby-ai/kit-ui/components/diff-view"

export const SAMPLE_DIFF = `diff --git a/src/garden/plant.ts b/src/garden/plant.ts
--- a/src/garden/plant.ts
+++ b/src/garden/plant.ts
@@ -1,6 +1,7 @@ export function water
 import { schedule } from "./clock"
 
-const seeds = 3
+const seeds = 4
+const soil = "loam"
 
 export function water(pot: string) {
   return schedule(pot, { every: "2d" })
diff --git a/notes/new-idea.md b/notes/new-idea.md
new file mode 100644
--- /dev/null
+++ b/notes/new-idea.md
@@ -0,0 +1,2 @@
+# Idea
+Grow tomatoes on the balcony
`

export function DiffViewDemo() {
  return (
    <div className="w-full">
      <DiffView
        diff={SAMPLE_DIFF}
        annotations={[
          {
            file: "src/garden/plant.ts",
            line: 3,
            tone: "warn",
            content: "Four seeds may crowd a small pot.",
            actions: (
              <>
                <Button size="sm">Apply</Button>
                <Button size="sm" variant="ghost">
                  Dismiss
                </Button>
              </>
            ),
          },
        ]}
      />
    </div>
  )
}

export function DiffViewCollapsedDemo() {
  return (
    <div className="w-full">
      <DiffView diff={SAMPLE_DIFF} layout="unified" defaultCollapsed={["notes/new-idea.md"]} />
    </div>
  )
}
