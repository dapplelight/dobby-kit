/**
 * Drawer and Combobox on UI SDK: open states, every close path, focus return and the
 * keyboard. Where UI SDK differs from the Base UI these ran on, MIGRATION.md says so and
 * the expectations here are UI SDK's. Swipe and motion need a real browser and are not
 * covered here.
 */
import { GlobalRegistrator } from "@happy-dom/global-registrator"

GlobalRegistrator.register()

const { act, cleanup, fireEvent, render, screen } = await import("@testing-library/react")
const { default: userEvent } = await import("@testing-library/user-event")
const { createDrawerController } = await import("@ui-sdk/react/drawer")
const D = await import("../src/components/ui/drawer")
const C = await import("../src/components/ui/combobox")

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
const tick = () => act(() => new Promise<void>((r) => setTimeout(r, 30)))
const press = async (keys: string) => {
  await u.keyboard(keys)
  await tick()
}
const slot = (name: string) => document.querySelector<HTMLElement>(`[data-slot=${name}]`)

// ---- Drawer ----

type DrawerProps = Omit<Parameters<typeof D.Drawer>[0], "children">

function Sheet(props: DrawerProps) {
  return (
    <>
      <D.Drawer {...props}>
        <D.DrawerTrigger>Open</D.DrawerTrigger>
        <D.DrawerContent>
          <D.DrawerTitle>Title</D.DrawerTitle>
          <D.DrawerDescription>Body</D.DrawerDescription>
          <input aria-label="field" />
          <D.DrawerClose>Done</D.DrawerClose>
        </D.DrawerContent>
      </D.Drawer>
      <button type="button">outside</button>
    </>
  )
}

const trigger = () => slot("drawer-trigger") as HTMLElement
const popup = () => slot("drawer-popup")
const openSheet = async () => {
  trigger().focus()
  await press("{Enter}")
}

await t("Drawer: open state, name, description and focus trap", async () => {
  render(<Sheet />)
  same("trigger starts collapsed", trigger().getAttribute("aria-expanded"), "false")
  same("trigger announces dialog popup", trigger().getAttribute("aria-haspopup"), "dialog")
  await openSheet()
  const dialog = popup() as HTMLElement
  same("a dialog", dialog.getAttribute("role"), "dialog")
  same("trigger expanded", trigger().getAttribute("aria-expanded"), "true")
  same("trigger controls the open dialog", trigger().getAttribute("aria-controls"), dialog.id)
  same(
    "named",
    document.getElementById(dialog.getAttribute("aria-labelledby") ?? "")?.textContent,
    "Title",
  )
  const description = document.getElementById(dialog.getAttribute("aria-describedby") ?? "")
  same("described", description?.textContent, "Body")
  same("title is an h2", slot("drawer-title")?.tagName, "H2")
  ok("overlay while modal", !!slot("drawer-overlay"))
  same("swipes down by default", dialog.getAttribute("data-swipe-direction"), "down")
  same("on the y axis", dialog.getAttribute("data-swipe-axis"), "y")
  ok("no handle by default", !slot("drawer-swipe-handle"))
  for (let i = 0; i < 4; i++) {
    await u.tab()
    await tick()
    ok(`Tab ${i + 1} stays inside`, dialog.contains(document.activeElement))
  }
  for (let i = 0; i < 4; i++) {
    await u.tab({ shift: true })
    await tick()
    ok(`Shift+Tab ${i + 1} stays inside`, dialog.contains(document.activeElement))
  }
})

for (const [path, close] of [
  ["Escape", () => press("{Escape}")],
  ["DrawerClose", () => u.click(screen.getByText("Done")).then(tick)],
  // Bare events: userEvent also moves focus to <body> on the press, which makes
  // happy-dom lose the return that a real browser performs.
  [
    "a press outside",
    async () => {
      const outside = slot("drawer-viewport") as HTMLElement
      fireEvent.pointerDown(outside, { pointerType: "mouse", button: 0 })
      fireEvent.mouseDown(outside)
      fireEvent.pointerUp(outside, { pointerType: "mouse", button: 0 })
      fireEvent.mouseUp(outside)
      fireEvent.click(outside)
      await tick()
    },
  ],
] as const) {
  await t(`Drawer: ${path} closes and returns focus`, async () => {
    const calls: [boolean, string][] = []
    render(<Sheet onOpenChange={(open, details) => calls.push([open, details.reason])} />)
    await openSheet()
    ok(`${path}: focus moved inside`, !!popup()?.contains(document.activeElement))
    await close()
    ok(`${path}: closed`, !popup())
    ok(`${path}: focus back on the trigger`, document.activeElement === trigger())
    const reason = { Escape: "escape-key", DrawerClose: "close-press" }[path as string]
    same(`${path}: reported`, calls, [
      [true, "trigger-press"],
      [false, reason ?? "outside-press"],
    ])
  })
}

