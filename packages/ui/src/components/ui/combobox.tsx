"use client"

// A combobox on UI SDK's combobox behaviour: type to filter, arrows, Enter, Escape, chips for
// several values, a form value under `name`. `ComboboxList` takes a function of one item, as
// before, and calls it for each visible entry.
// Recipe: combobox + popup + dismiss
import {
  ComboboxChip as ComboboxChipPrimitive,
  ComboboxChipRemove,
  ComboboxChips as ComboboxChipsPrimitive,
  ComboboxClear as ComboboxClearPrimitive,
  ComboboxContent as ComboboxContentPrimitive,
  ComboboxEmpty as ComboboxEmptyPrimitive,
  ComboboxGroupLabel,
  ComboboxGroup as ComboboxGroupPrimitive,
  ComboboxInput as ComboboxInputPrimitive,
  ComboboxItemIndicator,
  ComboboxItem as ComboboxItemPrimitive,
  ComboboxList as ComboboxListPrimitive,
  Combobox as ComboboxRoot,
  ComboboxSeparator as ComboboxSeparatorPrimitive,
  ComboboxTrigger as ComboboxTriggerPrimitive,
  ComboboxValue as ComboboxValuePrimitive,
} from "@ui-sdk/react/combobox"
import { CheckIcon, ChevronDownIcon, XIcon } from "lucide-react"
import * as React from "react"
import { inputClass, inputGroupControlClass } from "../../lib/input-class.js"
import { slotRender } from "../../lib/sdk-part.js"
import { cn } from "../../lib/utils.js"
import { Button } from "./button.js"
import { InputGroup, InputGroupAddon, InputGroupButton } from "./input-group.js"

const Combobox = ComboboxRoot

/** The slot's props with a plain string class name and plain children. */
type Props<T> = Omit<T, "className" | "children"> & {
  className?: string
  children?: React.ReactNode
}

function ComboboxValue({
  children,
  ...props
}: Omit<React.ComponentProps<typeof ComboboxValuePrimitive>, "children"> & {
  /** What to show, or a function of the selected value (one value, or a list with `multiple`). */
  // biome-ignore lint/suspicious/noExplicitAny: the value's type is the Combobox's, which this wrapper does not know
  children?: React.ReactNode | ((value: any) => React.ReactNode)
}) {
  return (
    <ComboboxValuePrimitive {...props}>
      {typeof children === "function" ? (state) => children(state.value) : children}
    </ComboboxValuePrimitive>
  )
}

function ComboboxTrigger({
  className,
  children,
  ...props
}: Props<React.ComponentProps<typeof ComboboxTriggerPrimitive>>) {
  return (
    <ComboboxTriggerPrimitive
      data-slot="combobox-trigger"
      className={cn("[&_svg:not([class*='size-'])]:size-4", className)}
      {...props}
    >
      {children}
      <ChevronDownIcon className="pointer-events-none size-4 text-text-muted" />
    </ComboboxTriggerPrimitive>
  )
}

function ComboboxClear({
  className,
  children,
  ...props
}: Props<React.ComponentProps<typeof ComboboxClearPrimitive>>) {
  return (
    <ComboboxClearPrimitive
      data-slot="combobox-clear"
      render={<InputGroupButton variant="ghost" size="icon-xs" />}
      className={cn(className)}
      {...props}
    >
      {children ?? <XIcon className="pointer-events-none" />}
    </ComboboxClearPrimitive>
  )
}

function ComboboxInput({
  className,
  children,
  disabled = false,
  showTrigger = true,
  showClear = false,
  ...props
}: Props<React.ComponentProps<typeof ComboboxInputPrimitive>> & {
  showTrigger?: boolean
  showClear?: boolean
}) {
  return (
    <InputGroup
      className={cn("w-auto has-[[data-slot=input-group-control]:focus-visible]:ring-0", className)}
    >
      <ComboboxInputPrimitive
        render={slotRender("input", "input-group-control")}
        className={cn(inputClass, inputGroupControlClass, "outline-none")}
        disabled={disabled}
        {...props}
      />
      <InputGroupAddon align="inline-end">
        {showTrigger && (
          <ComboboxTrigger
            data-slot="input-group-button"
            render={<InputGroupButton size="icon-xs" variant="ghost" />}
            className="group-has-data-[slot=combobox-clear]/input-group:hidden data-open:bg-transparent"
            disabled={disabled}
          />
        )}
        {showClear && <ComboboxClear disabled={disabled} />}
      </InputGroupAddon>
      {children}
    </InputGroup>
  )
}

