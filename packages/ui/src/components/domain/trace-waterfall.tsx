"use client"

// A run's steps on one time axis. Wide screens: a waterfall, with fixed
// columns for status, name and duration, then a bar placed by start and end.
// Nested steps indent under their parent with a chevron and a child count; a
// collapsed parent is one line whose bar carries a tick per hidden step.
// Phone width: a vertical list, a thin duration bar per row, tap to open the
// row's detail inline. One tree for keyboard and screen readers: Up/Down
// move, Left/Right collapse and expand, Enter opens a step.
// Recipe: Tooltip (UI SDK tooltip) + usePrefersReducedMotion + stage-rail colours
import { Check, ChevronRight, LoaderCircle, X } from "lucide-react"
import * as React from "react"

import { usePrefersReducedMotion } from "../../behaviors/motion.js"
import { DESKTOP_QUERY, useMediaQuery } from "../../hooks/use-media-query.js"
import { type Labels, useLabels } from "../../lib/labels.js"
import { cn } from "../../lib/utils.js"
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip.js"

type TraceStatus = "running" | "done" | "failed"

interface TraceSpan {
  id: string
  /** The step this one runs inside. Unknown ids are treated as top level. */
  parentId?: string
  name: string
  /** Milliseconds, on any clock, as long as every span and `now` share it. */
  start: number
  /** Leave out while running: the bar then reaches `now`. */
  end?: number
  status: TraceStatus
  /** A short extra shown beside the duration and in the tooltip (a cost, a count). */
  meta?: React.ReactNode
  /** Shown when the step is opened inline on phone width. */
  detail?: React.ReactNode
}

interface TraceNode {
  span: TraceSpan
  depth: number
  children: TraceNode[]
}

type TraceWaterfallPart =
  | "axis"
  | "row"
  | "icon"
  | "name"
  | "badge"
  | "duration"
  | "meta"
  | "track"
  | "bar"
  | "label"
  | "detail"

interface TraceWaterfallProps extends Omit<React.ComponentProps<"div">, "children" | "onSelect"> {
  spans: readonly TraceSpan[]
  /** Called with the step a click or Enter opens. */
  onSelect?: (span: TraceSpan) => void
  /** Tints this step's row. */
  selectedId?: string
  /** Where running bars end. Default: the latest start or end among the spans. */
  now?: number
  /** Parents that start collapsed. */
  defaultCollapsed?: readonly string[]
  /** "auto" (default) is bars from 768px up and the list below it. */
  layout?: "auto" | "bars" | "list"
  /** Classes per part, merged over the defaults. */
  classNames?: Partial<Record<TraceWaterfallPart, string>>
}

/** Below this a duration reads "< 0.1s" and the bar keeps a minimum width. */
const FLOOR_MS = 100
/** Bars never get thinner than this share of the track, so a 0s step still shows. */
const MIN_BAR = 0.6
/** A bar narrower than this share of the track puts its duration outside. */
const LABEL_INSIDE = 9
/** Axis steps in milliseconds, smallest first. */
const NICE_STEPS = [
  100, 200, 500, 1000, 2000, 5000, 10_000, 15_000, 30_000, 60_000, 120_000, 300_000, 600_000,
  900_000, 1_800_000, 3_600_000,
]

/** Spans as a tree from `parentId`, children in start order. Cycles and orphans become roots. */
function buildTraceTree(spans: readonly TraceSpan[]): TraceNode[] {
  const byId = new Map(spans.map((s) => [s.id, s]))
  const kids = new Map<string | undefined, TraceSpan[]>()
  for (const s of spans) {
    // A parent that is missing, itself, or reached by a loop is no parent.
    let p = s.parentId && byId.has(s.parentId) ? s.parentId : undefined
    for (let seen = new Set([s.id]), at = p; at; at = byId.get(at)?.parentId) {
      if (seen.has(at)) {
        p = undefined
        break
      }
      seen = seen.add(at)
    }
    kids.set(p, [...(kids.get(p) ?? []), s])
  }
  const grow = (parent: string | undefined, depth: number): TraceNode[] =>
    (kids.get(parent) ?? [])
      .sort((a, b) => a.start - b.start)
      .map((span) => ({ span, depth, children: grow(span.id, depth + 1) }))
  return grow(undefined, 0)
}

