import { type ComponentProps, useEffect, useRef } from "react"
import { Animated } from "react-native"
import { SwitchRoot, type SwitchState, SwitchThumb } from "./behavior.js"
import { gaps, hitSlop, type SignetNativeTheme, useNativeTheme, useReducedMotion } from "./theme.js"

type RootProps = ComponentProps<typeof SwitchRoot>

export type SwitchProps = Omit<RootProps, "children" | "style"> & {
  size?: "sm" | "default"
  /** Read aloud for the control. Required for a label-less switch. */
  "aria-label"?: string
  /** Level 3: merged over the track, the thumb lane and the knob. */
  style?: Record<string, unknown>
  thumbStyle?: Record<string, unknown>
  knobStyle?: Record<string, unknown>
}

/** Track and knob sizes in points, all multiples of the theme's spacing unit. */
export function switchSizes(t: SignetNativeTheme, size: "sm" | "default") {
  const knob = t.spacing * (size === "sm" ? 3 : 4)
  const inset = t.spacing * 0.5
  const height = knob + inset * 2
  const width = knob * 2 + inset * 2
  return { knob, inset, height, width, travel: width - knob - inset * 2 }
}

function Knob({
  checked,
  sizes,
  style,
}: {
  checked: boolean
  sizes: ReturnType<typeof switchSizes>
  style?: Record<string, unknown>
}) {
  const t = useNativeTheme()
  const reduced = useReducedMotion()
  const x = useRef(new Animated.Value(checked ? sizes.travel : 0)).current
  useEffect(() => {
    Animated.timing(x, {
      toValue: checked ? sizes.travel : 0,
      duration: reduced ? 0 : gaps.duration,
      useNativeDriver: true,
    }).start()
  }, [checked, reduced, sizes.travel, x])
  return (
    <Animated.View
      style={[
        {
          width: sizes.knob,
          height: sizes.knob,
          borderRadius: t.radius.full,
          backgroundColor: t.colors.bgBase,
          transform: [{ translateX: x }],
        },
        style ?? {},
      ]}
    />
  )
}

/**
 * On/off control. Track colour: `primary` when on, `input` when off. Same props
 * as `Switch` in signet-ui (`checked`, `defaultChecked`, `onCheckedChange`,
 * `disabled`, `size`).
 */
export function Switch({ size = "default", style, thumbStyle, knobStyle, ...props }: SwitchProps) {
  const t = useNativeTheme()
  const sizes = switchSizes(t, size)
  return (
    <SwitchRoot
      {...props}
      hitSlop={hitSlop(sizes.height, sizes.width)}
      style={(s: SwitchState) => [
        {
          width: sizes.width,
          height: sizes.height,
          padding: sizes.inset,
          borderRadius: t.radius.full,
          backgroundColor: s.checked ? t.colors.primary : t.colors.input,
          opacity: s.disabled ? gaps.disabledOpacity : 1,
        },
        style ?? {},
      ]}
    >
      {(s: SwitchState) => (
        <SwitchThumb style={[{ width: sizes.width - sizes.inset * 2 }, thumbStyle ?? {}]}>
          <Knob checked={s.checked} sizes={sizes} style={knobStyle} />
        </SwitchThumb>
      )}
    </SwitchRoot>
  )
}
