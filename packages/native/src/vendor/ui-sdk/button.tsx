import {
  button as buttonPrimitive,
  type ButtonActionDetails,
  type ButtonOptions,
  type ButtonState,
} from "@ui-sdk/core/button"
import type { GestureResponderEvent } from "react-native"
import { Pressable } from "react-native"
import { usePart, usePrimitive, type PartProps } from "./use-primitive"

/**
 * The press an `onPress` handler receives.
 * @stable
 */
type ButtonPressEvent = Pick<GestureResponderEvent, "nativeEvent"> & {
  preventDefault: () => void
}

type ButtonProps = Omit<
  PartProps<typeof Pressable, ButtonState>,
  "onPress" | "disabled"
> &
  Omit<ButtonOptions, "type"> & {
    /**
     * Runs when the button is pressed. Return a Promise to make the button
     * pending until it settles: it reports `busy` and `disabled` in its
     * accessibility state, keeps focus, and ignores presses meanwhile.
     * `details.source` says how it was pressed, for changes made after an `await`.
     */
    onPress?: (event: ButtonPressEvent, details: ButtonActionDetails) => unknown
  }

/**
 * A button. It has no `type`: a native app has no form to submit or reset.
 * @stable
 */
function Button({
  disabled,
  focusableWhenDisabled,
  pendingAnnouncement,
  debug,
  onPress,
  ...props
}: ButtonProps) {
  const button = usePrimitive(buttonPrimitive, {
    disabled,
    focusableWhenDisabled,
    pendingAnnouncement,
    debug,
    // The adapter's press event has the `nativeEvent` and `preventDefault` this type names.
    action: (event, details) =>
      onPress?.(event as unknown as ButtonPressEvent, details),
  })
  return usePart(button, "root", {}, props, Pressable)
}

export { Button, type ButtonPressEvent }
export type {
  ButtonActionDetails,
  ButtonApi,
  ButtonOptions,
  ButtonPrimitive,
  ButtonState,
} from "@ui-sdk/core/button"
