// TraceWaterfall for React Native: draws the same `traceWaterfall` definition and
// timing maths the web TraceWaterfall draws (kit-ui behaviors/trace-waterfall).
// Phones get the vertical list: one row per step with a status mark, a chevron
// that folds its children, the name, a child count and the duration, and under
// it a thin bar placed by start and end on the whole run's time. Nested steps
// indent. There is no hover on a phone, so tapping a row selects it and opens
// its detail (start, duration, extra) inline; tapping again closes it. Each
// row's role and aria state go through `toNativeProps`; collapse and expand are
// also offered as screen reader actions. Status colours, radii and sizes come
// from kit-tokens/native. Reduced motion (AccessibilityInfo) stops the running
// bar's pulse and draws bars in at once.
import { nativeTheme, type ThemeName } from "@dobbykit/tokens/native"
import {
  type TraceSpan as BaseSpan,
  buildTraceTree,
  descendants,
  formatTraceDuration,
  type TraceStatus,
  traceTiming,
  traceWaterfall,
  visibleRows,
} from "@dobbykit/ui/behaviors/trace-waterfall"
import * as React from "react"
import {
  AccessibilityInfo,
  Animated,
  Platform,
  Pressable,
  type StyleProp,
  useColorScheme,
  View,
  type ViewStyle,
} from "react-native"
import { toNativeProps } from "./native-props"
import { Text } from "./text"

export type { TraceStatus }

export interface TraceSpan extends BaseSpan {
  /** A short extra beside the duration and in the detail (a cost, a count). */
  meta?: string
  /** Shown when the step is opened. */
  detail?: React.ReactNode
}

export interface TraceWaterfallProps {
  spans: readonly TraceSpan[]
  /** Called with the step a tap selects. */
  onSelect?: (span: TraceSpan) => void
  /** Tints this step's row. */
  selectedId?: string
  /** Where running bars end. Default: the latest start or end among the spans. */
  now?: number
  /** Parents that start collapsed. */
  defaultCollapsed?: readonly string[]
  /** Default "dobby". */
  theme?: ThemeName
  /** Defaults to the OS scheme. */
  scheme?: "light" | "dark"
  style?: StyleProp<ViewStyle>
  /** Extra style for the title bar. */
  headerStyle?: StyleProp<ViewStyle>
  /** Extra style for each row's press target. */
  rowStyle?: StyleProp<ViewStyle>
  /** Extra style for the track each bar sits on. */
  trackStyle?: StyleProp<ViewStyle>
  /** Extra style for each bar's fill. */
  barStyle?: StyleProp<ViewStyle>
  /** Extra style for the opened detail panel. */
  detailStyle?: StyleProp<ViewStyle>
  /** Replaces what a row shows (title line and bar). Taps and actions stay. */
  renderRow?: (span: TraceSpan, state: TraceRowState) => React.ReactNode
  /** Replaces a bar's fill; it is placed on the track by `left` and `width` (percent). */
  renderBar?: (span: TraceSpan, state: TraceBarState) => React.ReactNode
  /** Labels, in your language. */
  labels?: Partial<typeof LABELS>
}

export interface TraceRowState {
  depth: number
  /** The detail panel is open. */
  open: boolean
  /** The row's children are folded away. */
  collapsed: boolean
  selected: boolean
  /** Formatted duration, like "1.2s". */
  duration: string
  /** Fold or unfold the children. */
  toggle: () => void
}

export interface TraceBarState {
  status: TraceStatus
  /** Percent of the run, from the left. */
  left: number
  /** Percent of the run. */
  width: number
  color: string
  depth: number
}

const LABELS = {
  title: "Run timeline",
  step: "Step",
  duration: "Duration",
  started: "Started",
  meta: "Details",
  running: "running",
  done: "done",
  failed: "failed",
  underFloor: "< 0.1s",
  spans: (n: number) => (n === 1 ? "1 span" : `${n} spans`),
  hidden: (n: number) => (n === 1 ? "1 step hidden" : `${n} steps hidden`),
  empty: "No steps yet",
  expand: "Expand",
  collapse: "Collapse",
}

const MONO = Platform.select({ ios: "Menlo", default: "monospace" })
/** Per level, up to three levels. Every row's bar starts at BAR_LEFT whatever its depth: one shared time axis. */
const INDENT = 14
const GUTTER = 12
const BAR_LEFT = GUTTER + 56

