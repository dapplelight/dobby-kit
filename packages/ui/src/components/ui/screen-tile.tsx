"use client"

// A screenshot card: the image with a device tag and a theme tag as chips in its
// corner, a caption below. From 834px with a mouse it lifts on hover. Press it and
// the shot opens full screen (Dialog, `presentation="auto"`: a sheet on a phone, the
// centred dialog elsewhere, both stretched to the whole screen) with a floating
// minus / % / plus bar. Zoom is a CSS transform; drag to pan once zoomed, `+`, `-`
// and `0` work from the keyboard.
// Recipe: dialog + CSS transform zoom
import { Minus, Monitor, Moon, Plus, Smartphone, Sun, Tablet, X } from "lucide-react"
import * as React from "react"

import { usePrefersReducedMotion } from "../../behaviors/motion.js"
import { useLabels } from "../../lib/labels.js"
import { cn } from "../../lib/utils.js"
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger } from "./dialog.js"

type ScreenDevice = "phone" | "tablet" | "desktop"
type ScreenTheme = "light" | "dark"
type ScreenTilePart = "card" | "image" | "chips" | "caption" | "viewer" | "bar"

interface ScreenTileProps extends Omit<React.ComponentProps<"div">, "children" | "title"> {
  src: string
  alt?: string
  title: string
  /** Shown dim under the title, like a route or a build. */
  caption?: string
  device: ScreenDevice
  theme: ScreenTheme
  /** CSS aspect-ratio of the card image. Default 4 / 3; phones read better at 9 / 16. */
  aspectRatio?: string
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  classNames?: Partial<Record<ScreenTilePart, string>>
}

const DEVICE_ICON = { phone: Smartphone, tablet: Tablet, desktop: Monitor } as const
const MIN_ZOOM = 0.5
const MAX_ZOOM = 4
const STEP = 0.25

const CHIP =
  "inline-flex h-6 items-center gap-1 rounded-md border border-border-default bg-bg-surface/85 px-1.5 text-xs font-medium text-text-primary backdrop-blur-sm [&_svg]:size-3"