/** "< 0.1s", "0.4s", "12.3s", "6m 54s", "1h 2m". */
function formatTraceDuration(ms: number, l: Pick<Labels, "traceUnderFloor"> = defaults): string {
  if (ms < FLOOR_MS) return l.traceUnderFloor
  const s = ms / 1000
  if (s < 60) return `${s < 10 ? s.toFixed(1) : Math.round(s)}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${Math.round(s % 60)}s`
  return `${Math.floor(m / 60)}h ${m % 60}m`
}
const defaults = { traceUnderFloor: "< 0.1s" }

const BAR: Record<TraceStatus, string> = {
  done: "bg-primary",
  running: "bg-accent-blue",
  failed: "bg-accent-red",
}

function StatusIcon({ status, className }: { status: TraceStatus; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "grid size-5 shrink-0 place-items-center rounded-full",
        status === "done" && "bg-primary/12 text-primary",
        status === "failed" && "bg-accent-red/12 text-accent-red",
        status === "running" && "text-accent-blue",
        className,
      )}
    >
      {status === "done" && <Check className="size-3" strokeWidth={3} />}
      {status === "failed" && <X className="size-3" strokeWidth={3} />}
      {status === "running" && (
        <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" />
      )}
    </span>
  )
}

/** Every node under `n`, depth first. */
const descendants = (n: TraceNode): TraceNode[] => n.children.flatMap((c) => [c, ...descendants(c)])

