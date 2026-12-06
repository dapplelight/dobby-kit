import {
  checkbox,
  checkboxGroup,
  type CheckboxGroupController,
  type CheckboxGroupOptions,
  type CheckboxGroupState,
} from "@ui-sdk/core/checkbox"
import * as React from "react"
import { Pressable, View } from "react-native"
import {
  createParts,
  reading,
  usePart,
  usePrimitive,
  type PartProps,
  type PrimitiveHandle,
} from "./use-primitive"

const parts = createParts(checkbox, { root: Pressable, indicator: View })

// The group's own context, so a checkbox can join a group without bundling it.
const CheckboxGroupContext = React.createContext<PrimitiveHandle<
  typeof checkboxGroup
> | null>(null)

/**
 * A control that checks or unchecks. It keeps its value in state, with no hidden native input, so `name`, `value` and `form` are accepted and ignored. Inside a CheckboxGroup, the group decides whether it's checked.
 * @stable
 */
function Checkbox(props: React.ComponentProps<typeof parts.Root>) {
  const group = React.useContext(CheckboxGroupContext)
  return (
    <parts.Root
      {...props}
      group={group ? reading(group, () => group.api) : undefined}
    />
  )
}

/**
 * The check inside the checkbox. Rendered while it's checked or indeterminate, or always with `keepMounted`.
 * @stable
 */
const CheckboxIndicator = parts.Indicator

/**
 * Checkboxes that share a list of checked values.
 * `T` is inferred from `value`, `defaultValue` or `onValueChange`.
 * @stable
 */
function CheckboxGroup<T extends string = string>({
  value,
  defaultValue,
  onValueChange,
  allValues,
  readOnly,
  disabled,
  required,
  name,
  form,
  controller,
  debug,
  ...props
}: CheckboxGroupOptions<T> &
  Omit<
    PartProps<typeof View, CheckboxGroupState>,
    "defaultValue" | "onChange" | "onSelect"
  >) {
  const group = usePrimitive(checkboxGroup, {
    value,
    defaultValue,
    onValueChange: onValueChange as CheckboxGroupOptions["onValueChange"],
    allValues,
    disabled,
    readOnly,
    required,
    name,
    form,
    controller: controller as CheckboxGroupController | undefined,
    debug,
  })
  return (
    <CheckboxGroupContext value={group}>
      {usePart(group, "group", {}, props, View)}
    </CheckboxGroupContext>
  )
}

export {
  createCheckboxController,
  createCheckboxGroupController,
} from "@ui-sdk/core/checkbox"
export type {
  CheckboxApi,
  CheckboxChangeOptions,
  CheckboxCheckedChangeReason,
  CheckboxController,
  CheckboxGroupApi,
  CheckboxGroupChangeOptions,
  CheckboxGroupController,
  CheckboxGroupOptions,
  CheckboxGroupPrimitive,
  CheckboxGroupState,
  CheckboxGroupValueChangeReason,
  CheckboxIndicatorProps,
  CheckboxIndicatorState,
  CheckboxOptions,
  CheckboxPrimitive,
  CheckboxState,
  CheckedState,
} from "@ui-sdk/core/checkbox"

export { Checkbox, CheckboxGroup, CheckboxIndicator }
