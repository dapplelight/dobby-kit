"use client"

// A popover on UI SDK's popover behaviour: opens from its trigger, focus moves
// in, Escape or an outside press closes it and focus goes back. Radix-shaped:
// `asChild`, `PopoverAnchor`, `data-state` open | closed.
// Recipe: popover
import {
  PopoverContent as PopoverContentPrimitive,
  Popover as PopoverPrimitive,
  PopoverTrigger as PopoverTriggerPrimitive,
} from "@ui-sdk/react/popover"
import { mergeProps } from "@ui-sdk/react/primitive"
import * as React from "react"
import { asChildElement, renderWithState } from "../../lib/sdk-part.js"
import { SHEET_DIM, SHEET_HANDLE, SHEET_SURFACE, sheetPadding } from "../../lib/sheet.js"
import { cn } from "../../lib/utils.js"

// The element PopoverAnchor registers; PopoverContent positions against it.
const AnchorContext = React.createContext<{
  anchor: HTMLElement | null
  setAnchor: (el: HTMLElement | null) => void
} | null>(null)

function Popover(props: React.ComponentProps<typeof PopoverPrimitive>) {
  const [anchor, setAnchor] = React.useState<HTMLElement | null>(null)
  const value = React.useMemo(() => ({ anchor, setAnchor }), [anchor])
  return (
    <AnchorContext value={value}>
      <PopoverPrimitive {...props} />
    </AnchorContext>
  )
}

// Radix focuses the first tabbable thing inside when it opens, however it opened.
const FIRST_TABBABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

// Radix focuses the first tabbable thing inside when it opens and selects a text field's
// text. UI SDK moves focus in for a press or key, but not when it mounts already open,
// and never selects. Cover both.
function focusOnMount(el: HTMLElement | null) {
  if (!el) return
  requestAnimationFrame(() => {
    // A sheet takes focus itself: on touch it must not land in a field and raise the keyboard.
    if (!el.isConnected || el.dataset.presentation === "sheet") return
    const first = el.querySelector<HTMLElement>(FIRST_TABBABLE)
    if (!first) return
    if (!el.contains(document.activeElement)) first.focus()
    if (document.activeElement === first && first.matches(SELECTABLE)) {
      ;(first as HTMLInputElement).select()
    }
  })
}

const SELECTABLE =
  "textarea, input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=file]):not([type=range]):not([type=color])"

const openState = (s: { open: boolean }) => (s.open ? "open" : "closed")

type PopoverTriggerProps = Omit<
  React.ComponentProps<typeof PopoverTriggerPrimitive>,
  "children" | "render"
> & {
  children?: React.ReactNode
  /** Put the trigger's props on the one child element instead of a `<button>`. */
  asChild?: boolean
}

function PopoverTrigger({ asChild, children, ...props }: PopoverTriggerProps) {
  const child = asChildElement(asChild, children)
  return (
    <PopoverTriggerPrimitive render={renderWithState("button", openState, child)} {...props}>
      {child ? undefined : children}
    </PopoverTriggerPrimitive>
  )
}

/** Positions the popover against this element instead of the trigger. */
function PopoverAnchor({
  asChild,
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & { asChild?: boolean }) {
  const ctx = React.useContext(AnchorContext)
  const child = asChildElement(asChild, children)
  const ref = React.useCallback((el: HTMLElement | null) => ctx?.setAnchor(el), [ctx?.setAnchor])
  return child ? (
    // The child's own props win; className, style, ref and handlers combine.
    React.cloneElement(child, mergeProps({ ...props, ref }, child.props))
  ) : (
    <div ref={ref} {...props}>
      {children}
    </div>
  )
}

function PopoverContent({
  className,
  align = "center",
  sideOffset = 4,
  collisionPadding = 0,
  ...props
}: Omit<React.ComponentProps<typeof PopoverContentPrimitive>, "className" | "render"> & {
  className?: string
}) {
  const ctx = React.useContext(AnchorContext)
  const panel = React.useRef<HTMLElement | null>(null)
  const ref = React.useCallback((el: HTMLElement | null) => {
    panel.current = el
    focusOnMount(el)
  }, [])
  // As Radix: the first tabbable thing. A sheet focuses itself instead, so a touch open
  // does not land in a field and raise the keyboard.
  const initialFocus = React.useCallback(() => {
    const el = panel.current
    return el?.dataset.presentation === "sheet"
      ? el
      : el?.querySelector<HTMLElement>(FIRST_TABBABLE)
  }, [])
  return (
    <PopoverContentPrimitive
      align={align}
      sideOffset={sideOffset}
      collisionPadding={collisionPadding}
      anchor={ctx?.anchor ?? undefined}
      initialFocus={initialFocus}
      ref={ref}
      className={cn(
        "z-50 w-72 rounded-lg border border-border-default bg-bg-surface p-4 text-text-primary shadow-md outline-none data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2",
        SHEET_SURFACE,
        sheetPadding(1),
        SHEET_HANDLE,
        SHEET_DIM,
        className,
      )}
      render={renderWithState("div", openState)}
      {...props}
    />
  )
}

export { Popover, PopoverAnchor, PopoverContent, PopoverTrigger }