await t("Drawer: sides, handle and snap points", async () => {
  for (const [direction, axis] of [
    ["up", "y"],
    ["left", "x"],
    ["right", "x"],
  ] as const) {
    render(<Sheet defaultOpen swipeDirection={direction} showSwipeHandle snapPoints={[0.5, 1]} />)
    await tick()
    same(`${direction}: direction`, popup()?.getAttribute("data-swipe-direction"), direction)
    same(`${direction}: axis`, popup()?.getAttribute("data-swipe-axis"), axis)
    const handle = slot("drawer-swipe-handle")
    same(`${direction}: handle hidden`, handle?.getAttribute("aria-hidden"), "true")
    ok(`${direction}: handle is no tab stop`, !!handle && !handle.hasAttribute("tabindex"))
    ok(`${direction}: snap points on the sheet`, !!popup()?.hasAttribute("data-snap-points"))
    ok(`${direction}: and the overlay`, !!slot("drawer-overlay")?.hasAttribute("data-snap-points"))
    cleanup()
  }
})

await t("Drawer: modal false leaves the page usable", async () => {
  let pressed = 0
  render(
    <>
      <Sheet modal={false} />
      <button type="button" onClick={() => pressed++}>
        page
      </button>
    </>,
  )
  await openSheet()
  ok("no overlay", !slot("drawer-overlay"))
  await u.click(screen.getByText("page"))
  same("page button works", pressed, 1)
})

await t("Drawer: controlled stays open until the app agrees", async () => {
  const calls: boolean[] = []
  render(<Sheet open onOpenChange={(open) => calls.push(open)} />)
  await tick()
  await press("{Escape}")
  ok("still open", !!popup())
  same("asked to close", calls, [false])
})

await t("Drawer: a nested drawer marks its parent and Escape closes one", async () => {
  render(
    <D.Drawer defaultOpen>
      <D.DrawerContent>
        <D.DrawerTitle>Parent</D.DrawerTitle>
        <D.Drawer>
          <D.DrawerTrigger>More</D.DrawerTrigger>
          <D.DrawerContent>
            <D.DrawerTitle>Child</D.DrawerTitle>
          </D.DrawerContent>
        </D.Drawer>
      </D.DrawerContent>
    </D.Drawer>,
  )
  await tick()
  const more = screen.getByText("More")
  more.focus()
  await press("{Enter}")
  same("two sheets open", document.querySelectorAll("[data-slot=drawer-popup]").length, 2)
  const parent = document.querySelector("[data-slot=drawer-popup]") as HTMLElement
  ok("parent marked", parent.hasAttribute("data-nested-drawer-open"))
  ok("UI SDK's own mark too", parent.hasAttribute("data-nested-open"))
  const child = document.querySelectorAll("[data-slot=drawer-popup]")[1] as HTMLElement
  ok("child marked nested", child.hasAttribute("data-nested"))
  await press("{Escape}")
  same("one left", document.querySelectorAll("[data-slot=drawer-popup]").length, 1)
  ok("parent unmarked", !parent.hasAttribute("data-nested-drawer-open"))
  ok("focus back on its trigger", document.activeElement === more)
})

