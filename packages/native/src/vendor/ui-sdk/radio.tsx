import {
  radioGroup,
  type RadioGroupController,
  type RadioGroupOptions,
  type RadioGroupState,
  type RadioProps,
  type RadioState,
} from "@ui-sdk/core/radio"
import { Pressable, View } from "react-native"
import {
  createParts,
  usePart,
  usePrimitive,
  type PartProps,
} from "./use-primitive"

const parts = createParts(radioGroup, { indicator: View })

/**
 * Radios that share one value, with one tab stop and arrow keys between them. It keeps its value in state, with no hidden native input, so `name`, `form` and `required` are accepted and ignored.
 * `T` is inferred from `value`, `defaultValue` or `onValueChange`.
 * @stable
 */
function RadioGroup<T extends string = string>({
  value,
  defaultValue,
  onValueChange,
  disabled,
  readOnly,
  required,
  name,
  form,
  loop,
  controller,
  debug,
  ...props
}: RadioGroupOptions<T> &
  Omit<
    PartProps<typeof View, RadioGroupState>,
    "defaultValue" | "onChange" | "onSelect"
  >) {
  const group = usePrimitive(radioGroup, {
    value,
    defaultValue,
    onValueChange: onValueChange as RadioGroupOptions["onValueChange"],
    disabled,
    readOnly,
    required,
    name,
    form,
    loop,
    controller: controller as RadioGroupController | undefined,
    debug,
  })
  return usePart(group, "group", {}, props, View)
}

/**
 * A radio inside a RadioGroup. Pressing it checks it.
 * @stable
 */
function Radio({
  value,
  disabled,
  ...props
}: Omit<PartProps<typeof Pressable, RadioState>, "value" | "onSelect"> &
  RadioProps) {
  return usePart(radioGroup, "root", { value, disabled }, props, Pressable)
}

/**
 * The dot inside the radio. Rendered while it's checked, or always with `keepMounted`.
 * @stable
 */
const RadioIndicator = parts.Indicator

export { createRadioGroupController } from "@ui-sdk/core/radio"
export type {
  RadioGroupApi,
  RadioGroupChangeOptions,
  RadioGroupController,
  RadioGroupOptions,
  RadioGroupPrimitive,
  RadioGroupState,
  RadioGroupValueChangeReason,
  RadioIndicatorProps,
  RadioIndicatorState,
  RadioProps,
  RadioState,
} from "@ui-sdk/core/radio"

export { Radio, RadioGroup, RadioIndicator }
