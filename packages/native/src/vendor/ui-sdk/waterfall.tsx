import {
  waterfall as waterfallPrimitive,
  type WaterfallAxisProps,
  type WaterfallAxisState,
  type WaterfallOptions,
  type WaterfallState,
  type WaterfallTimeState,
} from "@ui-sdk/core/waterfall"
import type * as React from "react"
import { Pressable, Text, View, type ViewProps } from "react-native"
import {
  createParts,
  readIn,
  useAround,
  useHandle,
  usePart,
  usePrimitive,
  type PartProps,
} from "./use-primitive"

// Native has no CSS to lay a row out: a header and a row are rows of cells,
// and a tick or a mark sits at its share of the width.
const row = { flexDirection: "row" } as const
const at = (state: { position: number }) =>
  ({ position: "absolute", left: `${state.position}%` }) as const

const parts = createParts(waterfallPrimitive, {
  "header-row": View,
  "column-header": Text,
  axis: View,
  tick: Text,
  mark: View,
  row: Pressable,
  "row-header": View,
  indicator: Pressable,
  cell: View,
  bar: View,
})

// Element props that mean something else on a waterfall.
type Clashing = "defaultValue" | "onChange" | "onSelect"

/**
 * The props of `Waterfall`.
 * @experimental
 */
type WaterfallProps = Omit<
  PartProps<typeof View, WaterfallState>,
  Clashing | keyof WaterfallOptions
> &
  WaterfallOptions

/**
 * A trace's spans on a shared time axis, as a tree of rows you expand and
 * collapse, with one tab stop. Without children, it renders a row for every
 * span. A press on a row selects it, and on its indicator expands it. A
 * hardware keyboard's arrow keys move between rows. Moving between a row's
 * cells with the keys is not ported.
 * @experimental
 */
function Waterfall({
  items,
  range,
  value,
  defaultValue,
  onValueChange,
  expanded,
  defaultExpanded,
  onExpandedChange,
  onHighlight,
  format,
  locale,
  getBarLabel,
  controller,
  debug,
  children,
  ...props
}: WaterfallProps) {
  const waterfall = usePrimitive(waterfallPrimitive, {
    items,
    range,
    value,
    defaultValue,
    onValueChange,
    expanded,
    defaultExpanded,
    onExpandedChange,
    onHighlight,
    format,
    locale,
    getBarLabel,
    controller,
    debug,
  })
  const content =
    children ??
    readIn(waterfall, () => waterfall.api.internal.all()).map((item) => (
      <WaterfallRow key={item.value} value={item.value}>
        <WaterfallRowHeader>
          {item.children && (
            <WaterfallIndicator>
              <Text>›</Text>
            </WaterfallIndicator>
          )}
          <Text>{item.label}</Text>
        </WaterfallRowHeader>
        <WaterfallBar />
      </WaterfallRow>
    ))
  return usePart(waterfall, "root", {}, { ...props, children: content }, View)
}

/**
 * The row of column headers, above the rows.
 * @experimental
 */
function WaterfallHeaderRow(
  props: React.ComponentProps<typeof parts.HeaderRow>
) {
  return <parts.HeaderRow style={row} {...props} />
}

/**
 * A column's header, like "Name" or "Timeline".
 * @experimental
 */
const WaterfallColumnHeader = parts.ColumnHeader

/**
 * The ruler of round times above the bars, hidden from screen readers. Without children, it renders its ticks.
 * @experimental
 */
function WaterfallAxis({
  children = ticks,
  ...props
}: PartProps<typeof View, WaterfallAxisState> & WaterfallAxisProps) {
  return <parts.Axis {...props}>{children}</parts.Axis>
}

const ticks = (state: WaterfallAxisState) =>
  state.ticks.map((tick) => <WaterfallTick key={tick.time} time={tick.time} />)

/**
 * One time on the axis, laid at its share of the width. Without children, it shows the time.
 * @experimental
 */
function WaterfallTick({
  children = label,
  ...props
}: React.ComponentProps<typeof parts.Tick>) {
  return (
    <parts.Tick style={at} {...props}>
      {children}
    </parts.Tick>
  )
}

const label = (state: WaterfallTimeState) => state.label

/**
 * A moment across every row, like DOMContentLoaded, laid at its share of the width.
 * @experimental
 */
function WaterfallMark(props: React.ComponentProps<typeof parts.Mark>) {
  return <parts.Mark style={at} {...props} />
}

/**
 * One span's row. A press selects it, and a press on its indicator expands it.
 * @experimental
 */
function WaterfallRow(props: React.ComponentProps<typeof parts.Row>) {
  return <parts.Row style={row} {...props} />
}

/**
 * The cell that names the span. Put the indicator and the span's label in it.
 * @experimental
 */
const WaterfallRowHeader = parts.RowHeader

/**
 * The arrow that expands and collapses a span with children. Put its icon inside.
 * @experimental
 */
const WaterfallIndicator = parts.Indicator

/**
 * A cell of your own, like a status or a size.
 * @experimental
 */
const WaterfallCell = parts.Cell

/**
 * The cell on the time axis, which screen readers hear as the span's start and
 * duration. Without children it holds a `WaterfallBarFill`.
 * @experimental
 */
function WaterfallBar({
  children = <WaterfallBarFill />,
  ...props
}: React.ComponentProps<typeof parts.Bar>) {
  return <parts.Bar {...props}>{children}</parts.Bar>
}

/**
 * The span's own bar, inside its `WaterfallBar`: it starts at the span's share
 * of the range and is as wide as its share. Style its color and height.
 * @experimental
 */
function WaterfallBarFill({ style, ...props }: ViewProps) {
  const waterfall = useHandle(waterfallPrimitive)
  const value = useAround(waterfallPrimitive, "row")?.value as string
  const { start, size } = waterfall.api.internal.placement(
    waterfall.state,
    value
  )
  return (
    <View
      {...props}
      style={[{ marginLeft: `${start}%`, width: `${size}%` }, style]}
    />
  )
}

export {
  createWaterfallController,
  visibleWaterfallRows,
} from "@ui-sdk/core/waterfall"
export type {
  ListHighlightDetails,
  NumberFormat,
  WaterfallApi,
  WaterfallAxisProps,
  WaterfallAxisState,
  WaterfallBarLabelDetails,
  WaterfallChangeOptions,
  WaterfallController,
  WaterfallData,
  WaterfallDataItem,
  WaterfallDataRow,
  WaterfallExpandedChangeReason,
  WaterfallOptions,
  WaterfallPrimitive,
  WaterfallRowPartProps,
  WaterfallRowProps,
  WaterfallRowState,
  WaterfallState,
  WaterfallTickData,
  WaterfallTimeProps,
  WaterfallTimeState,
  WaterfallValueChangeReason,
} from "@ui-sdk/core/waterfall"

export {
  Waterfall,
  WaterfallAxis,
  WaterfallBar,
  WaterfallBarFill,
  WaterfallCell,
  WaterfallColumnHeader,
  WaterfallHeaderRow,
  WaterfallIndicator,
  WaterfallMark,
  WaterfallRow,
  WaterfallRowHeader,
  WaterfallTick,
  type WaterfallProps,
}