await t("Drawer: focus trap holds with no tabbable stops or hidden stops", async () => {
  render(
    <>
      <D.Drawer defaultOpen>
        <D.DrawerTrigger>Open</D.DrawerTrigger>
        <D.DrawerContent>
          <D.DrawerTitle>Empty</D.DrawerTitle>
          <D.DrawerDescription>No controls</D.DrawerDescription>
          <button type="button" hidden>
            hidden control
          </button>
        </D.DrawerContent>
      </D.Drawer>
      <button type="button">outside</button>
    </>,
  )
  await tick()
  const dialog = popup() as HTMLElement
  for (let i = 0; i < 3; i++) {
    await u.tab()
    await tick()
    ok(`empty Tab ${i + 1} stays inside`, dialog.contains(document.activeElement))
  }
  for (let i = 0; i < 3; i++) {
    await u.tab({ shift: true })
    await tick()
    ok(`empty Shift+Tab ${i + 1} stays inside`, dialog.contains(document.activeElement))
  }
  cleanup()

  render(
    <>
      <D.Drawer defaultOpen>
        <D.DrawerTrigger>Open</D.DrawerTrigger>
        <D.DrawerContent>
          <D.DrawerTitle>Hidden tail</D.DrawerTitle>
          <button type="button">first</button>
          <button type="button" hidden>
            hidden last
          </button>
        </D.DrawerContent>
      </D.Drawer>
      <button type="button">outside</button>
    </>,
  )
  await tick()
  const dialog2 = popup() as HTMLElement
  for (let i = 0; i < 3; i++) {
    await u.tab()
    await tick()
    ok(`hidden-tail Tab ${i + 1} stays inside`, dialog2.contains(document.activeElement))
  }
})

await t("Drawer: custom render preserves trigger a11y and nested parent state", async () => {
  render(
    <D.Drawer>
      <D.DrawerTrigger render={<button type="button" data-custom-trigger="" />}>
        Open custom
      </D.DrawerTrigger>
      <D.DrawerContent render={<section data-custom-popup="" />}>
        <D.DrawerTitle>Parent</D.DrawerTitle>
        <D.Drawer>
          <D.DrawerTrigger>Open child</D.DrawerTrigger>
          <D.DrawerContent>
            <D.DrawerTitle>Child</D.DrawerTitle>
          </D.DrawerContent>
        </D.Drawer>
      </D.DrawerContent>
    </D.Drawer>,
  )
  const customTrigger = trigger()
  ok("custom trigger kept data attribute", customTrigger.hasAttribute("data-custom-trigger"))
  same("custom trigger starts collapsed", customTrigger.getAttribute("aria-expanded"), "false")
  same("custom trigger announces dialog", customTrigger.getAttribute("aria-haspopup"), "dialog")

  await openSheet()
  const parent = popup() as HTMLElement
  same("custom trigger expanded", customTrigger.getAttribute("aria-expanded"), "true")
  same("custom trigger controls dialog", customTrigger.getAttribute("aria-controls"), parent.id)
  same("custom popup tag", parent.tagName, "SECTION")
  ok("custom popup kept data attribute", parent.hasAttribute("data-custom-popup"))

  const childTrigger = screen.getByText("Open child")
  childTrigger.focus()
  await press("{Enter}")
  ok("custom parent marked nested open", parent.hasAttribute("data-nested-drawer-open"))
  await press("{Escape}")
  ok("custom parent unmarked on child close", !parent.hasAttribute("data-nested-drawer-open"))
  await press("{Escape}")
  same("custom trigger collapsed after close", customTrigger.getAttribute("aria-expanded"), "false")
})

await t(
  "Drawer: focus trap reaches iframe and CSS-shown hidden controls, skips display:none/visibility:hidden",
  async () => {
    render(
      <>
        <D.Drawer defaultOpen>
          <D.DrawerTrigger>Open</D.DrawerTrigger>
          <D.DrawerContent>
            <D.DrawerTitle>Embed</D.DrawerTitle>
            <iframe title="Embedded view" />
          </D.DrawerContent>
        </D.Drawer>
        <button type="button">outside</button>
      </>,
    )
    await tick()
    const dialog = popup() as HTMLElement
    const frame = dialog.querySelector("iframe") as HTMLElement
    await u.tab()
    await tick()
    ok("Tab enters iframe instead of locking on popup", document.activeElement === frame)
    await u.tab()
    await tick()
    ok("Tab from sole iframe stays inside dialog", dialog.contains(document.activeElement))
    cleanup()

    render(
      <>
        <D.Drawer defaultOpen>
          <D.DrawerTrigger>Open</D.DrawerTrigger>
          <D.DrawerContent>
            <D.DrawerTitle>Visibility</D.DrawerTitle>
            <button type="button">first</button>
            <div hidden style={{ display: "block" }}>
              <button type="button">shown-hidden</button>
            </div>
            <div style={{ display: "none" }}>
              <button type="button">display-none</button>
            </div>
            <div style={{ visibility: "hidden" }}>
              <button type="button">vis-hidden</button>
            </div>
          </D.DrawerContent>
        </D.Drawer>
        <button type="button">outside</button>
      </>,
    )
    await tick()
    const dialog2 = popup() as HTMLElement
    const first = screen.getByText("first")
    const shownHidden = screen.getByText("shown-hidden")
    first.focus()
    await u.tab()
    await tick()
    ok(
      "Tab reaches button inside [hidden] wrapper with display:block",
      document.activeElement === shownHidden,
    )
    await u.tab()
    await tick()
    ok(
      "Tab skips display:none/visibility:hidden and wraps to first",
      document.activeElement === first,
    )
    ok("focus remains inside dialog", dialog2.contains(document.activeElement))
  },
)

