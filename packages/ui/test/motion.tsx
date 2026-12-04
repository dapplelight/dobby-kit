/**
 * HoldButton and the motion behaviours (kit-ui/behaviors) mounted in happy-dom:
 * a full hold fires once, an early release does not, Space holds too; reorder,
 * swipe, presence and the number roll keep their contracts.
 */
import { GlobalRegistrator } from "@happy-dom/global-registrator"

GlobalRegistrator.register()

const { act, cleanup, fireEvent, render, screen } = await import("@testing-library/react")
const { useState } = await import("react")
const { HoldButton, HOLD_MS } = await import("../src/components/ui/hold-button")
const { NumberRoll, usePresence, useReorder, useRowSlide, useSwipeActions } = await import(
  "../src/behaviors/index"
)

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

// Fake timers: bindHold schedules through window.setTimeout, so swap it for a
// clock the test advances.
let now = 0
let timers: { id: number; at: number; fn: () => void }[] = []
let nextId = 1
const realSet = window.setTimeout
const realClear = window.clearTimeout
function useFakeTimers() {
  now = 0
  timers = []
  window.setTimeout = ((fn: () => void, ms = 0) => {
    const id = nextId++
    timers.push({ id, at: now + ms, fn })
    return id
  }) as typeof window.setTimeout
  window.clearTimeout = ((id: number) => {
    timers = timers.filter((x) => x.id !== id)
  }) as typeof window.clearTimeout
}
function useRealTimers() {
  window.setTimeout = realSet
  window.clearTimeout = realClear
}
function advance(ms: number) {
  const until = now + ms
  for (;;) {
    timers.sort((a, b) => a.at - b.at)
    const due = timers[0]
    if (!due || due.at > until) break
    timers.shift()
    now = due.at
    act(() => due.fn())
  }
  now = until
}
const down = (el: Element) =>
  fireEvent.pointerDown(el, { pointerId: 1, button: 0, isPrimary: true, pointerType: "mouse" })
const up = (el: Element) =>
  fireEvent.pointerUp(el, { pointerId: 1, button: 0, isPrimary: true, pointerType: "mouse" })

await t("HoldButton: a full hold fires once and shows done", () => {
  useFakeTimers()
  let fired = 0
  render(<HoldButton onConfirm={() => fired++}>Hold to delete</HoldButton>)
  const button = screen.getByRole("button")
  ok("default hold is 1200ms", HOLD_MS === 1200)
  down(button)
  ok("pressing sets data-holding", button.hasAttribute("data-holding"))
  ok("--hold-delay is holdMs", button.style.getPropertyValue("--hold-delay") === "1200ms")
  advance(1199)
  ok("not fired before holdMs", fired === 0)
  advance(1)
  up(button)
  ok("fired once at holdMs", fired === 1, fired)
  ok("shows the done state", button.hasAttribute("data-done") && /Done/.test(button.textContent ?? ""))
  down(button)
  advance(2000)
  up(button)
  ok("a second hold after done does nothing", fired === 1, fired)
  useRealTimers()
})

await t("HoldButton: early release does not fire", () => {
  useFakeTimers()
  let fired = 0
  render(
    <HoldButton holdMs={500} onConfirm={() => fired++}>
      Hold
    </HoldButton>,
  )
  const button = screen.getByRole("button")
  down(button)
  advance(300)
  up(button)
  advance(1000)
  ok("released early: nothing fired", fired === 0, fired)
  ok("released early: fill drains (no data-holding)", !button.hasAttribute("data-holding"))
  useRealTimers()
})

await t("HoldButton: Space held then released works like a press", () => {
  useFakeTimers()
  let fired = 0
  render(<HoldButton onConfirm={() => fired++}>Hold</HoldButton>)
  const button = screen.getByRole("button")
  button.focus()
  fireEvent.keyDown(button, { key: " " })
  ok("Space sets data-holding", button.hasAttribute("data-holding"))
  advance(1200)
  fireEvent.keyUp(button, { key: " " })
  ok("Space hold fired once", fired === 1, fired)
  useRealTimers()
})

await t("HoldButton: disabled never fires", () => {
  useFakeTimers()
  let fired = 0
  render(
    <HoldButton disabled onConfirm={() => fired++}>
      Hold
    </HoldButton>,
  )
  const button = screen.getByRole("button")
  down(button)
  advance(2000)
  up(button)
  ok("disabled: nothing fired", fired === 0)
  useRealTimers()
})

