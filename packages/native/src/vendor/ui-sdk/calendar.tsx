import {
  calendar as calendarPrimitive,
  type CalendarDayState,
  type CalendarGridCell,
  type CalendarGridState,
  type CalendarHeadingState,
  type CalendarOptions,
  type CalendarState,
  type CalendarStepState,
  type CalendarWeekdayState,
} from "@ui-sdk/core/calendar"
import * as React from "react"
import { Pressable, Text, View } from "react-native"
import { CalendarContext, GridContext } from "./calendar-context"
import { slotIn, usePart, usePrimitive, type PartProps } from "./use-primitive"

function useCalendar(part: string) {
  const context = React.useContext(CalendarContext)
  if (!context) {
    throw new Error(`${part} must be used inside <Calendar>.`)
  }
  return context
}

function useGrid(part: string) {
  const context = React.useContext(GridContext)
  if (!context) {
    throw new Error(`${part} must be used inside <CalendarGrid>.`)
  }
  return context
}

// Native has no table: a weekday row and a week are rows of equal cells.
const row = { flexDirection: "row" } as const
const cell = { flex: 1 } as const

/**
 * Months of days with one tab stop. Without children it renders a heading,
 * Previous and Next, and a grid for each month. Pressing a day selects it, and
 * a hardware keyboard's arrow keys move between days. It keeps its value in
 * state, so there is no hidden input, and there is no hover, so a range
 * previews no end until a day is pressed. The month and year selects are not
 * ported.
 * @stable
 */
function Calendar({
  mode,
  value,
  defaultValue,
  onValueChange,
  month,
  defaultMonth,
  onMonthChange,
  min,
  max,
  unavailable,
  disabled,
  readOnly,
  deselectable,
  onFocusedChange,
  onAnchorChange,
  months,
  pageBy,
  locale,
  weekStartsOn,
  weekdayFormat,
  monthFormat,
  fixedWeeks,
  showOutsideDays,
  today,
  timeZone,
  minDays,
  maxDays,
  allowUnavailable,
  controller,
  debug,
  children,
  ...props
}: CalendarOptions &
  Omit<PartProps<typeof View, CalendarState>, "defaultValue">) {
  const calendar = usePrimitive(calendarPrimitive, {
    mode,
    value,
    defaultValue,
    onValueChange,
    month,
    defaultMonth,
    onMonthChange,
    min,
    max,
    unavailable,
    disabled,
    readOnly,
    deselectable,
    onFocusedChange,
    onAnchorChange,
    months,
    pageBy,
    locale,
    weekStartsOn,
    weekdayFormat,
    monthFormat,
    fixedWeeks,
    showOutsideDays,
    today,
    timeZone,
    minDays,
    maxDays,
    allowUnavailable,
    controller,
    debug,
  })
  const content =
    children === undefined ? (
      <>
        <View style={row}>
          <CalendarPrevious />
          <CalendarHeading />
          <CalendarNext />
        </View>
        {Array.from(
          { length: Math.max(1, Math.floor(months ?? 1) || 1) },
          (_, offset) => (
            <CalendarGrid key={offset} offset={offset} />
          )
        )}
      </>
    ) : (
      children
    )
  return (
    <CalendarContext.Provider value={calendar}>
      {usePart(calendar, "root", {}, { ...props, children: content }, View)}
    </CalendarContext.Provider>
  )
}

/**
 * The months shown, like "October 2026". Screen readers hear it change.
 * @stable
 */
function CalendarHeading({
  children = headingLabel,
  ...props
}: PartProps<typeof Text, CalendarHeadingState>) {
  return usePart(
    useCalendar("CalendarHeading"),
    "heading",
    {},
    { role: "heading", ...props, children },
    Text
  )
}

const headingLabel = (state: { label: string }) => state.label

type StepProps = PartProps<typeof Pressable, CalendarStepState>

function useStep(
  name: "previous" | "next",
  part: string,
  { children, ...props }: StepProps
) {
  const content = children ?? <Text>{name === "previous" ? "‹" : "›"}</Text>
  return usePart(
    useCalendar(part),
    name,
    {},
    { role: "button", ...props, children: content },
    Pressable
  )
}

/**
 * Shows the month before. Named "Previous month"; pass `aria-label` in another language.
 * @stable
 */
function CalendarPrevious(props: StepProps) {
  return useStep("previous", "CalendarPrevious", props)
}

/**
 * Shows the month after. Named "Next month"; pass `aria-label` in another language.
 * @stable
 */
function CalendarNext(props: StepProps) {
  return useStep("next", "CalendarNext", props)
}

/**
 * One month's grid. `offset` picks which of the months shown, from 0.
 * Without children it renders its weekdays and weeks.
 * @stable
 */