await t("Drawer: custom render id stays synced with trigger aria-controls", async () => {
  render(
    <D.Drawer defaultOpen>
      <D.DrawerTrigger>Open settings</D.DrawerTrigger>
      <D.DrawerContent render={<section id="settings-drawer" />}>
        <D.DrawerTitle>Settings</D.DrawerTitle>
      </D.DrawerContent>
    </D.Drawer>,
  )
  // Check immediately on initial commit (before any async microtask) as well as after tick.
  same("immediate popup id", popup()?.id, "settings-drawer")
  same(
    "immediate trigger aria-controls",
    trigger().getAttribute("aria-controls"),
    "settings-drawer",
  )
  await tick()
  same("settled popup id", popup()?.id, "settings-drawer")
  same("settled trigger aria-controls", trigger().getAttribute("aria-controls"), "settings-drawer")
})

await t(
  "Drawer: uncontrolled closed drawer syncs custom render id on open and clears on close",
  async () => {
    render(
      <D.Drawer>
        <D.DrawerTrigger>Open uncontrolled</D.DrawerTrigger>
        <D.DrawerContent render={<section id="uncontrolled-settings" />}>
          <D.DrawerTitle>Settings</D.DrawerTitle>
        </D.DrawerContent>
      </D.Drawer>,
    )
    const btn = trigger()
    same("starts collapsed", btn.getAttribute("aria-expanded"), "false")
    await openSheet()
    same("uncontrolled open popup id", popup()?.id, "uncontrolled-settings")
    same(
      "uncontrolled open trigger aria-controls",
      btn.getAttribute("aria-controls"),
      "uncontrolled-settings",
    )
    await press("{Escape}")
    same("collapsed after Escape", btn.getAttribute("aria-expanded"), "false")
    ok("popup unmounted after close", popup() === null)
  },
)

await t(
  "Drawer: popup ref stays stable across re-renders and invokes React 19 ref cleanup",
  async () => {
    let attaches = 0
    let cleanups = 0
    const callerRef = (el: HTMLElement | null) => {
      if (el) attaches++
      return () => {
        cleanups++
      }
    }
    const { rerender } = render(
      <D.Drawer open>
        <D.DrawerTrigger>Open</D.DrawerTrigger>
        <D.DrawerContent ref={callerRef} data-count="1">
          <D.DrawerTitle>Stable ref</D.DrawerTitle>
        </D.DrawerContent>
      </D.Drawer>,
    )
    await tick()
    same("attached once on mount", attaches, 1)
    same("not cleaned up while open", cleanups, 0)

    rerender(
      <D.Drawer open>
        <D.DrawerTrigger>Open</D.DrawerTrigger>
        <D.DrawerContent ref={callerRef} data-count="2">
          <D.DrawerTitle>Stable ref</D.DrawerTitle>
        </D.DrawerContent>
      </D.Drawer>,
    )
    await tick()
    same("still attached only once after re-render", attaches, 1)
    same("cleanup not triggered on unrelated re-render", cleanups, 0)

    rerender(
      <D.Drawer open={false}>
        <D.DrawerTrigger>Open</D.DrawerTrigger>
        <D.DrawerContent ref={callerRef} data-count="2">
          <D.DrawerTitle>Stable ref</D.DrawerTitle>
        </D.DrawerContent>
      </D.Drawer>,
    )
    await tick()
    same("React 19 ref cleanup invoked on close", cleanups, 1)
  },
)

