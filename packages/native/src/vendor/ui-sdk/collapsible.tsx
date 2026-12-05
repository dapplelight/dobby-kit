import { collapsible } from "@ui-sdk/core/collapsible"
import { Pressable, View } from "react-native"
import { createParts } from "./use-primitive"

// Core's panel binding animates height through CSS variables and the DOM,
// so it never gets a ref to run on. The panel opens and closes at once.
function PanelView({ ref: _ref, ...props }: Record<string, any>) {
  return <View {...props} />
}

const parts = createParts(collapsible, {
  root: View,
  trigger: Pressable,
  panel: PanelView,
})

/**
 * A panel of content that a button shows and hides. Put its trigger and panel inside.
 * @stable
 */
const Collapsible = parts.Root

/**
 * The button that opens and closes the panel. It says whether the panel is open with `accessibilityState.expanded`.
 * @stable
 */
const CollapsibleTrigger = parts.Trigger

/**
 * The content the trigger shows and hides. Closed, it leaves the tree unless `keepMounted` keeps it, hidden with `display: none`.
 * @stable
 */
const CollapsiblePanel = parts.Panel

export { createCollapsibleController } from "@ui-sdk/core/collapsible"
export type {
  CollapsibleApi,
  CollapsibleChangeOptions,
  CollapsibleController,
  CollapsibleOpenChangeReason,
  CollapsibleOptions,
  CollapsiblePanelProps,
  CollapsiblePanelState,
  CollapsiblePrimitive,
  CollapsibleState,
  CollapsibleTriggerProps,
  CollapsibleTriggerState,
} from "@ui-sdk/core/collapsible"

export { Collapsible, CollapsiblePanel, CollapsibleTrigger }
