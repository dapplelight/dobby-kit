"use client"

// An input on UI SDK's input. Inside a Field it joins the field by itself (label, description,
// error, aria-invalid). A string `value`; it also writes `data-filled`, `data-readonly` and
// `data-required`, and no longer makes up an `id` when none is given.
// Recipe: field-wiring
import { Input as InputPrimitive } from "@ui-sdk/react/input"
import type * as React from "react"
import { slotRender } from "../../lib/sdk-part.js"
import { cn } from "../../lib/utils.js"

type InputProps = Omit<React.ComponentProps<typeof InputPrimitive>, "className"> & {
  className?: string
  type?: React.HTMLInputTypeAttribute
}

function Input({
  className,
  render,
  "data-slot": slot = "input",
  ...props
}: InputProps & { "data-slot"?: string }) {
  return (
    <InputPrimitive
      render={slotRender("input", slot, render)}
      className={cn(
        "h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-base transition-colors outline-none file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-text-primary placeholder:text-text-muted focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30 dark:disabled:bg-input/80 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
        className,
      )}
      {...props}
    />
  )
}

export { Input }