await t(
  "Drawer: controller-linked trigger inside an open drawer uses target drawer aria-controls",
  async () => {
    const targetController = createDrawerController()
    render(
      <>
        <D.Drawer defaultOpen>
          <D.DrawerTrigger>Open outer</D.DrawerTrigger>
          <D.DrawerContent render={<section id="outer-drawer" />}>
            <D.DrawerTitle>Outer</D.DrawerTitle>
            <D.DrawerTrigger controller={targetController}>Open target</D.DrawerTrigger>
          </D.DrawerContent>
        </D.Drawer>
        <D.Drawer controller={targetController}>
          <D.DrawerContent render={<section id="target-drawer" />}>
            <D.DrawerTitle>Target</D.DrawerTitle>
          </D.DrawerContent>
        </D.Drawer>
      </>,
    )
    await tick()
    const targetTrigger = screen.getByRole("button", { name: "Open target" })
    ok(
      "closed controller trigger does not borrow outer drawer id",
      targetTrigger.getAttribute("aria-controls") !== "outer-drawer",
    )
    await u.click(targetTrigger)
    await tick()
    same(
      "open controller trigger controls target drawer id",
      targetTrigger.getAttribute("aria-controls"),
      "target-drawer",
    )
    same("open controller trigger expanded", targetTrigger.getAttribute("aria-expanded"), "true")
  },
)

// ---- Combobox ----

const fruit = ["Apple", "Banana", "Cherry"]
type BoxProps = { defaultValue?: string; name?: string }

const list = (
  <C.ComboboxContent>
    <C.ComboboxEmpty>No fruit.</C.ComboboxEmpty>
    <C.ComboboxList>
      {(item: string) => (
        <C.ComboboxItem key={item} value={item}>
          {item}
        </C.ComboboxItem>
      )}
    </C.ComboboxList>
  </C.ComboboxContent>
)

const around = (children: React.ReactNode) => (
  <form>
    {children}
    <button type="button">after</button>
  </form>
)

const single = (props: BoxProps = {}) =>
  around(
    <C.Combobox items={fruit} {...props}>
      <C.ComboboxInput aria-label="Fruit" />
      {list}
    </C.Combobox>,
  )

const multiple = (removeLabel?: string, showRemove = false) =>
  around(
    <C.Combobox items={fruit} multiple name="fruit" defaultValue={["Banana", "Cherry"]}>
      <C.ComboboxChips>
        <C.ComboboxValue>
          {(values: string[]) =>
            values.map((v) => (
              <C.ComboboxChip key={v} showRemove={showRemove} removeLabel={removeLabel}>
                {v}
              </C.ComboboxChip>
            ))
          }
        </C.ComboboxValue>
        <C.ComboboxChipsInput aria-label="Fruit" />
      </C.ComboboxChips>
      {list}
    </C.Combobox>,
  )

const input = () => screen.getByRole("combobox", { name: "Fruit" }) as HTMLInputElement
const expanded = () => input().getAttribute("aria-expanded") === "true"
const highlighted = () =>
  document.querySelector("[role=option][data-highlighted]")?.textContent ?? null
const chips = () =>
  [...document.querySelectorAll("[data-slot=combobox-chip]")].map((e) => e.textContent)
const focusInput = async () => {
  input().focus()
  await tick()
}

await t("Combobox: arrows pass through the input between last and first", async () => {
  render(single())
  await focusInput()
  const seen: (string | null)[] = []
  for (let i = 0; i < 5; i++) {
    await press("{ArrowDown}")
    seen.push(highlighted())
  }
  for (let i = 0; i < 2; i++) {
    await press("{ArrowUp}")
    seen.push(highlighted())
  }
  // UI SDK wraps straight from the last item to the first; Base UI passed through the input.
  same("down and up", seen, ["Apple", "Banana", "Cherry", "Apple", "Banana", "Apple", "Cherry"])
  ok("focus stayed on the input", document.activeElement === input())
})

await t("Combobox: typing filters, Enter selects and closes, focus stays", async () => {
  render(single({ name: "fruit" }))
  await focusInput()
  await press("an")
  ok("typing opens", expanded())
  same(
    "filtered",
    screen.getAllByRole("option").map((e) => e.textContent),
    ["Banana"],
  )
  same("nothing highlighted while typing", highlighted(), null)
  await press("{ArrowDown}{Enter}")
  ok("closed", !expanded())
  same("text", input().value, "Banana")
  ok("focus on the input", document.activeElement === input())
  same("submits under name", new FormData(input().form as HTMLFormElement).get("fruit"), "Banana")
  await press("{ArrowDown}")
  // UI SDK highlights the first item on opening, not the selected one.
  same("reopens on the first item", highlighted(), "Apple")
  same(
    "selected",
    screen.getByRole("option", { name: "Banana" }).getAttribute("aria-selected"),
    "true",
  )
})

