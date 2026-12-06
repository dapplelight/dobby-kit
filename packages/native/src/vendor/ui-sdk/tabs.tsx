import { tabs } from "@ui-sdk/core/tabs"
import type { TabsIndicatorState } from "@ui-sdk/core/tabs"
import * as React from "react"
import { Pressable, ScrollView, View } from "react-native"
import { onLayout } from "./host-element"
import { createParts, useHandle } from "./use-primitive"

// The indicator's box comes from the tabs' layout, so core's bind, which
// writes CSS variables on a DOM element, never gets a ref to run on.
function IndicatorView({ ref: _ref, ...props }: Record<string, any>) {
  return <View {...props} />
}

const parts = createParts(tabs, {
  root: View,
  list: View,
  tab: Pressable,
  "tab-icon": View,
  indicator: IndicatorView,
  panel: View,
})

/**
 * Layered sections of content, one shown at a time.
 * `T` is inferred from `value`, `defaultValue` or `onValueChange`. Arrow keys,
 * Home, End, Enter and Space come from a hardware keyboard.
 * @stable
 */
const Tabs = parts.Root

type ListProps = React.ComponentProps<typeof parts.List> & {
  /** Renders the list as a `ScrollView` that scrolls the selected tab into view. */
  scrollable?: boolean
}

type Box = { x: number; y: number; width: number; height: number }

type ScrollHost = { scrollTo?: (options: object) => void }

// The part of a tab hidden past the viewport scrolls into view: the move that
// shows all of it with the least scrolling, or none.
function scrollFor(start: number, size: number, from: number, length: number) {
  if (from < start) {
    return from
  }
  return from + length > start + size ? from + length - size : start
}

function useReveal(offset: React.RefObject<{ x: number; y: number }>) {
  const handle = useHandle(tabs)
  React.useEffect(() => {
    const { instance, api } = handle
    const reveal = () => {
      const { value } = instance.get()
      const list = api.internal.listElement() as unknown as
        | {
            host: ScrollHost | null
            getBoundingClientRect: () => Box
          }
        | undefined
      const tab = value === null ? undefined : api.internal.tabElement(value)
      if (!list?.host?.scrollTo || !tab) {
        return
      }
      const rect = tab.getBoundingClientRect()
      const view = list.getBoundingClientRect()
      if (instance.get().orientation === "vertical") {
        const y = scrollFor(offset.current.y, view.height, rect.y, rect.height)
        if (y !== offset.current.y) {
          list.host.scrollTo({ y, animated: true })
        }
      } else {
        const x = scrollFor(offset.current.x, view.width, rect.x, rect.width)
        if (x !== offset.current.x) {
          list.host.scrollTo({ x, animated: true })
        }
      }
    }
    let value = instance.get().value
    const stops = [
      instance.subscribe(() => {
        if (instance.get().value !== value) {
          value = instance.get().value
          reveal()
        }
      }),
      api.internal.onTabsChange(reveal),
      onLayout((element) => {
        const selected = value === null ? null : api.internal.tabElement(value)
        if (element === selected) {
          reveal()
        }
      }),
    ]
    return () => stops.forEach((stop) => stop())
  }, [handle, offset])
}

/**
 * The row of tabs, a tablist with arrow keys between its tabs. Give it
 * `scrollable` to scroll with the selected tab. Its tabs are its direct
 * children, since their positions are measured inside it.
 * @stable
 */
function TabsList({ scrollable, render, ...props }: ListProps) {
  const offset = React.useRef({ x: 0, y: 0 })
  useReveal(offset)
  const scroll = React.useCallback(
    (
      { "aria-label": label, ...props }: Record<string, any>,
      state: { orientation: string }
    ) => (
      // ScrollView passes `aria-label` on as it is, and only View turns it into the native prop.
      <ScrollView
        {...props}
        accessibilityLabel={label}
        horizontal={state.orientation !== "vertical"}
        scrollEventThrottle={16}
        onScroll={(event: any) => {
          const { x, y } = event.nativeEvent.contentOffset
          offset.current = { x, y }
          props.onScroll?.(event)
        }}
      />
    ),
    []
  )
  return (
    <parts.List
      {...props}
      render={render ?? (scrollable ? scroll : undefined)}
    />
  )
}

/**
 * A tab. Pressing it selects the panel with the same `value`. A disabled tab
 * keeps focus and says so in `accessibilityState`.
 * @stable
 */
const TabsTab = parts.Tab

/**
 * An icon inside a tab. A tab with only an icon needs an `aria-label`.
 * @stable
 */
const TabsTabIcon = parts.TabIcon

type IndicatorBox = {
  /** Whether the selected tab has been laid out, so the box means something. */
  visible: boolean
  left: number
  top: number
  width: number
  height: number
}

type IndicatorProps = Omit<
  React.ComponentProps<typeof parts.Indicator>,
  "style" | "children"
> & {
  style?:
    object | ((state: TabsIndicatorState & IndicatorBox) => object | undefined)
  children?:
    | React.ReactNode
    | ((state: TabsIndicatorState & IndicatorBox) => React.ReactNode)
}

const unplaced: IndicatorBox = {
  visible: false,
  left: 0,
  top: 0,
  width: 0,
  height: 0,
}

function useIndicatorBox() {
  const handle = useHandle(tabs)
  const [, rerender] = React.useReducer((count: number) => count + 1, 0)
  React.useEffect(() => {
    const stops = [
      handle.instance.subscribe(() => rerender()),
      handle.api.internal.onTabsChange(() => rerender()),
      onLayout(() => rerender()),
    ]
    return () => stops.forEach((stop) => stop())
  }, [handle])
  const { value } = handle.instance.get()
  const tab = value === null ? undefined : handle.api.internal.tabElement(value)
  const rect = tab?.getBoundingClientRect()
  return rect && (rect.width > 0 || rect.height > 0)
    ? {
        visible: true,
        left: rect.x,
        top: rect.y,
        width: rect.width,
        height: rect.height,
      }
    : unplaced
}

/**
 * Marks the selected tab. Its `style` and `children` functions get the tab's
 * `left`, `top`, `width` and `height` inside the list, and `visible` once the
 * tab has a position, along with the orientation and direction. It draws
 * nothing by itself: position it from those.
 * @stable
 */
function TabsIndicator({ style, children, ...props }: IndicatorProps) {
  const box = useIndicatorBox()
  return (
    <parts.Indicator
      {...props}
      style={(state: TabsIndicatorState) =>
        typeof style === "function" ? style({ ...state, ...box }) : style
      }
    >
      {(state: TabsIndicatorState) =>
        typeof children === "function"
          ? children({ ...state, ...box })
          : children
      }
    </parts.Indicator>
  )
}

/**
 * The content of the tab with the same `value`, shown while that tab is selected.
 * @stable
 */
const TabsPanel = parts.Panel

export { createTabsController } from "@ui-sdk/core/tabs"
export type {
  TabsApi,
  TabsChangeOptions,
  TabsController,
  TabsDirection,
  TabsIndicatorProps,
  TabsIndicatorState,
  TabsListState,
  TabsOptions,
  TabsOrientation,
  TabsPanelProps,
  TabsPanelState,
  TabsPrimitive,
  TabsState,
  TabsTabIconProps,
  TabsTabIconState,
  TabsTabProps,
  TabsTabState,
  TabsValueChangeReason,
} from "@ui-sdk/core/tabs"

export { Tabs, TabsIndicator, TabsList, TabsPanel, TabsTab, TabsTabIcon }
