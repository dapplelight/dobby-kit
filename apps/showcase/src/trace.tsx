// Demo page for TraceWaterfall. Open trace.html in `bun run dev`;
// ?theme=cinematic and ?dark=1 pick the look, ?still=1 stops the clock.

import { type TraceSpan, TraceWaterfall } from "@dobby-ai/kit-ui/domain/trace-waterfall"
import { StrictMode, useEffect, useState } from "react"
import { createRoot } from "react-dom/client"
import { applyTheme, initialTheme } from "./themes"

const params = new URLSearchParams(location.search)
if (params.has("dark"))
  document.documentElement.classList.toggle("dark", params.get("dark") === "1")
await applyTheme(initialTheme())

const SPANS: TraceSpan[] = [
  { id: "plan", name: "Plan the bake", start: 0, end: 3800, status: "done", meta: "3 notes" },
  { id: "read", parentId: "plan", name: "Read order sheet", start: 0, end: 1200, status: "done" },
  { id: "pick", parentId: "plan", name: "Pick recipes", start: 1200, end: 3700, status: "done" },
  { id: "pantry", parentId: "plan", name: "Check pantry", start: 3700, end: 3760, status: "done" },
  {
    id: "dough",
    name: "Make dough",
    start: 3900,
    end: 14200,
    status: "done",
    meta: "4 trays",
  },
  {
    id: "mix",
    parentId: "dough",
    name: "Mix flour and water",
    start: 3900,
    end: 6100,
    status: "done",
  },
  { id: "knead", parentId: "dough", name: "Knead", start: 6100, end: 10400, status: "done" },
  { id: "rest", parentId: "dough", name: "Rest", start: 10400, end: 14200, status: "done" },
  {
    id: "oven",
    name: "Preheat oven",
    start: 14300,
    end: 15900,
    status: "failed",
    meta: "retry 1",
    detail: "Oven 2 stayed at 140° after 90s. The step stops at the first failed check.",
  },
  {
    id: "bake",
    name: "Bake loaves",
    start: 16000,
    status: "running",
    meta: "2 of 4",
    detail: "Tray 3 is in. Two trays left, about 40s each.",
  },
  { id: "tray1", parentId: "bake", name: "Tray 1", start: 16000, end: 18600, status: "done" },
  { id: "tray2", parentId: "bake", name: "Tray 2", start: 18600, end: 21100, status: "done" },
  { id: "tray3", parentId: "bake", name: "Tray 3", start: 21100, status: "running" },
]

function Page() {
  const still = params.has("still")
  const [now, setNow] = useState(23400)
  useEffect(() => {
    if (still) return
    const id = setInterval(() => setNow((n) => n + 200), 200)
    return () => clearInterval(id)
  }, [still])
  const [picked, setPicked] = useState<string>()
  return (
    <main className="min-h-dvh bg-background px-4 py-8 text-foreground sm:px-8">
      <div className="mx-auto max-w-6xl">
        <div className="mb-4 flex items-baseline justify-between gap-3">
          <h1 className="text-lg font-semibold">Morning bake</h1>
          <p className="font-mono text-[12px] tabular-nums text-text-muted">
            {(now / 1000).toFixed(1)}s · {SPANS.length} steps
          </p>
        </div>
        <TraceWaterfall
          spans={SPANS}
          now={now}
          defaultCollapsed={["dough"]}
          selectedId={picked}
          onSelect={(s) => setPicked(s.id)}
        />
      </div>
    </main>
  )
}

const root = document.getElementById("root")
if (root)
  createRoot(root).render(
    <StrictMode>
      <Page />
    </StrictMode>,
  )
