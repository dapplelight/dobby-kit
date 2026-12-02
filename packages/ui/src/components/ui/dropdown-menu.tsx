"use client"

// A dropdown menu on UI SDK's menu behaviour: arrow keys, Home/End, type-ahead,
// submenus, checkbox and radio items. Radix-shaped: `asChild`, `inset`,
// `onSelect(event)` (preventDefault keeps it open), checkbox and radio items close
// the menu when chosen, `data-state` open | closed | checked | unchecked.
// Recipe: popover + roving-focus
import {
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuGroup,
  MenuItem,
  MenuItemIndicator,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
  MenuTrigger,
} from "@ui-sdk/react/menu"
import { CheckIcon, ChevronRightIcon, CircleIcon } from "lucide-react"
import * as React from "react"
import { asChildElement, renderWithState } from "../../lib/sdk-part.js"
import { cn } from "../../lib/utils.js"

type ClassName = { className?: string }
type PartProps<T extends React.ElementType> = Omit<
  React.ComponentProps<T>,
  "className" | "render" | "children"
> &
  ClassName & { children?: React.ReactNode }

const openState = (s: { open: boolean }) => (s.open ? "open" : "closed")
const checkedState = (s: { checked: boolean }) => (s.checked ? "checked" : "unchecked")

/** Radix does not wrap focus from the last item to the first; `loop` turns it on. */
function DropdownMenu({ loop = false, ...props }: React.ComponentProps<typeof Menu>) {
  return <Menu loop={loop} {...props} />
}
const DropdownMenuGroup = MenuGroup
function DropdownMenuSub({ loop = false, ...props }: React.ComponentProps<typeof MenuSub>) {
  return <MenuSub loop={loop} {...props} />
}
const DropdownMenuRadioGroupPrimitive = MenuRadioGroup

/** UI SDK renders menus in the top layer; this is kept so imports keep working. */
function DropdownMenuPortal({ children }: { children?: React.ReactNode }) {
  return <>{children}</>
}

type DropdownMenuTriggerProps = Omit<
  React.ComponentProps<typeof MenuTrigger>,
  "children" | "render"
> & {
  children?: React.ReactNode
  /** Put the trigger's props on the one child element instead of a `<button>`. */
  asChild?: boolean
}

function DropdownMenuTrigger({ asChild, children, ...props }: DropdownMenuTriggerProps) {
  const child = asChildElement(asChild, children)
  return (
    <MenuTrigger render={renderWithState("button", openState, child)} {...props}>
      {child ? undefined : children}
    </MenuTrigger>
  )
}

function DropdownMenuSubTrigger({
  className,
  inset,
  children,
  ...props
}: PartProps<typeof MenuSubTrigger> & { inset?: boolean }) {
  return (
    <MenuSubTrigger
      className={cn(
        "flex cursor-default select-none items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none focus:bg-bg-elevated data-[state=open]:bg-bg-elevated [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
        inset && "pl-8",
        className,
      )}
      render={renderWithState("div", openState)}
      {...props}
    >
      {children}
      <ChevronRightIcon className="ml-auto" />
    </MenuSubTrigger>
  )
}

function DropdownMenuSubContent({
  className,
  sideOffset,
  collisionPadding = 0,
  ...props
}: PartProps<typeof MenuSubContent>) {
  return (
    <MenuSubContent
      sideOffset={sideOffset}
      collisionPadding={collisionPadding}
      className={cn(
        "z-50 min-w-[8rem] overflow-hidden rounded-lg border border-border-default bg-bg-surface p-1 text-text-primary shadow-lg data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2",
        className,
      )}
      render={renderWithState("div", openState)}
      {...props}
    />
  )
}

function DropdownMenuContent({
  className,
  sideOffset = 4,
  collisionPadding = 0,
  ...props
}: PartProps<typeof MenuContent>) {
  return (
    <MenuContent
      sideOffset={sideOffset}
      collisionPadding={collisionPadding}
      className={cn(
        "z-50 min-w-[8rem] overflow-hidden rounded-lg border border-border-default bg-bg-surface p-1 text-text-primary shadow-md data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2",
        className,
      )}
      render={renderWithState("div", openState)}
      {...props}
    />
  )
}

/**
 * Radix leaves a disabled item out of the keyboard order; UI SDK keeps it focusable. To match
 * Radix, a disabled item is plain markup the menu does not know about.
 */
function DisabledItem({
  role,
  className,
  children,
  state,
  ...props
}: React.ComponentProps<"div"> & { state?: "checked" | "unchecked" }) {
  return (
    // biome-ignore lint/a11y/useAriaPropsSupportedByRole: aria-checked is set only for the checkbox and radio roles
    <div
      role={role}
      aria-disabled="true"
      aria-checked={state ? state === "checked" : undefined}
      data-state={state}
      data-disabled=""
      className={className}
      {...props}
    >
      {children}
    </div>
  )
}

const ITEM_CLASS =
  "relative flex cursor-default select-none items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none transition-colors focus:bg-bg-elevated focus:text-text-primary data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0"

