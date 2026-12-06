import {
  segmentedControl,
  type SegmentedControlDirection,
  type SegmentedControlIndicatorState,
} from "@ui-sdk/core/segmented-control"
import * as React from "react"
import { Pressable, View } from "react-native"
import { onLayout } from "./host-element"
import { createParts, useHandle } from "./use-primitive"

// The indicator's box comes from the items' layout, so core's bind, which
// writes CSS variables on a DOM element, never gets a ref to run on.
function IndicatorView({ ref: _ref, ...props }: Record<string, any>) {
  return <View {...props} />
}

const parts = createParts(segmentedControl, {
  root: View,
  item: Pressable,
  indicator: IndicatorView,
})

/**
 * A row of options where exactly one is on, like a radio group drawn as
 * buttons, with an indicator that follows the checked item. It keeps its value
 * in state, with no hidden native input, so `name`, `form` and `required` are
 * accepted and ignored.
 * `T` is inferred from `value`, `defaultValue` or `onValueChange`.
 * @experimental
 */
const SegmentedControl = parts.Root

/**
 * One option. Pressing it checks it.
 * @experimental
 */
const SegmentedControlItem = parts.Item

type IndicatorBox = {
  /** Whether the checked item has been laid out, so the box means something. */
  visible: boolean
  left: number
  top: number
  width: number
  height: number
}

type IndicatorState = SegmentedControlIndicatorState & IndicatorBox

type IndicatorProps = Omit<
  React.ComponentProps<typeof parts.Indicator>,
  "style" | "children"
> & {
  style?: object | ((state: IndicatorState) => object | undefined)
  children?: React.ReactNode | ((state: IndicatorState) => React.ReactNode)
}

const unplaced: IndicatorBox = {
  visible: false,
  left: 0,
  top: 0,
  width: 0,
  height: 0,
}

function directionBetween(
  from: IndicatorBox | undefined,
  to: IndicatorBox | undefined,
  vertical: boolean
) {
  if (!from || !to) {
    return "none" as const
  }
  const [a, b] = vertical ? [from.top, to.top] : [from.left, to.left]
  if (a === b) {
    return "none" as const
  }
  if (vertical) {
    return b > a ? ("down" as const) : ("up" as const)
  }
  return b > a ? ("right" as const) : ("left" as const)
}

function useIndicator() {
  const handle = useHandle(segmentedControl)
  const [, rerender] = React.useReducer((count: number) => count + 1, 0)
  const last = React.useRef<{
    value: string | null
    box?: IndicatorBox
    direction: SegmentedControlDirection
  }>({ value: null, direction: "none" })
  React.useEffect(() => {
    const stops = [
      handle.instance.subscribe(() => rerender()),
      onLayout(() => rerender()),
    ]
    return () => stops.forEach((stop) => stop())
  }, [handle])
  const { value, orientation } = handle.instance.get()
  const rect =
    value === null
      ? undefined
      : handle.api.internal.radio(value)?.getBoundingClientRect()
  const box: IndicatorBox =
    rect && (rect.width > 0 || rect.height > 0)
      ? {
          visible: true,
          left: rect.x,
          top: rect.y,
          width: rect.width,
          height: rect.height,
        }
      : unplaced
  if (value !== last.current.value) {
    last.current = {
      value,
      box: box.visible ? box : undefined,
      direction: directionBetween(
        last.current.box,
        box.visible ? box : undefined,
        orientation === "vertical"
      ),
    }
  } else if (box.visible) {
    last.current.box = box
  }
  return { box, direction: last.current.direction }
}

/**
 * Marks the checked item. Its `style` and `children` functions get the item's
 * `left`, `top`, `width` and `height` inside the control, and `visible` once
 * the item has a position, along with the orientation and the direction it
 * moved. It draws nothing by itself: position it from those. `followHover` is
 * accepted and ignored.
 * @experimental
 */
function SegmentedControlIndicator({
  style,
  children,
  ...props
}: IndicatorProps) {
  const { box, direction } = useIndicator()
  const full = (state: SegmentedControlIndicatorState) => ({
    ...state,
    ...box,
    direction,
  })
  return (
    <parts.Indicator
      {...props}
      style={(state: SegmentedControlIndicatorState) =>
        typeof style === "function" ? style(full(state)) : style
      }
    >
      {(state: SegmentedControlIndicatorState) =>
        typeof children === "function" ? children(full(state)) : children
      }
    </parts.Indicator>
  )
}

export { createSegmentedControlController } from "@ui-sdk/core/segmented-control"
export type {
  SegmentedControlApi,
  SegmentedControlChangeOptions,
  SegmentedControlController,
  SegmentedControlDirection,
  SegmentedControlIndicatorProps,
  SegmentedControlIndicatorState,
  SegmentedControlItemProps,
  SegmentedControlItemState,
  SegmentedControlOptions,
  SegmentedControlOrientation,
  SegmentedControlPrimitive,
  SegmentedControlState,
  SegmentedControlValueChangeReason,
} from "@ui-sdk/core/segmented-control"

export { SegmentedControl, SegmentedControlIndicator, SegmentedControlItem }