/** `#rrggbb` or `rgba(...)` at an alpha. */
function alpha(color: string, a: number) {
  if (/^#[0-9a-f]{6}$/i.test(color)) {
    const n = Number.parseInt(color.slice(1), 16)
    return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${a})`
  }
  return color.replace(/,\s*[\d.]+\)$/, `, ${a})`)
}

function useReducedMotion() {
  const [reduced, setReduced] = React.useState(false)
  React.useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setReduced)
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduced)
    return () => sub.remove()
  }, [])
  return reduced
}

function Pulse({
  on,
  reduced,
  style,
  children,
}: {
  on: boolean
  reduced: boolean
  style?: StyleProp<ViewStyle>
  children?: React.ReactNode
}) {
  const v = React.useRef(new Animated.Value(1)).current
  React.useEffect(() => {
    if (!on || reduced) return v.setValue(1)
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(v, { toValue: 0.55, duration: 800, useNativeDriver: true }),
        Animated.timing(v, { toValue: 1, duration: 800, useNativeDriver: true }),
      ]),
    )
    loop.start()
    return () => loop.stop()
  }, [on, reduced, v])
  return <Animated.View style={[style, { opacity: v }]}>{children}</Animated.View>
}

function Chevron({ open, reduced, color }: { open: boolean; reduced: boolean; color: string }) {
  const turn = React.useRef(new Animated.Value(open ? 1 : 0)).current
  React.useEffect(() => {
    if (reduced) return turn.setValue(open ? 1 : 0)
    Animated.timing(turn, { toValue: open ? 1 : 0, duration: 150, useNativeDriver: true }).start()
  }, [open, reduced, turn])
  return (
    <Animated.Text
      style={{
        fontSize: 22,
        lineHeight: 22,
        color,
        transform: [
          { rotate: turn.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "90deg"] }) },
        ],
      }}
    >
      ›
    </Animated.Text>
  )
}

export function TraceWaterfall({
  spans,
  onSelect,
  selectedId,
  now,
  defaultCollapsed,
  theme = "dobby",
  scheme,
  style,
  headerStyle,
  rowStyle,
  trackStyle,
  barStyle,
  detailStyle,
  renderRow,
  renderBar,
  labels,
}: TraceWaterfallProps) {
  const l = { ...LABELS, ...labels }
  const id = React.useId()
  const tree = React.useMemo(() => buildTraceTree(spans), [spans])
  // Parents below the second level start folded, unless the caller says which.
  const [view] = React.useState(() =>
    traceWaterfall({
      id,
      defaultCollapsed:
        defaultCollapsed ??
        (function deep(ns: typeof tree): string[] {
          return ns.flatMap((n) => [
            ...(n.depth >= 2 && n.children.length ? [n.span.id] : []),
            ...deep(n.children),
          ])
        })(tree),
    }),
  )
  const { collapsed, open } = React.useSyncExternalStore(view.subscribe, view.get, view.get)
  React.useEffect(() => () => view.destroy(), [view])

  const os = useColorScheme()
  const t = nativeTheme(theme, scheme ?? os)
  const c = t.colors
  const reduced = useReducedMotion()

  const timing = React.useMemo(() => traceTiming(spans, now), [spans, now])
  const rows = React.useMemo(() => visibleRows(tree, collapsed), [tree, collapsed])
  const drawn = React.useRef(new Set<string>())

  const color: Record<TraceStatus, string> = {
    done: c.primary,
    running: c.accentBlue,
    failed: c.accentRed,
  }
  const words: Record<TraceStatus, string> = {
    running: l.running,
    done: l.done,
    failed: l.failed,
  }
  const dur = (ms: number) => formatTraceDuration(ms, { traceUnderFloor: l.underFloor })
  const mono = { fontFamily: MONO, fontVariant: ["tabular-nums"] as const }

  return (
    <View
      accessibilityLabel={l.title}
      style={[
        {
          borderWidth: 1,
          borderColor: c.borderDefault,
          borderRadius: t.radius.xl,
          backgroundColor: c.bgBase,
          overflow: "hidden",
        },
        style,
      ]}
    >
      <View
        style={[
          {
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            height: 40,
            paddingHorizontal: 12,
            borderBottomWidth: 1,
            borderBottomColor: c.borderSubtle,
          },
          headerStyle,
        ]}
      >
        <Text style={{ fontSize: 12, color: c.textMuted }}>{l.title}</Text>
        {spans.length > 0 && (
          <Text style={[mono, { fontSize: 12, color: c.textSecondary }]}>{dur(timing.total)}</Text>
        )}
      </View>

      <View accessibilityRole="list">
        {rows.map(({ node }, i) => {
          const s = node.span
          const ms = timing.endOf(s) - s.start
          const hasKids = node.children.length > 0
          const isCollapsed = hasKids && collapsed.has(s.id)
          const isOpen = open === s.id
          const selected = selectedId === s.id
          const { left, width } = timing.place(s)
          const pad = Math.min(node.depth, 3) * INDENT
          const label = `${s.name}, ${dur(ms)}, ${words[s.status]}${
            isCollapsed ? `, ${l.hidden(descendants(node).length)}` : ""
          }`
          const attrs = view.part("row", {
            id: s.id,
            level: node.depth + 1,
            expanded: hasKids ? !isCollapsed : s.detail != null ? isOpen : undefined,
            selected,
            label,
          }).attrs
          // Type steps down a level at a time; the name's colour and weight carry to its duration.
          const type =
            node.depth === 0
              ? { fontSize: 15, fontWeight: "600" as const, color: c.textPrimary }
              : node.depth === 1
                ? { fontSize: 14, fontWeight: "500" as const, color: c.textPrimary }
                : { fontSize: 13, fontWeight: "400" as const, color: c.textMuted }
          const tint = node.depth === 0 && hasKids ? c.bgSurface : c.bgBase

          return (
            <Pressable
              key={s.id}
              {...toNativeProps(attrs)}
              accessibilityActions={
                hasKids
                  ? [
                      {
                        name: isCollapsed ? "expand" : "collapse",
                        label: isCollapsed ? l.expand : l.collapse,
                      },
                    ]
                  : undefined
              }
              onAccessibilityAction={() => view.api.toggle(s.id)}
              onPress={() => {
                if (hasKids && s.detail == null) {
                  view.api.setActive(s.id)
                  view.api.toggle(s.id)
                } else view.api.choose(s.id, true)
                onSelect?.(s)
              }}
              style={({ pressed }) => [
                {
                  paddingHorizontal: GUTTER,
                  backgroundColor: pressed
                    ? c.bgElevated
                    : selected || isOpen
                      ? alpha(c.bgElevated, 0.6)
                      : tint,
                },
                rowStyle,
              ]}
            >
              {i > 0 && (
                <View
                  pointerEvents="none"
                  style={{
                    position: "absolute",
                    top: 0,
                    right: 0,
                    left: GUTTER + pad,
                    height: 1,
                    backgroundColor: c.borderSubtle,
                  }}
                />
              )}
              {renderRow ? (
                renderRow(s, {
                  depth: node.depth,
                  open: isOpen,
                  collapsed: isCollapsed,
                  selected,
                  duration: dur(ms),
                  toggle: () => view.api.toggle(s.id),
                })
              ) : (
                <>
                  <View
                    style={{
                      minHeight: 44,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 8,
                      paddingTop: 8,
                      paddingLeft: pad,
                    }}
                  >
                    <View style={{ width: 16, alignItems: "center", justifyContent: "center" }}>
                      {hasKids ? (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={isCollapsed ? l.expand : l.collapse}
                          hitSlop={8}
                          onPress={(e) => {
                            e.stopPropagation?.()
                            view.api.setActive(s.id)
                            view.api.toggle(s.id)
                          }}
                        >
                          <Chevron open={!isCollapsed} reduced={reduced} color={c.textMuted} />
                        </Pressable>
                      ) : (
                        <View
                          style={{
                            width: 4,
                            height: 4,
                            borderRadius: 2,
                            backgroundColor: c.textHint,
                          }}
                        />
                      )}
                    </View>
                    <StatusMark status={s.status} color={color[s.status]} reduced={reduced} />
                    <Text
                      numberOfLines={1}
                      style={[
                        type,
                        {
                          flex: 1,
                          minWidth: 0,
                          color: s.status === "failed" ? c.accentRed : type.color,
                        },
                      ]}
                    >
                      {s.name}
                    </Text>
                    {isCollapsed && (
                      <Text style={{ fontSize: 12, color: c.textMuted }}>
                        {l.spans(node.children.length)}
                      </Text>
                    )}
                    {s.meta != null && (
                      <Text style={[mono, { fontSize: 11.5, color: c.textMuted }]}>{s.meta}</Text>
                    )}
                    <Text style={[mono, type, { width: 56, textAlign: "right", fontSize: 12.5 }]}>
                      {dur(ms)}
                    </Text>
                  </View>

                  <View
                    style={[
                      {
                        height: 6,
                        marginTop: 6,
                        marginBottom: 10,
                        marginLeft: BAR_LEFT - GUTTER,
                        borderRadius: 3,
                        backgroundColor: c.bgElevated,
                      },
                      trackStyle,
                    ]}
                  >
                    {renderBar ? (
                      <View
                        style={{
                          position: "absolute",
                          top: 0,
                          bottom: 0,
                          left: `${left}%`,
                          width: `${width}%`,
                          minWidth: 4,
                        }}
                      >
                        {renderBar(s, {
                          status: s.status,
                          left,
                          width,
                          color: color[s.status],
                          depth: node.depth,
                        })}
                      </View>
                    ) : (
                      <Bar
                        id={s.id}
                        drawn={drawn.current}
                        status={s.status}
                        left={left}
                        width={width}
                        color={color[s.status]}
                        dim={node.depth > 0}
                        reduced={reduced}
                        style={barStyle}
                      />
                    )}
                  </View>
                </>
              )}

              {isOpen && (
                <View
                  style={[
                    {
                      marginLeft: pad + 52,
                      marginBottom: 12,
                      padding: 12,
                      gap: 8,
                      borderRadius: t.radius.lg,
                      borderWidth: 1,
                      borderColor: c.borderSubtle,
                      backgroundColor: c.bgSurface,
                    },
                    detailStyle,
                  ]}
                >
                  <View style={{ flexDirection: "row", gap: 20 }}>
                    <Fact
                      label={l.started}
                      value={s.start - timing.t0 < 100 ? "0s" : `+${dur(s.start - timing.t0)}`}
                      c={c}
                    />
                    <Fact label={l.duration} value={dur(ms)} c={c} />
                    {s.meta != null && <Fact label={l.meta} value={s.meta} c={c} />}
                  </View>
                  {s.detail != null &&
                    (typeof s.detail === "string" || typeof s.detail === "number" ? (
                      <Text style={{ fontSize: 13, lineHeight: 19, color: c.textSecondary }}>
                        {s.detail}
                      </Text>
                    ) : (
                      s.detail
                    ))}
                </View>
              )}
            </Pressable>
          )
        })}
        {rows.length === 0 && (
          <Text
            style={{ textAlign: "center", paddingVertical: 24, fontSize: 12, color: c.textMuted }}
          >
            {l.empty}
          </Text>
        )}
      </View>
    </View>
  )
}

function Fact({
  label,
  value,
  c,
}: {
  label: string
  value: string
  c: { textHint: string; textPrimary: string }
}) {
  return (
    <View>
      <Text style={{ fontSize: 11, color: c.textHint }}>{label}</Text>
      <Text style={{ fontFamily: MONO, fontSize: 12.5, color: c.textPrimary }}>{value}</Text>
    </View>
  )
}

function StatusMark({
  status,
  color,
  reduced,
}: {
  status: TraceStatus
  color: string
  reduced: boolean
}) {
  return (
    <Pulse
      on={status === "running"}
      reduced={reduced}
      style={{
        width: 20,
        height: 20,
        borderRadius: 10,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: status === "running" ? "transparent" : alpha(color, 0.12),
        borderWidth: status === "running" ? 2 : 0,
        borderColor: color,
      }}
    >
      {status === "running" ? (
        <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: color }} />
      ) : (
        <Text style={{ fontSize: 11, lineHeight: 13, fontWeight: "800", color }}>
          {status === "done" ? "✓" : "✕"}
        </Text>
      )}
    </Pulse>
  )
}

function Bar({
  id,
  drawn,
  status,
  left,
  width,
  color,
  dim,
  reduced,
  style,
}: {
  id: string
  drawn: Set<string>
  status: TraceStatus
  left: number
  width: number
  color: string
  dim: boolean
  reduced: boolean
  style?: StyleProp<ViewStyle>
}) {
  // A finished bar draws in once, the first time its step shows.
  const [grow] = React.useState(() => {
    const first = status !== "running" && !drawn.has(id)
    drawn.add(id)
    return new Animated.Value(first ? 0 : 1)
  })
  React.useEffect(() => {
    if (reduced) return grow.setValue(1)
    Animated.timing(grow, { toValue: 1, duration: 420, useNativeDriver: false }).start()
  }, [reduced, grow])
  return (
    <Pulse
      on={status === "running"}
      reduced={reduced}
      style={{
        position: "absolute",
        top: 0,
        bottom: 0,
        left: `${left}%`,
        width: `${width}%`,
        minWidth: 4,
      }}
    >
      <Animated.View
        style={[
          {
            height: "100%",
            width: grow.interpolate({ inputRange: [0, 1], outputRange: ["0%", "100%"] }),
            borderRadius: 3,
            backgroundColor: color,
            opacity: dim ? 0.75 : 1,
            overflow: "hidden",
          },
          style,
        ]}
      />
    </Pulse>
  )
}