function CalendarGrid({
  offset = 0,
  children = defaultGrid,
  ...props
}: PartProps<typeof View, CalendarGridState> & { offset?: number }) {
  // Grids are told apart by their offset. The parts inside read the grid's state.
  const content = (state: CalendarGridState) => (
    <GridScope offset={offset} state={state}>
      {typeof children === "function" ? children(state) : children}
    </GridScope>
  )
  return usePart(
    useCalendar("CalendarGrid"),
    "grid",
    { offset, id: String(offset) },
    { ...props, children: content },
    View
  )
}

const defaultGrid = (
  <>
    <CalendarWeekdays />
    <CalendarWeeks />
  </>
)

function GridScope({
  offset,
  state,
  children,
}: {
  offset: number
  state: CalendarGridState
  children: React.ReactNode
}) {
  const grid = React.useMemo(
    () => ({ offset, state }),
    [offset, state.month, state.weeks]
  )
  return <GridContext.Provider value={grid}>{children}</GridContext.Provider>
}

/**
 * The header row of weekday names, a weekday in each column. Its children can
 * be a function of the column's index that renders it, like
 * `(index) => <CalendarWeekday index={index} style={…} />`.
 * @stable
 */
function CalendarWeekdays({
  children,
  style,
  ...props
}: Omit<React.ComponentProps<typeof View>, "children"> & {
  children?: (index: number) => React.ReactNode
}) {
  const calendar = useCalendar("CalendarWeekdays")
  const { offset, state } = useGrid("CalendarWeekdays")
  return (
    <View
      {...slotIn(calendar, "weekdays", { id: String(offset) }, props)}
      style={style ?? row}
    >
      {state.weekdays.map((weekday, index) => (
        <React.Fragment key={weekday}>
          {children ? children(index) : <CalendarWeekday index={index} />}
        </React.Fragment>
      ))}
    </View>
  )
}

/**
 * A weekday's column header. Shows its name in `weekdayFormat` unless it has children.
 * @stable
 */
function CalendarWeekday({
  index,
  children = headingLabel,
  ...props
}: PartProps<typeof Text, CalendarWeekdayState> & { index: number }) {
  const { offset } = useGrid("CalendarWeekday")
  const part = { index, id: `${offset}-${index}` }
  return usePart(
    useCalendar("CalendarWeekday"),
    "weekday",
    part,
    { style: cell, ...props, children },
    Text
  )
}

/**
 * The weeks of the grid's month, a row each, with a day in each cell. Its
 * children can be a function of a cell that renders its day, like
 * `(cell) => <CalendarDay value={cell.date} style={…} />`. A cell that
 * shows nothing stays an empty cell.
 * @stable
 */
function CalendarWeeks({
  children,
  style,
  ...props
}: Omit<React.ComponentProps<typeof View>, "children"> & {
  children?: (cell: CalendarGridCell) => React.ReactNode
}) {
  const calendar = useCalendar("CalendarWeeks")
  const { offset, state } = useGrid("CalendarWeeks")
  return (
    <View {...props}>
      {state.weeks.map((week, index) => (
        <View
          key={week[0]!.date}
          {...slotIn(calendar, "week", { id: `${offset}-${index}` })}
          style={style ?? row}
        >
          {week.map((day) =>
            day.hidden ? (
              <View key={day.date} style={cell} />
            ) : (
              <React.Fragment key={day.date}>
                {children ? children(day) : <CalendarDay value={day.date} />}
              </React.Fragment>
            )
          )}
        </View>
      ))}
    </View>
  )
}

const dayLabel = (state: { label: string }) => <Text>{state.label}</Text>

/**
 * A day. Shows the day of the month unless it has children. Pressing it selects it.
 * @stable
 */
function CalendarDay({
  value,
  children = dayLabel,
  ...props
}: PartProps<typeof Pressable, CalendarDayState> & { value: string }) {
  const grid = React.useContext(GridContext)
  const part = { value, offset: grid?.offset ?? 0 }
  return usePart(
    useCalendar("CalendarDay"),
    "day",
    part,
    { style: cell, ...props, children },
    Pressable
  )
}

export { createCalendarController } from "@ui-sdk/core/calendar"
export type {
  CalendarAnchorChangeReason,
  CalendarApi,
  CalendarChangeOptions,
  CalendarController,
  CalendarDayProps,
  CalendarDayState,
  CalendarFocusedChangeReason,
  CalendarGridCell,
  CalendarGridProps,
  CalendarGridState,
  CalendarHeadingState,
  CalendarMode,
  CalendarMonthChangeReason,
  CalendarOptions,
  CalendarPrimitive,
  CalendarSelectOption,
  CalendarSelectState,
  CalendarState,
  CalendarStepState,
  CalendarValue,
  CalendarValueChangeReason,
  CalendarWeekdayProps,
  CalendarWeekdayState,
  DateMatcher,
  DateMatchers,
  ISOMonth,
} from "@ui-sdk/core/calendar"

export {
  Calendar,
  CalendarDay,
  CalendarGrid,
  CalendarHeading,
  CalendarNext,
  CalendarPrevious,
  CalendarWeekday,
  CalendarWeekdays,
  CalendarWeeks,
}
