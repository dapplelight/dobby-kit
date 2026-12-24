import { afterEach, describe, expect, test } from "bun:test"
import { GlobalRegistrator } from "@happy-dom/global-registrator"

if (typeof document === "undefined") {
  GlobalRegistrator.register()
}

const { act, cleanup, fireEvent, render, screen } = await import("@testing-library/react")
const { DatePicker, formatDate } = await import("../src/components/ui/date-picker")
const { TimePicker, formatTime, timeSlots } = await import("../src/components/ui/time-picker")

afterEach(() => {
  cleanup()
})

describe("formatDate", () => {
  test("reads an ISO date as a calendar day in any time zone", () => {
    // ICU builds differ on commas, so check the parts, not the punctuation.
    expect(formatDate("2027-12-18", "en-GB")).toMatch(/^Sat,? 18 Dec 2027$/)
    expect(formatDate("2027-01-01", "en-US")).toMatch(/^Fri,? Jan 1,? 2027$/)
    expect(formatDate("2027-12-18", "en-GB", { day: "numeric", month: "short" })).toBe("18 Dec")
  })
})

describe("time helpers", () => {
  test("slots run from min to max on the step", () => {
    expect(timeSlots(30, "09:10", "11:00")).toEqual(["09:30", "10:00", "10:30", "11:00"])
    expect(timeSlots(0)).toEqual([])
    expect(timeSlots(60)).toHaveLength(24)
  })
  test("formats a 24-hour value on the chosen clock", () => {
    expect(formatTime("17:30", "en-US", 12)).toBe("5:30 PM")
    expect(formatTime("17:30", "en-GB", 24)).toBe("17:30")
  })
})

describe("DatePicker", () => {
  test("shows the placeholder, then the chosen date in words, and names the field with it", () => {
    const { rerender } = render(
      <DatePicker aria-label="Wedding date" value={null} locale="en-GB" />,
    )
    const button = screen.getByRole("button", { name: "Wedding date" })
    expect(button.textContent).toBe("Pick a date")
    expect(button.hasAttribute("data-value")).toBe(false)
    rerender(<DatePicker aria-label="Wedding date" value="2027-12-18" locale="en-GB" />)
    const chosen = screen.getByRole("button", { name: /^Wedding date, Sat,? 18 Dec 2027$/ })
    expect(chosen.getAttribute("data-value")).toBe("2027-12-18")
  })

  test("picking a day reports the ISO date and holds it when uncontrolled", async () => {
    const seen: (string | null)[] = []
    render(
      <DatePicker
        aria-label="Date"
        defaultValue="2027-12-18"
        locale="en-GB"
        onValueChange={(v) => seen.push(v)}
      />,
    )
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /^Date/ })))
    const day = document.querySelector<HTMLElement>('td[data-value="2027-12-20"]')
    expect(day).not.toBeNull()
    await act(async () => fireEvent.click(day as HTMLElement))
    expect(seen).toEqual(["2027-12-20"])
    expect(screen.getByRole("button", { name: /^Date/ }).getAttribute("data-value")).toBe(
      "2027-12-20",
    )
  })
})

describe("TimePicker", () => {
  test("shows the value in segments and lists times that set it", async () => {
    const seen: (string | null)[] = []
    render(
      <TimePicker
        aria-label="Start time"
        defaultValue="17:00"
        hourCycle={12}
        locale="en-US"
        step={60}
        onValueChange={(v) => seen.push(v)}
      />,
    )
    const field = document.querySelector('[data-slot="time-picker"]') as HTMLElement
    expect(field.getAttribute("data-value")).toBe("17:00")
    expect(screen.getByRole("group", { name: "Start time" })).toBeTruthy()
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Choose time: Start time" })),
    )
    const options = screen.getAllByRole("button", { pressed: true })
    expect(options.map((o) => o.textContent)).toEqual(["5:00 PM"])
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "9:00 AM" })))
    expect(seen).toEqual(["09:00"])
    expect(field.getAttribute("data-value")).toBe("09:00")
  })

  test("step 0 drops the list and keeps the typed field", () => {
    render(<TimePicker aria-label="Time" step={0} />)
    expect(screen.queryByRole("button", { name: /Choose time/ })).toBeNull()
    expect(screen.getByRole("group", { name: "Time" })).toBeTruthy()
  })
})
