"use client"

// A progress bar on UI SDK's progress behaviour. Parts keep their `data-slot`
// names (apps style `progress-track` and `progress-indicator`), and
// `ProgressValue`'s render function still gets `(formattedValue, value)`.
// Recipe: display
import {
  ProgressIndicator as ProgressIndicatorPrimitive,
  ProgressLabel as ProgressLabelPrimitive,
  Progress as ProgressPrimitive,
  ProgressTrack as ProgressTrackPrimitive,
  ProgressValue as ProgressValuePrimitive,
} from "@ui-sdk/react/progress"
import type * as React from "react"

import { cn } from "../../lib/utils.js"

type Part<T extends React.ElementType> = Omit<React.ComponentProps<T>, "className"> & {
  className?: string
}

/** What Base UI called an indeterminate bar's formatted value and spoken text. */
const INDETERMINATE = "indeterminate"

type ProgressProps = Omit<Part<typeof ProgressPrimitive>, "children"> & {
  children?: React.ReactNode
  /** Spoken text for the value; `aria-valuetext` wins when both are given. */
  getAriaValueText?: (formattedValue: string, value: number | null) => string
}

function Progress({
  className,
  children,
  value,
  "aria-valuetext": valueText,
  getAriaValueText,
  ...props
}: ProgressProps) {
  return (
    <ProgressPrimitive
      data-slot="progress"
      className={cn("flex flex-wrap gap-3", className)}
      // A value that is not a finite number draws an empty bar, as before.
      value={typeof value === "number" && !Number.isFinite(value) ? null : value}
      getValueLabel={(v, d) =>
        valueText ??
        getAriaValueText?.(v === null ? INDETERMINATE : d.formatted, v) ??
        (v === null ? `${INDETERMINATE} progress` : d.formatted)
      }
      {...props}
    >
      {children}
      <ProgressTrack>
        <ProgressIndicator />
      </ProgressTrack>
    </ProgressPrimitive>
  )
}

function ProgressTrack({ className, ...props }: Part<typeof ProgressTrackPrimitive>) {
  return (
    <ProgressTrackPrimitive
      className={cn(
        "relative flex h-1 w-full items-center overflow-x-hidden rounded-full bg-bg-elevated",
        className,
      )}
      data-slot="progress-track"
      {...props}
    />
  )
}

function ProgressIndicator({ className, ...props }: Part<typeof ProgressIndicatorPrimitive>) {
  return (
    <ProgressIndicatorPrimitive
      data-slot="progress-indicator"
      className={cn("h-full bg-primary transition-all", className)}
      {...props}
    />
  )
}

function ProgressLabel({ className, ...props }: Part<typeof ProgressLabelPrimitive>) {
  return (
    <ProgressLabelPrimitive
      className={cn("text-sm font-medium", className)}
      data-slot="progress-label"
      role="presentation"
      {...props}
    />
  )
}

function ProgressValue({
  className,
  children,
  ...props
}: Omit<Part<typeof ProgressValuePrimitive>, "children"> & {
  children?:
    | React.ReactNode
    | ((formattedValue: string | null, value: number | null) => React.ReactNode)
}) {
  return (
    <ProgressValuePrimitive
      className={cn("ml-auto text-sm text-text-muted tabular-nums", className)}
      data-slot="progress-value"
      aria-hidden="true"
      {...props}
    >
      {typeof children === "function"
        ? (state) => children(state.value === null ? INDETERMINATE : state.text, state.value)
        : children}
    </ProgressValuePrimitive>
  )
}

export { Progress, ProgressIndicator, ProgressLabel, ProgressTrack, ProgressValue }
