import { accordion } from "@ui-sdk/core/accordion"
import type * as React from "react"
import { Pressable, View } from "react-native"
import { createParts } from "./use-primitive"

// Core's panel binding animates height through CSS variables and the DOM,
// so it never gets a ref to run on. The panel opens and closes at once.
function PanelView({ ref: _ref, ...props }: Record<string, any>) {
  return <View {...props} />
}

const parts = createParts(accordion, {
  root: View,
  item: View,
  header: View,
  trigger: Pressable,
  panel: PanelView,
})

/**
 * A stack of items that each open a section of content. One item is open at a time unless `multiple` is set.
 * `T` is inferred from `value`, `defaultValue` or `onValueChange`.
 * @stable
 */
const Accordion = parts.Root

/**
 * One item: a header with its trigger, and the panel the trigger opens.
 * @stable
 */
const AccordionItem = parts.Item

/**
 * A heading around the trigger, so screen readers can move between items by heading. It takes `role="heading"` on a native host, which has no heading element.
 * @stable
 */
function AccordionHeader(props: React.ComponentProps<typeof parts.Header>) {
  return <parts.Header role="heading" {...props} />
}

/**
 * The button that opens and closes its item's panel. Put it inside the item's `AccordionHeader`.
 * @stable
 */
const AccordionTrigger = parts.Trigger

/**
 * The content its item's trigger shows and hides. Closed, it leaves the tree unless `keepMounted` keeps it, hidden with `display: none`.
 * @stable
 */
const AccordionPanel = parts.Panel

export { createAccordionController } from "@ui-sdk/core/accordion"
export type {
  AccordionApi,
  AccordionChangeOptions,
  AccordionController,
  AccordionHeaderProps,
  AccordionHeaderState,
  AccordionItemProps,
  AccordionItemState,
  AccordionOptions,
  AccordionPanelProps,
  AccordionPanelState,
  AccordionPrimitive,
  AccordionState,
  AccordionTriggerProps,
  AccordionTriggerState,
  AccordionValueChangeReason,
} from "@ui-sdk/core/accordion"

export {
  Accordion,
  AccordionHeader,
  AccordionItem,
  AccordionPanel,
  AccordionTrigger,
}
