// What a list, section or page shows when it has nothing in it: an icon, one
// line that says what is going on, one line that says what happens next, and
// at most two actions. Three sizes: `page` fills the screen, `section` sits
// inside a page, `inline` is one quiet row inside a list. `tone="done"` is the
// good kind of empty ("Nothing waiting"): its check draws itself once.
// Filtered lists add EmptyStateFilterBar ("16 hidden by filters · Clear").
// Paused is not an empty state: use a strip (Alert), not this.
// Fades in on mount; reduced motion turns the fade and the draw off.
import * as React from "react"

import { cn } from "../../lib/utils.js"

type EmptyStateSize = "page" | "section" | "inline"
type EmptyStateTone = "neutral" | "done"

const Ctx = React.createContext<{ size: EmptyStateSize; tone: EmptyStateTone }>({
  size: "page",
  tone: "neutral",
})

function EmptyStateRoot({
  size = "page",
  tone = "neutral",
  className,
  ...props
}: React.ComponentProps<"div"> & { size?: EmptyStateSize; tone?: EmptyStateTone }) {
  return (
    <Ctx.Provider value={{ size, tone }}>
      <div
        data-slot="empty-state"
        data-size={size}
        data-tone={tone}
        className={cn(
          "group/empty flex min-w-0 transition-opacity duration-300 ease-out starting:opacity-0 motion-reduce:transition-none",
          size === "page" && "min-h-[60vh] flex-col items-center justify-center px-4 text-center",
          size === "section" &&
            "flex-col items-center rounded-lg border border-dashed border-border px-6 py-8 text-center",
          size === "inline" && "items-center gap-3 px-3 py-3 text-left",
          className,
        )}
        {...props}
      />
    </Ctx.Provider>
  )
}

/** Draws a check in a circle once, for `tone="done"`. */
function DoneCheck({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
      <circle
        cx="12"
        cy="12"
        r="9.25"
        stroke="currentColor"
        strokeWidth="1.5"
        pathLength={1}
        className="[stroke-dasharray:1] [stroke-dashoffset:0] transition-[stroke-dashoffset] duration-500 ease-out starting:[stroke-dashoffset:1] motion-reduce:transition-none"
      />
      <path
        d="m8.25 12.25 2.5 2.5 5-5.25"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        pathLength={1}
        className="[stroke-dasharray:1] [stroke-dashoffset:0] transition-[stroke-dashoffset] delay-300 duration-300 ease-out starting:[stroke-dashoffset:1] motion-reduce:transition-none"
      />
    </svg>
  )
}

function EmptyStateIcon({ className, children, ...props }: React.ComponentProps<"div">) {
  const { size, tone } = React.useContext(Ctx)
  return (
    <div
      data-slot="empty-state-icon"
      aria-hidden="true"
      className={cn(
        "flex shrink-0 items-center justify-center text-text-hint",
        size === "inline" && "size-5 [&_svg:not([class*='size-'])]:size-4",
        size === "section" && "mb-3 size-6 [&_svg:not([class*='size-'])]:size-5",
        size === "page" &&
          "mb-5 size-12 [&_svg]:stroke-[1.25] [&_svg:not([class*='size-'])]:size-12",
        tone === "done" && "text-primary",
        className,
      )}
      {...props}
    >
      {children ?? (tone === "done" ? <DoneCheck /> : null)}
    </div>
  )
}

function EmptyStateTitle({ className, ...props }: React.ComponentProps<"p">) {
  const { size } = React.useContext(Ctx)
  return (
    <p
      data-slot="empty-state-title"
      className={cn(
        "font-medium text-balance text-text-primary",
        size === "inline" ? "text-[13px]" : "text-[15px]",
        className,
      )}
      {...props}
    />
  )
}