function DropdownMenuItem({
  className,
  inset,
  asChild,
  children,
  disabled,
  value: _value,
  label: _label,
  shortcut: _shortcut,
  closeOnSelect: _closeOnSelect,
  destructive: _destructive,
  onSelect: _onSelect,
  ...rest
}: PartProps<typeof MenuItem> & { inset?: boolean; asChild?: boolean }) {
  const child = asChildElement(asChild, children)
  const cls = cn(ITEM_CLASS, inset && "pl-8", className)
  if (disabled) {
    return (
      <DisabledItem role="menuitem" className={cls}>
        {children}
      </DisabledItem>
    )
  }
  return (
    <MenuItem
      className={cls}
      render={child}
      value={_value}
      label={_label}
      shortcut={_shortcut}
      closeOnSelect={_closeOnSelect}
      destructive={_destructive}
      onSelect={_onSelect}
      {...rest}
    >
      {child ? undefined : children}
    </MenuItem>
  )
}

const CHECK_ITEM_CLASS =
  "relative flex cursor-default select-none items-center rounded-sm py-1.5 pl-8 pr-2 text-sm outline-none transition-colors focus:bg-bg-elevated focus:text-text-primary data-[disabled]:pointer-events-none data-[disabled]:opacity-50"

function DropdownMenuCheckboxItem({
  className,
  children,
  checked,
  closeOnSelect = true,
  disabled,
  ...props
}: Omit<PartProps<typeof MenuCheckboxItem>, "value" | "checked"> & {
  checked?: boolean | "indeterminate"
}) {
  const value = React.useId()
  const cls = cn(CHECK_ITEM_CLASS, className)
  const indicator = (
    <span className="absolute left-2 flex size-3.5 items-center justify-center">
      <MenuItemIndicator>
        <CheckIcon className="size-4" />
      </MenuItemIndicator>
    </span>
  )
  if (disabled) {
    return (
      <DisabledItem
        role="menuitemcheckbox"
        className={cls}
        state={checked === true ? "checked" : "unchecked"}
      >
        <span className="absolute left-2 flex size-3.5 items-center justify-center">
          {checked === true && <CheckIcon className="size-4" />}
        </span>
        {children}
      </DisabledItem>
    )
  }
  return (
    <MenuCheckboxItem
      value={value}
      className={cls}
      checked={checked === undefined ? undefined : checked === true}
      closeOnSelect={closeOnSelect}
      render={renderWithState("div", checkedState)}
      {...props}
    >
      {indicator}
      {children}
    </MenuCheckboxItem>
  )
}

const RadioGroupValue = React.createContext<string | null | undefined>(undefined)

function DropdownMenuRadioGroup({
  value,
  defaultValue,
  onValueChange,
  ...props
}: Omit<React.ComponentProps<typeof MenuRadioGroup>, "name">) {
  const name = React.useId()
  // Mirror the choice so a disabled item (plain markup) can show whether it is the checked one.
  const [inner, setInner] = React.useState(defaultValue)
  return (
    <RadioGroupValue value={value ?? inner}>
      <DropdownMenuRadioGroupPrimitive
        name={name}
        value={value}
        defaultValue={defaultValue}
        onValueChange={(v, details) => {
          setInner(v)
          onValueChange?.(v, details)
        }}
        {...props}
      />
    </RadioGroupValue>
  )
}

function DropdownMenuRadioItem({
  className,
  children,
  closeOnSelect = true,
  disabled,
  value,
  ...props
}: PartProps<typeof MenuRadioItem>) {
  const group = React.useContext(RadioGroupValue)
  const cls = cn(CHECK_ITEM_CLASS, className)
  if (disabled) {
    return (
      <DisabledItem
        role="menuitemradio"
        className={cls}
        state={group === value ? "checked" : "unchecked"}
      >
        <span className="absolute left-2 flex size-3.5 items-center justify-center">
          {group === value && <CircleIcon className="size-2 fill-current" />}
        </span>
        {children}
      </DisabledItem>
    )
  }
  return (
    <MenuRadioItem
      value={value}
      className={cls}
      closeOnSelect={closeOnSelect}
      render={renderWithState("div", checkedState)}
      {...props}
    >
      <span className="absolute left-2 flex size-3.5 items-center justify-center">
        <MenuItemIndicator>
          <CircleIcon className="size-2 fill-current" />
        </MenuItemIndicator>
      </span>
      {children}
    </MenuRadioItem>
  )
}

/** A heading inside the menu. Plain text, not a focus stop. */
function DropdownMenuLabel({
  className,
  inset,
  ...props
}: React.ComponentProps<"div"> & { inset?: boolean }) {
  return (
    <div
      className={cn("px-2 py-1.5 text-xs font-medium text-text-muted", inset && "pl-8", className)}
      {...props}
    />
  )
}

function DropdownMenuSeparator({ className, ...props }: PartProps<typeof MenuSeparator>) {
  return <MenuSeparator className={cn("-mx-1 my-1 h-px bg-border", className)} {...props} />
}

function DropdownMenuShortcut({ className, ...props }: React.HTMLAttributes<HTMLSpanElement>) {
  return <span className={cn("ml-auto text-xs tracking-widest opacity-60", className)} {...props} />
}

export {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
}
