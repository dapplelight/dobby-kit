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
  MenuShortcut,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
  MenuTrigger,
} from "@ui-sdk/react/menu"
import { mergeProps } from "@ui-sdk/react/primitive"
import { ariaKeyshortcuts, formatShortcut } from "@ui-sdk/react/shortcuts"
import { CheckIcon, ChevronRightIcon, CircleIcon } from "lucide-react"
import * as React from "react"
import { asChildElement, renderWithState } from "../../lib/sdk-part.js"
import { SHEET_DIM, SHEET_HANDLE, SHEET_SURFACE, sheetPadding } from "../../lib/sheet.js"
import { cn } from "../../lib/utils.js"

type ClassName = { className?: string }
type PartProps<T extends React.ElementType> = Omit<
  React.ComponentProps<T>,
  "className" | "render" | "children" | "style"
> &
  ClassName & { children?: React.ReactNode; style?: React.CSSProperties }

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
        "in-data-[presentation=sheet]:min-h-11 flex cursor-default select-none items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none focus:bg-bg-elevated data-[state=open]:bg-bg-elevated [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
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
  alignOffset = 0,
  collisionPadding = 0,
  ...props
}: PartProps<typeof MenuSubContent>) {
  return (
    <MenuSubContent
      sideOffset={sideOffset}
      // Radix lines the submenu's top up with its trigger; UI SDK lines up the first item.
      alignOffset={alignOffset}
      collisionPadding={collisionPadding}
      className={cn(
        "z-50 min-w-[8rem] overflow-hidden rounded-lg border border-border-default bg-bg-surface p-1 text-text-primary shadow-lg data-[presentation=sheet]:static data-[presentation=sheet]:w-full data-[presentation=sheet]:translate-none data-[presentation=sheet]:animate-none data-[presentation=sheet]:rounded-none data-[presentation=sheet]:border-0 data-[presentation=sheet]:p-0 data-[presentation=sheet]:shadow-none data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2",
        className,
      )}
      render={renderWithState("div", openState)}
      {...props}
    />
  )
}

function DropdownMenuContent({
  className,
  align = "center",
  sideOffset = 4,
  collisionPadding = 0,
  ...props
}: PartProps<typeof MenuContent>) {
  return (
    <MenuContent
      align={align}
      sideOffset={sideOffset}
      collisionPadding={collisionPadding}
      className={cn(
        "z-50 min-w-[8rem] overflow-hidden rounded-lg border border-border-default bg-bg-surface p-1 text-text-primary shadow-md data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2",
        SHEET_SURFACE,
        sheetPadding(0.25),
        SHEET_HANDLE,
        SHEET_DIM,
        className,
      )}
      render={renderWithState("div", openState)}
      {...props}
    />
  )
}

type CheckState = boolean | "indeterminate"

const isHandler = (key: string) => /^on[A-Z]/.test(key)

/**
 * Radix leaves a disabled item out of the keyboard order; UI SDK keeps it focusable. To match
 * Radix, a disabled item is plain markup the menu does not know about. It keeps its DOM props
 * but none of its event handlers; given `child` (asChild), that element is the item.
 */
function DisabledItem({
  role,
  checked,
  child,
  children,
  suffix,
  ...props
}: React.ComponentProps<"div"> & {
  checked?: CheckState
  child?: React.ReactElement<object>
  /** Goes after the label, inside the child too. */
  suffix?: React.ReactNode
}) {
  const mixed = checked === "indeterminate"
  const attrs: Record<string, unknown> = {
    ...Object.fromEntries(Object.entries(props).filter(([key]) => !isHandler(key))),
    role,
    "aria-disabled": "true",
    "data-disabled": "",
    ...(checked !== undefined && {
      "aria-checked": mixed ? "mixed" : checked,
      "data-state": mixed ? checked : checked ? "checked" : "unchecked",
    }),
  }
  if (!child)
    return (
      <div {...attrs}>
        {children}
        {suffix}
      </div>
    )
  const merged = mergeProps(child.props as Record<string, unknown>, attrs)
  return React.cloneElement(child, {
    ...merged,
    ...Object.fromEntries(
      Object.keys(merged)
        .filter(isHandler)
        .map((key) => [key, undefined]),
    ),
    ...(suffix && {
      children: (
        <>
          {(child.props as { children?: React.ReactNode }).children}
          {suffix}
        </>
      ),
    }),
    tabIndex: -1,
    onClick: (e: React.MouseEvent) => e.preventDefault(),
  } as object)
}

type FocusHeld = { el: Element; menu: HTMLElement } | null

/**
 * Toggling `disabled` swaps the item's DOM node. When the old node had focus, hand it to the
 * menu so the keyboard stays there. A class, because only a class can look before the swap.
 */
class KeepMenuFocus extends React.Component<{ disabled?: boolean; children: React.ReactNode }> {
  getSnapshotBeforeUpdate(prev: { disabled?: boolean }): FocusHeld {
    if (prev.disabled === this.props.disabled) return null
    const el = document.activeElement
    const menu = el?.closest<HTMLElement>('[role="menu"]')
    return el && menu ? { el, menu } : null
  }
  componentDidUpdate(_props: unknown, _state: unknown, held: FocusHeld) {
    if (held && !held.el.isConnected) held.menu.focus({ preventScroll: true })
  }
  render() {
    return this.props.children
  }
}

