"use client"

// A tooltip on UI SDK's tooltip behaviour: opens on hover and keyboard focus,
// Escape closes it, the trigger is described by it. Radix-shaped: `asChild`,
// `delayDuration` (also from TooltipProvider), `data-state` closed | delayed-open.
// Recipe: popover
import {
  TooltipContent as TooltipContentPrimitive,
  Tooltip as TooltipPrimitive,
  TooltipTrigger as TooltipTriggerPrimitive,
} from "@ui-sdk/react/tooltip"
import * as React from "react"
import { asChildElement, renderWithState } from "../../lib/sdk-part.js"
import { cn } from "../../lib/utils.js"

const DelayContext = React.createContext(300)

type TooltipProviderProps = {
  children?: React.ReactNode
  /** Milliseconds the pointer rests before a tooltip opens. Default 300. */
  delayDuration?: number
}

function TooltipProvider({ children, delayDuration = 300 }: TooltipProviderProps) {
  return <DelayContext value={delayDuration}>{children}</DelayContext>
}

function Tooltip({
  delayDuration,
  ...props
}: Omit<React.ComponentProps<typeof TooltipPrimitive>, "delay"> & { delayDuration?: number }) {
  const inherited = React.useContext(DelayContext)
  return <TooltipPrimitive delay={delayDuration ?? inherited} {...props} />
}

type TooltipTriggerProps = Omit<
  React.ComponentProps<typeof TooltipTriggerPrimitive>,
  "children" | "render"
> & {
  children?: React.ReactNode
  /** Put the trigger's props on the one child element instead of a `<button>`. */
  asChild?: boolean
}

const openState = (s: { open: boolean }) => (s.open ? "delayed-open" : "closed")

function TooltipTrigger({ asChild, children, ...props }: TooltipTriggerProps) {
  const child = asChildElement(asChild, children)
  return (
    <TooltipTriggerPrimitive render={renderWithState("button", openState, child)} {...props}>
      {child ? undefined : children}
    </TooltipTriggerPrimitive>
  )
}

function TooltipContent({
  className,
  sideOffset = 4,
  collisionPadding = 0,
  ...props
}: Omit<React.ComponentProps<typeof TooltipContentPrimitive>, "className" | "render"> & {
  className?: string
}) {
  return (
    <TooltipContentPrimitive
      sideOffset={sideOffset}
      collisionPadding={collisionPadding}
      className={cn(
        "z-50 max-w-xs overflow-hidden rounded-md bg-foreground px-3 py-1.5 text-xs text-background shadow-md animate-in fade-in-0 zoom-in-95",
        className,
      )}
      render={renderWithState("div", openState)}
      {...props}
    />
  )
}

export { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger }
