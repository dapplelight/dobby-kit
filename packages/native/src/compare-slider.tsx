// CompareSlider for React Native: draws the same `compareSlider` definition the
// web CompareSlider draws (kit-ui behaviors/compare-slider). Two images stacked,
// "before" on top clipped to the split, a vertical divider with a round handle,
// a label on each side. Drag anywhere on the frame, or tap to jump the divider
// there. The frame is one adjustable element (role slider) with increment and
// decrement actions, wired through `toNativeProps`. Colours, radii and sizes come
// from kit-tokens/native. Reduced motion (AccessibilityInfo) makes a tap jump with
// no easing; a drag always follows the finger exactly.
import { nativeTheme, type ThemeName } from "@dobbykit/tokens/native"
import { compareSlider } from "@dobbykit/ui/behaviors/compare-slider"
import * as React from "react"
import {
  AccessibilityInfo,
  Animated,
  Image,
  type ImageSourcePropType,
  PanResponder,
  type StyleProp,
  useColorScheme,
  View,
  type ViewStyle,
} from "react-native"
import { toNativeProps } from "./native-props"
import { Text } from "./text"

export interface CompareSliderProps {
  /** `{ uri }` or a `require`d image. */
  before: ImageSourcePropType
  after: ImageSourcePropType
  /** Alt text for the pair. Decorative when empty. */
  alt?: string
  /** Where the split sits, 0 to 100 (the share showing "before"). */
  value?: number
  defaultValue?: number
  onValueChange?: (value: number) => void
  /** Width over height of the frame. Default 16 / 10. */
  aspectRatio?: number
  /** Kit theme. Default "dobby". */
  kitTheme?: ThemeName
  /** Defaults to the OS scheme. */
  scheme?: "light" | "dark"
  style?: StyleProp<ViewStyle>
  /** Labels, in your language. */
  labels?: Partial<typeof LABELS>
}

const LABELS = {
  before: "Before",
  after: "After",
  handle: "Comparison split",
  increment: "Move split right",
  decrement: "Move split left",
}

const HANDLE = 44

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