function ScreenTile({
  src,
  alt,
  title,
  caption,
  device,
  theme,
  aspectRatio = "4 / 3",
  open,
  defaultOpen,
  onOpenChange,
  classNames = {},
  className,
  ...props
}: ScreenTileProps) {
  const l = useLabels()
  const reduced = usePrefersReducedMotion()
  const [zoom, setZoom] = React.useState(1)
  const [pan, setPan] = React.useState({ x: 0, y: 0 })
  const drag = React.useRef<{ x: number; y: number; px: number; py: number } | null>(null)
  const Device = DEVICE_ICON[device]
  const Theme = theme === "dark" ? Moon : Sun
  const deviceLabel = { phone: l.screenPhone, tablet: l.screenTablet, desktop: l.screenDesktop }[
    device
  ]
  const themeLabel = theme === "dark" ? l.themeDark : l.themeLight

  const setZ = (z: number) => {
    const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z))
    setZoom(next)
    if (next <= 1) setPan({ x: 0, y: 0 })
  }
  const motion = reduced ? "" : "motion-safe:transition-transform motion-safe:duration-150"
  const percent = Math.round(zoom * 100)
  const barBtn =
    "grid size-11 place-items-center rounded-full text-text-primary outline-none hover:bg-bg-elevated focus-visible:ring-3 focus-visible:ring-ring disabled:text-text-muted disabled:hover:bg-transparent"

  return (
    <div data-slot="screen-tile" className={cn("min-w-0", className)} {...props}>
      <Dialog
        presentation="auto"
        {...(open === undefined ? { defaultOpen } : { open })}
        onOpenChange={(o: boolean) => {
          if (!o) {
            setZoom(1)
            setPan({ x: 0, y: 0 })
          }
          onOpenChange?.(o)
        }}
      >
        <DialogTrigger
          render={
            <button
              type="button"
              aria-label={l.openScreen(title)}
              data-slot="screen-tile-card"
              className={cn(
                "group relative block w-full overflow-hidden rounded-xl border border-border-default bg-bg-elevated text-left outline-none focus-visible:ring-3 focus-visible:ring-ring min-[834px]:hover:shadow-md",
                !reduced &&
                  "motion-safe:transition-[transform,box-shadow] motion-safe:duration-200 min-[834px]:hover:motion-safe:-translate-y-0.5",
                "min-[834px]:hover:border-border-strong",
                classNames.card,
              )}
              style={{ aspectRatio }}
            />
          }
        >
          <img
            src={src}
            alt={alt ?? ""}
            loading="lazy"
            draggable={false}
            className={cn("size-full object-cover object-top", classNames.image)}
          />
          <span className={cn("absolute top-2 left-2 flex gap-1", classNames.chips)}>
            <span className={CHIP}>
              <Device aria-hidden="true" />
              <span className="sr-only min-[834px]:not-sr-only">{deviceLabel}</span>
            </span>
            <span className={CHIP}>
              <Theme aria-hidden="true" />
              <span className="sr-only min-[834px]:not-sr-only">{themeLabel}</span>
            </span>
          </span>
        </DialogTrigger>
        <div
          className={cn("mt-2 min-w-0 px-0.5", classNames.caption)}
          data-slot="screen-tile-caption"
        >
          <p className="truncate text-sm font-medium text-text-primary">{title}</p>
          {caption && <p className="truncate text-xs text-text-muted">{caption}</p>}
        </div>

        <DialogContent
          showCloseButton={false}
          onKeyDown={(e: React.KeyboardEvent) => {
            if (e.key === "+" || e.key === "=") setZ(zoom + STEP)
            else if (e.key === "-") setZ(zoom - STEP)
            else if (e.key === "0") setZ(1)
          }}
          className={cn(
            "top-0 left-0 block h-dvh max-h-none w-screen max-w-none translate-x-0 translate-y-0 gap-0 overflow-hidden rounded-none bg-bg-base p-0 ring-0 data-[presentation=sheet]:h-dvh data-[presentation=sheet]:max-h-none data-[presentation=sheet]:rounded-none data-[presentation=sheet]:p-0 sm:max-w-none data-[presentation=sheet]:before:hidden",
            reduced && "data-open:animate-none data-ending-style:animate-none",
            classNames.viewer,
          )}
        >
          <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-center justify-between gap-3 p-3">
            <DialogTitle className="pointer-events-auto min-w-0 truncate rounded-lg border border-border-default bg-bg-surface/85 px-3 py-2 text-sm font-medium backdrop-blur-sm">
              {title}
            </DialogTitle>
            <DialogClose
              aria-label={l.close}
              className="pointer-events-auto grid size-11 shrink-0 place-items-center rounded-full border border-border-default bg-bg-surface/85 text-text-primary backdrop-blur-sm outline-none hover:bg-bg-elevated focus-visible:ring-3 focus-visible:ring-ring"
            >
              <X className="size-4" aria-hidden="true" />
            </DialogClose>
          </div>
          <div
            data-slot="screen-tile-viewport"
            className={cn(
              "flex size-full touch-none items-center justify-center overflow-hidden p-4 pt-16 pb-24",
              zoom > 1 && "cursor-grab active:cursor-grabbing",
            )}
            onPointerDown={(e) => {
              if (zoom <= 1) return
              e.currentTarget.setPointerCapture?.(e.pointerId)
              drag.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y }
            }}
            onPointerMove={(e) => {
              const d = drag.current
              if (d) setPan({ x: d.px + e.clientX - d.x, y: d.py + e.clientY - d.y })
            }}
            onPointerUp={() => {
              drag.current = null
            }}
            onPointerCancel={() => {
              drag.current = null
            }}
          >
            <img
              src={src}
              alt={alt ?? title}
              draggable={false}
              data-slot="screen-tile-zoomed"
              className={cn(
                "max-h-full max-w-full rounded-lg border border-border-default object-contain shadow-md select-none",
                motion,
              )}
              style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
            />
          </div>
          <div
            data-slot="screen-tile-bar"
            className={cn(
              "absolute bottom-4 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1 rounded-full border border-border-default bg-bg-surface/90 p-1 shadow-md backdrop-blur-sm",
              classNames.bar,
            )}
          >
            <button
              type="button"
              aria-label={l.zoomOut}
              disabled={zoom <= MIN_ZOOM}
              onClick={() => setZ(zoom - STEP)}
              className={barBtn}
            >
              <Minus className="size-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label={l.zoomReset(percent)}
              onClick={() => setZ(1)}
              className={cn(barBtn, "w-16 font-mono text-sm tabular-nums rounded-full")}
            >
              {percent}%
            </button>
            <button
              type="button"
              aria-label={l.zoomIn}
              disabled={zoom >= MAX_ZOOM}
              onClick={() => setZ(zoom + STEP)}
              className={barBtn}
            >
              <Plus className="size-4" aria-hidden="true" />
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}

export type { ScreenDevice, ScreenTheme, ScreenTileProps }
export { ScreenTile }
