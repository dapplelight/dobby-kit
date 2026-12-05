/**
 * LogView: follows new lines, stops following once scrolled up (jump button
 * shows), search marks every match with a count, Esc clears, copy all.
 */
import { GlobalRegistrator } from "@happy-dom/global-registrator"

GlobalRegistrator.register()

const { cleanup, fireEvent, render, screen } = await import("@testing-library/react")
const { default: userEvent } = await import("@testing-library/user-event")
const { LogView } = await import("../src/components/ui/log-view")

let pass = 0,
  fail = 0
const ok = (n: string, c: boolean, d: unknown = "") => {
  c ? (pass++, console.log("  PASS", n)) : (fail++, console.log("  FAIL", n, d))
}
async function t(name: string, fn: () => Promise<void> | void) {
  try {
    await fn()
  } catch (e) {
    ok(`${name} (threw: ${(e as Error).message.split("\n")[0]})`, false)
  } finally {
    cleanup()
  }
}

const LINES = [
  { time: "09:00:01", level: "info" as const, text: "kettle warming up" },
  { time: "09:00:02", text: "kettle at 80 degrees" },
  { time: "09:00:03", level: "error" as const, text: "kettle lid open (3s), kettle paused" },
]

/** happy-dom has no layout: give the body a fake 1000px tall content in a 200px box. */
function fakeLayout(el: HTMLElement, height = 1000) {
  Object.defineProperty(el, "scrollHeight", { configurable: true, get: () => height })
  Object.defineProperty(el, "clientHeight", { configurable: true, get: () => 200 })
}

await t("follows new lines, stops after scrolling up", () => {
  const { container, rerender } = render(<LogView lines={LINES.slice(0, 1)} />)
  const body = container.querySelector("[data-slot=log-view-body]") as HTMLElement
  const jumpBtn = () => container.querySelector("[data-slot=log-view-jump]") as HTMLElement
  fakeLayout(body)
  rerender(<LogView lines={LINES.slice(0, 2)} />)
  ok("scrolled to the bottom on a new line", body.scrollTop === 1000, body.scrollTop)
  ok("following", container.querySelector("[data-following]") !== null)
  ok("jump button hidden", jumpBtn().dataset.state === "hidden")

  body.scrollTop = 100
  fireEvent.scroll(body)
  ok("jump button shows after scrolling up", jumpBtn().dataset.state === "visible")
  ok("no longer following", container.querySelector("[data-following]") === null)
  fakeLayout(body, 1200)
  rerender(<LogView lines={LINES} />)
  ok("a new line does not pull the reader down", body.scrollTop === 100, body.scrollTop)
  ok("third line rendered", container.querySelectorAll("[data-slot=log-view-line]").length === 3)
  ok("level on the row", container.querySelectorAll("[data-level=error]").length === 1)
})

await t("follow=false never scrolls by itself", () => {
  const { container, rerender } = render(<LogView lines={LINES.slice(0, 1)} follow={false} />)
  const body = container.querySelector("[data-slot=log-view-body]") as HTMLElement
  fakeLayout(body)
  rerender(<LogView lines={LINES} follow={false} />)
  ok("stays at the top", body.scrollTop === 0, body.scrollTop)
  ok(
    "jump button offered",
    (container.querySelector("[data-slot=log-view-jump]") as HTMLElement).dataset.state ===
      "visible",
  )
})

await t("search marks every match and counts them; Esc clears", async () => {
  const user = userEvent.setup()
  const { container } = render(<LogView lines={LINES} />)
  const input = screen.getByRole("textbox", { name: "Search log" })
  await user.type(input, "KETTLE")
  ok("4 marks (case-insensitive)", container.querySelectorAll("mark").length === 4)
  ok("count says 4 matches", !!screen.getByText("4 matches"))
  await user.clear(input)
  await user.type(input, "(3s)")
  ok("regex characters are literal", screen.getByText("1 match") && true)
  await user.keyboard("{Escape}")
  ok("Esc clears", (input as HTMLInputElement).value === "")
  ok("no marks left", container.querySelectorAll("mark").length === 0)
  await user.type(input, "teapot")
  ok("no matches", !!screen.getByText("No matches"))
})

await t('"/" focuses search', async () => {
  const user = userEvent.setup()
  render(<LogView lines={LINES} />)
  await user.keyboard("/")
  ok("search focused", document.activeElement === screen.getByRole("textbox"))
})

await t("copy puts the whole log on the clipboard", async () => {
  const written: string[] = []
  const user = userEvent.setup()
  // After setup: user-event installs its own clipboard stub.
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (s: string) => void written.push(s) },
  })
  render(<LogView lines={["plain line", ...LINES]} />)
  await user.click(screen.getByRole("button", { name: "Copy log" }))
  ok(
    "whole log, times kept",
    written[0] ===
      "plain line\n09:00:01 kettle warming up\n09:00:02 kettle at 80 degrees\n09:00:03 kettle lid open (3s), kettle paused",
    written,
  )
  ok("shows copied", !!(await screen.findByRole("button", { name: "Copied" })))
})

console.log(`\nlog-view: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