function EmptyStateDescription({ className, ...props }: React.ComponentProps<"p">) {
  const { size } = React.useContext(Ctx)
  return (
    <p
      data-slot="empty-state-description"
      className={cn(
        "text-[13px] text-pretty text-text-secondary",
        size === "inline" ? "text-text-muted" : "mt-1 max-w-sm",
        className,
      )}
      {...props}
    />
  )
}

function EmptyStateActions({ className, ...props }: React.ComponentProps<"div">) {
  const { size } = React.useContext(Ctx)
  return (
    <div
      data-slot="empty-state-actions"
      className={cn(
        "flex flex-wrap items-center gap-2",
        size === "inline" ? "ml-auto shrink-0" : "mt-5 justify-center",
        className,
      )}
      {...props}
    />
  )
}

/** "16 tickets hidden by filters · Clear filters": tells a filtered-empty list from a truly empty one. */
function EmptyStateFilterBar({
  hidden,
  onClear,
  clearLabel = "Clear filters",
  className,
  children,
  ...props
}: Omit<React.ComponentProps<"div">, "hidden"> & {
  hidden: React.ReactNode
  onClear?: () => void
  clearLabel?: string
}) {
  return (
    <div
      data-slot="empty-state-filter-bar"
      className={cn(
        "mt-5 inline-flex items-center gap-3 rounded-md border border-border-subtle bg-bg-surface px-3 py-1.5 text-[13px] text-text-secondary",
        className,
      )}
      {...props}
    >
      <span>
        <span className="font-medium text-text-primary">{hidden}</span>{" "}
        {children ?? "hidden by filters"}
      </span>
      {onClear && (
        <button
          type="button"
          onClick={onClear}
          className="rounded-sm font-medium text-text-primary underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring"
        >
          {clearLabel}
        </button>
      )}
    </div>
  )
}

/** A quiet line under the actions, usually a key: "or press N". */
function EmptyStateHint({ className, ...props }: React.ComponentProps<"p">) {
  return (
    <p
      data-slot="empty-state-hint"
      className={cn("mt-3 text-xs text-text-muted", className)}
      {...props}
    />
  )
}

interface EmptyStateProps extends Omit<React.ComponentProps<"div">, "title"> {
  title: React.ReactNode
  description?: React.ReactNode
  action?: React.ReactNode
  secondaryAction?: React.ReactNode
  icon?: React.ReactNode
  hint?: React.ReactNode
  /** Filtered-empty: what is hidden ("16 tickets") and how to clear it. */
  filtered?: { hidden: React.ReactNode; onClear?: () => void }
  size?: EmptyStateSize
  tone?: EmptyStateTone
}

function EmptyState({
  title,
  description,
  action,
  secondaryAction,
  icon,
  hint,
  filtered,
  size = "page",
  tone = "neutral",
  ...props
}: EmptyStateProps) {
  const inline = size === "inline"
  const hasIcon = icon != null || tone === "done"
  const actions = (action || secondaryAction) && (
    <EmptyStateActions>
      {secondaryAction}
      {action}
    </EmptyStateActions>
  )
  return (
    <EmptyStateRoot size={size} tone={tone} {...props}>
      {hasIcon && <EmptyStateIcon>{icon}</EmptyStateIcon>}
      <div className={cn(inline && "flex min-w-0 flex-1 flex-col")}>
        <EmptyStateTitle>{title}</EmptyStateTitle>
        {description && <EmptyStateDescription>{description}</EmptyStateDescription>}
      </div>
      {actions}
      {filtered && !inline && (
        <EmptyStateFilterBar hidden={filtered.hidden} onClear={filtered.onClear} />
      )}
      {hint && !inline && <EmptyStateHint>{hint}</EmptyStateHint>}
    </EmptyStateRoot>
  )
}

export {
  EmptyState,
  EmptyStateActions,
  EmptyStateDescription,
  EmptyStateFilterBar,
  EmptyStateHint,
  EmptyStateIcon,
  type EmptyStateProps,
  EmptyStateRoot,
  type EmptyStateSize,
  EmptyStateTitle,
  type EmptyStateTone,
}
