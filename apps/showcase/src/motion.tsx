// Demo page for HoldButton and the motion behaviours. Open motion.html in
// `bun run dev`; ?theme=cinematic and ?dark=1 pick the look.

import {
  NumberRoll,
  usePresence,
  useReorder,
  useRowSlide,
  useSwipeActions,
} from "@dobby-ai/kit-ui/behaviors"
import { Button } from "@dobby-ai/kit-ui/components/button"
import { HoldButton } from "@dobby-ai/kit-ui/components/hold-button"
import { ArchiveIcon, GripVerticalIcon, PauseIcon, Trash2Icon } from "lucide-react"
import { type ReactNode, StrictMode, useState } from "react"
import { createRoot } from "react-dom/client"
import { applyTheme, initialTheme } from "./themes"

const params = new URLSearchParams(location.search)
if (params.has("dark"))
  document.documentElement.classList.toggle("dark", params.get("dark") === "1")
await applyTheme(initialTheme())

function Section({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-border bg-bg-base p-4 sm:p-5">
      <h2 className="text-sm font-medium text-text-primary">{title}</h2>
      <p className="mt-0.5 mb-4 text-[13px] text-text-secondary">{hint}</p>
      {children}
    </section>
  )
}

const TASKS = ["Send invoice to Northwind", "Renew domain", "Review payroll", "Close March books"]

function ReorderList() {
  const [order, setOrder] = useState(TASKS)
  const reorder = useReorder({ order, onOrderChange: setOrder })
  const slide = useRowSlide(reorder.order)
  return (
    <div className="space-y-3">
      <ul className="divide-y divide-border rounded-lg border border-border">
        {reorder.order.map((task) => {
          const { ref, ...item } = reorder.itemProps(task)
          return (
            <li
              key={task}
              tabIndex={0}
              {...item}
              ref={(el) => {
                slide(task)(el)
                return ref(el)
              }}
              className="flex items-center gap-2 bg-bg-base px-2 py-2.5 text-sm outline-none select-none transition-[background-color,box-shadow,scale] duration-150 first:rounded-t-lg last:rounded-b-lg hover:bg-bg-elevated/60 focus-visible:ring-3 focus-visible:ring-ring/50 data-dragging:scale-[1.01] data-dragging:rounded-lg data-dragging:bg-bg-base data-dragging:shadow-xl data-dragging:ring-1 data-dragging:ring-border data-moving:bg-bg-elevated"
            >
              <button
                type="button"
                aria-label={`Move ${task}`}
                {...reorder.handleProps(task)}
                className="rounded p-1 text-text-hint transition-colors hover:bg-bg-elevated hover:text-text-primary focus-visible:ring-3 focus-visible:ring-ring/50 outline-none"
              >
                <GripVerticalIcon className="size-4" />
              </button>
              <span className="min-w-0 truncate">{task}</span>
            </li>
          )
        })}
      </ul>
      <Button variant="outline" size="sm" onClick={() => setOrder([...order].sort())}>
        Sort by name
      </Button>
    </div>
  )
}

const MAIL = [
  { id: "m1", from: "Stripe", text: "Payout of ₹12,480.00 sent" },
  { id: "m2", from: "GitHub", text: "Your build passed" },
  { id: "m3", from: "Linear", text: "3 issues assigned to you" },
]