function ComboboxContent({
  className,
  side = "bottom",
  sideOffset = 6,
  align = "start",
  alignOffset = 0,
  anchor,
  ...props
}: Omit<Props<React.ComponentProps<typeof ComboboxContentPrimitive>>, "anchor"> & {
  /** An element, a selector, or a ref to the element (as `useComboboxAnchor` returns). */
  anchor?:
    | React.ComponentProps<typeof ComboboxContentPrimitive>["anchor"]
    | React.RefObject<Element | null>
}) {
  const target =
    anchor && typeof anchor === "object" && "current" in anchor ? anchor.current : anchor
  return (
    <ComboboxContentPrimitive
      side={side}
      sideOffset={sideOffset}
      align={align}
      alignOffset={alignOffset}
      anchor={target as React.ComponentProps<typeof ComboboxContentPrimitive>["anchor"]}
      data-slot="combobox-content"
      data-chips={!!target}
      className={cn(
        "group/combobox-content relative z-50 max-h-(--available-height) w-(--anchor-width) max-w-(--available-width) min-w-[calc(var(--anchor-width)+--spacing(7))] origin-(--transform-origin) overflow-hidden rounded-lg bg-bg-surface text-text-primary shadow-md ring-1 ring-foreground/10 duration-100 data-[chips=true]:min-w-(--anchor-width) data-[side=bottom]:slide-in-from-top-2 data-[side=inline-end]:slide-in-from-left-2 data-[side=inline-start]:slide-in-from-right-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 *:data-[slot=input-group]:m-1 *:data-[slot=input-group]:mb-0 *:data-[slot=input-group]:h-8 *:data-[slot=input-group]:border-input/30 *:data-[slot=input-group]:bg-input/30 *:data-[slot=input-group]:shadow-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
        className,
      )}
      {...props}
    />
  )
}

function ComboboxList({
  className,
  children,
  ...props
}: Omit<Props<React.ComponentProps<typeof ComboboxListPrimitive>>, "children"> & {
  /** What to render for each visible item (groups included), or the options themselves. */
  // biome-ignore lint/suspicious/noExplicitAny: the item's type is the Combobox's, which this wrapper does not know
  children?: React.ReactNode | ((item: any, index: number) => React.ReactNode)
}) {
  return (
    <ComboboxListPrimitive
      data-slot="combobox-list"
      className={cn(
        "no-scrollbar max-h-[min(calc(--spacing(72)---spacing(9)),calc(var(--available-height)---spacing(9)))] scroll-py-1 overflow-y-auto overscroll-contain p-1 data-empty:p-0",
        className,
      )}
      {...props}
    >
      {typeof children === "function"
        ? (state) => (state.items as unknown[]).map((item, index) => children(item, index))
        : children}
    </ComboboxListPrimitive>
  )
}

function ComboboxItem({
  className,
  children,
  ...props
}: Props<React.ComponentProps<typeof ComboboxItemPrimitive>>) {
  return (
    <ComboboxItemPrimitive
      data-slot="combobox-item"
      className={cn(
        "relative flex w-full cursor-default items-center gap-2 rounded-md py-1 pr-8 pl-1.5 text-sm outline-hidden select-none data-highlighted:bg-bg-elevated data-highlighted:text-text-primary not-data-[variant=destructive]:data-highlighted:**:text-text-primary data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className,
      )}
      {...props}
    >
      {children}
      <ComboboxItemIndicator
        render={
          <span className="pointer-events-none absolute right-2 flex size-4 items-center justify-center" />
        }
      >
        <CheckIcon className="pointer-events-none" />
      </ComboboxItemIndicator>
    </ComboboxItemPrimitive>
  )
}

function ComboboxGroup({
  className,
  ...props
}: Props<React.ComponentProps<typeof ComboboxGroupPrimitive>>) {
  return <ComboboxGroupPrimitive data-slot="combobox-group" className={cn(className)} {...props} />
}

