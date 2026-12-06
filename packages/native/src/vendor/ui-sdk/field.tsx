import {
  fieldGroup,
  field as fieldPrimitive,
  fieldSet,
  type FieldErrorProps,
  type FieldErrorState,
} from "@ui-sdk/core/field"
import { madeLabel, renderVersion } from "@ui-sdk/core/renderer"
import * as React from "react"
import { Text, View } from "react-native"
import { createParts, slotIn, useNearest } from "./use-primitive"

const fieldParts = createParts(fieldPrimitive, {
  root: View,
  label: Text,
  description: Text,
  error: Text,
})

const setParts = createParts(fieldSet, {
  set: View,
  legend: Text,
  description: Text,
})

const groupParts = createParts(fieldGroup, { group: View })

/**
 * Ties a control to its label, description and error messages. It has no
 * `FieldControl`, since there is no native input yet: a control joins through
 * `useFieldControl`.
 * @stable
 */
const Field = fieldParts.Root

/**
 * The field's label, which names its control.
 * @stable
 */
const FieldLabel = fieldParts.Label

/**
 * Describes its Field, or its FieldSet when it has no Field around it.
 * @stable
 */
function FieldDescription(props: React.ComponentProps<typeof Text>) {
  const field = useNearest(fieldPrimitive)
  return field ? (
    <fieldParts.Description {...props} />
  ) : (
    <setParts.Description {...props} />
  )
}

const message = (state: FieldErrorState) => state.message

/**
 * Shows while the field shows as invalid. Without children, it shows the
 * message for the current problem.
 * @stable
 */
function FieldError({
  children = message,
  ...props
}: Omit<React.ComponentProps<typeof fieldParts.Error>, "children"> &
  FieldErrorProps & {
    children?: React.ComponentProps<typeof fieldParts.Error>["children"]
  }) {
  return <fieldParts.Error {...props}>{children}</fieldParts.Error>
}

/**
 * Disables every control inside it, and groups them for assistive technology.
 * @stable
 */
function FieldSet({
  disabled,
  debug,
  ...props
}: React.ComponentProps<typeof setParts.Root> &
  React.ComponentProps<typeof setParts.Set>) {
  return (
    <setParts.Root disabled={disabled} debug={debug}>
      <setParts.Set {...props} />
    </setParts.Root>
  )
}

/**
 * Names the field set.
 * @stable
 */
const FieldLegend = setParts.Legend

/**
 * Lays fields out. It has no role: a FieldSet is what names and disables a group.
 * @stable
 */
function FieldGroup(props: React.ComponentProps<typeof groupParts.Group>) {
  return (
    <groupParts.Root>
      <groupParts.Group {...props} />
    </groupParts.Root>
  )
}

const noop = () => () => {}
const zero = () => 0

/**
 * Controls inside a field take its name and disabled state, and its label and
 * description through `props`. Null outside a field. The control re-renders
 * when the field changes, like when its label or errors appear.
 * @stable
 */
function useFieldControl(own?: { id?: string }) {
  const field = useNearest(fieldPrimitive)
  const version = field ? () => renderVersion(field.instance) : zero
  React.useSyncExternalStore(
    field ? field.instance.subscribe : noop,
    version,
    version
  )
  if (!field) {
    return null
  }
  return {
    name: field.state.name,
    disabled: field.state.disabled,
    props(props: Record<string, any>) {
      const label = props["aria-labelledby"]
      const merged = slotIn(
        field,
        "control",
        { id: (own ?? props).id, describedBy: props["aria-describedby"] },
        {
          ...props,
          id: undefined,
          "aria-labelledby": madeLabel(label) ? undefined : label,
        }
      )
      return {
        ...merged,
        "aria-labelledby": merged["aria-labelledby"] ?? label,
      }
    },
  }
}

export type {
  FieldApi,
  FieldDescriptionState,
  FieldErrorProps,
  FieldErrorState,
  FieldGroupPrimitive,
  FieldOptions,
  FieldPrimitive,
  FieldSetOptions,
  FieldSetPrimitive,
  FieldSetState,
  FieldState,
} from "@ui-sdk/core/field"

export {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
  useFieldControl,
}
