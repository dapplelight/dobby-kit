"use client"

// Structured record/field comparison for reconciliation and sync conflict resolution
// (not code DiffView). Identical or `locked` rows fold cleanly into one collapsible
// summary line, and differing rows expose radio semantics naming each real source
// with ← / → keyboard side selection.
import { Check, ChevronDown, ChevronRight, Lock } from "lucide-react"
import type * as React from "react"
import { useMemo, useRef, useState } from "react"
import { cn } from "../../lib/utils.js"
import { Kbd } from "./kbd.js"

interface CompareField {
  key: string
  label: string
  values: [string | null, string | null]
  /** Fold this field into the matching/locked summary row (also folded automatically when both values match). */
  locked?: boolean
}

interface FieldCompareProps extends Omit<React.ComponentProps<"div">, "onChange"> {
  fields: CompareField[]
  /** Human-readable names for the two sources (e.g. `["Statement", "Phone SMS"]`), never generic `"A"`/`"B"`. */
  sources: [string, string]
  /** Selected side (`0` or `1`) per field key. */
  value: Record<string, 0 | 1>
  /** Called with the updated selection map whenever the user picks a side. */
  onChange: (next: Record<string, 0 | 1>) => void
  /** Optional merged preview element or render callback receiving the resolved field map. */
  preview?: React.ReactNode | ((resolved: Record<string, string | null>) => React.ReactNode)
  /** Display placeholder when a source value is `null`. Default `"—"`. */
  emptyValue?: string
}

function isFieldLocked(field: CompareField): boolean {
  return field.locked === true || field.values[0] === field.values[1]
}

