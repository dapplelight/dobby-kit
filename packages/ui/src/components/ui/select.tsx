"use client"

// A select on UI SDK's select behaviour: arrow keys, type-ahead, form value. `presentation="auto"`
// opens the list as a bottom sheet on a phone (narrow screen, touch) and a popover elsewhere.
// Recipe: popover + listbox
import {
  SelectContent as SelectContentPrimitive,
  SelectGroupLabel,
  SelectGroup as SelectGroupPrimitive,
  SelectItemIndicator,
  SelectItem as SelectItemPrimitive,
  Select as SelectPrimitive,
  SelectSeparator as SelectSeparatorPrimitive,
  SelectTrigger as SelectTriggerPrimitive,
  SelectValue as SelectValuePrimitive,
} from "@ui-sdk/react/select"
import { CheckIcon, ChevronDownIcon } from "lucide-react"
import type * as React from "react"
import { useRef, useState } from "react"
import { SHEET_DIM, SHEET_HANDLE, SHEET_SURFACE, sheetPadding } from "../../lib/sheet.js"
import { cn } from "../../lib/utils.js"
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip.js"

function reactChildrenToString(children: React.ReactNode): string {
  if (typeof children === "string") return children
  if (typeof children === "number") return String(children)
  if (Array.isArray(children)) return children.map(reactChildrenToString).join("")
  if (children !== null && typeof children === "object" && "props" in (children as object)) {
    const el = children as { props: { children?: React.ReactNode } }
    return reactChildrenToString(el.props.children)
  }
  return ""
}

const Select = SelectPrimitive

function SelectGroup({ className, ...props }: React.ComponentProps<typeof SelectGroupPrimitive>) {
  return (
    <SelectGroupPrimitive
      data-slot="select-group"
      className={cn("scroll-my-1 p-1", className)}
      {...props}
    />
  )
}

function SelectValue({
  className,
  children,
  ...props
}: Omit<React.ComponentProps<typeof SelectValuePrimitive>, "children"> & {
  /** Text to show, or a function of the selected value (as Base UI's was). */
  // biome-ignore lint/suspicious/noExplicitAny: the value's type is the Select's, which this wrapper does not know
  children?: React.ReactNode | ((value: any) => React.ReactNode)
}) {
  return (
    <SelectValuePrimitive
      data-slot="select-value"
      className={cn("flex flex-1 text-left", className)}
      {...props}
    >
      {typeof children === "function" ? (state) => children(state.value) : children}
    </SelectValuePrimitive>
  )
}

function SelectTrigger({
  className,
  size = "default",
  children,
  ...props
}: Omit<React.ComponentProps<typeof SelectTriggerPrimitive>, "children"> & {
  size?: "sm" | "default"
  children?: React.ReactNode
}) {
  return (
    <SelectTriggerPrimitive
      data-slot="select-trigger"
      data-size={size}
      className={cn(
        "flex items-center justify-between gap-1.5 rounded-lg border border-input bg-transparent py-2 pr-2 pl-2.5 text-sm whitespace-nowrap transition-colors outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 data-placeholder:text-text-muted data-[size=default]:h-8 data-[size=sm]:h-7 data-[size=sm]:rounded-[min(var(--radius-md),10px)] *:data-[slot=select-value]:line-clamp-1 *:data-[slot=select-value]:flex *:data-[slot=select-value]:items-center *:data-[slot=select-value]:gap-1.5 dark:bg-input/30 dark:hover:bg-input/50 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className,
      )}
      {...props}
    >
      {children}
      <ChevronDownIcon className="pointer-events-none size-4 text-text-muted" />
    </SelectTriggerPrimitive>
  )
}

