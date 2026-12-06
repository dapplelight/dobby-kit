import { switchPrimitive } from "@ui-sdk/core/switch"
import { Pressable, View } from "react-native"
import { createParts } from "./use-primitive"

const parts = createParts(switchPrimitive, { root: Pressable, thumb: View })

/**
 * A control that turns a setting on or off. It keeps its value in state, with no hidden native input, so `name`, `value` and `form` are accepted and ignored.
 * @stable
 */
const Switch = parts.Root

/**
 * The thumb that slides along the switch as it turns on or off.
 * @stable
 */
const SwitchThumb = parts.Thumb

export { createSwitchController } from "@ui-sdk/core/switch"
export type {
  SwitchApi,
  SwitchCheckedChangeReason,
  SwitchController,
  SwitchOptions,
  SwitchPrimitive,
  SwitchState,
  SwitchThumbState,
} from "@ui-sdk/core/switch"

export { Switch, SwitchThumb }
