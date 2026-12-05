import {
  popover,
  type PopoverContentProps,
  type PopoverContentState,
  type PopoverOptions,
  type PopoverShortcutProps,
  type PopoverShortcutState,
  type PopoverTriggerProps,
  type PopoverTriggerState,
} from "@ui-sdk/core/popover"
import * as React from "react"
import { Pressable, Text, View } from "react-native"
import { Connected } from "./connected"
import { useControllerEntry } from "./controller-target"
import { installPopupDriver, pressEscape } from "./popups/native-driver"
import { renderPopup } from "./popups/popup-slot"
import {
  createParts,
  HandleScope,
  hostElementOf,
  renderElement,
  useHandle,
  useNearest,
  usePart,
  usePrimitive,
  type PartProps,
} from "./use-primitive"

installPopupDriver()

const parts = createParts(popover, {
  trigger: Pressable,
  title: Text,
  description: Text,
  close: Pressable,
  arrow: View,
})

// The trigger a PopoverShortcut sits in, which may be outside its popover, and its shortcut.
const TriggerContext = React.createContext<{ shortcut?: string } | null>(null)

/**
 * The props of `Popover`. `container` is accepted and ignored: a `PopupHost` is where it renders.
 * @stable
 */
type PopoverProps = PopoverOptions & { children?: React.ReactNode }

/**
 * Rich content in a floating panel, opened from a button. Put its trigger and content inside.
 * @stable
 */
function Popover({
  children,
  container: _container,
  ...options
}: PopoverProps) {
  const handle = usePrimitive(popover, options)
  useControllerEntry(options.controller, handle)
  return <HandleScope handle={handle}>{children}</HandleScope>
}

/**
 * The button that opens the popover. A trigger outside the popover connects through `controller`.
 * @stable
 */
function PopoverTrigger({
  controller,
  ...props
}: Omit<
  PartProps<typeof Pressable, PopoverTriggerState>,
  "value" | "defaultValue" | "onChange"
> &
  PopoverTriggerProps) {
  const {
    disabled,
    focusableWhenDisabled,
    payload: _,
    shortcut,
    render,
    ...rest
  } = props
  // Until the popover it names mounts, a trigger outside the popover is a plain button.
  const unconnected = () =>
    renderElement(
      Pressable,
      {
        role: "button",
        disabled: disabled && !focusableWhenDisabled,
        "aria-disabled": (disabled && focusableWhenDisabled) || undefined,
        ...rest,
      },
      render,
      {
        open: false,
        disabled: !!disabled,
      }
    )
  return (
    <TriggerContext.Provider value={{ shortcut }}>
      <Connected
        primitive={popover}
        controller={controller}
        fallback={unconnected}
      >
        <parts.Trigger {...props} />
      </Connected>
    </TriggerContext.Provider>
  )
}

/**
 * The panel itself, positioned against its trigger, named by its title and described by its description. A `PopupHost` draws it above the app, or it renders in place with `inline`.
 * @stable
 */
function PopoverContent<Payload = unknown>({
  side,
  align,
  sideOffset,
  alignOffset,
  collisionPadding,
  arrowPadding,
  anchor,
  initialFocus = "content",
  finalFocus,
  keepMounted,
  inline,
  container: _container,
  render,
  ...props
}: PartProps<typeof View, PopoverContentState<Payload>> & PopoverContentProps) {
  const content = {
    side,
    align,
    sideOffset,
    alignOffset,
    collisionPadding,
    arrowPadding,
    anchor,
    initialFocus,
    finalFocus,
    keepMounted,
    inline,
  }
  const handle = useHandle(popover)
  const own = (props as { onKeyDown?: (event: unknown) => void }).onKeyDown
  // Core hears Escape on the document, which a native popup has none of.
  const onKeyDown = (event: any) => {
    own?.(event)
    pressEscape(event.nativeEvent)
    if (event.nativeEvent?.key === "Escape") {
      event.stopPropagation?.()
    }
  }
  // The payload's type is the app's, from `Payload`; the part hands its state on as it is.
  const partProps = { ...props, onKeyDown, render } as PartProps<
    typeof View,
    PopoverContentState
  >
  const element = usePart(handle, "content", content, partProps, View)
  const host = hostElementOf(handle, "content", content)
  return element && (inline ? element : renderPopup(element, host))
}

/**
 * The popover's title, which names it.
 * @stable
 */
const PopoverTitle = parts.Title

/**
 * Describes the popover while it's rendered.
 * @stable
 */
const PopoverDescription = parts.Description

/**
 * A button that closes the popover.
 * @stable
 */
const PopoverClose = parts.Close

/**
 * An arrow on the panel's edge that points at its trigger.
 * @stable
 */
const PopoverArrow = parts.Arrow

type ShortcutPartProps = PartProps<typeof Text, PopoverShortcutState> &
  PopoverShortcutProps

/**
 * Shows a trigger's shortcut, like `⌘I`, inside the trigger. Hidden from screen readers.
 * @stable
 */
function PopoverShortcut(props: ShortcutPartProps) {
  const trigger = React.useContext(TriggerContext)
  if (useNearest(popover)) {
    return <ShortcutPart inherited={trigger?.shortcut} {...props} />
  }
  if (trigger) {
    return null
  }
  throw new Error("Popover parts must be used inside <Popover>.")
}

const text = (state: PopoverShortcutState) => state.text

function ShortcutPart({
  inherited,
  shortcut,
  children = text,
  ...props
}: ShortcutPartProps & { inherited?: string }) {
  return usePart(
    popover,
    "shortcut",
    { shortcut: shortcut ?? inherited },
    { ...props, children },
    Text
  )
}

export { createPopoverController } from "@ui-sdk/core/popover"
export type {
  PopoverApi,
  PopoverArrowState,
  PopoverContentProps,
  PopoverContentState,
  PopoverController,
  PopoverDismissReason,
  PopoverFinalFocus,
  PopoverInitialFocus,
  PopoverOpenChangeReason,
  PopoverOptions,
  PopoverPayloadChangeReason,
  PopoverPrimitive,
  PopoverShortcutProps,
  PopoverShortcutState,
  PopoverTriggerProps,
  PopoverTriggerState,
} from "@ui-sdk/core/popover"

export {
  Popover,
  PopoverArrow,
  PopoverClose,
  PopoverContent,
  PopoverDescription,
  type PopoverProps,
  PopoverShortcut,
  PopoverTitle,
  PopoverTrigger,
}
