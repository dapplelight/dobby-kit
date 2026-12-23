"use client"

// Docked non-modal inspector column on desktop (`--inspector-width`, 380px)
// that shifts to a right-edge overlay sheet below `overlayBelow` (default 1200px).
// Supports ↑/↓ item stepping, Esc dismissal with keyboard hints, and clean focus
// restoration to the invoking row or trigger on close.
import { ChevronDown, ChevronUp, X } from "lucide-react"
import type * as React from "react"
import { useEffect, useId, useRef } from "react"
import { useMediaQuery } from "../../hooks/use-media-query.js"
import { useLabels } from "../../lib/labels.js"
import { cn } from "../../lib/utils.js"
import { Button } from "./button.js"
import { Kbd } from "./kbd.js"

interface InspectorPanelProps extends Omit<React.ComponentProps<"aside">, "title"> {
  open: boolean
  onClose: () => void
  /** Navigate to the previous inspected item (`↑` shortcut). */
  onPrev?: () => void
  /** Navigate to the next inspected item (`↓` shortcut). */
  onNext?: () => void
  title: React.ReactNode
  subtitle?: React.ReactNode
  footer?: React.ReactNode
  /** Viewport width (px) below which the panel switches from docked column to overlay. Default 1200. */
  overlayBelow?: number
  /** Show keyboard shortcut hints (`↑`, `↓`, `Esc`) in the header. Default true. */
  showKeyboardHints?: boolean
  /** Explicit focus restoration target on close; defaults to the element focused before opening. */
  returnFocusTo?: React.RefObject<HTMLElement | null>
  children?: React.ReactNode
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true
  if (target.isContentEditable) return true
  return false
}

function InspectorPanel({
  open,
  onClose,
  onPrev,
  onNext,
  title,
  subtitle,
  footer,
  overlayBelow = 1200,
  showKeyboardHints = true,
  returnFocusTo,
  className,
  children,
  ...props
}: InspectorPanelProps) {
  const labels = useLabels()
  const titleId = useId()
  const isOverlay = useMediaQuery(`(max-width: ${overlayBelow - 1}px)`)
  const panelRef = useRef<HTMLElement | null>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const wasOpenRef = useRef(false)

  // Capture invoking trigger/row focus on open and restore it cleanly on close.
  useEffect(() => {
    if (open && !wasOpenRef.current) {
      const active = typeof document !== "undefined" ? document.activeElement : null
      previousFocusRef.current = active instanceof HTMLElement ? active : null
      panelRef.current?.focus({ preventScroll: true })
    } else if (!open && wasOpenRef.current) {
      const target = returnFocusTo?.current ?? previousFocusRef.current
      previousFocusRef.current = null
      if (target?.isConnected && typeof target.focus === "function") {
        target.focus({ preventScroll: true })
      }
    }
    wasOpenRef.current = open
  }, [open, returnFocusTo])

  // Keyboard shortcuts: Esc closes, ↑ / ↓ steps through items when not typing in an input.
  useEffect(() => {
    if (!open || typeof document === "undefined") return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return
      if (e.key === "Escape") {
        e.preventDefault()
        onClose()
        return
      }
      if (isEditableTarget(e.target)) return
      if (e.key === "ArrowUp" && onPrev) {
        e.preventDefault()
        onPrev()
      } else if (e.key === "ArrowDown" && onNext) {
        e.preventDefault()
        onNext()
      }
    }
    document.addEventListener("keydown", handleKeyDown)
    return () => document.removeEventListener("keydown", handleKeyDown)
  }, [open, onClose, onPrev, onNext])

  if (!open) return null

  const hasNav = Boolean(onPrev || onNext)
  const panelClassName = cn(
    "flex h-full w-[var(--inspector-width,380px)] max-w-full flex-col border-l border-border-default bg-bg-surface text-text-primary outline-none transition-transform duration-200 ease-out motion-reduce:transition-none",
    isOverlay
      ? "fixed inset-y-0 right-0 z-50 max-w-[calc(100vw-2rem)] shadow-lg"
      : "relative shrink-0 shadow-none",
    className,
  )

  const panelContent = (
    <>
      <div
        data-slot="inspector-header"
        className="flex shrink-0 items-start justify-between gap-3 border-b border-border-default px-4 py-3"
      >
        <div className="min-w-0 flex-1">
          <h2
            id={titleId}
            data-slot="inspector-title"
            className="truncate text-sm font-semibold text-text-primary"
          >
            {title}
          </h2>
          {subtitle != null && (
            <p data-slot="inspector-subtitle" className="mt-0.5 truncate text-xs text-text-muted">
              {subtitle}
            </p>
          )}
        </div>

        <div data-slot="inspector-actions" className="flex shrink-0 items-center gap-1">
          {hasNav && (
            <div className="flex items-center gap-0.5">
              {onPrev && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  onClick={onPrev}
                  aria-label="Previous item"
                  title="Previous (↑)"
                >
                  <ChevronUp aria-hidden="true" className="size-3.5" />
                </Button>
              )}
              {onNext && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  onClick={onNext}
                  aria-label="Next item"
                  title="Next (↓)"
                >
                  <ChevronDown aria-hidden="true" className="size-3.5" />
                </Button>
              )}
              {showKeyboardHints && (
                <span
                  data-slot="inspector-nav-hints"
                  aria-hidden="true"
                  className="ml-0.5 hidden items-center gap-0.5 sm:inline-flex"
                >
                  {onPrev && <Kbd>↑</Kbd>}
                  {onNext && <Kbd>↓</Kbd>}
                </span>
              )}
            </div>
          )}

          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            onClick={onClose}
            aria-label={labels.close}
            title={`${labels.close} (Esc)`}
          >
            <X aria-hidden="true" className="size-3.5" />
          </Button>
          {showKeyboardHints && (
            <Kbd className="hidden sm:inline-flex" aria-hidden="true">
              Esc
            </Kbd>
          )}
        </div>
      </div>

      <div data-slot="inspector-body" className="min-h-0 flex-1 overflow-y-auto px-4 py-3 text-sm">
        {children}
      </div>

      {footer != null && (
        <div
          data-slot="inspector-footer"
          className="shrink-0 border-t border-border-default px-4 py-3"
        >
          {footer}
        </div>
      )}
    </>
  )

  if (isOverlay) {
    return (
      <>
        <div
          data-slot="inspector-backdrop"
          aria-hidden="true"
          onClick={onClose}
          className="fixed inset-0 z-40 bg-bg-base/60 backdrop-blur-[1px] transition-opacity duration-200 motion-reduce:transition-none"
        />
        <div
          ref={panelRef as React.RefObject<HTMLDivElement | null>}
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          data-slot="inspector-panel"
          data-mode="overlay"
          data-state="open"
          className={panelClassName}
          {...(props as React.ComponentProps<"div">)}
        >
          {panelContent}
        </div>
      </>
    )
  }

  return (
    <aside
      ref={panelRef}
      tabIndex={-1}
      aria-labelledby={titleId}
      data-slot="inspector-panel"
      data-mode="docked"
      data-state="open"
      className={panelClassName}
      {...props}
    >
      {panelContent}
    </aside>
  )
}

export { InspectorPanel, type InspectorPanelProps }
