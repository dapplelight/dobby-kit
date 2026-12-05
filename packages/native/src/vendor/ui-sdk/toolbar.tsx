import {
  toolbar,
  type ToolbarGroupProps,
  type ToolbarGroupState,
  type ToolbarOptions,
  type ToolbarState,
} from "@ui-sdk/core/toolbar"
import * as React from "react"
import { Pressable, View } from "react-native"
import { ToolbarContext, ToolbarGroupContext } from "./toolbar-context"
import {
  createParts,
  usePart,
  usePrimitive,
  type PartProps,
} from "./use-primitive"

const parts = createParts(toolbar, { button: Pressable, separator: View })

/**
 * A row of controls with one tab stop and arrow keys between them, from a
 * hardware keyboard. Toggles and toggle groups inside join it. There is no
 * `ToolbarLink` or `ToolbarInput`: native has no links, and a text field waits
 * for a native input.
 * @stable
 */
function Toolbar({
  orientation,
  loop,
  disabled,
  controller,
  debug,
  ...props
}: ToolbarOptions & PartProps<typeof View, ToolbarState>) {
  const handle = usePrimitive(toolbar, {
    orientation,
    loop,
    disabled,
    controller,
    debug,
  })
  return (
    <ToolbarContext.Provider value={handle}>
      {usePart(handle, "root", {}, props, View)}
    </ToolbarContext.Provider>
  )
}

/**
 * A button in the toolbar. Arrow keys move between it and the toolbar's other items.
 * @stable
 */
const ToolbarButton = parts.Button

/**
 * A group of related items in the toolbar. `disabled` disables every item in it.
 * @stable
 */
function ToolbarGroup({
  disabled,
  children,
  ...props
}: ToolbarGroupProps &
  Omit<PartProps<typeof View, ToolbarGroupState>, "disabled">) {
  const content = (state: ToolbarGroupState) => (
    <ToolbarGroupContext.Provider value={state.disabled}>
      {typeof children === "function" ? children(state) : children}
    </ToolbarGroupContext.Provider>
  )
  return usePart(
    toolbar,
    "group",
    { id: React.useId(), disabled },
    { ...props, children: content },
    View
  )
}

/**
 * A line between groups of items.
 * @stable
 */
const ToolbarSeparator = parts.Separator

export { createToolbarController } from "@ui-sdk/core/toolbar"
export type {
  ToolbarApi,
  ToolbarButtonProps,
  ToolbarButtonState,
  ToolbarController,
  ToolbarGroupProps,
  ToolbarGroupState,
  ToolbarOptions,
  ToolbarOrientation,
  ToolbarPrimitive,
  ToolbarState,
  ToolbarSeparatorState,
} from "@ui-sdk/core/toolbar"

export { Toolbar, ToolbarButton, ToolbarGroup, ToolbarSeparator }
