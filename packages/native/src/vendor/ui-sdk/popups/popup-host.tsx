import * as React from "react"
import {
  type GestureResponderEvent,
  useWindowDimensions,
  View,
} from "react-native"
import {
  createHostStore,
  type Entry,
  pressAt,
  pressEscape,
} from "./native-driver"
import { HostContext } from "./popup-slot"

const fill = {
  position: "absolute",
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
} as const

// A touch counts as a press when it ends within this many points of where it began.
const slop = 10

/**
 * The props of `PopupHost`.
 * @experimental
 */
type PopupHostProps = {
  children?: React.ReactNode
  /** Space the system covers, like the notch and the home indicator. Popups keep out of it. */
  insets?: { top?: number; right?: number; bottom?: number; left?: number }
  /** How long a popup stays mounted while it leaves, in milliseconds, for an exit the app animates. */
  exitDuration?: number
}

/**
 * Renders popups above the app: menus now, and the dialogs and toasts that come after. Wrap the
 * app once, below its providers: React context from above the host reaches a popup, and context
 * from below doesn't. Mount another inside a native modal screen to cover it.
 * @experimental
 */
function PopupHost({
  children,
  insets = {},
  exitDuration = 0,
}: PopupHostProps) {
  const store = React.useMemo(createHostStore, [])
  const { width, height } = useWindowDimensions()
  const { top = 0, right = 0, bottom = 0, left = 0 } = insets
  const viewport = {
    x: left,
    y: top,
    width: width - left - right,
    height: height - top - bottom,
  }
  store.viewport = viewport
  store.exitDuration = exitDuration
  React.useSyncExternalStore(store.subscribe, () => store.version)
  // Rotation, split view and new insets move where a popup fits.
  React.useLayoutEffect(() => {
    store.entries.forEach((entry) => entry.replace?.())
  }, [store, width, height, top, right, bottom, left])
  const touch = React.useRef<{ x: number; y: number }>(undefined)
  // React Native passes these through, but its types for View don't list them.
  const handlers = {
    onTouchStartCapture(event: GestureResponderEvent) {
      const { pageX, pageY } = event.nativeEvent
      touch.current = { x: pageX, y: pageY }
    },
    onKeyDown: (event: { nativeEvent: { key?: string } }) =>
      pressEscape(event.nativeEvent),
  }
  const layers = [...store.entries].sort((a, b) => a.order - b.order)
  const hidden = store.hidden > 0
  return (
    <HostContext.Provider value={store}>
      <View
        style={fill}
        {...handlers}
        onTouchEndCapture={(event) => {
          const start = touch.current
          touch.current = undefined
          const { pageX: x, pageY: y } = event.nativeEvent
          if (start && Math.hypot(x - start.x, y - start.y) <= slop) {
            pressAt(store, x, y)
          }
        }}
      >
        <View
          style={{ flex: 1 }}
          importantForAccessibility={hidden ? "no-hide-descendants" : "auto"}
          accessibilityElementsHidden={hidden}
        >
          {children}
        </View>
        {layers.map((entry) => (
          <Layer key={entry.id} entry={entry} />
        ))}
      </View>
    </HostContext.Provider>
  )
}

function Layer({ entry }: { entry: Entry }) {
  const placed = !!entry.at && entry.shown
  return (
    <View
      style={fill}
      pointerEvents="box-none"
      accessibilityViewIsModal={entry.modal}
    >
      {entry.backdrop && entry.shown && <View style={fill} />}
      <View
        pointerEvents={placed ? "auto" : "none"}
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          opacity: placed ? 1 : 0,
          // As a left offset it would shrink the popup to the room left of it, so it would
          // measure small and never flip.
          transform: [
            { translateX: entry.at?.x ?? 0 },
            { translateY: entry.at?.y ?? 0 },
          ],
        }}
      >
        {entry.element}
      </View>
    </View>
  )
}

export { PopupHost, type PopupHostProps }