function ComboboxLabel({
  className,
  ...props
}: Props<React.ComponentProps<typeof ComboboxGroupLabel>>) {
  return (
    <ComboboxGroupLabel
      render={slotRender("div", "combobox-label")}
      className={cn("px-2 py-1.5 text-xs text-text-muted", className)}
      {...props}
    />
  )
}

/** Renders `children` for each of the items it is given (a group's items, say). */
function ComboboxCollection({
  children,
  items,
}: {
  // biome-ignore lint/suspicious/noExplicitAny: the item's type is the Combobox's, which this wrapper does not know
  children: (item: any, index: number) => React.ReactNode
  items?: readonly unknown[]
}) {
  return <>{items?.map((item, index) => children(item, index))}</>
}

function ComboboxEmpty({
  className,
  ...props
}: Props<React.ComponentProps<typeof ComboboxEmptyPrimitive>>) {
  return (
    <ComboboxEmptyPrimitive
      data-slot="combobox-empty"
      className={cn(
        "flex w-full justify-center py-2 text-center text-sm text-text-muted",
        className,
      )}
      {...props}
    />
  )
}

function ComboboxSeparator({
  className,
  ...props
}: Props<React.ComponentProps<typeof ComboboxSeparatorPrimitive>>) {
  return (
    <ComboboxSeparatorPrimitive
      data-slot="combobox-separator"
      className={cn("-mx-1 my-1 h-px bg-border", className)}
      {...props}
    />
  )
}

function ComboboxChips({
  className,
  ...props
}: Props<React.ComponentProps<typeof ComboboxChipsPrimitive>>) {
  return (
    <ComboboxChipsPrimitive
      data-slot="combobox-chips"
      className={cn(
        "flex min-h-8 flex-wrap items-center gap-1 rounded-lg border border-input bg-transparent bg-clip-padding px-2.5 py-1 text-sm transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring has-aria-invalid:border-destructive has-aria-invalid:ring-3 has-aria-invalid:ring-destructive/20 has-data-[slot=combobox-chip]:px-1 dark:bg-input/30 dark:has-aria-invalid:border-destructive/50 dark:has-aria-invalid:ring-destructive/40",
        className,
      )}
      {...props}
    />
  )
}

function ComboboxChip({
  className,
  children,
  showRemove = true,
  removeLabel = "Remove",
  value,
  ...props
}: Omit<Props<React.ComponentProps<typeof ComboboxChipPrimitive>>, "value"> & {
  /** The value the chip stands for; its text when it is a string and none is given. */
  value?: unknown
  showRemove?: boolean
  /** The accessible name of the chip's remove button. */
  removeLabel?: string
}) {
  return (
    <ComboboxChipPrimitive
      data-slot="combobox-chip"
      value={value ?? (typeof children === "string" ? children : undefined)}
      className={cn(
        "flex h-[calc(--spacing(5.25))] w-fit items-center justify-center gap-1 rounded-sm bg-bg-elevated px-1.5 text-xs font-medium whitespace-nowrap text-text-primary has-disabled:pointer-events-none has-disabled:cursor-not-allowed has-disabled:opacity-50 has-data-[slot=combobox-chip-remove]:pr-0",
        className,
      )}
      {...props}
    >
      {children}
      {showRemove && (
        <ComboboxChipRemove
          render={<Button variant="ghost" size="icon-xs" />}
          className="-ml-1 opacity-50 hover:opacity-100"
          data-slot="combobox-chip-remove"
          aria-label={removeLabel}
        >
          <XIcon className="pointer-events-none" />
        </ComboboxChipRemove>
      )}
    </ComboboxChipPrimitive>
  )
}

function ComboboxChipsInput({
  className,
  ...props
}: Props<React.ComponentProps<typeof ComboboxInputPrimitive>>) {
  return (
    <ComboboxInputPrimitive
      render={slotRender("input", "combobox-chip-input")}
      className={cn("min-w-16 flex-1 outline-none", className)}
      {...props}
    />
  )
}

function useComboboxAnchor() {
  return React.useRef<HTMLDivElement | null>(null)
}

export {
  Combobox,
  ComboboxChip,
  ComboboxChips,
  ComboboxChipsInput,
  ComboboxCollection,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxGroup,
  ComboboxInput,
  ComboboxItem,
  ComboboxLabel,
  ComboboxList,
  ComboboxSeparator,
  ComboboxTrigger,
  ComboboxValue,
  useComboboxAnchor,
}