function SelectContent({
  className,
  children,
  side = "bottom",
  sideOffset = 4,
  // "start", not Base UI's "center": the list is as wide as the trigger, so they look the
  // same, but UI SDK places the list before `--anchor-width` sizes it, and "center" then
  // centres a box of the wrong width.
  align = "start",
  alignOffset = 0,
  alignItemWithTrigger = true,
  ...props
}: React.ComponentProps<typeof SelectContentPrimitive>) {
  return (
    <SelectContentPrimitive
      data-slot="select-content"
      data-align-trigger={alignItemWithTrigger}
      side={side}
      sideOffset={sideOffset}
      align={align}
      alignOffset={alignOffset}
      alignItemWithTrigger={alignItemWithTrigger}
      className={cn(
        "z-50 max-h-(--available-height) w-(--anchor-width) min-w-36 origin-(--transform-origin) overflow-x-hidden overflow-y-auto rounded-lg bg-bg-surface text-text-primary shadow-md ring-1 ring-foreground/10 duration-100 data-[align-trigger=true]:animate-none data-[side=bottom]:slide-in-from-top-2 data-[side=inline-end]:slide-in-from-left-2 data-[side=inline-start]:slide-in-from-right-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-ending-style:animate-out data-ending-style:fade-out-0 data-ending-style:zoom-out-95",
        SHEET_SURFACE,
        "data-[presentation=sheet]:px-1 data-[presentation=sheet]:pt-1",
        sheetPadding(0.25),
        SHEET_HANDLE,
        SHEET_DIM,
        className,
      )}
      {...props}
    >
      {children}
    </SelectContentPrimitive>
  )
}

function SelectLabel({ className, ...props }: React.ComponentProps<typeof SelectGroupLabel>) {
  return (
    <SelectGroupLabel
      data-slot="select-label"
      className={cn("px-1.5 py-1 text-xs text-text-muted", className)}
      {...props}
    />
  )
}

function SelectItem({
  className,
  children,
  label: labelProp,
  ...props
}: Omit<React.ComponentProps<typeof SelectItemPrimitive>, "children"> & {
  children?: React.ReactNode
}) {
  const label = reactChildrenToString(children)
  const textRef = useRef<HTMLSpanElement>(null)
  const [tooltipOpen, setTooltipOpen] = useState(false)

  return (
    <Tooltip open={tooltipOpen}>
      <TooltipTrigger asChild>
        <SelectItemPrimitive
          data-slot="select-item"
          label={labelProp ?? label}
          className={cn(
            // A row is at least 44px in a sheet, and its text wraps there (no hover tooltip).
            "relative flex w-full cursor-default items-center gap-1.5 rounded-md py-1 pr-8 pl-1.5 text-sm outline-hidden select-none in-data-[presentation=sheet]:min-h-11 data-highlighted:bg-bg-elevated data-highlighted:text-text-primary not-data-[variant=destructive]:data-highlighted:**:text-text-primary data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
            className,
          )}
          onMouseEnter={() => {
            if (textRef.current && textRef.current.scrollWidth > textRef.current.clientWidth) {
              setTooltipOpen(true)
            }
          }}
          onMouseLeave={() => setTooltipOpen(false)}
          {...props}
        >
          <span className="flex min-w-0 flex-1 items-center gap-1.5">
            <span ref={textRef} className="truncate in-data-[presentation=sheet]:whitespace-normal">
              {children}
            </span>
          </span>
          <SelectItemIndicator className="pointer-events-none absolute right-2 flex size-4 items-center justify-center">
            <CheckIcon className="pointer-events-none" />
          </SelectItemIndicator>
        </SelectItemPrimitive>
      </TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  )
}

function SelectSeparator({
  className,
  ...props
}: React.ComponentProps<typeof SelectSeparatorPrimitive>) {
  return (
    <SelectSeparatorPrimitive
      data-slot="select-separator"
      className={cn("pointer-events-none -mx-1 my-1 h-px bg-border", className)}
      {...props}
    />
  )
}

/** The list scrolls on its own; kept so imports keep working. Renders nothing. */
function SelectScrollUpButton(_props: React.ComponentProps<"div">) {
  return null
}

/** The list scrolls on its own; kept so imports keep working. Renders nothing. */
function SelectScrollDownButton(_props: React.ComponentProps<"div">) {
  return null
}

export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectScrollDownButton,
  SelectScrollUpButton,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
}
