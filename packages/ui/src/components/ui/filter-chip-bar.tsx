"use client"

// Compact active-filter chip bar with removable chips (≥24px dense pointer /
// ≥44px coarse touch targets), `+ Filter` slot, `Reset` action, and right-aligned
// result summary slot (`128 payments · Out ₹64,210`).
import { Plus, X } from "lucide-react"
import type * as React from "react"
import { useLabels } from "../../lib/labels.js"
import { cn } from "../../lib/utils.js"

interface ActiveFilter {
  id: string
  /** Filter dimension name (e.g. `"Account"`, `"Type"`). */
  label: string
  /** Active filter value shown in the chip (e.g. `"HDFC Savings"`, `"This month"`). */
  value: string
  /** Whether the chip exposes a remove button. Default true. */
  removable?: boolean
}

interface FilterChipBarProps extends Omit<React.ComponentProps<"section">, "children"> {
  filters: ActiveFilter[]
  onRemove: (id: string) => void
  /** Callback for the built-in `+ Filter` button, or a custom trigger element (e.g. a Popover trigger). */
  onAdd?: (() => void) | React.ReactNode
  /** Reset all active filters. Shown only when at least one filter is active. */
  onReset?: () => void
  /** Right-aligned result summary (e.g. `"128 payments · Out ₹64,210"`). */
  summary?: React.ReactNode
  /** Label for the built-in add button. Default `"Filter"`. */
  addLabel?: string
  /** Label for the reset button. Defaults to `labels.reset` (`"Reset"`). */
  resetLabel?: string
}

function FilterChipBar({
  filters,
  onRemove,
  onAdd,
  onReset,
  summary,
  addLabel = "Filter",
  resetLabel,
  className,
  ...props
}: FilterChipBarProps) {
  const labels = useLabels()
  const resolvedReset = resetLabel ?? labels.reset

  return (
    <section
      data-slot="filter-chip-bar"
      aria-label="Active filters"
      className={cn("flex flex-wrap items-center gap-1.5", className)}
      {...props}
    >
      {filters.map((filter) => {
        const removable = filter.removable !== false
        return (
          <span
            key={filter.id}
            data-slot="filter-chip"
            data-filter-id={filter.id}
            className="inline-flex min-h-6 items-center gap-1 rounded-md border border-border-default bg-bg-surface pl-2 pr-0.5 text-xs text-text-primary [@media(pointer:coarse)]:min-h-11"
          >
            <span className="text-text-muted">{filter.label}:</span>
            <span className="font-medium">{filter.value}</span>
            {removable ? (
              <button
                type="button"
                data-slot="filter-chip-remove"
                aria-label={`Remove ${filter.label}: ${filter.value}`}
                onClick={() => onRemove(filter.id)}
                className="inline-flex size-6 shrink-0 items-center justify-center rounded text-text-muted transition-colors hover:bg-bg-elevated hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:size-11"
              >
                <X aria-hidden="true" className="size-3.5" />
              </button>
            ) : (
              <span className="pr-1.5" />
            )}
          </span>
        )
      })}

      {typeof onAdd === "function" ? (
        <button
          type="button"
          data-slot="filter-chip-add"
          onClick={onAdd}
          className="inline-flex min-h-6 items-center gap-1 rounded-md border border-dashed border-border-default bg-transparent px-2 text-xs font-medium text-text-secondary transition-colors hover:border-border-strong hover:bg-bg-elevated hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:px-3"
        >
          <Plus aria-hidden="true" className="size-3.5" />
          <span>{addLabel}</span>
        </button>
      ) : (
        onAdd != null && <span data-slot="filter-chip-add">{onAdd}</span>
      )}

      {onReset && filters.length > 0 && (
        <button
          type="button"
          data-slot="filter-chip-reset"
          onClick={onReset}
          className="inline-flex min-h-6 items-center rounded-md px-2 text-xs font-medium text-text-muted transition-colors hover:bg-bg-elevated hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:px-3"
        >
          {resolvedReset}
        </button>
      )}

      {summary != null && (
        <div
          data-slot="filter-chip-summary"
          className="ml-auto text-xs text-text-muted tabular-nums"
        >
          {summary}
        </div>
      )}
    </section>
  )
}

export { type ActiveFilter, FilterChipBar, type FilterChipBarProps }
