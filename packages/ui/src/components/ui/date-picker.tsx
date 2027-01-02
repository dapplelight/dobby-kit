"use client"

// A date field on UI SDK's date picker. The field is one button that shows the date in words
// ("Sat, 18 Dec 2027") and opens a month calendar; arrow keys move through the days, Enter picks,
// Escape closes and focus returns. The value is an ISO date string ("2027-12-18") or null, the same
// as a native date input's, and `name` submits it with a form. On small touch screens the calendar
// opens as a bottom sheet.
import {
  CalendarDay,
  CalendarGrid,
  CalendarHeading,
  CalendarNext,
  CalendarPrevious,
  CalendarWeekdays,
  CalendarWeeks,
  DatePickerContent,
  DatePicker as DatePickerPrimitive,
  DatePickerTrigger,
} from "@ui-sdk/react/date-picker"
import { CalendarIcon, ChevronLeftIcon, ChevronRightIcon } from "lucide-react"
import * as React from "react"
import { useLabels } from "../../lib/labels.js"
import { renderWithState } from "../../lib/sdk-part.js"
import { SHEET_DIM, SHEET_HANDLE, SHEET_SURFACE, sheetPadding } from "../../lib/sheet.js"
import { cn } from "../../lib/utils.js"

type PrimitiveProps = React.ComponentProps<typeof DatePickerPrimitive>

type DatePickerProps = Omit<
  PrimitiveProps,
  | "mode"
  | "value"
  | "defaultValue"
  | "onValueChange"
  | "children"
  | "className"
  | "startName"
  | "endName"
> & {
  /** An ISO date like "2027-12-18", or null for none. Leave out to let the field hold its own. */
  value?: string | null
  defaultValue?: string | null
  onValueChange?: (value: string | null) => void
  /** How the chosen date reads in the field. Defaults to weekday, day, short month and year. */
  formatOptions?: Intl.DateTimeFormatOptions
  /** Shown while no date is chosen. Defaults to the "pickDate" label. */
  placeholder?: string
  /** Names the field for assistive tech; the chosen date is read after it. */
  "aria-label"?: string
  id?: string
  /** Classes for the field button, such as its height. */
  className?: string
  /** Classes for the calendar popup. */
  contentClassName?: string
}

const openState = (s: { open: boolean }) => (s.open ? "open" : "closed")

/** "2027-12-18" in words, like "Sat, 18 Dec 2027". Read as a calendar date, never shifted by time zone. */
const DATE_WORDS: Intl.DateTimeFormatOptions = {
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
}

function formatDate(
  iso: string,
  locale?: string,
  options: Intl.DateTimeFormatOptions = DATE_WORDS,
) {
  const [y, m, d] = iso.split("-").map(Number)
  if (!y || !m || !d) return iso
  return new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" }).format(
    new Date(Date.UTC(y, m - 1, d)),
  )
}

const STEP =
  "inline-flex size-8 items-center justify-center rounded-md text-text-muted outline-none transition-colors hover:bg-bg-elevated hover:text-text-primary focus-visible:ring-3 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40"

const DAY = cn(
  "relative size-9 cursor-pointer rounded-md p-0 text-center align-middle text-sm tabular-nums outline-none transition-colors",
  "hover:bg-bg-elevated focus-visible:ring-3 focus-visible:ring-ring",
  "data-[outside]:text-text-muted/60",
  "data-[today]:font-semibold data-[today]:after:absolute data-[today]:after:bottom-1 data-[today]:after:left-1/2 data-[today]:after:size-1 data-[today]:after:-translate-x-1/2 data-[today]:after:rounded-full data-[today]:after:bg-primary",
  "data-[selected]:bg-primary data-[selected]:text-primary-foreground data-[selected]:hover:bg-primary data-[selected]:after:bg-primary-foreground",
  "data-[unavailable]:cursor-default data-[unavailable]:text-text-muted/50 data-[unavailable]:line-through data-[unavailable]:hover:bg-transparent",
  "data-[disabled]:cursor-default data-[disabled]:text-text-muted/40 data-[disabled]:hover:bg-transparent",
)

function DatePicker({
  value,
  defaultValue = null,
  onValueChange,
  formatOptions,
  placeholder,
  locale,
  "aria-label": label,
  id,
  className,
  contentClassName,
  disabled,
  presentation = "auto",
  ...props
}: DatePickerProps) {
  const labels = useLabels()
  const [own, setOwn] = React.useState<string | null>(defaultValue)
  const current = value === undefined ? own : value
  const words = current ? formatDate(current, locale, formatOptions) : undefined
  return (
    <DatePickerPrimitive
      data-slot="date-picker"
      className="relative w-full"
      value={current}
      onValueChange={(next) => {
        const iso = typeof next === "string" ? next : null
        if (value === undefined) setOwn(iso)
        onValueChange?.(iso)
      }}
      locale={locale}
      disabled={disabled}
      presentation={presentation}
      {...props}
    >
      <DatePickerTrigger
        id={id}
        data-slot="date-picker-trigger"
        data-value={current ?? undefined}
        aria-label={label ? (words ? `${label}, ${words}` : label) : undefined}
        className={cn(
          "flex h-8 w-full min-w-0 items-center gap-2 rounded-lg border border-input bg-transparent px-2.5 text-left text-base outline-none transition-colors md:text-sm",
          "hover:border-ring/60 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring data-[state=open]:border-ring",
          "disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30",
          className,
        )}
        render={renderWithState("button", openState)}
      >
        <CalendarIcon aria-hidden className="size-4 shrink-0 text-text-muted" />
        <span className={cn("min-w-0 flex-1 truncate", !words && "text-text-muted")}>
          {words ?? placeholder ?? labels.pickDate}
        </span>
      </DatePickerTrigger>
      <DatePickerContent
        data-slot="date-picker-content"
        align="start"
        sideOffset={6}
        className={cn(
          "z-50 w-max rounded-xl border border-border-default bg-bg-surface p-3 text-text-primary shadow-lg outline-none",
          "data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0",
          SHEET_SURFACE,
          sheetPadding(1),
          SHEET_HANDLE,
          SHEET_DIM,
          contentClassName,
        )}
        render={renderWithState("div", openState)}
      >
        <div className="mb-2 flex items-center justify-between gap-2 data-[presentation=sheet]:mx-auto">
          <CalendarPrevious className={STEP}>
            <ChevronLeftIcon aria-hidden className="size-4 rtl:rotate-180" />
          </CalendarPrevious>
          <CalendarHeading className="text-sm font-medium" />
          <CalendarNext className={STEP}>
            <ChevronRightIcon aria-hidden className="size-4 rtl:rotate-180" />
          </CalendarNext>
        </div>
        <CalendarGrid className="mx-auto border-separate border-spacing-0.5">
          <CalendarWeekdays className="[&_th]:h-8 [&_th]:w-9 [&_th]:text-xs [&_th]:font-normal [&_th]:text-text-muted" />
          <CalendarWeeks>
            {(cell) => <CalendarDay value={cell.date} className={DAY} />}
          </CalendarWeeks>
        </CalendarGrid>
      </DatePickerContent>
    </DatePickerPrimitive>
  )
}

export type { DatePickerProps }
export { DatePicker, formatDate }
