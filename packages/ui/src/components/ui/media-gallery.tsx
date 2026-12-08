"use client"

// A responsive photo gallery with a full-screen lightbox and optional multi-selection.
// Composes Dobby Kit's UI SDK-backed Dialog and Checkbox wrappers, reuses ScreenTile's
// zoom and pan behavior, and keeps selection and navigation state in the media-gallery
// behavior module.
// Recipe: dialog + focus-trap + selection + CSS transform zoom
import { ChevronLeft, ChevronRight, Image, ImageOff, Minus, Plus, X } from "lucide-react"
import * as React from "react"

import {
  activeItemIndex,
  mediaGallery,
  normalizeSelectedIds,
  resolveFocusFallbackId,
} from "../../behaviors/media-gallery.js"
import { usePrefersReducedMotion } from "../../behaviors/motion.js"
import { MAX_ZOOM, MIN_ZOOM, screenTile, zoomPercent } from "../../behaviors/screen-tile.js"
import { useMediaQuery } from "../../hooks/use-media-query.js"
import { useLabels } from "../../lib/labels.js"
import { cn } from "../../lib/utils.js"
import { Button } from "./button.js"
import { Checkbox } from "./checkbox.js"
import { Dialog, DialogClose, DialogContent, DialogTitle } from "./dialog.js"
import { EmptyState } from "./empty-state.js"
import { ErrorState } from "./error-state.js"
import { Skeleton } from "./skeleton.js"

const DESKTOP_VIEWER_QUERY = "(min-width: 1280px)"

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  const tag = target.tagName
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true
  return target.closest("[contenteditable='true'], [contenteditable=''], [role='textbox']") !== null
}

type MediaGalleryPart =
  | "root"
  | "grid"
  | "tile"
  | "card"
  | "image"
  | "caption"
  | "selectionBar"
  | "viewer"
  | "viewerBar"

interface MediaGalleryItem {
  /** Stable unique identifier used for lightbox focus restoration and selection. */
  id: string
  /** Full-resolution image URL shown in the lightbox (and grid if `thumbnailSrc` is omitted). */
  src: string
  /** Optional lower-resolution thumbnail URL for grid tiles. */
  thumbnailSrc?: string
  /** Accessible alternative text for the image. */
  alt?: string
  /** Visible title shown under the tile and in the lightbox header. */
  title: string
  /** Optional secondary line shown under the title. */
  caption?: string
  /** Per-item CSS aspect-ratio override. */
  aspectRatio?: string
  /** Caller-supplied badges rendered in the top-left overlay. */
  badges?: React.ReactNode
  /** Caller-supplied actions rendered in the top-right overlay, separate from the photo trigger. */
  actions?: React.ReactNode
}

interface MediaGalleryProps<T extends MediaGalleryItem = MediaGalleryItem>
  extends Omit<React.ComponentProps<"div">, "children"> {
  items: readonly T[]
  /** CSS aspect-ratio of each tile image. Default `"4 / 3"`. */
  aspectRatio?: string
  /** Renders a matching skeleton grid with `aria-busy="true"`. */
  loading?: boolean
  /** Number of skeleton tiles shown while loading. Default `8`. */
  skeletonCount?: number
  /** Renders `ErrorState` when truthy; string values appear as the error detail. */
  error?: boolean | string
  /** Retry callback passed to `ErrorState`. */
  onRetry?: () => void
  /** Empty-state heading override. Defaults to `LabelsProvider.mediaEmptyTitle`. */
  emptyTitle?: React.ReactNode
  /** Empty-state description override. Defaults to `LabelsProvider.mediaEmptyDescription`. */
  emptyDescription?: React.ReactNode
  /** Optional action rendered inside the empty state. */
  emptyAction?: React.ReactNode
  /** Enables multi-selection checkboxes and the floating selection bar. Default `false`. */
  selectable?: boolean
  /** Controlled selected item IDs. */
  selectedIds?: readonly string[]
  /** Initial selected item IDs for uncontrolled selection. */
  defaultSelectedIds?: readonly string[]
  /** Called with the updated list of selected item IDs. */
  onSelectedIdsChange?: (ids: string[]) => void
  /** Controlled open lightbox item ID (`null` when closed). */
  activeId?: string | null
  /** Initial open lightbox item ID for uncontrolled usage. */
  defaultActiveId?: string | null
  /** Called when the lightbox opens, navigates, or closes. */
  onActiveIdChange?: (id: string | null) => void
  /** Renders caller badges for each tile (combined with `item.badges`). */
  renderBadges?: (item: T) => React.ReactNode
  /** Renders caller actions for each tile (combined with `item.actions`), separate from the photo trigger. */
  renderItemActions?: (item: T) => React.ReactNode
  /** Renders caller actions inside the floating selection bar. */
  renderSelectionActions?: (selectedIds: string[], selectedItems: T[]) => React.ReactNode
  /** Renders caller actions inside the lightbox floating bottom bar. */
  renderLightboxActions?: (item: T) => React.ReactNode
  /** Per-part class overrides. */
  classNames?: Partial<Record<MediaGalleryPart, string>>
}

