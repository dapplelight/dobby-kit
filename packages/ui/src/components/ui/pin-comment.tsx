"use client"

// Click or tap an image to drop a numbered pin; a pin opens a note bubble (Popover).
// Position is stored as x and y fractions (0 to 1) of the image box, drawn with
// percentages, so a pin stays on the same spot of the picture when the box resizes.
// Controlled: the app owns `pins`, hears `onAddPin` with the new spot and
// `onSelectPin` with the pin opened (or null once closed). Numbers follow pin order.
// Recipe: popover + fraction-positioned overlay
import * as React from "react"

import { useControllableState } from "../../behaviors/index.js"
import { usePrefersReducedMotion } from "../../behaviors/motion.js"
import { useLabels } from "../../lib/labels.js"
import { cn } from "../../lib/utils.js"
import { Popover, PopoverContent, PopoverTrigger } from "./popover.js"

interface Pin {
  id: string
  /** 0 to 1, from the left edge of the image. */
  x: number
  /** 0 to 1, from the top edge of the image. */
  y: number
  /** Shown in the bubble. */
  note?: string
}

type PinPoint = { x: number; y: number }
type PinCommentPart = "frame" | "image" | "pin" | "bubble" | "hint"

interface PinCommentProps
  extends Omit<React.ComponentProps<"div">, "children" | "onChange" | "onSelect"> {
  src: string
  alt?: string
  pins: readonly Pin[]
  onAddPin: (point: PinPoint) => void
  onSelectPin?: (id: string | null) => void
  /** Controlled open pin. Leave undefined and the component keeps it. */
  selectedId?: string | null
  aspectRatio?: string
  /** Hide the "Click the image to add a pin" line. */
  hideHint?: boolean
  classNames?: Partial<Record<PinCommentPart, string>>
}

/** A click's spot as 0 to 1 fractions of `rect`, clamped to the box. */
function pointToFraction(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number; width: number; height: number },
): PinPoint {
  const f = (v: number, size: number) => (size > 0 ? Math.min(1, Math.max(0, v / size)) : 0)
  return { x: f(clientX - rect.left, rect.width), y: f(clientY - rect.top, rect.height) }
}

function PinComment({
  src,
  alt = "",
  pins,
  onAddPin,
  onSelectPin,
  selectedId,
  aspectRatio = "16 / 10",
  hideHint,
  classNames = {},
  className,
  ...props
}: PinCommentProps) {
  const l = useLabels()
  const reduced = usePrefersReducedMotion()
  const frame = React.useRef<HTMLDivElement>(null)
  const [open, setOpen] = useControllableState<string | null>({
    value: selectedId,
    defaultValue: null,
    onChange: onSelectPin,
  })

  return (
    <div data-slot="pin-comment" className={cn("min-w-0", className)} {...props}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: placing a pin is a pointer gesture; every pin is a real button, and the app can offer its own keyboard route through onAddPin */}
      <div
        ref={frame}
        data-slot="pin-comment-frame"
        className={cn(
          "relative cursor-crosshair overflow-hidden rounded-xl border border-border-default bg-bg-elevated select-none hover:border-border-strong",
          classNames.frame,
        )}
        style={{ aspectRatio }}
        onClick={(e) => {
          const r = frame.current?.getBoundingClientRect()
          if (!r) return
          onAddPin(pointToFraction(e.clientX, e.clientY, r))
        }}
      >
        <img
          src={src}
          alt={alt}
          draggable={false}
          className={cn("size-full object-cover", classNames.image)}
        />
        {pins.map((pin, i) => (
          <Popover
            key={pin.id}
            open={open === pin.id}
            onOpenChange={(o) => setOpen(o ? pin.id : null)}
          >
            <PopoverTrigger asChild>
              <button
                type="button"
                data-pin={pin.id}
                data-selected={open === pin.id || undefined}
                aria-label={l.pinLabel(i + 1)}
                onClick={(e) => e.stopPropagation()}
                className={cn(
                  "absolute z-10 grid size-6 -translate-x-1/2 -translate-y-1/2 cursor-pointer place-items-center rounded-full bg-primary font-mono text-xs font-semibold text-primary-foreground tabular-nums shadow-md ring-2 ring-bg-surface outline-none after:absolute after:-inset-2.5 after:content-[''] focus-visible:ring-3 focus-visible:ring-ring data-[selected]:ring-ring",
                  !reduced &&
                    "motion-safe:animate-in motion-safe:zoom-in-50 motion-safe:duration-150",
                  classNames.pin,
                )}
                style={{ left: `${pin.x * 100}%`, top: `${pin.y * 100}%` }}
              >
                {i + 1}
              </button>
            </PopoverTrigger>
            <PopoverContent
              side="bottom"
              align="center"
              sideOffset={10}
              className={cn("w-64 p-3", classNames.bubble)}
            >
              <p className="mb-1 font-mono text-xs text-text-muted tabular-nums">
                {l.pinLabel(i + 1)}
              </p>
              <p className={cn("text-sm", pin.note ? "text-text-primary" : "text-text-muted")}>
                {pin.note || l.pinNoNote}
              </p>
            </PopoverContent>
          </Popover>
        ))}
      </div>
      {!hideHint && (
        <p className={cn("mt-2 text-xs text-text-muted", classNames.hint)}>{l.pinHint}</p>
      )}
    </div>
  )
}

export type { Pin, PinCommentProps, PinPoint }
export { PinComment, pointToFraction }
