"use client"

// A native <textarea> on UI SDK's textarea behaviour. It runs the primitive
// rather than UI SDK's ready-made `Textarea`, which also takes id, name,
// disabled and aria-* from any Field around it. Dobby Kit's is wired to a Field
// only through `FieldControl`.
import { textarea } from "@ui-sdk/core/input"
import { usePart, usePrimitive } from "@ui-sdk/react/primitive"
import type * as React from "react"

import { cn } from "../../lib/utils.js"

function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  const { value, defaultValue, disabled, readOnly, required } = props
  const caller = props as { "data-slot"?: string }
  const slot = "data-slot" in caller ? { "data-slot": caller["data-slot"] } : null
  const behaviour = usePrimitive(textarea, {
    value: value == null ? undefined : String(value),
    defaultValue: defaultValue == null ? undefined : String(defaultValue),
  })
  return usePart(
    behaviour,
    "root",
    { disabled, readOnly, required },
    {
      className: cn(
        "flex field-sizing-content min-h-16 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-base transition-colors outline-none placeholder:text-text-muted focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30 dark:disabled:bg-input/80 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
        className,
      ),
      ...props,
      // UI SDK puts its own `data-slot` over a caller's (InputGroupTextarea's, say).
      render: (attrs: React.ComponentProps<"textarea">) => (
        <textarea {...attrs} data-slot="textarea" {...slot} />
      ),
    },
    "textarea",
  )
}

export { Textarea }
