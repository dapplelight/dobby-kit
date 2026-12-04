"use client"

// A switch on UI SDK's switch behaviour: Space toggles, a hidden native input
// takes part in forms. `data-checked` / `data-unchecked` stay on the switch and
// its thumb, and `onCheckedChange` gets the new state first.
// Recipe: selection
import { Switch as SwitchPrimitive, SwitchThumb } from "@ui-sdk/react/switch"
import type * as React from "react"
import { cn } from "../../lib/utils.js"

type SwitchProps = Omit<
  React.ComponentProps<typeof SwitchPrimitive>,
  "className" | "onCheckedChange"
> & {
  className?: string
  size?: "sm" | "default"
  onCheckedChange?: (checked: boolean) => void
  /** Submitted under `name` while the switch is off (nothing is submitted by default). */
  uncheckedValue?: string
}

function Switch({
  className,
  size = "default",
  onCheckedChange,
  onKeyDown,
  uncheckedValue,
  children: _children,
  ...props
}: SwitchProps) {
  return (
    <SwitchPrimitive
      data-slot="switch"
      data-size={size}
      className={cn(
        "peer group/switch relative inline-flex shrink-0 items-center rounded-full border border-transparent transition-all outline-none after:absolute after:-inset-x-3 after:-inset-y-2 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 data-[size=default]:h-[18.4px] data-[size=default]:w-[32px] data-[size=sm]:h-[14px] data-[size=sm]:w-[24px] data-checked:bg-primary data-unchecked:bg-input data-disabled:cursor-not-allowed data-disabled:opacity-50",
        className,
      )}
      onCheckedChange={onCheckedChange && ((checked) => onCheckedChange(checked))}
      // Enter toggles, as it did before. UI SDK would submit the form instead, so
      // its handler is skipped and the browser's own Enter-clicks-a-button runs.
      render={(p) => (
        <button
          type="button"
          {...p}
          onKeyDown={(e) => {
            onKeyDown?.(e)
            if (e.key !== "Enter") p.onKeyDown?.(e)
          }}
        />
      )}
      {...props}
    >
      {(state) => (
        <>
          <SwitchThumb
            data-slot="switch-thumb"
            className="pointer-events-none block rounded-full bg-bg-base ring-0 transition-transform group-data-[size=default]/switch:size-4 group-data-[size=sm]/switch:size-3 group-data-[size=default]/switch:data-checked:translate-x-[calc(100%-2px)] group-data-[size=sm]/switch:data-checked:translate-x-[calc(100%-2px)] group-data-[size=default]/switch:data-unchecked:translate-x-0 group-data-[size=sm]/switch:data-unchecked:translate-x-0"
          />
          {uncheckedValue !== undefined && props.name && !state.checked && !state.disabled && (
            <input type="hidden" name={props.name} value={uncheckedValue} form={props.form} />
          )}
        </>
      )}
    </SwitchPrimitive>
  )
}

export { Switch }
