"use client"

// A slider on UI SDK's slider: arrows, Page Up/Down and Home/End, a native range input
// inside each thumb, and a form value under `name`. A number gives one thumb, an array one
// thumb per number (before, anything but an array drew two). `onValueCommitted` and
// `minStepsBetweenValues` keep their names; UI SDK calls them `onValueCommit` and
// `minStepsBetweenThumbs`.
// Recipe: selection + controllable-state
import {
  SliderControl,
  SliderIndicator,
  Slider as SliderPrimitive,
  SliderThumb,
  SliderTrack,
} from "@ui-sdk/react/slider"
import type * as React from "react"
import { slotRender } from "../../lib/sdk-part.js"
import { cn } from "../../lib/utils.js"

type SliderProps = Omit<
  React.ComponentProps<typeof SliderPrimitive>,
  "className" | "children" | "onValueCommit" | "minStepsBetweenThumbs"
> & {
  className?: string
  /** Same as UI SDK's `onValueCommit`. */
  onValueCommitted?: React.ComponentProps<typeof SliderPrimitive>["onValueCommit"]
  /** Same as UI SDK's `minStepsBetweenThumbs`. */
  minStepsBetweenValues?: number
  "aria-label"?: string
  "aria-labelledby"?: string
}

function Slider({
  className,
  defaultValue,
  value,
  min = 0,
  max = 100,
  onValueCommitted,
  minStepsBetweenValues,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledby,
  ...props
}: SliderProps) {
  const count = Array.isArray(value)
    ? value.length
    : Array.isArray(defaultValue)
      ? defaultValue.length
      : 1
  // The accessible name belongs on each Thumb (role="slider"), not on Root
  // (a plain wrapper div) — passing it through {...props} to Root would
  // leave every thumb unnamed to a screen reader.

  return (
    <SliderPrimitive
      className={cn(
        "data-[orientation=horizontal]:w-full data-[orientation=vertical]:h-full",
        className,
      )}
      data-slot="slider"
      defaultValue={defaultValue}
      value={value}
      min={min}
      max={max}
      onValueCommit={onValueCommitted}
      minStepsBetweenThumbs={minStepsBetweenValues}
      {...props}
    >
      <SliderControl className="relative flex w-full touch-none items-center select-none data-disabled:opacity-50 data-[orientation=vertical]:h-full data-[orientation=vertical]:min-h-40 data-[orientation=vertical]:w-auto data-[orientation=vertical]:flex-col">
        <SliderTrack
          data-slot="slider-track"
          className="relative grow overflow-hidden rounded-full bg-bg-elevated select-none data-[orientation=horizontal]:h-1 data-[orientation=horizontal]:w-full data-[orientation=vertical]:h-full data-[orientation=vertical]:w-1"
        >
          <SliderIndicator
            render={slotRender("div", "slider-range")}
            className="bg-primary select-none data-[orientation=horizontal]:h-full data-[orientation=vertical]:w-full"
          />
        </SliderTrack>
        {Array.from({ length: count }, (_, index) => (
          <SliderThumb
            data-slot="slider-thumb"
            key={index}
            index={index}
            // Only the single-thumb case gets the given name outright; a
            // range slider's two thumbs would collide on one label, so an
            // app with more than one value should pass per-thumb names some
            // other way (this covers the common single-value case).
            {...(count === 1 ? { "aria-label": ariaLabel, "aria-labelledby": ariaLabelledby } : {})}
            className="relative block size-3 shrink-0 rounded-full border border-ring bg-white ring-ring transition-[color,box-shadow] select-none after:absolute after:-inset-2 hover:ring-3 has-focus-visible:ring-3 has-focus-visible:outline-hidden active:ring-3 data-disabled:pointer-events-none data-disabled:opacity-50"
          />
        ))}
      </SliderControl>
    </SliderPrimitive>
  )
}

export { Slider }