const ITEM_CLASS =
  "in-data-[presentation=sheet]:min-h-11 relative flex cursor-default select-none items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none transition-colors focus:bg-bg-elevated focus:text-text-primary data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0"

function DropdownMenuItem({
  className,
  inset,
  asChild,
  children,
  disabled,
  value,
  label,
  shortcut,
  closeOnSelect,
  destructive,
  onSelect,
  ...rest
}: PartProps<typeof MenuItem> & { inset?: boolean; asChild?: boolean }) {
  const child = asChildElement(asChild, children)
  const cls = cn(ITEM_CLASS, inset && "pl-8", className)
  return (
    <KeepMenuFocus disabled={disabled}>
      {disabled ? (
        <DisabledItem
          {...rest}
          role="menuitem"
          className={cls}
          child={child}
          aria-keyshortcuts={shortcut && ariaKeyshortcuts(shortcut)}
          data-destructive={destructive ? "" : undefined}
          suffix={shortcut && <MenuShortcut>{formatShortcut(shortcut)}</MenuShortcut>}
        >
          {children}
        </DisabledItem>
      ) : (
        <MenuItem
          className={cls}
          render={child}
          value={value}
          label={label}
          shortcut={shortcut}
          closeOnSelect={closeOnSelect}
          destructive={destructive}
          onSelect={onSelect}
          {...rest}
        >
          {child ? undefined : children}
        </MenuItem>
      )}
    </KeepMenuFocus>
  )
}

const CHECK_ITEM_CLASS =
  "in-data-[presentation=sheet]:min-h-11 relative flex cursor-default select-none items-center rounded-sm py-1.5 pl-8 pr-2 text-sm outline-none transition-colors focus:bg-bg-elevated focus:text-text-primary data-[disabled]:pointer-events-none data-[disabled]:opacity-50"

function DropdownMenuCheckboxItem({
  className,
  children,
  checked,
  defaultChecked,
  onCheckedChange,
  label,
  closeOnSelect = true,
  disabled,
  ...props
}: Omit<PartProps<typeof MenuCheckboxItem>, "value" | "checked"> & {
  checked?: CheckState
}) {
  const value = React.useId()
  const cls = cn(CHECK_ITEM_CLASS, className)
  // UI SDK's item is only on or off. A mixed one is "off" to it, so choosing it checks it as
  // in Radix, and the mixed attributes and indicator are put on here.
  const mixed = checked === "indeterminate"
  const shown = checked ?? defaultChecked ?? false
  const check = <CheckIcon className="size-4" />
  return (
    <KeepMenuFocus disabled={disabled}>
      {disabled ? (
        <DisabledItem {...props} role="menuitemcheckbox" className={cls} checked={shown}>
          <ItemMark>{shown !== false && check}</ItemMark>
          {children}
        </DisabledItem>
      ) : (
        <MenuCheckboxItem
          value={value}
          label={label}
          className={cls}
          checked={checked === "indeterminate" ? false : checked}
          defaultChecked={defaultChecked}
          onCheckedChange={onCheckedChange}
          closeOnSelect={closeOnSelect}
          render={mixed ? renderMixed : renderWithState("div", checkedState)}
          {...props}
        >
          <ItemMark>{mixed ? check : <MenuItemIndicator>{check}</MenuItemIndicator>}</ItemMark>
          {children}
        </MenuCheckboxItem>
      )}
    </KeepMenuFocus>
  )
}

const renderMixed = (part: React.ComponentProps<"div">) => (
  // biome-ignore lint/a11y/useAriaPropsSupportedByRole: the part brings role="menuitemcheckbox"
  <div
    {...part}
    aria-checked="mixed"
    data-state="indeterminate"
    {...{ "data-unchecked": undefined, "data-indeterminate": "" }}
  />
)

/** Where a checkbox or radio item shows its check or dot. */
function ItemMark({ children }: { children: React.ReactNode }) {
  return (
    <span className="absolute left-2 flex size-3.5 items-center justify-center">{children}</span>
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
  label,
  ...props
}: PartProps<typeof MenuRadioItem>) {
  const group = React.useContext(RadioGroupValue)
  const cls = cn(CHECK_ITEM_CLASS, className)
  const dot = <CircleIcon className="size-2 fill-current" />
  return (
    <KeepMenuFocus disabled={disabled}>
      {disabled ? (
        <DisabledItem {...props} role="menuitemradio" className={cls} checked={group === value}>
          <ItemMark>{group === value && dot}</ItemMark>
          {children}
        </DisabledItem>
      ) : (
        <MenuRadioItem
          value={value}
          label={label}
          className={cls}
          closeOnSelect={closeOnSelect}
          render={renderWithState("div", checkedState)}
          {...props}
        >
          <ItemMark>
            <MenuItemIndicator>{dot}</MenuItemIndicator>
          </ItemMark>
          {children}
        </MenuRadioItem>
      )}
    </KeepMenuFocus>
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