await t("useReorder: Alt+Down moves a row and reports the order", () => {
  const seen: string[][] = []
  function List() {
    const [order, setOrder] = useState(["a", "b", "c"])
    const reorder = useReorder({
      order,
      onOrderChange: (next) => {
        seen.push(next)
        setOrder(next)
      },
    })
    const slide = useRowSlide(reorder.order)
    return (
      <ul>
        {reorder.order.map((key) => {
          const { ref, ...item } = reorder.itemProps(key)
          return (
            <li
              key={key}
              tabIndex={0}
              data-testid={key}
              {...item}
              ref={(el) => {
                slide(key)(el)
                return ref(el)
              }}
            >
              {key}
              <button type="button" aria-label={`Move ${key}`} {...reorder.handleProps(key)} />
            </li>
          )
        })}
      </ul>
    )
  }
  render(<List />)
  const a = screen.getByTestId("a")
  a.focus()
  fireEvent.keyDown(a, { key: "ArrowDown", altKey: true })
  ok("order after Alt+Down", seen.at(-1)?.join() === "b,a,c", seen)
  const items = [...document.querySelectorAll("li")].map((li) => li.dataset.testid).join()
  ok("rows render in the new order", items === "b,a,c", items)
  fireEvent.keyDown(screen.getByTestId("b"), { key: "ArrowUp", altKey: true })
  ok("Alt+Up at the top stays put", seen.length === 1, seen)
  fireEvent.keyDown(screen.getByTestId("c"), { key: "ArrowDown" })
  ok("a plain arrow does not move", seen.length === 1)
})

await t("useReorder: the handle lifts with Space and drops with Space", () => {
  const seen: string[][] = []
  function List() {
    const [order, setOrder] = useState(["a", "b", "c"])
    const reorder = useReorder({ order, onOrderChange: (n) => (seen.push(n), setOrder(n)) })
    return (
      <ul>
        {reorder.order.map((key) => (
          <li key={key} {...reorder.itemProps(key)}>
            {key}
            <button type="button" aria-label={`Move ${key}`} {...reorder.handleProps(key)} />
          </li>
        ))}
      </ul>
    )
  }
  render(<List />)
  const handle = screen.getByLabelText("Move a")
  handle.focus()
  fireEvent.keyDown(handle, { key: " " })
  ok("lifted row has data-moving", handle.closest("li")?.hasAttribute("data-moving") === true)
  fireEvent.keyDown(screen.getByLabelText("Move a"), { key: "ArrowDown" })
  fireEvent.keyDown(screen.getByLabelText("Move a"), { key: " " })
  ok("dropped one place down", seen.at(-1)?.join() === "b,a,c", seen)
})

await t("useSwipeActions: hidden actions are inert until shown", () => {
  let api: ReturnType<typeof useSwipeActions> | undefined
  function Row() {
    const swipe = useSwipeActions()
    api = swipe
    return (
      <div {...swipe.rowProps("r1")} tabIndex={0}>
        <div {...swipe.actionsProps("r1", "end")} data-testid="end">
          <button type="button">Archive</button>
        </div>
        <div {...swipe.contentProps("r1")} data-testid="content">
          Invoice
        </div>
      </div>
    )
  }
  render(<Row />)
  // happy-dom has no layout; the SDK opens a side only as wide as its actions.
  screen.getByTestId("end").getBoundingClientRect = () => ({ width: 96 }) as DOMRect
  ok("end actions start inert", screen.getByTestId("end").inert === true)
  act(() => {
    api?.show("r1", "end")
  })
  ok("open reports the row", api?.open?.key === "r1" && api.open.side === "end", api?.open)
  ok("shown actions are not inert", screen.getByTestId("end").inert === false)
  ok(
    "content slides by the actions' width",
    screen.getByTestId("content").style.translate === "-96px 0",
    screen.getByTestId("content").style.translate,
  )
  act(() => {
    api?.close()
  })
  ok("close clears open", api?.open === null)
})

await t("usePresence: stays mounted until the exit ends, then unmounts", async () => {
  function Panel({ open }: { open: boolean }) {
    const p = usePresence(open)
    return p.mounted ? (
      <div ref={p.ref} data-testid="panel">
        Hi
      </div>
    ) : null
  }
  const { rerender } = render(<Panel open={false} />)
  ok("closed: not mounted", !screen.queryByTestId("panel"))
  rerender(<Panel open />)
  ok("open: mounted", !!screen.queryByTestId("panel"))
  rerender(<Panel open={false} />)
  await act(() => new Promise((r) => realSet(r, 50)))
  ok("closed again: unmounted after the exit", !screen.queryByTestId("panel"))
})

await t("NumberRoll: readers hear the text; each digit column sits on its value", () => {
  const { rerender } = render(<NumberRoll value={1234} format={(n) => `₹${n}`} />)
  ok("sr text", screen.getByText("₹1234").className.includes("sr-only"))
  const digits = () =>
    [...document.querySelectorAll<HTMLElement>("[data-slot=number-roll-digit]")].map(
      (d) => d.style.transform,
    )
  ok("four digit columns", digits().length === 4)
  ok("last column shows 4", digits()[3] === "translateY(-40%)", digits())
  rerender(<NumberRoll value={1239} format={(n) => `₹${n}`} />)
  ok("last column rolls to 9", digits()[3] === "translateY(-90%)", digits())
})

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
