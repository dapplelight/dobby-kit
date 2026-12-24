"use client"

// A time field on UI SDK's time input. Hours, minutes and AM/PM are typed or stepped with the
// arrow keys, and the clock button lists times every `step` minutes for a pointer or a phone.
// The value is a 24-hour time like "17:00" or null, the same as a native time input's, whatever
// clock the field shows, and `name` submits it with a form.
import { TimeInput, TimeInputSegment } from "@ui-sdk/react/time-input"
import { ClockIcon } from "lucide-react"
import * as React from "react"
import { useLabels } from "../../lib/labels.js"
import { cn } from "../../lib/utils.js"
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "./popover.js"

type TimeInputProps = React.ComponentProps<typeof TimeInput>

type TimePickerProps = Omit<
  TimeInputProps,
  "value" | "defaultValue" | "onValueChange" | "children" | "className" | "granularity"
> & {
  /** A 24-hour time like "17:00", or null for none. Leave out to let the field hold its own. */
  value?: string | null
  defaultValue?: string | null
  onValueChange?: (value: string | null) => void
  /** Minutes between the suggested times in the list. 0 hides the list. */
  step?: number
  /** Names the field for assistive tech. */
  "aria-label"?: string
  /** Classes for the field box, such as its height. */
  className?: string
}

const toMinutes = (t: string) => {
  const [h, m] = t.split(":").map(Number)
  return (h ?? 0) * 60 + (m ?? 0)
}
const toTime = (n: number) =>
  `${String(Math.floor(n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`

/** The times every `step` minutes from `min` to `max`, as 24-hour strings. */
function timeSlots(step: number, min = "00:00", max = "23:59") {
  if (!(step > 0)) return []
  const slots: string[] = []
  for (let n = Math.ceil(toMinutes(min) / step) * step; n <= toMinutes(max); n += step) {
    slots.push(toTime(n))
  }
  return slots
}

/** "17:00" as the locale says it, like "5:00 PM". */
function formatTime(time: string, locale?: string, hourCycle?: 12 | 24) {
  const n = toMinutes(time)
  return new Intl.DateTimeFormat(locale, {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
    ...(hourCycle ? { hourCycle: hourCycle === 12 ? "h12" : "h23" } : {}),
  }).format(new Date(Date.UTC(2000, 0, 1, Math.floor(n / 60), n % 60)))
}

const SEGMENT = cn(
  "w-[2.2ch] rounded-sm text-center tabular-nums caret-transparent outline-none",
  "focus:bg-primary focus:text-primary-foreground",
  "data-[empty]:text-text-muted data-[type=literal]:w-auto data-[type=literal]:text-text-muted",
  "data-[type=dayPeriod]:ml-1 data-[type=dayPeriod]:w-[3ch]",
)

function TimePicker({
  value,
  defaultValue = null,
  onValueChange,
  step = 30,
  min,
  max,
  locale,
  hourCycle,
  disabled,
  readOnly,
  "aria-label": label,
  className,
  ...props
}: TimePickerProps) {
  const labels = useLabels()
  const [own, setOwn] = React.useState<string | null>(defaultValue)
  const [open, setOpen] = React.useState(false)
  const current = value === undefined ? own : value
  const list = React.useRef<HTMLDivElement | null>(null)
  const slots = React.useMemo(() => timeSlots(step, min, max), [step, min, max])
  const set = (next: string | null) => {
    if (value === undefined) setOwn(next)
    onValueChange?.(next)
  }
  // Open on the chosen time, or the nearest one after it.
  React.useEffect(() => {
    if (!open) return
    const frame = requestAnimationFrame(() => {
      const el = list.current
      const at = current ? slots.findIndex((s) => s >= current) : -1
      el?.children[Math.max(at, 0)]?.scrollIntoView({ block: "center" })
    })
    return () => cancelAnimationFrame(frame)
  }, [open, current, slots])

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor
        data-slot="time-picker"
        data-value={current ?? undefined}
        className={cn(
          "flex h-8 w-full min-w-0 items-center gap-2 rounded-lg border border-input bg-transparent px-2.5 text-base transition-colors md:text-sm",
          "hover:border-ring/60 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring",
          "has-[[data-invalid]]:border-destructive dark:bg-input/30",
          disabled && "pointer-events-none cursor-not-allowed opacity-50",
          className,
        )}
      >
        {slots.length > 0 && !readOnly ? (
          <PopoverTrigger
            data-slot="time-picker-trigger"
            aria-label={label ? `${labels.chooseTime}: ${label}` : labels.chooseTime}
            disabled={disabled}
            className="-ml-1 inline-flex size-6 shrink-0 items-center justify-center rounded-md text-text-muted outline-none hover:text-text-primary focus-visible:ring-3 focus-visible:ring-ring"
          >
            <ClockIcon aria-hidden className="size-4" />
          </PopoverTrigger>
        ) : (
          <ClockIcon aria-hidden className="size-4 shrink-0 text-text-muted" />
        )}
        <TimeInput
          data-slot="time-picker-input"
          aria-label={label}
          value={current}
          onValueChange={(next) => set(next ?? null)}
          min={min}
          max={max}
          locale={locale}
          hourCycle={hourCycle}
          disabled={disabled}
          readOnly={readOnly}
          className="flex min-w-0 flex-1 items-center"
          {...props}
        >
          {(state) =>
            state.segments.map((segment, i) => (
              <TimeInputSegment
                key={`${segment.type}-${i}`}
                segment={segment}
                className={SEGMENT}
              />
            ))
          }
        </TimeInput>
      </PopoverAnchor>
      <PopoverContent
        data-slot="time-picker-content"
        align="start"
        sideOffset={6}
        className="w-44 p-1 data-[presentation=sheet]:w-full"
      >
        <div ref={list} className="max-h-64 overflow-y-auto overscroll-contain">
          {slots.map((slot) => (
            <button
              key={slot}
              type="button"
              aria-pressed={slot === current}
              onClick={() => {
                set(slot)
                setOpen(false)
              }}
              className="flex w-full items-center rounded-md px-3 py-1.5 text-left text-sm tabular-nums outline-none hover:bg-bg-elevated focus-visible:bg-bg-elevated aria-pressed:bg-primary aria-pressed:text-primary-foreground"
            >
              {formatTime(slot, locale, hourCycle)}
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}

export type { TimePickerProps }
export { formatTime, TimePicker, timeSlots }
