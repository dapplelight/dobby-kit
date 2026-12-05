"use client"
import { type TraceSpan, TraceWaterfall } from "@dobby-ai/kit-ui/domain/trace-waterfall"
import { useState } from "react"

const SPANS: TraceSpan[] = [
  { id: "plan", name: "Plan the bake", start: 0, end: 3800, status: "done" },
  { id: "read", parentId: "plan", name: "Read order sheet", start: 0, end: 1200, status: "done" },
  { id: "pick", parentId: "plan", name: "Pick recipes", start: 1200, end: 3700, status: "done" },
  { id: "pantry", parentId: "plan", name: "Check pantry", start: 3700, end: 3760, status: "done" },
  { id: "dough", name: "Make dough", start: 3900, end: 14200, status: "done", meta: "4 trays" },
  { id: "mix", parentId: "dough", name: "Mix", start: 3900, end: 6100, status: "done" },
  { id: "knead", parentId: "dough", name: "Knead", start: 6100, end: 14200, status: "done" },
  {
    id: "oven",
    name: "Preheat oven",
    start: 14300,
    end: 15900,
    status: "failed",
    detail: "Oven 2 stayed at 140° after 90s.",
  },
  { id: "bake", name: "Bake loaves", start: 16000, status: "running", meta: "2 of 4" },
]

export function TraceWaterfallDemo() {
  const [picked, setPicked] = useState<string>()
  return (
    <div className="w-full">
      <TraceWaterfall
        spans={SPANS}
        now={23400}
        defaultCollapsed={["dough"]}
        selectedId={picked}
        onSelect={(s) => setPicked(s.id)}
      />
    </div>
  )
}
