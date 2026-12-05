"use client"

// Before and after, one on top of the other with a draggable split. The handle is
// role="slider" (0 to 100): arrows move 1, Shift+arrow 10, Home and End go to the
// ends. Press anywhere on the image to jump the split there and drag from it. From
// 834px a toggle puts the two images side by side. UI SDK has no drag part, so the
// drag is plain pointer events with the pointer captured.
// Recipe: slider + controllable-state
import { ChevronsLeftRight } from "lucide-react"
import * as React from "react"

import { useControllableState } from "../../behaviors/index.js"
import { usePrefersReducedMotion } from "../../behaviors/motion.js"
import { useLabels } from "../../lib/labels.js"
import { cn } from "../../lib/utils.js"

type CompareSliderPart = "frame" | "image" | "chip" | "line" | "handle" | "toggle"

interface CompareSliderProps
  extends Omit<React.ComponentProps<"div">, "children" | "defaultValue" | "onChange"> {
  before: string
  after: string
  /** Alt text for each image. Empty (decorative) by default. */
  beforeAlt?: string
  afterAlt?: string
  /** Where the split sits, 0 to 100 (the share of the image showing "before"). */
  value?: number
  defaultValue?: number
  onValueChange?: (value: number) => void
  /** CSS aspect-ratio of the frame, like "16 / 10". */
  aspectRatio?: string
  /** Hide the Slide / Side by side switch that shows from 834px. */
  hideToggle?: boolean
  classNames?: Partial<Record<CompareSliderPart, string>>
}

const clamp = (n: number) => Math.min(100, Math.max(0, n))

const CHIP =
  "pointer-events-none absolute top-3 z-10 rounded-md border border-border-default bg-bg-surface/85 px-2 py-1 text-xs font-medium text-text-primary backdrop-blur-sm"

function CompareSlider({
  before,
  after,
  beforeAlt = "",
  afterAlt = "",
  value,
  defaultValue = 50,
  onValueChange,
  aspectRatio = "16 / 10",
  hideToggle,
  classNames = {},
  className,
  ...props
}: CompareSliderProps) {
  const l = useLabels()
  const reduced = usePrefersReducedMotion()
  const [pos, setPos] = useControllableState({ value, defaultValue, onChange: onValueChange })
  const [mode, setMode] = React.useState<"slide" | "side">("slide")
  const [dragging, setDragging] = React.useState(false)
  const frame = React.useRef<HTMLDivElement>(null)

  const moveTo = (clientX: number) => {
    const r = frame.current?.getBoundingClientRect()
    if (r && r.width > 0) setPos(clamp(Math.round(((clientX - r.left) / r.width) * 100)))
  }
  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 10 : 1
    const next =
      e.key === "ArrowLeft" || e.key === "ArrowDown"
        ? pos - step
        : e.key === "ArrowRight" || e.key === "ArrowUp"
          ? pos + step
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? 100
              : null
    if (next === null) return
    e.preventDefault()
    setPos(clamp(next))
  }
  // Only while the pointer is free to ease: a drag follows the finger exactly.
  const ease = reduced ? "" : "motion-safe:transition-[left,clip-path] motion-safe:duration-150"

  return (
    <div
      data-slot="compare-slider"
      data-mode={mode}
      className={cn("min-w-0", className)}
      {...props}
    >
      {!hideToggle && (
        // biome-ignore lint/a11y/useSemanticElements: a fieldset brings a border and legend layout this switch does not want
        <div
          role="group"
          aria-label={l.compareView}
          className={cn(
            "mb-3 hidden w-fit gap-0.5 rounded-lg bg-bg-elevated p-0.5 min-[834px]:flex",
            classNames.toggle,
          )}
        >
          {(["slide", "side"] as const).map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={mode === m}
              onClick={() => setMode(m)}
              className={cn(
                "h-11 rounded-md px-3 text-sm font-medium text-text-muted outline-none hover:text-text-primary focus-visible:ring-3 focus-visible:ring-ring aria-pressed:bg-bg-surface aria-pressed:text-text-primary aria-pressed:shadow-xs",
                !reduced && "motion-safe:transition-colors",
              )}
            >
              {m === "slide" ? l.compareSlide : l.compareSideBySide}
            </button>
          ))}
        </div>
      )}

      {mode === "side" ? (
        <div className="grid grid-cols-2 gap-3">
          {[
            [before, beforeAlt, l.compareBefore],
            [after, afterAlt, l.compareAfter],
          ].map(([src, alt, label]) => (
            <div
              key={label}
              data-slot="compare-slider-pane"
              className="relative overflow-hidden rounded-xl border border-border-default bg-bg-elevated"
              style={{ aspectRatio }}
            >
              <img src={src} alt={alt} className="size-full object-cover" draggable={false} />
              <span className={cn(CHIP, "left-3", classNames.chip)}>{label}</span>
            </div>
          ))}
        </div>
      ) : (
        <div
          ref={frame}
          data-slot="compare-slider-frame"
          data-dragging={dragging || undefined}
          className={cn(
            "relative cursor-ew-resize touch-pan-y overflow-hidden rounded-xl border border-border-default bg-bg-elevated select-none",
            classNames.frame,
          )}
          style={{ aspectRatio }}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture?.(e.pointerId)
            setDragging(true)
            moveTo(e.clientX)
          }}
          onPointerMove={(e) => dragging && moveTo(e.clientX)}
          onPointerUp={() => setDragging(false)}
          onPointerCancel={() => setDragging(false)}
        >
          <img
            src={after}
            alt={afterAlt}
            className={cn("absolute inset-0 size-full object-cover", classNames.image)}
            draggable={false}
          />
          <img
            src={before}
            alt={beforeAlt}
            className={cn(
              "absolute inset-0 size-full object-cover",
              !dragging && ease,
              classNames.image,
            )}
            style={{ clipPath: `inset(0 ${100 - pos}% 0 0)` }}
            draggable={false}
          />
          <span className={cn(CHIP, "left-3", classNames.chip)}>{l.compareBefore}</span>
          <span className={cn(CHIP, "right-3", classNames.chip)}>{l.compareAfter}</span>
          <div
            data-slot="compare-slider-line"
            aria-hidden="true"
            className={cn(
              "pointer-events-none absolute inset-y-0 w-px -translate-x-1/2 bg-primary shadow-[0_0_0_1px_var(--color-bg-surface)]",
              !dragging && ease,
              classNames.line,
            )}
            style={{ left: `${pos}%` }}
          />
          <div
            role="slider"
            tabIndex={0}
            aria-label={l.compareHandle}
            aria-orientation="horizontal"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pos}
            aria-valuetext={`${pos}%`}
            data-slot="compare-slider-handle"
            onKeyDown={onKeyDown}
            className={cn(
              "absolute top-1/2 z-20 grid size-11 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-border-default bg-bg-surface text-text-primary shadow-md outline-none focus-visible:ring-3 focus-visible:ring-ring",
              !dragging && ease,
              classNames.handle,
            )}
            style={{ left: `${pos}%` }}
          >
            <ChevronsLeftRight className="size-4" aria-hidden="true" />
          </div>
        </div>
      )}
    </div>
  )
}

export type { CompareSliderProps }
export { CompareSlider }
