// A run's steps on one time axis, written once for every renderer: the web
// TraceWaterfall (kit-ui) and the React Native one (kit-native) both draw this
// definition. It owns which parents are collapsed, which step is open and which
// has focus. The pure helpers build the tree, the visible rows, the timing
// maths (where a bar sits on the track, where the axis ticks fall) and the
// duration text. Keyboard handling and drawing stay with each renderer.
import { type ComponentSlotDefinition, defineComponent } from "./define.js"

export type TraceStatus = "running" | "done" | "failed"

export interface TraceSpan {
  id: string
  /** The step this one runs inside. Unknown ids are treated as top level. */
  parentId?: string
  name: string
  /** Milliseconds, on any clock, as long as every span and `now` share it. */
  start: number
  /** Leave out while running: the bar then reaches `now`. */
  end?: number
  status: TraceStatus
}

export interface TraceNode<S extends TraceSpan = TraceSpan> {
  span: S
  depth: number
  children: TraceNode<S>[]
}

/** Below this a duration reads "< 0.1s" and the bar keeps a minimum width. */
export const FLOOR_MS = 100
/** Bars never get thinner than this share of the track, so a 0s step still shows. */
export const MIN_BAR = 0.6
/** Axis steps in milliseconds, smallest first. */
export const NICE_STEPS = [
  100, 200, 500, 1000, 2000, 5000, 10_000, 15_000, 30_000, 60_000, 120_000, 300_000, 600_000,
  900_000, 1_800_000, 3_600_000,
]

/** Spans as a tree from `parentId`, children in start order. Cycles and orphans become roots. */
export function buildTraceTree<S extends TraceSpan>(spans: readonly S[]): TraceNode<S>[] {
  const byId = new Map(spans.map((s) => [s.id, s]))
  const kids = new Map<string | undefined, S[]>()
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
  const grow = (parent: string | undefined, depth: number): TraceNode<S>[] =>
    (kids.get(parent) ?? [])
      .sort((a, b) => a.start - b.start)
      .map((span) => ({ span, depth, children: grow(span.id, depth + 1) }))
  return grow(undefined, 0)
}

const defaults = { traceUnderFloor: "< 0.1s" }

/** "< 0.1s", "0.4s", "12.3s", "6m 54s", "1h 2m". */
export function formatTraceDuration(ms: number, l: { traceUnderFloor: string } = defaults): string {
  if (ms < FLOOR_MS) return l.traceUnderFloor
  const s = ms / 1000
  if (s < 60) return `${s < 10 ? s.toFixed(1) : Math.round(s)}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${Math.round(s % 60)}s`
  return `${Math.floor(m / 60)}h ${m % 60}m`
}

/** Every node under `n`, depth first. */
export const descendants = <S extends TraceSpan>(n: TraceNode<S>): TraceNode<S>[] =>
  n.children.flatMap((c) => [c, ...descendants(c)])

/** Visible rows in order: a collapsed parent hides everything under it. */
export function visibleRows<S extends TraceSpan>(
  tree: readonly TraceNode<S>[],
  collapsed: ReadonlySet<string>,
): { node: TraceNode<S>; parent?: string }[] {
  const out: { node: TraceNode<S>; parent?: string }[] = []
  const walk = (ns: readonly TraceNode<S>[], parent?: string) => {
    for (const n of ns) {
      out.push({ node: n, parent })
      if (!collapsed.has(n.span.id)) walk(n.children, n.span.id)
    }
  }
  walk(tree)
  return out
}

export interface TraceTiming {
  /** Where the trace starts. */
  t0: number
  /** Milliseconds from `t0` to the last end, at least 1. */
  total: number
  /** A span's end: its own, or `now` while it runs. Never before its start. */
  endOf(s: TraceSpan): number
  /** Left offset and width of a span on the track, in percent, with the floor applied. */
  place(s: TraceSpan): { left: number; width: number }
  /** Axis tick positions as fractions of the track, on round steps, about five across. */
  ticks: number[]
}

/** The timing maths for `spans`. `now` is where running bars end; default the latest start or end. */
export function traceTiming(spans: readonly TraceSpan[], now?: number): TraceTiming {
  const t0 = spans.length ? Math.min(...spans.map((s) => s.start)) : 0
  const tNow = now ?? Math.max(t0, ...spans.map((s) => s.end ?? s.start))
  const endOf = (s: TraceSpan) => Math.max(s.start, s.end ?? tNow)
  const total = Math.max(1, ...spans.map((s) => endOf(s) - t0))
  const step =
    NICE_STEPS.find((n) => n >= total / 5) ?? Math.ceil(total / 5 / 3_600_000) * 3_600_000
  return {
    t0,
    total,
    endOf,
    place: (s) => {
      const left = ((s.start - t0) / total) * 100
      const width = Math.max(MIN_BAR, ((endOf(s) - s.start) / total) * 100)
      return { left: Math.min(left, 100 - width), width }
    },
    ticks: Array.from({ length: Math.floor(total / step) + 1 }, (_, k) => (k * step) / total),
  }
}

export interface TraceWaterfallOptions {
  /** Parents that start collapsed. */
  defaultCollapsed?: readonly string[]
}

export interface TraceWaterfallState {
  collapsed: ReadonlySet<string>
  /** The step whose detail is shown inline (phone layouts). */
  open: string | null
  /** The step with focus. */
  active: string | null
}

export interface TraceWaterfallApi {
  /** Collapses or expands a parent; with no `to`, flips it. */
  toggle(id: string, to?: boolean): void
  setActive(id: string): void
  /** Makes a step active and, when `inline`, opens or closes its detail. */
  choose(id: string, inline: boolean): void
}

/** What a row says about itself, for its accessibility attributes. */
export interface TraceRowProps {
  id: string
  /** 1 for top level. */
  level: number
  /** Leave out for a step with nothing to open. */
  expanded?: boolean
  selected?: boolean
  label: string
}
type Part = ComponentSlotDefinition<TraceWaterfallState, TraceWaterfallApi, never>

export const traceWaterfall = defineComponent<
  TraceWaterfallOptions,
  TraceWaterfallState,
  TraceWaterfallApi
>({
  name: "trace-waterfall",
  options: { defaultCollapsed: "list" },
  state: (o) => ({ collapsed: new Set(o.defaultCollapsed ?? []), open: null, active: null }),
  api: ({ store }) => ({
    toggle: (id, to) => {
      const next = new Set(store.get().collapsed)
      if (to ?? !next.has(id)) next.add(id)
      else next.delete(id)
      store.set({ collapsed: next })
    },
    setActive: (id) => store.set({ active: id }),
    choose: (id, inline) =>
      store.set({ active: id, ...(inline ? { open: store.get().open === id ? null : id } : {}) }),
  }),
  slots: (slot) => ({
    root: slot({}),
    // ponytail: `define` types every slot's props as `never`; this one takes a row's facts, so cast.
    row: slot<TraceRowProps>({
      props: {
        id: "id",
        level: "number",
        expanded: "boolean",
        selected: "boolean",
        label: "string",
      },
      role: "treeitem",
      attrs: (_, { props }) => ({
        "aria-level": String(props.level),
        "aria-expanded": props.expanded === undefined ? undefined : String(props.expanded),
        "aria-selected": String(!!props.selected),
        "aria-label": props.label,
      }),
    }) as unknown as Part,
  }),
})