function TraceWaterfall({
  spans,
  onSelect,
  selectedId,
  now,
  defaultCollapsed = [],
  layout = "auto",
  classNames = {},
  className,
  ...props
}: TraceWaterfallProps) {
  const l = useLabels()
  const reduced = usePrefersReducedMotion()
  const desktop = useMediaQuery(DESKTOP_QUERY)
  const bars = layout === "bars" || (layout === "auto" && desktop)

  const [collapsed, setCollapsed] = React.useState(() => new Set(defaultCollapsed))
  const [open, setOpen] = React.useState<string | null>(null)
  const [active, setActive] = React.useState<string | null>(null)
  const rowRefs = React.useRef(new Map<string, HTMLElement>())
  const drawn = React.useRef(new Set<string>())

  const tree = React.useMemo(() => buildTraceTree(spans), [spans])
  const t0 = spans.length ? Math.min(...spans.map((s) => s.start)) : 0
  const tNow = now ?? Math.max(t0, ...spans.map((s) => s.end ?? s.start))
  const endOf = (s: TraceSpan) => Math.max(s.start, s.end ?? tNow)
  const total = Math.max(1, ...spans.map((s) => endOf(s) - t0))

  // Visible rows: a collapsed parent hides everything under it.
  const rows = React.useMemo(() => {
    const out: { node: TraceNode; parent?: string }[] = []
    const walk = (ns: TraceNode[], parent?: string) => {
      for (const n of ns) {
        out.push({ node: n, parent })
        if (!collapsed.has(n.span.id)) walk(n.children, n.span.id)
      }
    }
    walk(tree)
    return out
  }, [tree, collapsed])

  const focusId = rows.some((r) => r.node.span.id === active) ? active : rows[0]?.node.span.id
  const words: Record<TraceStatus, string> = {
    running: l.traceRunning,
    done: l.traceDone,
    failed: l.traceFailed,
  }

  const move = (id: string | undefined) => {
    if (!id) return
    setActive(id)
    rowRefs.current.get(id)?.focus()
  }
  const toggle = (id: string, to?: boolean) =>
    setCollapsed((c) => {
      const next = new Set(c)
      if (to ?? !next.has(id)) next.add(id)
      else next.delete(id)
      return next
    })
  const choose = (s: TraceSpan) => {
    setActive(s.id)
    if (!bars) setOpen((o) => (o === s.id ? null : s.id))
    onSelect?.(s)
  }

  const onKeyDown = (e: React.KeyboardEvent, i: number) => {
    const { node, parent } = rows[i]
    const id = node.span.id
    const isOpen = node.children.length > 0 && !collapsed.has(id)
    const keys: Record<string, () => void> = {
      ArrowDown: () => move(rows[i + 1]?.node.span.id),
      ArrowUp: () => move(rows[i - 1]?.node.span.id),
      Home: () => move(rows[0]?.node.span.id),
      End: () => move(rows.at(-1)?.node.span.id),
      ArrowRight: () =>
        node.children.length === 0
          ? undefined
          : isOpen
            ? move(node.children[0].span.id)
            : toggle(id, false),
      ArrowLeft: () => (isOpen ? toggle(id, true) : move(parent)),
      Enter: () => choose(node.span),
      " ": () => choose(node.span),
    }
    const run = keys[e.key]
    if (!run) return
    e.preventDefault()
    run()
  }

  /** Left offset and width of a span on the track, in percent, with the floor applied. */
  const place = (s: TraceSpan) => {
    const left = ((s.start - t0) / total) * 100
    const width = Math.max(MIN_BAR, ((endOf(s) - s.start) / total) * 100)
    return { left: Math.min(left, 100 - width), width }
  }

  /** The bar draws in once, the first time a finished step shows. */
  const drawIn = (id: string, status: TraceStatus) => (el: HTMLElement | null) => {
    if (!el || status === "running" || drawn.current.has(id)) return
    drawn.current.add(id)
    if (reduced || typeof el.animate !== "function") return
    el.animate([{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }], {
      duration: 420,
      easing: "cubic-bezier(.2,.8,.2,1)",
      delay: Math.min(drawn.current.size, 12) * 24,
      fill: "backwards",
    })
  }

  // Axis ticks on round steps (0s, 5s, 10s...), about five across.
  const step =
    NICE_STEPS.find((n) => n >= total / 5) ?? Math.ceil(total / 5 / 3_600_000) * 3_600_000
  const ticks = Array.from({ length: Math.floor(total / step) + 1 }, (_, k) => (k * step) / total)

  return (
    <div
      data-slot="trace-waterfall"
      data-layout={bars ? "bars" : "list"}
      className={cn(
        "min-w-0 overflow-hidden rounded-xl border border-border-default bg-bg-surface",
        className,
      )}
      {...props}
    >
      {bars && (
        <div
          aria-hidden
          data-slot="trace-waterfall-axis"
          className={cn(
            "grid h-9 grid-cols-[28px_minmax(0,1fr)_72px_minmax(0,1.6fr)] items-center gap-x-3 border-b border-border-subtle pr-5 pl-3 text-caption text-text-muted lg:grid-cols-[28px_minmax(0,1fr)_72px_minmax(0,2fr)]",
            classNames.axis,
          )}
        >
          <span />
          <span>{l.traceStep}</span>
          <span className="text-right">{l.traceDuration}</span>
          <span className="relative h-full">
            {ticks.map((f) => (
              <span
                key={f}
                className={cn(
                  "absolute top-1/2 -translate-y-1/2 font-mono text-[11px] tabular-nums",
                  f === 0 ? "" : f > 0.94 ? "-translate-x-full" : "-translate-x-1/2",
                )}
                style={{ left: `${f * 100}%` }}
              >
                {f === 0
                  ? "0s"
                  : formatTraceDuration(Math.round(total * f), l).replace(/\.0s$/, "s")}
              </span>
            ))}
          </span>
        </div>
      )}
      <div role="tree" aria-label={l.traceLabel} className="relative py-1">
        {rows.map(({ node }, i) => {
          const s = node.span
          const ms = endOf(s) - s.start
          const dur = formatTraceDuration(ms, l)
          const hasKids = node.children.length > 0
          const isCollapsed = hasKids && collapsed.has(s.id)
          const isOpen = !bars && open === s.id
          const { left, width } = place(s)
          const inside = width >= LABEL_INSIDE
          const hidden = isCollapsed ? descendants(node) : []
          const selected = selectedId === s.id
          const label = `${s.name}, ${dur}, ${words[s.status]}${
            isCollapsed ? `, ${l.traceHidden(hidden.length)}` : ""
          }`

          const chevron = hasKids ? (
            // Pointer shortcut only: keyboard users toggle with Left and Right on the row.
            <span
              aria-hidden
              data-slot="trace-waterfall-chevron"
              onClick={(e) => {
                e.stopPropagation()
                toggle(s.id)
              }}
              className="-my-3 -ml-2 grid h-11 w-7 shrink-0 cursor-pointer place-items-center text-text-muted hover:text-text-primary"
            >
              <ChevronRight
                className={cn(
                  "size-3.5 transition-transform duration-150 motion-reduce:transition-none",
                  !isCollapsed && "rotate-90",
                )}
              />
            </span>
          ) : (
            <span aria-hidden className="w-5 shrink-0" />
          )

          const badge = hasKids && (
            <span
              data-slot="trace-waterfall-badge"
              aria-hidden
              className={cn(
                "shrink-0 rounded-full border border-border-subtle bg-bg-elevated px-1.5 font-mono text-[10.5px] leading-4 tabular-nums text-text-secondary",
                classNames.badge,
              )}
            >
              {node.children.length}
            </span>
          )

          const meta = s.meta != null && (
            <span
              data-slot="trace-waterfall-meta"
              className={cn(
                "shrink-0 font-mono text-[11.5px] tabular-nums text-text-muted",
                classNames.meta,
              )}
            >
              {s.meta}
            </span>
          )

          // The outer box is placed on the track (and is the tooltip's trigger);
          // the inner one is the bar that draws in and pulses.
          const bar = (thin: boolean) => (
            <div
              className="absolute inset-y-0 transition-[left,width] duration-300 ease-out motion-reduce:transition-none"
              style={{ left: `${left}%`, width: `${width}%` }}
            >
              <div
                ref={drawIn(s.id, s.status)}
                data-slot="trace-waterfall-bar"
                data-status={s.status}
                data-width={width}
                className={cn(
                  "absolute inset-0 origin-left rounded-[3px]",
                  BAR[s.status],
                  hasKids && !isCollapsed && "opacity-35",
                  s.status === "running" &&
                    "animate-pulse bg-[linear-gradient(90deg,transparent,rgb(255_255_255/0.25))] motion-reduce:animate-none",
                  thin && "rounded-full",
                  classNames.bar,
                )}
              >
                {isCollapsed &&
                  !thin &&
                  hidden
                    .filter((h) => h.span.start > s.start)
                    .map((h) => (
                      <span
                        key={h.span.id}
                        className="absolute inset-y-1 w-px bg-white/45"
                        style={{
                          left: `${Math.min(100, ((h.span.start - s.start) / Math.max(1, ms)) * 100)}%`,
                        }}
                      />
                    ))}
              </div>
            </div>
          )

          const common = {
            ref: (el: HTMLElement | null) => {
              if (el) rowRefs.current.set(s.id, el)
              else rowRefs.current.delete(s.id)
            },
            "aria-level": node.depth + 1,
            "aria-expanded": hasKids ? !isCollapsed : undefined,
            "aria-selected": selected,
            "aria-label": label,
            "data-slot": "trace-waterfall-row",
            "data-status": s.status,
            "data-id": s.id,
            onFocus: () => setActive(s.id),
            onClick: () => choose(s),
            onKeyDown: (e: React.KeyboardEvent) => onKeyDown(e, i),
          } as const

          if (bars) {
            return (
              <div
                key={s.id}
                {...common}
                role="treeitem"
                tabIndex={s.id === focusId ? 0 : -1}
                className={cn(
                  "group grid min-h-11 cursor-pointer grid-cols-[28px_minmax(0,1fr)_72px_minmax(0,1.6fr)] items-center gap-x-3 pr-5 pl-3 outline-none transition-colors duration-100 hover:bg-bg-elevated/70 focus-visible:bg-bg-elevated focus-visible:shadow-[inset_2px_0_0_var(--color-ring)] motion-reduce:transition-none lg:grid-cols-[28px_minmax(0,1fr)_72px_minmax(0,2fr)]",
                  selected && "bg-primary/6 hover:bg-primary/8",
                  classNames.row,
                )}
              >
                <StatusIcon status={s.status} className={classNames.icon} />
                <span
                  className="flex min-w-0 items-center gap-1.5"
                  style={{ paddingLeft: node.depth * 16 }}
                >
                  {chevron}
                  <span
                    data-slot="trace-waterfall-name"
                    className={cn(
                      "truncate text-[13px] text-text-primary",
                      node.depth === 0 && "font-medium",
                      s.status === "failed" && "text-accent-red",
                      classNames.name,
                    )}
                  >
                    {s.name}
                  </span>
                  {badge}
                  <span className="flex-1" />
                  {meta}
                </span>
                <span
                  data-slot="trace-waterfall-duration"
                  className={cn(
                    "text-right font-mono text-[12px] tabular-nums text-text-secondary",
                    classNames.duration,
                  )}
                >
                  {dur}
                </span>
                <div
                  data-slot="trace-waterfall-track"
                  className={cn("relative h-5", classNames.track)}
                >
                  {ticks.slice(1).map((f) => (
                    <span
                      key={f}
                      aria-hidden
                      className="absolute -inset-y-3 w-px bg-border-subtle/70"
                      style={{ left: `${f * 100}%` }}
                    />
                  ))}
                  <Tooltip>
                    <TooltipTrigger asChild>{bar(false)}</TooltipTrigger>
                    <TooltipContent className="font-sans">
                      <span className="block font-medium">{s.name}</span>
                      <span className="block opacity-75">
                        {words[s.status]} · {dur} · +{formatTraceDuration(s.start - t0, l)}
                        {s.meta != null && <> · {s.meta}</>}
                      </span>
                    </TooltipContent>
                  </Tooltip>
                  <span
                    aria-hidden
                    data-slot="trace-waterfall-label"
                    className={cn(
                      "pointer-events-none absolute top-1/2 -translate-y-1/2 whitespace-nowrap font-mono text-[11px] font-medium tabular-nums",
                      inside ? "pl-1.5 text-primary-foreground" : "pl-1.5 text-text-secondary",
                      inside && s.status !== "done" && "text-bg-base",
                      hasKids && !isCollapsed && inside && "text-text-primary",
                      classNames.label,
                    )}
                    style={
                      inside
                        ? { left: `${left}%` }
                        : left + width > 82
                          ? { right: `${100 - left}%`, paddingRight: 6 }
                          : { left: `${left + width}%` }
                    }
                  >
                    {dur}
                  </span>
                </div>
              </div>
            )
          }

          return (
            <div
              key={s.id}
              {...common}
              role="treeitem"
              tabIndex={s.id === focusId ? 0 : -1}
              aria-expanded={hasKids ? !isCollapsed : s.detail != null ? isOpen : undefined}
              className={cn(
                "cursor-pointer border-b border-border-subtle px-3 outline-none last:border-b-0 focus-visible:bg-bg-elevated focus-visible:shadow-[inset_2px_0_0_var(--color-ring)]",
                (selected || isOpen) && "bg-bg-elevated/60",
                classNames.row,
              )}
            >
              <div
                className="flex min-h-11 items-center gap-2 pt-2.5"
                style={{ paddingLeft: node.depth * 14 }}
              >
                <StatusIcon status={s.status} className={classNames.icon} />
                {chevron}
                <span
                  data-slot="trace-waterfall-name"
                  className={cn(
                    "min-w-0 flex-1 truncate text-[14px] text-text-primary",
                    node.depth === 0 && "font-medium",
                    s.status === "failed" && "text-accent-red",
                    classNames.name,
                  )}
                >
                  {s.name}
                </span>
                {badge}
                {meta}
                <span
                  data-slot="trace-waterfall-duration"
                  className={cn(
                    "w-14 shrink-0 text-right font-mono text-[12px] tabular-nums text-text-secondary",
                    classNames.duration,
                  )}
                >
                  {dur}
                </span>
              </div>
              <div
                data-slot="trace-waterfall-track"
                className={cn(
                  "relative mt-1.5 mb-2.5 h-1 rounded-full bg-bg-elevated",
                  classNames.track,
                )}
                style={{ marginLeft: node.depth * 14 + 28 }}
              >
                {bar(true)}
              </div>
              {isOpen && (
                <div
                  data-slot="trace-waterfall-detail"
                  className={cn(
                    "mb-3 rounded-lg border border-border-subtle bg-bg-base p-3 text-[13px] text-text-secondary",
                    classNames.detail,
                  )}
                  style={{ marginLeft: node.depth * 14 + 28 }}
                >
                  <dl className="mb-2 flex gap-4 font-mono text-[11.5px] tabular-nums">
                    <div>
                      <dt className="text-text-hint">{l.traceStarted}</dt>
                      <dd className="text-text-primary">+{formatTraceDuration(s.start - t0, l)}</dd>
                    </div>
                    <div>
                      <dt className="text-text-hint">{l.traceDuration}</dt>
                      <dd className="text-text-primary">{dur}</dd>
                    </div>
                    {s.meta != null && (
                      <div>
                        <dt className="text-text-hint">{l.traceMeta}</dt>
                        <dd className="text-text-primary">{s.meta}</dd>
                      </div>
                    )}
                  </dl>
                  {s.detail}
                </div>
              )}
            </div>
          )
        })}
        {rows.length === 0 && (
          <p className="px-4 py-6 text-center text-caption text-text-muted">{l.traceEmpty}</p>
        )}
      </div>
    </div>
  )
}

export type { TraceNode, TraceSpan, TraceStatus, TraceWaterfallPart, TraceWaterfallProps }
export { buildTraceTree, formatTraceDuration, TraceWaterfall }
