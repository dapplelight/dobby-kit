// HoldButton for React Native: draws the same `holdButton` definition the web
// HoldButton draws (ui behaviors/hold). Pressable turns touch into
// api.press() / api.release(); Animated runs the fill over holdMs; colours and
// radii come from tokens/native. Reduced motion (AccessibilityInfo) keeps
// the fill, since it says how long to hold, and drops the drain and the pop.
import { nativeTheme, type ThemeName } from "@dobbykit/tokens/native"
import { HOLD_MS, holdButton } from "@dobbykit/ui/behaviors/hold"
import * as React from "react"
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Pressable,
  type StyleProp,
  type TextStyle,
  useColorScheme,
  View,
  type ViewStyle,
} from "react-native"
import { Text } from "./text"

type Tone = "danger" | "default"
type Size = "sm" | "md" | "lg"

export interface HoldButtonProps {
  /** The label at rest, like "Hold to delete". */
  children: React.ReactNode
  onConfirm?: () => void
  /** Default 1200. */
  holdMs?: number
  tone?: Tone
  size?: Size
  holdingLabel?: React.ReactNode
  doneLabel?: React.ReactNode
  disabled?: boolean
  /** Replaces the label. `progress` is an Animated.Value from 0 to 1 over the hold. */
  renderLabel?: (
    state: { holding: boolean; done: boolean },
    extra: { progress: Animated.Value; color: string },
  ) => React.ReactNode
  /** Extra style for the label text. */
  labelStyle?: StyleProp<TextStyle>
  /** Extra style for the fill that grows while holding. */
  fillStyle?: StyleProp<ViewStyle>
  /** Text in your language: the screen reader hint, and the holding and done labels. */
  labels?: { hint?: string; holding?: React.ReactNode; done?: React.ReactNode }
  /** Default "dobby". */
  theme?: ThemeName
  /** Defaults to the OS scheme. */
  scheme?: "light" | "dark"
  style?: StyleProp<ViewStyle>
}

const SIZE = {
  sm: { height: 32, paddingHorizontal: 12, radius: "md", fontSize: 13 },
  md: { height: 40, paddingHorizontal: 16, radius: "lg", fontSize: 14 },
  lg: { height: 48, paddingHorizontal: 20, radius: "xl", fontSize: 15 },
} as const

/** `#rrggbb` at an alpha, like Tailwind's `bg-destructive/15`. */
function alpha(color: string, a: number) {
  if (!/^#[0-9a-f]{6}$/i.test(color)) return color
  const n = Number.parseInt(color.slice(1), 16)
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${a})`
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

export function HoldButton({
  children,
  onConfirm,
  holdMs = HOLD_MS,
  tone = "danger",
  size = "md",
  holdingLabel = "Keep holding…",
  doneLabel = "Done",
  disabled,
  theme = "dobby",
  scheme,
  style,
  renderLabel,
  labelStyle,
  fillStyle,
  labels,
}: HoldButtonProps) {
  const id = React.useId()
  const [hold] = React.useState(() => holdButton({ id, holdMs, disabled, onConfirm }))
  const { holding, done } = React.useSyncExternalStore(hold.subscribe, hold.get, hold.get)
  React.useEffect(() => {
    hold.setOptions({ id, holdMs, disabled, onConfirm })
  })
  React.useEffect(
    () => () => {
      hold.api.release()
      hold.destroy()
    },
    [hold],
  )

  const reduced = useReducedMotion()
  const fill = React.useRef(new Animated.Value(0)).current
  const pop = React.useRef(new Animated.Value(0)).current
  const holdMsRef = React.useRef(holdMs)
  holdMsRef.current = holdMs

  React.useEffect(() => {
    if (holding) {
      fill.setValue(0)
      Animated.timing(fill, {
        toValue: 1,
        duration: holdMsRef.current,
        easing: Easing.linear,
        useNativeDriver: true,
      }).start()
    } else if (reduced) {
      fill.stopAnimation()
      fill.setValue(0)
    } else {
      Animated.timing(fill, {
        toValue: 0,
        duration: 300,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }).start()
    }
  }, [holding, reduced, fill])

  React.useEffect(() => {
    if (!done) return
    if (reduced) pop.setValue(1)
    else Animated.spring(pop, { toValue: 1, friction: 5, useNativeDriver: true }).start()
  }, [done, reduced, pop])

  const os = useColorScheme()
  const t = nativeTheme(theme, scheme ?? os)
  const c = t.colors
  const s = SIZE[size]
  const danger = tone === "danger"
  const accent = danger ? c.destructive : c.primary
  const fg = done
    ? danger
      ? c.bgBase
      : c.primaryForeground
    : danger
      ? c.destructive
      : c.textPrimary

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint={done ? undefined : (labels?.hint ?? "Press and hold to confirm")}
      accessibilityState={{ disabled: !!disabled, busy: holding }}
      disabled={disabled}
      onPressIn={() => hold.api.press()}
      onPressOut={() => hold.api.release()}
      testID="hold-button"
      style={({ pressed }) => [
        {
          minHeight: s.height,
          paddingHorizontal: s.paddingHorizontal,
          borderRadius: t.radius[s.radius],
          borderWidth: 1,
          borderColor: done ? accent : danger ? alpha(c.destructive, 0.3) : c.borderDefault,
          backgroundColor: done ? accent : c.bgBase,
          overflow: "hidden",
          alignItems: "center",
          justifyContent: "center",
          alignSelf: "flex-start",
          opacity: disabled ? 0.5 : 1,
          transform: [{ scale: pressed && !reduced ? 0.97 : 1 }],
        },
        style,
      ]}
    >
      {!done && (
        <Animated.View
          pointerEvents="none"
          style={[
            {
              position: "absolute",
              top: 0,
              bottom: 0,
              left: 0,
              right: 0,
              backgroundColor: alpha(accent, 0.15),
              transformOrigin: "left",
              transform: [{ scaleX: fill }],
            },
            fillStyle,
          ]}
        />
      )}
      {renderLabel ? (
        renderLabel({ holding, done }, { progress: fill, color: fg })
      ) : (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          {done && (
            <Animated.Text
              style={{
                color: fg,
                fontSize: s.fontSize + 2,
                fontWeight: "700",
                transform: [{ scale: pop }],
              }}
            >
              ✓
            </Animated.Text>
          )}
          <Text
            accessibilityLiveRegion={done ? "polite" : undefined}
            numberOfLines={1}
            style={[{ color: fg, fontSize: s.fontSize, fontWeight: "500" }, labelStyle]}
          >
            {done
              ? (labels?.done ?? doneLabel)
              : holding
                ? (labels?.holding ?? holdingLabel)
                : children}
          </Text>
        </View>
      )}
    </Pressable>
  )
}