function SwipeList() {
  const [rows, setRows] = useState(MAIL)
  const remove = (id: string) => setRows((r) => r.filter((x) => x.id !== id))
  const swipe = useSwipeActions({ onFullSwipe: (id) => (remove(id), true) })
  const action =
    "flex min-w-20 flex-col px-3 items-center justify-center gap-1 text-[11px] font-medium text-bg-base"
  return (
    <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border">
      {rows.map((row) => (
        <li key={row.id} {...swipe.rowProps(row.id)} tabIndex={0} className="group relative overflow-hidden outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
          <div {...swipe.actionsProps(row.id, "end")} className="absolute inset-y-0 right-0 flex">
            <button type="button" className={`${action} bg-primary`} onClick={() => remove(row.id)}>
              <ArchiveIcon className="size-4" /> Archive
            </button>
            <button type="button" className={`${action} bg-destructive`} onClick={() => remove(row.id)}>
              <Trash2Icon className="size-4" /> Delete
            </button>
          </div>
          <div {...swipe.contentProps(row.id)} className="relative flex items-center gap-3 bg-bg-base px-3 py-3 text-sm">
            <div className="min-w-0 flex-1">
              <div className="font-medium text-text-primary">{row.from}</div>
              <div className="truncate text-text-secondary">{row.text}</div>
            </div>
            {/* Desktop: the same actions on hover or focus, no swipe. */}
            <div className="hidden gap-1 opacity-0 transition-opacity duration-150 [@media(hover:hover)]:flex group-hover:opacity-100 group-focus-within:opacity-100">
              <Button variant="ghost" size="icon-sm" aria-label="Archive" onClick={() => remove(row.id)}>
                <ArchiveIcon />
              </Button>
              <Button variant="ghost" size="icon-sm" aria-label="Delete" onClick={() => remove(row.id)}>
                <Trash2Icon />
              </Button>
            </div>
          </div>
        </li>
      ))}
    </ul>
  )
}

function Presence() {
  const [open, setOpen] = useState(true)
  const p = usePresence(open)
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button variant="outline" size="sm" onClick={() => setOpen(!open)}>
        {open ? "Hide" : "Show"} notice
      </Button>
      {p.mounted && (
        <div
          ref={p.ref}
          className="rounded-lg border border-border bg-bg-elevated px-3 py-2 text-sm transition-[opacity,translate] duration-200 ease-out data-ending-style:opacity-0 data-starting-style:translate-y-1 data-starting-style:opacity-0"
        >
          Saved 2 minutes ago
        </div>
      )}
    </div>
  )
}

function Page() {
  const [total, setTotal] = useState(48210)
  return (
    <main className="min-h-dvh bg-background px-4 py-8 text-foreground sm:px-8">
      <div className="mx-auto grid max-w-5xl gap-4 lg:grid-cols-2">
        <h1 className="text-lg font-semibold lg:col-span-2">Motion</h1>
        <Section title="Hold to confirm" hint="Press and hold, or hold Space. Let go early to cancel.">
          <div className="flex flex-wrap items-center gap-3">
            <HoldButton size="sm">Hold to delete</HoldButton>
            <HoldButton>Hold to delete project</HoldButton>
            <HoldButton size="lg" icon={<PauseIcon />}>
              Hold to pause everything
            </HoldButton>
            <HoldButton tone="default">Hold to publish</HoldButton>
            <HoldButton disabled>Hold to delete</HoldButton>
            <HoldButton className="max-w-56">Hold to remove Northwind Regional Distribution</HoldButton>
          </div>
        </Section>
        <Section title="Number roll" hint="Digits roll to the new value.">
          <div className="flex items-end justify-between gap-3">
            <NumberRoll
              value={total}
              format={(n) => `₹${n.toLocaleString("en-IN")}`}
              className="text-3xl font-semibold tracking-tight"
            />
            <Button variant="outline" size="sm" onClick={() => setTotal((t) => t + 1240)}>
              Add ₹1,240
            </Button>
          </div>
        </Section>
        <Section title="Reorder" hint="Drag the handle, Alt+Up/Down, or long press on touch.">
          <ReorderList />
        </Section>
        <Section title="Swipe actions" hint="Swipe a row on touch; hover it on desktop.">
          <SwipeList />
        </Section>
        <Section title="Presence" hint="Stays mounted while it fades out.">
          <Presence />
        </Section>
      </div>
    </main>
  )
}

const root = document.getElementById("root")
if (!root) throw new Error("Root element #root not found")
createRoot(root).render(
  <StrictMode>
    <Page />
  </StrictMode>,
)