await t("Combobox: Enter with nothing highlighted leaves the list open", async () => {
  render(single())
  await focusInput()
  await press("an{Enter}")
  ok("still open", expanded())
  same("text kept", input().value, "an")
})

await t("Combobox: Escape closes and reverts, a second Escape keeps the value", async () => {
  render(single({ defaultValue: "Banana" }))
  await focusInput()
  await press("{Backspace}{Backspace}")
  same("edited", input().value, "Bana")
  await press("{Escape}")
  ok("closed", !expanded())
  same("reverted", input().value, "Banana")
  await press("{Escape}")
  same("kept", input().value, "Banana")
})

await t("Combobox: Tab and an outside press close and revert the text", async () => {
  for (const [path, leave] of [
    ["Tab", () => u.tab()],
    ["outside", () => u.click(screen.getByText("after"))],
  ] as const) {
    render(single({ defaultValue: "Banana" }))
    await focusInput()
    await press("{Backspace}")
    await leave()
    await tick()
    ok(`${path}: closed`, !expanded())
    same(`${path}: reverted`, input().value, "Banana")
    // The chevron button is out of the tab order; a press lands where it was aimed.
    ok(`${path}: focus moved on`, document.activeElement === screen.getByText("after"))
    cleanup()
  }
})

await t("Combobox: clicking an item chooses it and keeps focus", async () => {
  render(single())
  await u.click(input())
  await tick()
  await u.click(screen.getByRole("option", { name: "Cherry" }))
  await tick()
  ok("closed", !expanded())
  same("text", input().value, "Cherry")
  ok("focus on the input", document.activeElement === input())
})

await t("Combobox: empty text", async () => {
  render(single())
  await focusInput()
  await press("zzz")
  ok("empty message", !!slot("combobox-empty")?.textContent?.startsWith("No fruit."))
  same("no options", screen.queryAllByRole("option").length, 0)
  ok("message marked empty", !!slot("combobox-empty")?.hasAttribute("data-empty"))
})

await t("Combobox: a popup with its own input", async () => {
  render(
    around(
      <C.Combobox items={fruit} defaultValue="Apple">
        <C.ComboboxTrigger aria-label="Pick">
          <C.ComboboxValue />
        </C.ComboboxTrigger>
        <C.ComboboxContent>
          <C.ComboboxInput autoFocus aria-label="Search" showTrigger={false} />
          <C.ComboboxList>
            {(item: string) => (
              <C.ComboboxItem key={item} value={item}>
                {item}
              </C.ComboboxItem>
            )}
          </C.ComboboxList>
        </C.ComboboxContent>
      </C.Combobox>,
    ),
  )
  const button = slot("combobox-trigger") as HTMLElement
  button.focus()
  await press("{Enter}")
  ok("opens", !!slot("combobox-content"))
  await press("{Escape}")
  ok("Escape closes", !slot("combobox-content"))
  // UI SDK leaves moving focus to the app (its recipe uses autoFocus and onOpenChangeComplete).
})

await t("Combobox: chips by keyboard", async () => {
  render(multiple())
  await focusInput()
  const focused = () => document.activeElement?.textContent || document.activeElement?.tagName
  const seen: unknown[] = []
  for (const key of ["{ArrowLeft}", "{ArrowLeft}", "{ArrowRight}", "{ArrowRight}"]) {
    await press(key)
    seen.push(focused())
  }
  same("arrows move among chips", seen, ["Cherry", "Banana", "Cherry", "INPUT"])
  await press("{Backspace}")
  same("Backspace removes the last", chips(), ["Banana"])
  await press("{ArrowDown}")
  await press("{Enter}")
  ok("stays open after choosing", expanded())
  same("added", chips().length, 2)
  await press("{Escape}")
  same("first Escape only closes", [expanded(), chips().length], [false, 2])
  await press("{Escape}")
  same("second Escape keeps them", chips().length, 2)
})

await t("Combobox: the chip remove button has a name", async () => {
  const { unmount } = render(multiple(undefined, true))
  same("default", screen.getAllByRole("button", { name: "Remove" }).length, 2)
  await u.click(screen.getAllByRole("button", { name: "Remove" })[0] as HTMLElement)
  await tick()
  same("removes its chip", chips(), ["Cherry"])
  unmount()
  render(multiple("Take out", true))
  same("overridable", screen.getAllByRole("button", { name: "Take out" }).length, 2)
})

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