function FieldCompare({
  fields,
  sources,
  value,
  onChange,
  preview,
  emptyValue = "—",
  className,
  ...props
}: FieldCompareProps) {
  const [showLocked, setShowLocked] = useState(false)
  const buttonRefs = useRef<Map<string, HTMLButtonElement | null>>(new Map())

  const { diffFields, lockedFields } = useMemo(() => {
    const diff: CompareField[] = []
    const locked: CompareField[] = []
    for (const f of fields) {
      if (isFieldLocked(f)) locked.push(f)
      else diff.push(f)
    }
    return { diffFields: diff, lockedFields: locked }
  }, [fields])

  const resolved = useMemo(() => {
    const out: Record<string, string | null> = {}
    for (const f of fields) {
      if (isFieldLocked(f)) {
        out[f.key] = f.values[0] ?? f.values[1]
      } else {
        const side = value[f.key] ?? 0
        out[f.key] = f.values[side]
      }
    }
    return out
  }, [fields, value])

  const pickSide = (key: string, side: 0 | 1) => {
    if (value[key] === side) return
    onChange({ ...value, [key]: side })
  }

  const focusCell = (key: string, side: 0 | 1) => {
    buttonRefs.current.get(`${key}:${side}`)?.focus()
  }

  const handleKeyDown = (e: React.KeyboardEvent, rowIndex: number, fieldKey: string) => {
    if (e.key === "ArrowLeft") {
      e.preventDefault()
      pickSide(fieldKey, 0)
      focusCell(fieldKey, 0)
    } else if (e.key === "ArrowRight") {
      e.preventDefault()
      pickSide(fieldKey, 1)
      focusCell(fieldKey, 1)
    } else if (e.key === "ArrowUp" && rowIndex > 0) {
      e.preventDefault()
      const prev = diffFields[rowIndex - 1]
      if (prev) focusCell(prev.key, value[prev.key] ?? 0)
    } else if (e.key === "ArrowDown" && rowIndex < diffFields.length - 1) {
      e.preventDefault()
      const next = diffFields[rowIndex + 1]
      if (next) focusCell(next.key, value[next.key] ?? 0)
    }
  }

  const previewNode = typeof preview === "function" ? preview(resolved) : preview

  return (
    <div
      data-slot="field-compare"
      className={cn(
        "flex flex-col overflow-hidden rounded-lg border border-border-default bg-bg-surface text-sm",
        className,
      )}
      {...props}
    >
      <div
        data-slot="field-compare-header"
        className="grid grid-cols-[minmax(96px,0.8fr)_1fr_1fr] items-center gap-2 border-b border-border-default bg-bg-elevated/60 px-3 py-2 text-xs font-medium text-text-muted"
      >
        <span>Field</span>
        <span className="truncate text-text-primary">{sources[0]}</span>
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-text-primary">{sources[1]}</span>
          <span aria-hidden="true" className="hidden items-center gap-0.5 sm:inline-flex">
            <Kbd>←</Kbd>
            <Kbd>→</Kbd>
          </span>
        </div>
      </div>

      <div data-slot="field-compare-rows" className="divide-y divide-border-subtle">
        {diffFields.map((field, rowIndex) => {
          const selected: 0 | 1 = value[field.key] ?? 0
          return (
            <div
              key={field.key}
              role="radiogroup"
              aria-label={field.label}
              data-slot="field-compare-row"
              data-field={field.key}
              className="grid grid-cols-[minmax(96px,0.8fr)_1fr_1fr] items-stretch gap-2 px-3 py-2"
            >
              <div className="flex items-center text-xs font-medium text-text-secondary">
                {field.label}
              </div>
              {([0, 1] as const).map((side) => {
                const rawVal = field.values[side]
                const displayVal = rawVal ?? emptyValue
                const isSelected = selected === side
                const sourceName = sources[side]
                return (
                  // biome-ignore lint/a11y/useSemanticElements: card-style comparison cells use button with role="radio" for structured layout and ArrowLeft/ArrowRight selection
                  <button
                    key={side}
                    ref={(el) => {
                      buttonRefs.current.set(`${field.key}:${side}`, el)
                    }}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    aria-label={`${field.label} from ${sourceName}: ${displayVal}`}
                    data-slot="field-compare-option"
                    data-source={sourceName}
                    data-selected={isSelected ? "" : undefined}
                    onClick={() => pickSide(field.key, side)}
                    onKeyDown={(e) => handleKeyDown(e, rowIndex, field.key)}
                    className={cn(
                      "flex min-h-9 items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-left text-xs transition-colors outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring",
                      isSelected
                        ? "border-primary bg-accent-primary-subtle font-medium text-text-primary"
                        : "border-border-default bg-bg-surface text-text-secondary hover:bg-bg-elevated",
                      rawVal === null && "italic text-text-muted",
                    )}
                  >
                    <span className="min-w-0 flex-1 break-words tabular-nums">{displayVal}</span>
                    {isSelected && (
                      <Check aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
                    )}
                  </button>
                )
              })}
            </div>
          )
        })}

        {lockedFields.length > 0 && (
          <div data-slot="field-compare-locked" className="bg-bg-base/40">
            <button
              type="button"
              data-slot="field-compare-locked-toggle"
              aria-expanded={showLocked}
              onClick={() => setShowLocked((v) => !v)}
              className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-text-muted transition-colors hover:bg-bg-elevated/60 hover:text-text-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {showLocked ? (
                <ChevronDown aria-hidden="true" className="size-3.5 shrink-0" />
              ) : (
                <ChevronRight aria-hidden="true" className="size-3.5 shrink-0" />
              )}
              <Lock aria-hidden="true" className="size-3 shrink-0" />
              <span>
                {lockedFields.length}{" "}
                {lockedFields.length === 1 ? "matching field" : "matching fields"} unchanged
              </span>
            </button>

            {showLocked && (
              <div
                data-slot="field-compare-locked-rows"
                className="divide-y divide-border-subtle border-t border-border-subtle"
              >
                {lockedFields.map((field) => {
                  const displayVal = field.values[0] ?? field.values[1] ?? emptyValue
                  return (
                    <div
                      key={field.key}
                      data-slot="field-compare-locked-row"
                      data-field={field.key}
                      className="grid grid-cols-[minmax(96px,0.8fr)_1fr] items-center gap-2 px-3 py-1.5 text-xs text-text-muted"
                    >
                      <span>{field.label}</span>
                      <span className="truncate tabular-nums text-text-secondary">
                        {displayVal}
                      </span>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {previewNode != null && (
        <div
          data-slot="field-compare-preview"
          className="border-t border-border-default bg-bg-base/50 px-3 py-2.5 text-xs"
        >
          {previewNode}
        </div>
      )}
    </div>
  )
}

export { type CompareField, FieldCompare, type FieldCompareProps }