export function CompareSlider({
  before,
  after,
  alt = "",
  value,
  defaultValue = 50,
  onValueChange,
  aspectRatio = 16 / 10,
  kitTheme = "dobby",
  scheme,
  style,
  labels,
}: CompareSliderProps) {
  const l = { ...LABELS, ...labels }
  const id = React.useId()
  const [view] = React.useState(() => compareSlider({ id, defaultValue }))
  const own = React.useSyncExternalStore(view.subscribe, view.get, view.get).pos
  const controlled = value !== undefined
  const pos = controlled ? Math.max(0, Math.min(100, Math.round(value))) : own
  React.useEffect(() => () => view.destroy(), [view])
  // Controlled: the prop is the truth; keep internal store synced for reads.
  React.useEffect(() => {
    if (controlled) view.api.setPos(pos)
  }, [controlled, pos, view])
  const posRef = React.useRef(pos)
  posRef.current = pos
  const controlledRef = React.useRef(controlled)
  controlledRef.current = controlled
  const onChange = React.useRef(onValueChange)
  onChange.current = onValueChange
  const move = React.useCallback(
    (fn: () => void) => {
      const was = posRef.current
      if (controlledRef.current) view.api.setPos(was)
      fn()
      const now = view.get().pos
      if (controlledRef.current && now !== was) view.api.setPos(was)
      if (now !== was) onChange.current?.(now)
    },
    [view],
  )

  const os = useColorScheme()
  const t = nativeTheme(kitTheme, scheme ?? os)
  const c = t.colors
  const reduced = useReducedMotion()
  const [w, setW] = React.useState(0)

  // The displayed split: eases on a tap or a step, never during a drag.
  const shown = React.useRef(new Animated.Value(pos)).current
  const dragging = React.useRef(false)
  React.useEffect(() => {
    if (dragging.current || reduced) {
      shown.stopAnimation()
      shown.setValue(pos)
    } else {
      Animated.timing(shown, { toValue: pos, duration: 150, useNativeDriver: false }).start()
    }
  }, [pos, reduced, shown])

  const start = React.useRef(0)
  const wRef = React.useRef(0)
  wRef.current = w
  const responder = React.useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: (_, g) =>
          Math.abs(g.dx) > Math.abs(g.dy) && Math.abs(g.dx) > 4,
        // Yield vertical drags to a parent ScrollView; keep horizontal drags.
        onPanResponderTerminationRequest: (_, g) => Math.abs(g.dy) > Math.abs(g.dx),
        onPanResponderGrant: (e) => {
          // A tap (or the start of a drag) lands the divider under the finger.
          dragging.current = false
          start.current = e.nativeEvent.locationX
          move(() => view.api.setFromX(start.current, wRef.current))
        },
        onPanResponderMove: (_, g) => {
          dragging.current = true
          move(() => view.api.setFromX(start.current + g.dx, wRef.current))
        },
        onPanResponderRelease: () => {
          dragging.current = false
        },
        onPanResponderTerminate: () => {
          dragging.current = false
        },
      }),
    [view, move],
  )

  const left = shown.interpolate({ inputRange: [0, 100], outputRange: [0, w] })
  const chip = (text: string, side: "left" | "right") => (
    <View
      pointerEvents="none"
      style={{
        position: "absolute",
        top: 12,
        [side]: 12,
        height: 24,
        paddingHorizontal: 8,
        justifyContent: "center",
        borderRadius: t.radius.md,
        borderWidth: 1,
        borderColor: c.borderDefault,
        backgroundColor: alpha(c.bgSurface, 0.85),
      }}
    >
      <Text style={{ fontSize: 12, fontWeight: "500", color: c.textPrimary }}>{text}</Text>
    </View>
  )

  return (
    <View style={style}>
      <View
        {...toNativeProps({
          role: "slider",
          "aria-label": alt ? `${l.handle}: ${alt}` : l.handle,
          "aria-valuemin": "0",
          "aria-valuemax": "100",
          "aria-valuenow": String(pos),
          "aria-valuetext": `${pos}%`,
        })}
        accessible
        accessibilityRole="adjustable"
        accessibilityActions={[
          { name: "increment", label: l.increment },
          { name: "decrement", label: l.decrement },
        ]}
        onAccessibilityAction={(e) => {
          if (e.nativeEvent.actionName === "increment") move(() => view.api.increment(true))
          if (e.nativeEvent.actionName === "decrement") move(() => view.api.decrement(true))
        }}
        onLayout={(e) => setW(e.nativeEvent.layout.width)}
        {...responder.panHandlers}
        style={{
          aspectRatio,
          overflow: "hidden",
          borderRadius: t.radius.xl,
          borderWidth: 1,
          borderColor: c.borderDefault,
          backgroundColor: c.bgElevated,
        }}
      >
        {/* Children never take the touch, so locationX is always the frame's. */}
        <View
          pointerEvents="none"
          style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }}
        >
          <Image
            source={after}
            accessibilityIgnoresInvertColors
            resizeMode="cover"
            style={{ position: "absolute", top: 0, left: 0, width: w, height: "100%" }}
          />
          <Animated.View
            style={{
              position: "absolute",
              top: 0,
              bottom: 0,
              left: 0,
              width: left,
              overflow: "hidden",
            }}
          >
            <Image
              source={before}
              accessibilityIgnoresInvertColors
              resizeMode="cover"
              style={{ position: "absolute", top: 0, left: 0, width: w, height: "100%" }}
            />
          </Animated.View>
          {chip(l.before, "left")}
          {chip(l.after, "right")}
          <Animated.View
            style={{
              position: "absolute",
              top: 0,
              bottom: 0,
              left,
              width: 0,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <View
              style={{
                position: "absolute",
                top: 0,
                bottom: 0,
                width: 3,
                backgroundColor: c.bgSurface,
              }}
            />
            <View
              style={{
                position: "absolute",
                top: 0,
                bottom: 0,
                width: 1,
                backgroundColor: c.primary,
              }}
            />
            <View
              style={{
                width: HANDLE,
                height: HANDLE,
                borderRadius: HANDLE / 2,
                borderWidth: 1,
                borderColor: c.borderDefault,
                backgroundColor: c.bgSurface,
                alignItems: "center",
                justifyContent: "center",
                elevation: 4,
                shadowColor: "#000",
                shadowOpacity: 0.18,
                shadowRadius: 6,
                shadowOffset: { width: 0, height: 2 },
              }}
            >
              <Text style={{ fontSize: 16, color: c.textPrimary, marginTop: -1 }}>‹ ›</Text>
            </View>
          </Animated.View>
        </View>
      </View>
    </View>
  )
}
