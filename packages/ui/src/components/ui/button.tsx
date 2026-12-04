"use client"

// Runs on UI SDK's button. Base UI's button is the behaviour apps know, so what
// UI SDK does differently is put back here: a Promise from `onClick` does not hold
// the button, `nativeButton={false}` gives a link or div `role="button"` with Space
// and Enter presses, `tabindex` is 0, and a disabled `aria-disabled` button keeps its
// pointer-down from focusing.
// Not matched: Base UI's composite items (a Base UI Toolbar or tab list around a Button).
// Recipe: press
import { Button as SdkButton } from "@ui-sdk/react/button"
import { renderElement } from "@ui-sdk/react/primitive"
import { cva, type VariantProps } from "class-variance-authority"
import type * as React from "react"
import { cn } from "../../lib/utils.js"

const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring active:not-aria-[haspopup]:translate-y-px disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground [a]:hover:bg-primary/80",
        outline:
          "border-border-default bg-bg-base hover:bg-bg-elevated hover:text-text-primary aria-expanded:bg-bg-elevated aria-expanded:text-text-primary dark:border-input dark:bg-input/30 dark:hover:bg-input/50",
        secondary:
          "bg-bg-elevated text-text-primary hover:bg-bg-elevated/80 aria-expanded:bg-bg-elevated aria-expanded:text-text-primary",
        ghost:
          "hover:bg-bg-elevated hover:text-text-primary aria-expanded:bg-bg-elevated aria-expanded:text-text-primary dark:hover:bg-bg-elevated/50",
        destructive:
          "bg-accent-red/10 text-accent-red hover:bg-accent-red/20 focus-visible:border-destructive/40 focus-visible:ring-destructive/20 dark:bg-accent-red/20 dark:hover:bg-accent-red/30 dark:focus-visible:ring-destructive/40",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: {
        default:
          "h-8 gap-1.5 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
        xs: "h-6 gap-1 rounded-[min(var(--radius-md),10px)] px-2 text-xs in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3",
        sm: "h-7 gap-1 rounded-[min(var(--radius-md),12px)] px-2.5 text-[0.8rem] in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3.5",
        lg: "h-9 gap-1.5 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
        icon: "size-8",
        "icon-xs":
          "size-6 rounded-[min(var(--radius-md),10px)] in-data-[slot=button-group]:rounded-lg [&_svg:not([class*='size-'])]:size-3",
        "icon-sm":
          "size-7 rounded-[min(var(--radius-md),12px)] in-data-[slot=button-group]:rounded-lg",
        "icon-lg": "size-9",
        // 44px minimum touch targets (WCAG 2.5.5, Apple HIG) for mobile-first
        // screens. h-11 / size-11 at the default 0.25rem --spacing.
        touch: "h-11 gap-2 px-4 has-data-[icon=inline-end]:pr-3 has-data-[icon=inline-start]:pl-3",
        "icon-touch": "size-11",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
)

type ButtonProps = Omit<React.ComponentPropsWithRef<"button">, "className" | "style"> & {
  className?: string
  style?: React.CSSProperties
  /** `false` when `render` is not a `<button>`: it then gets `role="button"` and key presses. */
  nativeButton?: boolean
  /** Stays in the tab order, marked `aria-disabled`, while `disabled`. */
  focusableWhenDisabled?: boolean
  render?:
    | React.ReactElement
    | ((
        props: React.ComponentPropsWithRef<"button">,
        state: { disabled: boolean },
      ) => React.ReactElement)
}

function Button({
  className,
  variant = "default",
  size = "default",
  nativeButton = true,
  disabled = false,
  focusableWhenDisabled = false,
  tabIndex,
  onClick,
  onKeyDown,
  onKeyUp,
  onPointerDown,
  render,
  ...props
}: ButtonProps & VariantProps<typeof buttonVariants>) {
  // Space on a link: UI SDK leaves it to the browser (a page scroll); Base UI clicks on keyup.
  // Other non-native elements, and Enter, UI SDK already presses like Base UI.
  const spaceOnLink = (e: React.KeyboardEvent) =>
    !nativeButton &&
    e.key === " " &&
    e.target === e.currentTarget &&
    (e.currentTarget as HTMLElement).matches("a[href]")
  return (
    <SdkButton
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      disabled={disabled}
      focusableWhenDisabled={focusableWhenDisabled}
      role={nativeButton ? undefined : "button"}
      tabIndex={tabIndex ?? (!nativeButton && disabled && !focusableWhenDisabled ? -1 : 0)}
      // UI SDK writes its own `data-slot` over ours, marks a button inside a disabled
      // fieldset `data-disabled`, and hands `render` a state with
      // `pending` and `error` where Base UI gives just `{ disabled }`.
      render={(p, state) =>
        renderElement(
          "button",
          {
            ...p,
            "data-slot": (props as Record<string, unknown>)["data-slot"] ?? "button",
            // A disabled <fieldset> disables it through the browser alone, as with Base UI.
            ...(!disabled && {
              "data-disabled": (props as Record<string, unknown>)["data-disabled"],
              "aria-disabled": (props as Record<string, unknown>)["aria-disabled"],
              disabled: undefined,
            }),
          },
          render as never,
          { disabled: state.disabled },
        )
      }
      // A returned Promise would make UI SDK hold the button; Base UI never did.
      onClick={onClick && ((e) => void onClick(e as never))}
      onPointerDown={(e) => {
        if (disabled) e.preventDefault()
        else onPointerDown?.(e as never)
      }}
      onKeyDown={(e) => {
        if (disabled) {
          // focusable while disabled: every key but Tab is swallowed
          if (focusableWhenDisabled && e.key !== "Tab") e.preventDefault()
          return
        }
        onKeyDown?.(e as never)
        if (spaceOnLink(e)) e.preventDefault()
      }}
      onKeyUp={(e) => {
        if (disabled) return
        onKeyUp?.(e as never)
        if (spaceOnLink(e) && !e.defaultPrevented) (e.currentTarget as HTMLElement).click()
      }}
      {...(props as object)}
    />
  )
}

export { Button, buttonVariants }
