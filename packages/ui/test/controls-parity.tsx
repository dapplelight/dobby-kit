/**
 * Switch and Progress on UI SDK: keyboard, state attributes, form data and
 * reset. Every expected value was captured from the Base UI versions of these
 * components, so a difference here is a change an app would see.
 */
import { GlobalRegistrator } from "@happy-dom/global-registrator"

GlobalRegistrator.register()

const { cleanup, render, screen } = await import("@testing-library/react")
const { default: userEvent } = await import("@testing-library/user-event")
const { Switch } = await import("../src/components/ui/switch")
const { Progress, ProgressLabel, ProgressTrack, ProgressIndicator, ProgressValue } = await import(
  "../src/components/ui/progress"
)
const { RatioProgress, PrivacyMaskProvider } = await import("../src/components/ui/privacy-mask")

let pass = 0,
  fail = 0
const ok = (n: string, c: boolean, d: unknown = "") => {
  c ? (pass++, console.log("  PASS", n)) : (fail++, console.log("  FAIL", n, d))
}
async function t(name: string, fn: () => void | Promise<void>) {
  try {
    await fn()
  } catch (e) {
    ok(`${name} (threw: ${(e as Error).message.split("\n")[0]})`, false)
  } finally {
    cleanup()
  }
}
const same = (n: string, got: unknown, want: unknown) =>
  ok(n, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}`)

const u = userEvent.setup()
const sw = () => screen.getByRole("switch")
const fields = (form: HTMLFormElement) => [...new FormData(form)]

// ---- Switch ----

await t("Switch: Space, Enter and click each toggle once", async () => {
  const calls: unknown[][] = []
  render(<Switch aria-label="s" onCheckedChange={(...a) => calls.push(a)} />)
  sw().focus()
  await u.keyboard(" ")
  same("Space on", sw().getAttribute("aria-checked"), "true")
  await u.keyboard("{Enter}")
  same("Enter off", sw().getAttribute("aria-checked"), "false")
  await u.click(sw())
  same("click on", sw().getAttribute("aria-checked"), "true")
  same("one call per toggle, a boolean first", calls, [[true], [false], [true]])
})

await t("Switch: Enter toggles and does not submit its form", async () => {
  let submitted = 0
  render(
    <form
      onSubmit={(e) => {
        e.preventDefault()
        submitted++
      }}
    >
      <Switch aria-label="s" name="n" />
    </form>,
  )
  sw().focus()
  await u.keyboard("{Enter}")
  same("toggled", sw().getAttribute("aria-checked"), "true")
  same("not submitted", submitted, 0)
})

await t("Switch: a keydown handler still runs on Enter and Space", async () => {
  const keys: string[] = []
  render(<Switch aria-label="s" onKeyDown={(e) => keys.push(e.key)} />)
  sw().focus()
  await u.keyboard("{Enter} ")
  same("handler saw both", keys, ["Enter", " "])
  same("two toggles", sw().getAttribute("aria-checked"), "false")
})

await t("Switch: a label for its id toggles it, and names it", async () => {
  render(
    <>
      <label htmlFor="sw">Email alerts</label>
      <Switch id="sw" />
    </>,
  )
  same("name", screen.getByRole("switch", { name: "Email alerts" }).id, "sw")
  await u.click(screen.getByText("Email alerts"))
  same("on", sw().getAttribute("aria-checked"), "true")
})

await t("Switch: disabled ignores click, Space and Enter", async () => {
  const calls: boolean[] = []
  render(<Switch aria-label="s" disabled defaultChecked onCheckedChange={(c) => calls.push(c)} />)
  await u.click(sw())
  sw().focus()
  await u.keyboard(" {Enter}")
  same("still on", sw().getAttribute("aria-checked"), "true")
  same("no calls", calls, [])
  ok("data-disabled", sw().hasAttribute("data-disabled"))
  ok("aria-disabled", sw().getAttribute("aria-disabled") === "true")
})

await t("Switch: state attributes on the switch and its thumb", () => {
  const { unmount } = render(<Switch aria-label="s" size="sm" />)
  const thumb = () => sw().querySelector("[data-slot=switch-thumb]") as HTMLElement
  same("role", sw().getAttribute("role"), "switch")
  same("slot", sw().getAttribute("data-slot"), "switch")
  same("size", sw().getAttribute("data-size"), "sm")
  ok(
    "off: data-unchecked on both",
    sw().hasAttribute("data-unchecked") && thumb().hasAttribute("data-unchecked"),
  )
  ok(
    "off: no data-checked",
    !sw().hasAttribute("data-checked") && !thumb().hasAttribute("data-checked"),
  )
  unmount()
  render(<Switch aria-label="s" defaultChecked disabled required />)
  same("default size", sw().getAttribute("data-size"), "default")
  ok(
    "on: data-checked on both",
    sw().hasAttribute("data-checked") && thumb().hasAttribute("data-checked"),
  )
  ok(
    "data-disabled and data-required on both",
    [sw(), thumb()].every(
      (e) => e.hasAttribute("data-disabled") && e.hasAttribute("data-required"),
    ),
  )
  same("aria-required", sw().getAttribute("aria-required"), "true")
})

await t("Switch: class strings and className are kept", () => {
  render(<Switch aria-label="s" className="extra" />)
  const c = sw().className
  ok(
    "size classes",
    c.includes("data-[size=default]:h-[18.4px]") && c.includes("data-[size=sm]:w-[24px]"),
  )
  ok("hit area", c.includes("after:-inset-x-3"))
  ok("invalid ring", c.includes("aria-invalid:ring-destructive/20"))
  ok("className last", c.endsWith(" extra"))
})

await t(
  "Switch: aria-invalid, aria-describedby, onBlur and id reach the focusable control",
  async () => {
    let blurs = 0
    render(<Switch id="x" aria-invalid aria-describedby="d" onBlur={() => blurs++} />)
    same("id", sw().id, "x")
    same("aria-invalid", sw().getAttribute("aria-invalid"), "true")
    same("aria-describedby", sw().getAttribute("aria-describedby"), "d")
    sw().focus()
    ok("focusable", document.activeElement === sw())
    sw().blur()
    same("blur", blurs, 1)
  },
)

await t("Switch: controlled value follows the prop", async () => {
  render(<Switch aria-label="s" checked onCheckedChange={() => {}} />)
  await u.click(sw())
  same("stays on until the parent changes it", sw().getAttribute("aria-checked"), "true")
})

await t("Switch: form data", async () => {
  const { container } = render(
    <form>
      <Switch aria-label="a" name="a" />
      <Switch aria-label="b" name="b" defaultChecked value="yes" />
      <Switch aria-label="c" defaultChecked />
      <button type="reset">reset</button>
    </form>,
  )
  const form = container.querySelector("form") as HTMLFormElement
  same("checked submits its value, off submits nothing, no name submits nothing", fields(form), [
    ["b", "yes"],
  ])
  await u.click(screen.getByRole("switch", { name: "a" }))
  same("on submits 'on'", fields(form), [
    ["a", "on"],
    ["b", "yes"],
  ])
  await u.click(screen.getByRole("switch", { name: "b" }))
  same("off leaves the form", fields(form), [["a", "on"]])
  await u.click(screen.getByText("reset"))
  same("reset restores the defaults", fields(form), [["b", "yes"]])
  same(
    "reset restores aria-checked",
    screen.getByRole("switch", { name: "a" }).getAttribute("aria-checked"),
    "false",
  )
})

await t("Switch: uncheckedValue, readOnly, disabled and required in a form", async () => {
  const { container } = render(
    <form>
      <Switch aria-label="u" name="u" uncheckedValue="no" />
      <Switch aria-label="r" name="r" readOnly defaultChecked />
      <Switch aria-label="d" name="d" disabled uncheckedValue="no" />
      <Switch aria-label="q" name="q" required />
    </form>,
  )
  const form = container.querySelector("form") as HTMLFormElement
  same("off submits uncheckedValue; disabled submits nothing", fields(form), [
    ["u", "no"],
    ["r", "on"],
  ])
  await u.click(screen.getByRole("switch", { name: "u" }))
  same("on submits 'on'", fields(form), [
    ["u", "on"],
    ["r", "on"],
  ])
  await u.click(screen.getByRole("switch", { name: "r" }))
  same(
    "readOnly stays on",
    screen.getByRole("switch", { name: "r" }).getAttribute("aria-checked"),
    "true",
  )
  ok("required and off blocks submission", !form.checkValidity())
  await u.click(screen.getByRole("switch", { name: "q" }))
  ok("required and on lets it through", form.checkValidity())
})

// ---- Progress ----

const bar = () => screen.getByRole("progressbar")
const attrs = (el: Element, names: string[]) => names.map((n) => el.getAttribute(n))
const ARIA = ["aria-valuenow", "aria-valuemin", "aria-valuemax", "aria-valuetext"]

await t("Progress: values, out of range and indeterminate", () => {
  const want: [number | null | undefined, (string | null)[], string][] = [
    [0, ["0", "0", "100", "0%"], "data-progressing"],
    [40, ["40", "0", "100", "40%"], "data-progressing"],
    [100, ["100", "0", "100", "100%"], "data-complete"],
    [150, ["100", "0", "100", "100%"], "data-complete"],
    [-5, ["0", "0", "100", "0%"], "data-progressing"],
    [null, [null, "0", "100", "indeterminate progress"], "data-indeterminate"],
    [undefined, [null, "0", "100", "indeterminate progress"], "data-indeterminate"],
    [Number.NaN, [null, "0", "100", "indeterminate progress"], "data-indeterminate"],
  ]
  for (const [value, aria, state] of want) {
    render(<Progress value={value as number} aria-label="p" />)
    same(`${value}: aria`, attrs(bar(), ARIA), aria)
    ok(
      `${value}: ${state} on root, track and indicator`,
      [bar(), ...bar().querySelectorAll("[data-slot^=progress-]")].every((e) =>
        e.hasAttribute(state),
      ),
    )
    cleanup()
  }
})

await t("Progress: indicator width, and none while indeterminate", () => {
  render(<Progress value={40} aria-label="p" />)
  same(
    "width",
    (document.querySelector("[data-slot=progress-indicator]") as HTMLElement).style.width,
    "40%",
  )
  cleanup()
  render(<Progress value={null} aria-label="p" />)
  same(
    "no width",
    (document.querySelector("[data-slot=progress-indicator]") as HTMLElement).style.width,
    "",
  )
})

await t("Progress: custom min and max", () => {
  render(<Progress value={3} min={0} max={5} aria-label="p" />)
  same("aria", attrs(bar(), ARIA), ["3", "0", "5", "60%"])
  same(
    "width",
    (document.querySelector("[data-slot=progress-indicator]") as HTMLElement).style.width,
    "60%",
  )
})

await t("Progress: DOM order, slots and classes", () => {
  render(
    <Progress value={64} className="extra">
      <ProgressLabel className="min-w-0 flex-1 truncate">A very long label</ProgressLabel>
      <ProgressValue />
    </Progress>,
  )
  same(
    "children, then track holding the indicator",
    [...bar().children].map((e) => e.getAttribute("data-slot")),
    ["progress-label", "progress-value", "progress-track"],
  )
  same(
    "indicator inside track",
    bar().querySelector("[data-slot=progress-track] > [data-slot=progress-indicator]") !== null,
    true,
  )
  same("root slot", bar().getAttribute("data-slot"), "progress")
  ok("root classes", bar().className === "flex flex-wrap gap-3 extra")
  const label = bar().querySelector("[data-slot=progress-label]") as HTMLElement
  ok("label keeps its classes", label.className === "text-sm font-medium min-w-0 flex-1 truncate")
  same("label is presentational", label.getAttribute("role"), "presentation")
  const value = bar().querySelector("[data-slot=progress-value]") as HTMLElement
  ok("value right-aligned", value.className === "ml-auto text-sm text-text-muted tabular-nums")
  same("value is hidden from screen readers", value.getAttribute("aria-hidden"), "true")
  same("default text", value.textContent, "64%")
})

await t("Progress: ProgressValue render function gets (formattedValue, value)", () => {
  const seen: unknown[][] = []
  const spy = (...a: unknown[]) => (seen.push(a), "x")
  render(
    <>
      <Progress value={40} aria-label="a">
        <ProgressValue>{spy}</ProgressValue>
      </Progress>
      <Progress value={null} aria-label="b">
        <ProgressValue>{spy}</ProgressValue>
      </Progress>
      <Progress value={3} max={5} aria-label="c">
        <ProgressValue>{(_, v) => `${v} of 5`}</ProgressValue>
      </Progress>
    </>,
  )
  same("arguments", seen, [
    ["40%", 40],
    ["indeterminate", null],
  ])
  ok("custom text", screen.getByText("3 of 5") !== null)
})

await t("Progress: aria-valuetext and getAriaValueText", () => {
  render(
    <>
      <Progress value={4} aria-valuetext="4 of 10" aria-label="a" />
      <Progress value={4} getAriaValueText={(f, v) => `${f}/${v}`} aria-label="b" />
      <Progress value={4} aria-valuetext="wins" getAriaValueText={() => "loses"} aria-label="c" />
    </>,
  )
  const [a, b, c] = screen.getAllByRole("progressbar")
  same(
    "aria-valuetext",
    [a, b, c].map((e) => e?.getAttribute("aria-valuetext")),
    ["4 of 10", "4%/4", "wins"],
  )
})

await t("Progress: a name from aria-label, or from its label", () => {
  render(
    <>
      <Progress value={55} aria-label="Track only" />
      <Progress value={55}>
        <ProgressLabel>Storage used</ProgressLabel>
      </Progress>
    </>,
  )
  ok("aria-label", screen.getByRole("progressbar", { name: "Track only" }) !== null)
  ok("label", screen.getByRole("progressbar", { name: "Storage used" }) !== null)
})

await t("Progress: class and attribute overrides on parts reach the DOM", () => {
  render(
    <Progress
      value={20}
      data-tone="warn"
      aria-label="p"
      className="[&_[data-slot=progress-track]]:h-2"
    >
      <ProgressTrack className="t">
        <ProgressIndicator className="i" />
      </ProgressTrack>
    </Progress>,
  )
  same("data attribute", bar().getAttribute("data-tone"), "warn")
  ok(
    "track class",
    (document.querySelector("[data-slot=progress-track].t") as HTMLElement).className.endsWith(
      " t",
    ),
  )
  ok(
    "indicator class",
    (document.querySelector("[data-slot=progress-indicator].i") as HTMLElement).className.endsWith(
      " i",
    ),
  )
})

await t("RatioProgress: masked sits at 0 and says so", () => {
  render(
    <PrivacyMaskProvider defaultMasked>
      <RatioProgress value={70} aria-label="p" />
    </PrivacyMaskProvider>,
  )
  same("masked", bar().getAttribute("data-masked"), "true")
  same("value", bar().getAttribute("aria-valuenow"), "0")
})

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
