"use client"

// A checkbox on UI SDK's checkbox behaviour: Space toggles, a hidden native
// input takes part in forms. Radix-shaped: `data-state` stays
// checked | unchecked | indeterminate, and `onCheckedChange` gets the new state.
// Recipe: selection
import {
  CheckboxIndicator,
  Checkbox as CheckboxPrimitive,
  type CheckedState,
} from "@ui-sdk/react/checkbox"
import { CheckIcon } from "lucide-react"
import type * as React from "react"
import { cn } from "../../lib/utils.js"

type CheckboxProps = Omit<
  React.ComponentProps<typeof CheckboxPrimitive>,
  "checked" | "defaultChecked" | "onCheckedChange" | "className"
> & {
  className?: string
  checked?: CheckedState
  defaultChecked?: CheckedState
  onCheckedChange?: (checked: CheckedState) => void
}

function Checkbox({ className, onCheckedChange, ...props }: CheckboxProps) {
  return (
    <CheckboxPrimitive
      className={cn(
        "peer h-3.5 w-3.5 shrink-0 cursor-pointer rounded-[3px] border border-border-default bg-transparent p-0 transition-colors",
        "data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=checked]:text-primary-foreground",
        "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/50",
        "disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      onCheckedChange={onCheckedChange && ((checked) => onCheckedChange(checked))}
      render={(p, s) => (
        <button
          type="button"
          {...p}
          data-state={s.indeterminate ? "indeterminate" : s.checked ? "checked" : "unchecked"}
        />
      )}
      {...props}
    >
      <CheckboxIndicator className="flex items-center justify-center">
        <CheckIcon className="h-3 w-3" strokeWidth={3} />
      </CheckboxIndicator>
    </CheckboxPrimitive>
  )
}

export { Checkbox }