function MediaGallery<T extends MediaGalleryItem = MediaGalleryItem>({
  items,
  aspectRatio = "4 / 3",
  loading = false,
  skeletonCount = 8,
  error = false,
  onRetry,
  emptyTitle,
  emptyDescription,
  emptyAction,
  selectable = false,
  selectedIds: controlledSelectedIds,
  defaultSelectedIds,
  onSelectedIdsChange,
  activeId: controlledActiveId,
  defaultActiveId,
  onActiveIdChange,
  renderBadges,
  renderItemActions,
  renderSelectionActions,
  renderLightboxActions,
  classNames = {},
  className,
  ...props
}: MediaGalleryProps<T>) {
  const l = useLabels()
  const reduced = usePrefersReducedMotion()
  const isDesktopViewer = useMediaQuery(DESKTOP_VIEWER_QUERY)
  const id = React.useId()

  const itemIds = React.useMemo(() => items.map((item) => item.id), [items])
  const itemIdsRef = React.useRef<readonly string[]>(itemIds)
  itemIdsRef.current = itemIds

  const [gallery] = React.useState(() =>
    mediaGallery({
      id: `${id}-gallery`,
      itemIds,
      selectable,
      activeId: controlledActiveId,
      defaultActiveId,
      selectedIds: controlledSelectedIds,
      defaultSelectedIds,
      onActiveIdChange,
      onSelectedIdsChange,
    }),
  )
  const galleryState = React.useSyncExternalStore(gallery.subscribe, gallery.get, gallery.get)

  React.useEffect(() => {
    gallery.setOptions({
      itemIds,
      selectable,
      activeId: controlledActiveId,
      defaultActiveId,
      selectedIds: controlledSelectedIds,
      defaultSelectedIds,
      onActiveIdChange,
      onSelectedIdsChange,
    })
  }, [
    gallery,
    itemIds,
    selectable,
    controlledActiveId,
    defaultActiveId,
    controlledSelectedIds,
    defaultSelectedIds,
    onActiveIdChange,
    onSelectedIdsChange,
  ])
  React.useEffect(() => () => gallery.destroy(), [gallery])

  const [view] = React.useState(() => screenTile({ id: `${id}-viewer` }))
  const { zoom, pan } = React.useSyncExternalStore(view.subscribe, view.get, view.get)
  React.useEffect(() => () => view.destroy(), [view])

  const drag = React.useRef<{ x: number; y: number; px: number; py: number } | null>(null)
  const galleryRef = React.useRef<HTMLDivElement | null>(null)
  const triggerRefs = React.useRef<Map<string, HTMLButtonElement>>(new Map())
  const openingIdRef = React.useRef<string | null>(null)
  const openingIndexRef = React.useRef<number>(0)

  const [brokenSrcs, setBrokenSrcs] = React.useState<ReadonlySet<string>>(() => new Set())
  const [retryCount, setRetryCount] = React.useState(0)
  const markBroken = React.useCallback((src: string) => {
    setBrokenSrcs((prev) => {
      if (prev.has(src)) return prev
      const next = new Set(prev)
      next.add(src)
      return next
    })
  }, [])
  const clearBroken = React.useCallback((...srcs: Array<string | undefined>) => {
    setBrokenSrcs((prev) => {
      let next: Set<string> | null = null
      for (const src of srcs) {
        if (src && prev.has(src)) {
          next ??= new Set(prev)
          next.delete(src)
        }
      }
      return next ?? prev
    })
  }, [])
  const retrySrcs = React.useCallback(
    (...srcs: Array<string | undefined>) => {
      clearBroken(...srcs)
      setRetryCount((n) => n + 1)
    },
    [clearBroken],
  )

  const activeId = galleryState.activeId
  const activeIndex = activeItemIndex(itemIds, activeId)
  const activeItem = activeIndex >= 0 ? items[activeIndex] : undefined
  const isOpen = !error && activeItem !== undefined
  const hasPrev = activeIndex > 0
  const hasNext = activeIndex >= 0 && activeIndex < items.length - 1

  const visibleSelectedIds = React.useMemo(
    () => (selectable ? normalizeSelectedIds(galleryState.selectedIds, itemIds) : []),
    [selectable, galleryState.selectedIds, itemIds],
  )
  const selectedSet = React.useMemo(() => new Set(visibleSelectedIds), [visibleSelectedIds])
  const selectedItems = React.useMemo(
    () => items.filter((item) => selectedSet.has(item.id)),
    [items, selectedSet],
  )

  // Reset zoom and pan whenever the active photo changes or the lightbox closes,
  // and allow previously failed URLs to retry on a new viewer opening.
  const prevActiveIdRef = React.useRef<string | null>(activeId)
  React.useEffect(() => {
    if (prevActiveIdRef.current !== activeId) {
      prevActiveIdRef.current = activeId
      drag.current = null
      view.api.reset()
      if (activeItem) {
        clearBroken(activeItem.src, activeItem.thumbnailSrc)
      }
    }
  }, [activeId, activeItem, clearBroken, view])

  // If the currently open item is removed from `items` or the gallery enters an error
  // state, close the lightbox cleanly and restore focus.
  React.useEffect(() => {
    if (activeId !== null && (activeIndex === -1 || Boolean(error))) {
      gallery.api.close()
      view.api.reset()
      const fallbackId = resolveFocusFallbackId(
        itemIdsRef.current,
        openingIdRef.current,
        openingIndexRef.current,
      )
      const target =
        (fallbackId != null ? triggerRefs.current.get(fallbackId) : null) ?? galleryRef.current
      target?.focus()
    }
  }, [activeId, activeIndex, error, gallery, view])

  const getFinalFocusElement = React.useCallback((): HTMLElement | null => {
    const fallbackId = resolveFocusFallbackId(
      itemIdsRef.current,
      openingIdRef.current,
      openingIndexRef.current,
    )
    if (fallbackId != null) {
      const trigger = triggerRefs.current.get(fallbackId)
      if (trigger?.isConnected) return trigger
    }
    return galleryRef.current
  }, [])

  const openPhoto = React.useCallback(
    (item: T, index: number) => {
      openingIdRef.current = item.id
      openingIndexRef.current = index
      clearBroken(item.src, item.thumbnailSrc)
      view.api.reset()
      gallery.api.open(item.id)
    },
    [clearBroken, gallery, view],
  )

  const stepPrev = React.useCallback(() => {
    if (!hasPrev) return
    drag.current = null
    view.api.reset()
    gallery.api.prev()
  }, [hasPrev, gallery, view])

  const stepNext = React.useCallback(() => {
    if (!hasNext) return
    drag.current = null
    view.api.reset()
    gallery.api.next()
  }, [hasNext, gallery, view])

  const percent = zoomPercent(zoom)
  const zoomMotion = reduced ? "" : "motion-safe:transition-transform motion-safe:duration-150"
  const barBtn =
    "grid size-11 shrink-0 place-items-center rounded-full text-text-primary outline-none hover:bg-bg-elevated focus-visible:ring-3 focus-visible:ring-ring disabled:text-text-muted disabled:opacity-50 disabled:hover:bg-transparent"
  const sideArrowBtn =
    "absolute top-1/2 z-10 grid size-11 -translate-y-1/2 place-items-center rounded-full border border-border-default bg-bg-surface/90 text-text-primary shadow-md backdrop-blur-sm outline-none hover:bg-bg-elevated focus-visible:ring-3 focus-visible:ring-ring disabled:text-text-muted disabled:opacity-50 disabled:hover:bg-bg-surface/90"

  const gridClass = cn(
    "grid min-w-0 max-w-full grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5",
    classNames.grid,
  )

  const activeBroken = activeItem ? brokenSrcs.has(activeItem.src) : false
  const allSelected = selectable && visibleSelectedIds.length === items.length && items.length > 0

  let content: React.ReactNode
  if (loading) {
    const placeholders = Array.from({ length: Math.max(1, skeletonCount) }, (_, i) => i)
    content = (
      <div data-slot="media-gallery-grid" className={gridClass}>
        {placeholders.map((i) => (
          <div key={i} data-slot="media-gallery-skeleton" className="min-w-0">
            <Skeleton className="w-full rounded-xl" style={{ aspectRatio }} />
            <Skeleton className="mt-2 h-4 w-3/4 rounded-md" />
          </div>
        ))}
      </div>
    )
  } else if (error) {
    content = (
      <ErrorState message={typeof error === "string" ? error : undefined} onRetry={onRetry} />
    )
  } else if (items.length === 0) {
    content = (
      <EmptyState
        size="section"
        icon={<Image aria-hidden="true" />}
        title={emptyTitle ?? l.mediaEmptyTitle}
        description={emptyDescription ?? l.mediaEmptyDescription}
        action={emptyAction}
      />
    )
  } else {
    content = (
      <>
        <div data-slot="media-gallery-grid" className={gridClass}>
          {items.map((item, index) => {
            const isSelected = selectedSet.has(item.id)
            const thumbSrc = item.thumbnailSrc ?? item.src
            const isBroken = brokenSrcs.has(thumbSrc)
            const itemBadges = (
              <>
                {item.badges}
                {renderBadges?.(item)}
              </>
            )
            const hasBadges = Boolean(item.badges) || Boolean(renderBadges)
            const hasActions = Boolean(item.actions) || Boolean(renderItemActions)

            return (
              <div
                key={item.id}
                data-slot="media-gallery-tile"
                data-item-id={item.id}
                data-selected={isSelected ? "true" : undefined}
                className={cn("min-w-0", classNames.tile)}
              >
                <div
                  data-slot="media-gallery-card"
                  className={cn(
                    "group relative overflow-hidden rounded-xl border border-border-default bg-bg-elevated",
                    isSelected && "ring-2 ring-ring",
                    !reduced &&
                      "motion-safe:transition-[transform,box-shadow] motion-safe:duration-200 min-[834px]:hover:motion-safe:-translate-y-0.5",
                    "min-[834px]:hover:border-border-strong min-[834px]:hover:shadow-md",
                    classNames.card,
                  )}
                  style={{ aspectRatio: item.aspectRatio ?? aspectRatio }}
                >
                  <button
                    ref={(node) => {
                      if (node) triggerRefs.current.set(item.id, node)
                      else triggerRefs.current.delete(item.id)
                    }}
                    type="button"
                    data-slot="media-gallery-trigger"
                    aria-label={l.mediaOpenItem(item.title)}
                    onClick={() => openPhoto(item, index)}
                    className="block size-full min-h-11 min-w-11 cursor-pointer text-left outline-none focus-visible:ring-3 focus-visible:ring-ring focus-visible:ring-inset"
                  >
                    {isBroken ? (
                      <span
                        data-slot="media-gallery-fallback"
                        className="flex size-full flex-col items-center justify-center gap-1.5 bg-bg-elevated p-3 text-center text-xs text-text-muted"
                      >
                        <ImageOff className="size-5 shrink-0" aria-hidden="true" />
                        <span className="max-w-full truncate">{l.mediaImageUnavailable}</span>
                      </span>
                    ) : (
                      <img
                        src={thumbSrc}
                        alt={item.alt ?? ""}
                        loading="lazy"
                        draggable={false}
                        onLoad={() => clearBroken(thumbSrc)}
                        onError={() => markBroken(thumbSrc)}
                        className={cn("size-full object-cover", classNames.image)}
                      />
                    )}
                  </button>

                  {(selectable || hasBadges || hasActions) && (
                    <div
                      data-slot="media-gallery-overlay-top"
                      className="pointer-events-none absolute inset-x-2 top-2 z-10 flex flex-wrap items-start justify-between gap-1.5"
                    >
                      {(selectable || hasBadges) && (
                        <div
                          data-slot="media-gallery-leading"
                          className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5"
                        >
                          {selectable && (
                            <div className="pointer-events-auto flex shrink-0 items-center justify-center">
                              <Checkbox
                                aria-label={l.mediaSelectItem(item.title)}
                                checked={isSelected}
                                onCheckedChange={(checked) =>
                                  gallery.api.setSelected(item.id, checked === true)
                                }
                                className="relative size-5 rounded-md border-border-default bg-bg-surface/90 shadow-xs backdrop-blur-sm after:absolute after:-inset-3 focus-visible:ring-3 focus-visible:ring-ring"
                              />
                            </div>
                          )}
                          {hasBadges && (
                            <div className="pointer-events-auto flex min-w-0 flex-wrap items-center gap-1">
                              {itemBadges}
                            </div>
                          )}
                        </div>
                      )}

                      {hasActions && (
                        <div
                          data-slot="media-gallery-actions"
                          className="pointer-events-auto ml-auto flex max-w-full min-w-0 flex-wrap items-center justify-end gap-1"
                        >
                          {item.actions}
                          {renderItemActions?.(item)}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div
                  data-slot="media-gallery-caption"
                  className={cn("mt-2 min-w-0 px-0.5", classNames.caption)}
                >
                  <p className="truncate text-sm font-medium text-text-primary">{item.title}</p>
                  {item.caption && (
                    <p className="truncate text-xs text-text-muted">{item.caption}</p>
                  )}
                </div>
              </div>
            )
          })}
        </div>

        {selectable && (
          <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
            {visibleSelectedIds.length > 0 ? l.mediaSelectedCount(visibleSelectedIds.length) : ""}
          </div>
        )}

        {selectable && visibleSelectedIds.length > 0 && (
          <div
            data-slot="media-gallery-selection-bar"
            role="toolbar"
            aria-label={l.mediaSelectedCount(visibleSelectedIds.length)}
            className={cn(
              "fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-1/2 z-40 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-1.5 rounded-3xl border border-border-default bg-bg-surface/90 px-3 py-1 text-text-primary shadow-md backdrop-blur-sm sm:rounded-full",
              classNames.selectionBar,
            )}
          >
            <span
              data-slot="media-gallery-selection-count"
              className="px-1.5 text-sm font-medium whitespace-nowrap tabular-nums"
            >
              {l.mediaSelectedCount(visibleSelectedIds.length)}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={allSelected}
              onClick={() => gallery.api.selectAll()}
              className="min-h-11 rounded-full px-3 text-xs whitespace-nowrap"
            >
              {l.mediaSelectAll}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => gallery.api.clearSelection()}
              className="min-h-11 rounded-full px-3 text-xs whitespace-nowrap"
            >
              {l.clear}
            </Button>
            {renderSelectionActions && (
              <div
                data-slot="media-gallery-selection-actions"
                className="flex max-w-full min-w-0 flex-wrap items-center justify-center gap-1"
              >
                {renderSelectionActions(visibleSelectedIds, selectedItems)}
              </div>
            )}
          </div>
        )}
      </>
    )
  }

  return (
    <div
      ref={galleryRef}
      tabIndex={-1}
      data-slot="media-gallery"
      aria-busy={loading ? "true" : undefined}
      className={cn("relative min-w-0 max-w-full outline-none", classNames.root, className)}
      {...props}
    >
      {content}

      <Dialog
        presentation="auto"
        open={isOpen}
        onOpenChange={(nextOpen: boolean) => {
          if (!nextOpen) {
            drag.current = null
            view.api.reset()
            gallery.api.close()
          }
        }}
      >
        <DialogContent
          showCloseButton={false}
          finalFocus={getFinalFocusElement}
          onKeyDown={(e: React.KeyboardEvent) => {
            if (
              e.defaultPrevented ||
              e.metaKey ||
              e.ctrlKey ||
              e.altKey ||
              isEditableTarget(e.target)
            ) {
              return
            }
            if (e.key === "ArrowLeft") {
              e.preventDefault()
              stepPrev()
            } else if (e.key === "ArrowRight") {
              e.preventDefault()
              stepNext()
            } else if (e.key === "+" || e.key === "=") {
              e.preventDefault()
              view.api.zoomIn()
            } else if (e.key === "-") {
              e.preventDefault()
              view.api.zoomOut()
            } else if (e.key === "0") {
              e.preventDefault()
              view.api.reset()
            }
          }}
          className={cn(
            "top-0 left-0 block h-dvh max-h-none w-screen max-w-none translate-x-0 translate-y-0 gap-0 overflow-hidden rounded-none bg-bg-base p-0 ring-0 data-[presentation=sheet]:h-dvh data-[presentation=sheet]:max-h-none data-[presentation=sheet]:rounded-none data-[presentation=sheet]:p-0 sm:max-w-none data-[presentation=sheet]:before:hidden",
            reduced && "data-open:animate-none data-ending-style:animate-none",
            classNames.viewer,
          )}
        >
          {activeItem && (
            <>
              <div
                data-slot="media-gallery-lightbox-header"
                className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-center justify-between gap-2 p-3 pt-[max(0.75rem,env(safe-area-inset-top))]"
              >
                <DialogTitle className="pointer-events-auto min-w-0 truncate rounded-lg border border-border-default bg-bg-surface/90 px-3 py-2 text-sm font-medium text-text-primary backdrop-blur-sm">
                  {activeItem.title}
                </DialogTitle>
                <div className="pointer-events-auto flex shrink-0 items-center gap-2">
                  <span
                    data-slot="media-gallery-counter"
                    className="rounded-full border border-border-default bg-bg-surface/90 px-3 py-1.5 font-mono text-xs tabular-nums text-text-primary backdrop-blur-sm"
                  >
                    {l.mediaPosition(activeIndex + 1, items.length)}
                  </span>
                  <DialogClose
                    aria-label={l.close}
                    className="grid size-11 shrink-0 place-items-center rounded-full border border-border-default bg-bg-surface/90 text-text-primary backdrop-blur-sm outline-none hover:bg-bg-elevated focus-visible:ring-3 focus-visible:ring-ring"
                  >
                    <X className="size-4" aria-hidden="true" />
                  </DialogClose>
                </div>
              </div>

              <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
                {`${activeItem.title}, ${l.mediaPosition(activeIndex + 1, items.length)}`}
              </div>

              {isDesktopViewer && (
                <>
                  <button
                    type="button"
                    data-slot="media-gallery-prev"
                    aria-label={l.mediaPrevious}
                    disabled={!hasPrev}
                    onClick={stepPrev}
                    className={cn(sideArrowBtn, "left-4")}
                  >
                    <ChevronLeft className="size-5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    data-slot="media-gallery-next"
                    aria-label={l.mediaNext}
                    disabled={!hasNext}
                    onClick={stepNext}
                    className={cn(sideArrowBtn, "right-4")}
                  >
                    <ChevronRight className="size-5" aria-hidden="true" />
                  </button>
                </>
              )}

              <div
                data-slot="media-gallery-viewport"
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
                  if (d) view.api.panTo(d.px + e.clientX - d.x, d.py + e.clientY - d.y)
                }}
                onPointerUp={() => {
                  drag.current = null
                }}
                onPointerCancel={() => {
                  drag.current = null
                }}
              >
                {activeBroken ? (
                  <div
                    data-slot="media-gallery-lightbox-fallback"
                    className="flex flex-col items-center justify-center gap-2 rounded-xl border border-border-default bg-bg-elevated px-8 py-10 text-center text-sm text-text-muted"
                  >
                    <ImageOff className="size-6" aria-hidden="true" />
                    <span>{l.mediaImageUnavailable}</span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => retrySrcs(activeItem.src)}
                      className="mt-1 min-h-11"
                    >
                      {l.tryAgain}
                    </Button>
                  </div>
                ) : (
                  <img
                    key={`${activeItem.src}:${retryCount}`}
                    src={activeItem.src}
                    alt={activeItem.alt ?? activeItem.title}
                    draggable={false}
                    data-slot="media-gallery-zoomed"
                    onLoad={() => clearBroken(activeItem.src)}
                    onError={() => markBroken(activeItem.src)}
                    className={cn(
                      "max-h-full max-w-full rounded-lg border border-border-default object-contain shadow-md select-none",
                      zoomMotion,
                    )}
                    style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
                  />
                )}
              </div>

              <div
                data-slot="media-gallery-lightbox-bar"
                className={cn(
                  "absolute bottom-[max(1rem,env(safe-area-inset-bottom))] left-1/2 z-10 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-1 rounded-3xl border border-border-default bg-bg-surface/90 p-1 shadow-md backdrop-blur-sm sm:rounded-full",
                  classNames.viewerBar,
                )}
              >
                <div
                  data-slot="media-gallery-lightbox-controls"
                  className="flex shrink-0 items-center gap-1"
                >
                  {!isDesktopViewer && (
                    <button
                      type="button"
                      data-slot="media-gallery-prev"
                      aria-label={l.mediaPrevious}
                      disabled={!hasPrev}
                      onClick={stepPrev}
                      className={barBtn}
                    >
                      <ChevronLeft className="size-4" aria-hidden="true" />
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label={l.zoomOut}
                    disabled={zoom <= MIN_ZOOM}
                    onClick={() => view.api.zoomOut()}
                    className={barBtn}
                  >
                    <Minus className="size-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label={l.zoomReset(percent)}
                    onClick={() => view.api.reset()}
                    className={cn(barBtn, "w-16 rounded-full font-mono text-sm tabular-nums")}
                  >
                    {percent}%
                  </button>
                  <button
                    type="button"
                    aria-label={l.zoomIn}
                    disabled={zoom >= MAX_ZOOM}
                    onClick={() => view.api.zoomIn()}
                    className={barBtn}
                  >
                    <Plus className="size-4" aria-hidden="true" />
                  </button>
                  {!isDesktopViewer && (
                    <button
                      type="button"
                      data-slot="media-gallery-next"
                      aria-label={l.mediaNext}
                      disabled={!hasNext}
                      onClick={stepNext}
                      className={barBtn}
                    >
                      <ChevronRight className="size-4" aria-hidden="true" />
                    </button>
                  )}
                </div>
                {renderLightboxActions && (
                  <div
                    data-slot="media-gallery-lightbox-actions"
                    className="flex max-w-full min-w-0 flex-wrap items-center justify-center gap-1 px-1"
                  >
                    {renderLightboxActions(activeItem)}
                  </div>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}

export type { MediaGalleryItem, MediaGalleryPart, MediaGalleryProps }
export { MediaGallery }
