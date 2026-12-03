/**
 * Keyboard and screen-reader parity for Checkbox, Popover, DropdownMenu and
 * Tooltip. Written against the Radix versions first, so a move to UI SDK has
 * to pass the same checks: roles, aria attributes, focus, keys, and the
 * data-state values that apps style against.
 */
import { GlobalRegistrator } from "@happy-dom/global-registrator"

GlobalRegistrator.register()

const { act, cleanup, render, screen } = await import("@testing-library/react")
const { default: userEvent } = await import("@testing-library/user-event")
const { createRef, useState } = await import("react")
const { Checkbox } = await import("../src/components/ui/checkbox")
const { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } = await import(
  "../src/components/ui/popover"
)
const { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } = await import(
  "../src/components/ui/tooltip"
)
const {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} = await import("../src/components/ui/dropdown-menu")

let pass = 0,
  fail = 0
// While `probing`, a failed check throws instead of counting, so waitFor can retry it.
let probing = false
const ok = (n: string, c: boolean, d: unknown = "") => {
  if (probing) {
    if (!c) throw new Error(n)
    return
  }
  c ? (pass++, console.log("  PASS", n)) : (fail++, console.log("  FAIL", n, d))
}
/** Retry a callback of `ok` checks until they all hold (or time runs out), then count them once. */
async function waitFor(fn: () => unknown, opts: { timeout?: number } = {}) {
  const end = Date.now() + (opts.timeout ?? 1500)
  for (;;) {
    probing = true
    try {
      await fn()
      break
    } catch {
      if (Date.now() > end) break
    } finally {
      probing = false
    }
    await act(async () => {
      await new Promise((r) => setTimeout(r, 25))
    })
  }
  await fn()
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
const attr = (el: Element, a: string) => el.getAttribute(a)
const user = () => userEvent.setup()

// --- Checkbox ---
await t("Checkbox", async () => {
  const seen: unknown[] = []
  const u = user()
  render(
    <>
      <Checkbox id="terms" onCheckedChange={(v) => seen.push(v)} />
      <label htmlFor="terms">Accept terms</label>
      <Checkbox aria-label="Always on" disabled defaultChecked />
      <Checkbox aria-label="Mixed" checked="indeterminate" />
    </>,
  )
  const box = screen.getByRole("checkbox", { name: "Accept terms" })
  ok("Checkbox: role and label name", !!box)
  ok("Checkbox: unchecked aria-checked=false", attr(box, "aria-checked") === "false")
  ok("Checkbox: unchecked data-state", attr(box, "data-state") === "unchecked")
  await u.tab()
  ok("Checkbox: Tab focuses it", document.activeElement === box)
  await u.keyboard(" ")
  ok("Checkbox: Space checks", attr(box, "aria-checked") === "true" && seen.join() === "true")
  ok("Checkbox: checked data-state", attr(box, "data-state") === "checked")
  await u.keyboard(" ")
  ok("Checkbox: Space unchecks", attr(box, "aria-checked") === "false")
  await u.click(box)
  ok("Checkbox: click checks", attr(box, "aria-checked") === "true")
  ok("Checkbox: onCheckedChange got true, false, true", seen.join() === "true,false,true", seen)
  const off = screen.getByRole("checkbox", { name: "Always on" })
  ok(
    "Checkbox: disabled is exposed",
    off.hasAttribute("disabled") && attr(off, "data-disabled") !== null,
  )
  ok("Checkbox: disabled stays checked", attr(off, "aria-checked") === "true")
  await u.click(off)
  ok("Checkbox: disabled ignores clicks", attr(off, "aria-checked") === "true")
  const mixed = screen.getByRole("checkbox", { name: "Mixed" })
  ok("Checkbox: indeterminate aria-checked=mixed", attr(mixed, "aria-checked") === "mixed")
  ok("Checkbox: indeterminate data-state", attr(mixed, "data-state") === "indeterminate")
})

await t("Checkbox in a form", async () => {
  let got: string | null = null
  const u = user()
  render(
    <form
      onSubmit={(e) => {
        e.preventDefault()
        got = String(new FormData(e.currentTarget).get("agree"))
      }}
    >
      <Checkbox name="agree" value="yes" aria-label="Agree" />
      <button type="submit">Send</button>
    </form>,
  )
  await u.click(screen.getByRole("checkbox", { name: "Agree" }))
  await u.click(screen.getByRole("button", { name: "Send" }))
  ok("Checkbox: takes part in a form", got === "yes", got)
})

await t("Checkbox controlled", async () => {
  function App() {
    const [v, setV] = useState(false)
    return <Checkbox aria-label="Ctl" checked={v} onCheckedChange={(x) => setV(x === true)} />
  }
  render(<App />)
  const box = screen.getByRole("checkbox", { name: "Ctl" })
  await user().click(box)
  ok("Checkbox: controlled follows state", attr(box, "aria-checked") === "true")
})

// --- Tooltip ---
await t("Tooltip", async () => {
  const u = user()
  render(
    <TooltipProvider>
      <button type="button">Before</button>
      <Tooltip>
        <TooltipTrigger>Save</TooltipTrigger>
        <TooltipContent>Saves your work</TooltipContent>
      </Tooltip>
    </TooltipProvider>,
  )
  const trigger = screen.getByRole("button", { name: "Save" })
  ok("Tooltip: closed at first", !screen.queryByRole("tooltip"))
  ok("Tooltip: closed data-state", attr(trigger, "data-state") === "closed")
  await u.tab()
  await u.tab()
  ok("Tooltip: Tab reaches the trigger", document.activeElement === trigger)
  const tip = await screen.findByRole("tooltip", {}, { timeout: 2000 })
  ok("Tooltip: focus opens it with role=tooltip", !!tip)
  ok(
    "Tooltip: text is exposed",
    tip.textContent?.includes("Saves your work") === true,
    tip.textContent,
  )
  ok(
    "Tooltip: trigger is described by it",
    (attr(trigger, "aria-describedby") ?? "")
      .split(" ")
      .some((id) => id && !!document.getElementById(id)),
    attr(trigger, "aria-describedby"),
  )
  ok(
    "Tooltip: trigger data-state",
    /open/.test(attr(trigger, "data-state") ?? ""),
    attr(trigger, "data-state"),
  )
  await u.keyboard("{Escape}")
  await waitFor(() => ok("Tooltip: Escape closes it", !screen.queryByRole("tooltip")), {
    timeout: 2000,
  })
  await u.tab()
  await u.tab({ shift: true })
  await screen.findByRole("tooltip", {}, { timeout: 2000 })
  await u.tab()
  await waitFor(() => ok("Tooltip: blur closes it", !screen.queryByRole("tooltip")), {
    timeout: 2000,
  })
})

await t("Tooltip hover", async () => {
  const u = user()
  render(
    <TooltipProvider delayDuration={0}>
      <Tooltip>
        <TooltipTrigger>Hover</TooltipTrigger>
        <TooltipContent>Hover tip</TooltipContent>
      </Tooltip>
    </TooltipProvider>,
  )
  await u.hover(screen.getByRole("button", { name: "Hover" }))
  ok("Tooltip: hover opens it", !!(await screen.findByRole("tooltip", {}, { timeout: 2000 })))
  await u.unhover(screen.getByRole("button", { name: "Hover" }))
  await u.hover(document.body)
  await act(async () => {
    const away = { bubbles: true, clientX: 900, clientY: 900, pointerType: "mouse" }
    document.body.dispatchEvent(new PointerEvent("pointermove", away))
    screen
      .getByRole("button", { name: "Hover" })
      .dispatchEvent(new PointerEvent("pointerleave", away))
    document.body.dispatchEvent(new PointerEvent("pointermove", away))
  })
  await waitFor(() => ok("Tooltip: leaving closes it", !screen.queryByRole("tooltip")), {
    timeout: 2000,
  })
})

// --- Popover ---
await t("Popover", async () => {
  const u = user()
  const states: boolean[] = []
  render(
    <>
      <Popover onOpenChange={(o) => states.push(o)}>
        <PopoverTrigger>Filters</PopoverTrigger>
        <PopoverContent aria-label="Filter options">
          <button type="button">Apply</button>
        </PopoverContent>
      </Popover>
      <button type="button">Outside</button>
    </>,
  )
  const trigger = screen.getByRole("button", { name: "Filters" })
  ok("Popover: trigger aria-expanded=false", attr(trigger, "aria-expanded") === "false")
  ok("Popover: trigger aria-haspopup=dialog", attr(trigger, "aria-haspopup") === "dialog")
  ok("Popover: trigger data-state closed", attr(trigger, "data-state") === "closed")
  ok("Popover: content not rendered while closed", !screen.queryByRole("dialog"))
  await u.tab()
  ok("Popover: Tab focuses trigger", document.activeElement === trigger)
  await u.keyboard("{Enter}")
  const dialog = await screen.findByRole("dialog")
  ok("Popover: Enter opens a dialog", !!dialog)
  ok("Popover: dialog has its label", attr(dialog, "aria-label") === "Filter options")
  ok("Popover: trigger aria-expanded=true", attr(trigger, "aria-expanded") === "true")
  ok(
    "Popover: trigger controls the content",
    attr(trigger, "aria-controls") === dialog.id && !!dialog.id,
    attr(trigger, "aria-controls"),
  )
  ok("Popover: content data-state open", attr(dialog, "data-state") === "open")
  ok(
    "Popover: content data-side present",
    ["top", "bottom", "left", "right"].includes(attr(dialog, "data-side") ?? ""),
    attr(dialog, "data-side"),
  )
  await waitFor(
    () => ok("Popover: focus moves into the content", dialog.contains(document.activeElement)),
    { timeout: 1000 },
  )
  await u.keyboard("{Escape}")
  await waitFor(() => ok("Popover: Escape closes it", !screen.queryByRole("dialog")), {
    timeout: 1000,
  })
  ok("Popover: Escape returns focus to the trigger", document.activeElement === trigger)
  await u.keyboard(" ")
  await screen.findByRole("dialog")
  ok("Popover: Space opens it", true)
  await u.click(screen.getByRole("button", { name: "Outside" }))
  await waitFor(() => ok("Popover: outside click closes it", !screen.queryByRole("dialog")), {
    timeout: 1000,
  })
  ok(
    "Popover: onOpenChange saw open, close, open, close",
    states.join() === "true,false,true,false",
    states,
  )
})

await t("PopoverAnchor asChild", async () => {
  const own = createRef<HTMLInputElement>()
  const calls: string[] = []
  render(
    <Popover>
      <PopoverAnchor
        asChild
        className="w-full"
        style={{ color: "red", top: 1 }}
        onClick={() => calls.push("anchor")}
      >
        <input
          ref={own}
          aria-label="Search"
          className="flex"
          style={{ top: 2 }}
          onClick={() => calls.push("child")}
        />
      </PopoverAnchor>
    </Popover>,
  )
  const input = screen.getByRole("textbox", { name: "Search" })
  ok("Anchor: child ref kept", own.current === input, own.current)
  ok(
    "Anchor: classNames merged",
    input.classList.contains("flex") && input.classList.contains("w-full"),
    input.className,
  )
  ok(
    "Anchor: styles merged, child wins",
    input.style.color === "red" && input.style.top === "2px",
    input.getAttribute("style"),
  )
  await user().click(input)
  ok("Anchor: both handlers run, child first", calls.join() === "child,anchor", calls)
  cleanup()
  // an inline ref is a new function every render; it must not loop the anchor state
  let node: HTMLElement | null = null
  const view = () => (
    <Popover defaultOpen>
      <PopoverAnchor asChild>
        <div
          ref={(el) => {
            node = el
          }}
        >
          Anchor
        </div>
      </PopoverAnchor>
      <PopoverContent aria-label="Anchored">Body</PopoverContent>
    </Popover>
  )
  const { rerender } = render(view())
  rerender(view())
  await screen.findByRole("dialog")
  ok("Anchor: inline child ref kept across renders", node === screen.getByText("Anchor"), node)
})

// --- DropdownMenu ---
function Menu({ onPick }: { onPick?: (s: string) => void }) {
  const [on, setOn] = useState(false)
  const [r, setR] = useState("a")
  return (
    <DropdownMenu>
      <DropdownMenuTrigger>Options</DropdownMenuTrigger>
      <DropdownMenuContent aria-label="Options menu">
        <DropdownMenuLabel>Account</DropdownMenuLabel>
        <DropdownMenuItem onSelect={() => onPick?.("profile")}>Profile</DropdownMenuItem>
        <DropdownMenuItem disabled onSelect={() => onPick?.("billing")}>
          Billing
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuCheckboxItem checked={on} onCheckedChange={setOn}>
          Show hidden
        </DropdownMenuCheckboxItem>
        <DropdownMenuRadioGroup value={r} onValueChange={setR}>
          <DropdownMenuRadioItem value="a">Alpha</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="b">Beta</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>More</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuItem onSelect={() => onPick?.("export")}>Export</DropdownMenuItem>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

await t("DropdownMenu keyboard", async () => {
  const u = user()
  const picked: string[] = []
  render(<Menu onPick={(s) => picked.push(s)} />)
  const trigger = screen.getByRole("button", { name: "Options" })
  ok("Menu: trigger aria-haspopup=menu", attr(trigger, "aria-haspopup") === "menu")
  ok("Menu: trigger aria-expanded=false", attr(trigger, "aria-expanded") === "false")
  ok("Menu: trigger data-state closed", attr(trigger, "data-state") === "closed")
  ok("Menu: closed renders no menu", !screen.queryByRole("menu"))
  await u.tab()
  await u.keyboard("{Enter}")
  const menu = await screen.findByRole("menu")
  ok("Menu: Enter opens a menu", !!menu)
  ok("Menu: menu has its label", attr(menu, "aria-label") === "Options menu")
  ok("Menu: trigger aria-expanded=true", attr(trigger, "aria-expanded") === "true")
  ok("Menu: trigger data-state open", attr(trigger, "data-state") === "open")
  ok("Menu: content data-state open", attr(menu, "data-state") === "open")
  ok(
    "Menu: content data-side present",
    ["top", "bottom", "left", "right"].includes(attr(menu, "data-side") ?? ""),
  )
  await waitFor(
    () => ok("Menu: focus moves into the menu", menu.contains(document.activeElement)),
    { timeout: 1000 },
  )
  const items = screen.getAllByRole("menuitem")
  ok(
    "Menu: items have role=menuitem",
    items.map((i) => i.textContent).join() === "Profile,Billing,More",
    items.map((i) => i.textContent),
  )
  ok(
    "Menu: disabled item has aria-disabled",
    attr(screen.getByRole("menuitem", { name: "Billing" }), "aria-disabled") === "true",
  )
  ok(
    "Menu: disabled item has data-disabled",
    screen.getByRole("menuitem", { name: "Billing" }).hasAttribute("data-disabled"),
  )
  ok("Menu: checkbox item role", !!screen.getByRole("menuitemcheckbox", { name: "Show hidden" }))
  ok("Menu: radio items role", screen.getAllByRole("menuitemradio").length === 2)
  ok("Menu: separator role", !!screen.getByRole("separator"))
  ok(
    "Menu: radio aria-checked",
    attr(screen.getByRole("menuitemradio", { name: "Alpha" }), "aria-checked") === "true" &&
      attr(screen.getByRole("menuitemradio", { name: "Beta" }), "aria-checked") === "false",
  )
  ok(
    "Menu: checkbox aria-checked=false",
    attr(screen.getByRole("menuitemcheckbox"), "aria-checked") === "false",
  )
  ok(
    "Menu: checked data-state",
    attr(screen.getByRole("menuitemradio", { name: "Alpha" }), "data-state") === "checked" &&
      attr(screen.getByRole("menuitemcheckbox"), "data-state") === "unchecked",
  )
  // keyboard: the first item gets focus on key-open
  await waitFor(() =>
    ok(
      "Menu: Enter-open focuses first item",
      document.activeElement?.textContent === "Profile",
      document.activeElement?.textContent,
    ),
  )
  ok(
    "Menu: focused item data-highlighted",
    document.activeElement?.hasAttribute("data-highlighted") === true,
  )
  await u.keyboard("{ArrowDown}")
  ok(
    "Menu: ArrowDown skips the disabled item",
    document.activeElement?.textContent === "Show hidden",
    document.activeElement?.textContent,
  )
  await u.keyboard("{ArrowDown}")
  ok("Menu: ArrowDown moves on", document.activeElement?.textContent === "Alpha")
  await u.keyboard("{ArrowUp}")
  ok("Menu: ArrowUp moves back", document.activeElement?.textContent === "Show hidden")
  await u.keyboard("{End}")
  ok(
    "Menu: End goes to last",
    document.activeElement?.textContent === "More",
    document.activeElement?.textContent,
  )
  await u.keyboard("{Home}")
  ok("Menu: Home goes to first", document.activeElement?.textContent === "Profile")
  await u.keyboard("{ArrowUp}")
  ok(
    "Menu: ArrowUp stops at the first item (no loop)",
    document.activeElement?.textContent === "Profile",
    document.activeElement?.textContent,
  )
  await u.keyboard("{Enter}")
  ok("Menu: Enter selects and calls onSelect", picked.join() === "profile", picked)
  await waitFor(() => ok("Menu: selecting closes it", !screen.queryByRole("menu")))
  ok("Menu: focus returns to the trigger", document.activeElement === trigger)
})

await t("DropdownMenu more keys", async () => {
  const u = user()
  const picked: string[] = []
  render(<Menu onPick={(s) => picked.push(s)} />)
  const trigger = screen.getByRole("button", { name: "Options" })
  trigger.focus()
  await u.keyboard("{ArrowDown}")
  await screen.findByRole("menu")
  ok("Menu: ArrowDown on trigger opens it", attr(trigger, "aria-expanded") === "true")
  await u.keyboard("{Escape}")
  await waitFor(() => ok("Menu: Escape closes it", !screen.queryByRole("menu")))
  ok("Menu: Escape returns focus to trigger", document.activeElement === trigger)
  await u.keyboard("{ArrowDown}")
  await screen.findByRole("menu")
  await u.keyboard("{ArrowDown}")
  await u.keyboard(" ")
  ok("Menu: Space on a checkbox item closes the menu", !screen.queryByRole("menu"))
  trigger.focus()
  await u.keyboard("{Enter}")
  await screen.findByRole("menu")
  ok(
    "Menu: Space on a checkbox item checked it",
    attr(screen.getByRole("menuitemcheckbox"), "aria-checked") === "true",
  )
})

await t("DropdownMenu checkbox + radio stay or close", async () => {
  const u = user()
  render(<Menu />)
  await u.click(screen.getByRole("button", { name: "Options" }))
  await screen.findByRole("menu")
  await u.click(screen.getByRole("menuitemradio", { name: "Beta" }))
  await waitFor(() => ok("Menu: picking a radio closes the menu", !screen.queryByRole("menu")))
  await waitFor(
    () =>
      document.body.style.pointerEvents !== "none" ||
      (() => {
        throw new Error("locked")
      })(),
  )
  await u.click(screen.getByRole("button", { name: "Options" }))
  await screen.findByRole("menu")
  ok(
    "Menu: radio choice kept",
    attr(screen.getByRole("menuitemradio", { name: "Beta" }), "aria-checked") === "true",
  )
  await u.click(screen.getByRole("menuitemcheckbox", { name: "Show hidden" }))
  await waitFor(
    () =>
      document.body.style.pointerEvents !== "none" ||
      (() => {
        throw new Error("locked")
      })(),
  )
  await u.click(screen.getByRole("button", { name: "Options" }))
  await screen.findByRole("menu")
  ok(
    "Menu: checkbox choice kept",
    attr(screen.getByRole("menuitemcheckbox"), "aria-checked") === "true",
  )
  await userEvent.setup({ pointerEventsCheck: 0 }).click(document.body)
  await waitFor(() => ok("Menu: outside click closes it", !screen.queryByRole("menu")))
})

await t("DropdownMenu submenu", async () => {
  const u = user()
  const picked: string[] = []
  render(<Menu onPick={(s) => picked.push(s)} />)
  screen.getByRole("button", { name: "Options" }).focus()
  await u.keyboard("{Enter}")
  await screen.findByRole("menu")
  const more = screen.getByRole("menuitem", { name: "More" })
  ok("Submenu: trigger aria-haspopup=menu", attr(more, "aria-haspopup") === "menu")
  ok("Submenu: trigger aria-expanded=false", attr(more, "aria-expanded") === "false")
  more.focus()
  await u.keyboard("{ArrowRight}")
  await waitFor(() => ok("Submenu: ArrowRight opens it", screen.getAllByRole("menu").length === 2))
  ok("Submenu: trigger aria-expanded=true", attr(more, "aria-expanded") === "true")
  await waitFor(() =>
    ok(
      "Submenu: focus moves in",
      document.activeElement?.textContent === "Export",
      document.activeElement?.textContent,
    ),
  )
  await u.keyboard("{ArrowLeft}")
  await waitFor(() =>
    ok("Submenu: ArrowLeft closes only the submenu", screen.getAllByRole("menu").length === 1),
  )
  ok("Submenu: focus returns to its trigger", document.activeElement === more)
})

await t("DropdownMenu type-ahead", async () => {
  const u = user()
  render(<Menu />)
  screen.getByRole("button", { name: "Options" }).focus()
  await u.keyboard("{Enter}")
  await screen.findByRole("menu")
  await u.keyboard("m")
  await waitFor(() =>
    ok(
      "Menu: typing a letter jumps to the match",
      document.activeElement?.textContent === "More",
      document.activeElement?.textContent,
    ),
  )
})

await t("DropdownMenu disabled items keep their props", async () => {
  const seen: string[] = []
  const refs: Record<string, Element | null> = {}
  const log = () => seen.push("fired")
  render(
    <DropdownMenu defaultOpen>
      <DropdownMenuTrigger>Options</DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem
          disabled
          aria-label="Delete invoice"
          id="del"
          data-testid="del"
          title="Admins only"
          style={{ color: "red" }}
          ref={(el) => {
            if (el) refs.item = el
          }}
          onClick={log}
          onSelect={log}
        >
          x
        </DropdownMenuItem>
        <DropdownMenuCheckboxItem disabled id="box" data-testid="box" onClick={log}>
          Box
        </DropdownMenuCheckboxItem>
        <DropdownMenuRadioGroup value="a">
          <DropdownMenuRadioItem value="a" disabled id="radio" title="Locked" onClick={log}>
            Radio
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <DropdownMenuItem disabled asChild className="outer">
          <a href="/billing" id="link" className="inner" onClick={log}>
            Billing
          </a>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>,
  )
  const del = await screen.findByRole("menuitem", { name: "Delete invoice" })
  ok(
    "Menu disabled: id, test id, title, style, ref",
    del.id === "del" &&
      attr(del, "data-testid") === "del" &&
      attr(del, "title") === "Admins only" &&
      (del as HTMLElement).style.color === "red" &&
      refs.item === del,
    del.outerHTML,
  )
  const box = screen.getByTestId("box")
  ok("Menu disabled: checkbox keeps id", box.id === "box", box.outerHTML)
  const radio = screen.getByRole("menuitemradio")
  ok("Menu disabled: radio keeps id and title", radio.id === "radio" && !!attr(radio, "title"))
  const link = screen.getByRole("menuitem", { name: "Billing" })
  ok("Menu disabled asChild: the link is the item", link.tagName === "A" && link.id === "link")
  ok(
    "Menu disabled asChild: disabled attributes and both classes",
    attr(link, "aria-disabled") === "true" &&
      link.hasAttribute("data-disabled") &&
      attr(link, "tabindex") === "-1" &&
      link.classList.contains("inner") &&
      link.classList.contains("outer"),
    link.outerHTML,
  )
  const click = new MouseEvent("click", { bubbles: true, cancelable: true })
  await act(async () => {
    link.dispatchEvent(click)
    for (const el of [del, box, radio]) (el as HTMLElement).click()
  })
  ok("Menu disabled asChild: default action blocked", click.defaultPrevented)
  ok("Menu disabled: no handler fires", seen.length === 0, seen)
})

await t("DropdownMenu focused item that becomes disabled", async () => {
  for (const [role, Item] of [
    ["menuitem", DropdownMenuItem],
    ["menuitemcheckbox", DropdownMenuCheckboxItem],
    ["menuitemradio", DropdownMenuRadioItem],
  ] as const) {
    function App() {
      const [busy, setBusy] = useState(false)
      const item = (
        <Item
          value="save"
          disabled={busy}
          {...(role === "menuitem"
            ? {
                onSelect: (e: Event) => {
                  e.preventDefault()
                  setBusy(true)
                },
              }
            : role === "menuitemcheckbox"
              ? { closeOnSelect: false, onCheckedChange: () => setBusy(true) }
              : { closeOnSelect: false })}
        >
          Save
        </Item>
      )
      return (
        <DropdownMenu>
          <DropdownMenuTrigger>Options</DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem>First</DropdownMenuItem>
            {role === "menuitemradio" ? (
              <DropdownMenuRadioGroup onValueChange={() => setBusy(true)}>
                {item}
              </DropdownMenuRadioGroup>
            ) : (
              item
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )
    }
    const u = user()
    render(<App />)
    screen.getByRole("button", { name: "Options" }).focus()
    await u.keyboard("{Enter}")
    const menu = await screen.findByRole("menu")
    await waitFor(() => ok(`${role}: opened`, document.activeElement?.textContent === "First"))
    await u.keyboard("{ArrowDown}")
    await u.keyboard("{Enter}")
    await waitFor(() =>
      ok(
        `${role}: disabled`,
        attr(screen.getByRole(role, { name: "Save" }), "aria-disabled") === "true",
      ),
    )
    ok(
      `${role}: focus stays in the menu`,
      menu.contains(document.activeElement),
      document.activeElement?.tagName,
    )
    await u.keyboard("{ArrowDown}")
    ok(`${role}: arrows still work`, document.activeElement?.textContent === "First")
    cleanup()
  }
})

await t("DropdownMenu indeterminate checkbox item", async () => {
  const seen: unknown[] = []
  render(
    <DropdownMenu defaultOpen>
      <DropdownMenuTrigger>Options</DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuCheckboxItem
          checked="indeterminate"
          closeOnSelect={false}
          onCheckedChange={(v) => seen.push(v)}
        >
          All columns
        </DropdownMenuCheckboxItem>
        <DropdownMenuCheckboxItem checked="indeterminate" disabled>
          Locked columns
        </DropdownMenuCheckboxItem>
      </DropdownMenuContent>
    </DropdownMenu>,
  )
  for (const name of ["All columns", "Locked columns"]) {
    const item = await screen.findByRole("menuitemcheckbox", { name })
    ok(`${name}: aria-checked=mixed`, attr(item, "aria-checked") === "mixed", item.outerHTML)
    ok(`${name}: data-state=indeterminate`, attr(item, "data-state") === "indeterminate")
    ok(`${name}: shows the indicator`, !!item.querySelector("svg"), item.outerHTML)
  }
  await user().click(screen.getByRole("menuitemcheckbox", { name: "All columns" }))
  ok("Menu: choosing a mixed item checks it", seen.join() === "true", seen)
})

await t("DropdownMenu alignment", async () => {
  for (const [align, want] of [
    [undefined, "center"],
    ["start", "start"],
    ["end", "end"],
  ] as const) {
    render(
      <DropdownMenu defaultOpen>
        <DropdownMenuTrigger>Options</DropdownMenuTrigger>
        <DropdownMenuContent align={align}>
          <DropdownMenuItem>One</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>,
    )
    const menu = await screen.findByRole("menu")
    await waitFor(() =>
      ok(
        `Menu: align ${align ?? "default"} is ${want}`,
        attr(menu, "data-align") === want,
        attr(menu, "data-align"),
      ),
    )
    cleanup()
  }
})

await t("DropdownMenu disabled item keeps its shortcut", async () => {
  render(
    <DropdownMenu defaultOpen>
      <DropdownMenuTrigger>Options</DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem shortcut="shift+k">On</DropdownMenuItem>
        <DropdownMenuItem shortcut="shift+k" disabled>
          Off
        </DropdownMenuItem>
        <DropdownMenuItem shortcut="shift+k" disabled asChild>
          <a href="/x">Invoices</a>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>,
  )
  await screen.findByRole("menu")
  const [on, off, link] = screen.getAllByRole("menuitem") as unknown as [Element, Element, Element]
  const keys = (on.textContent ?? "").slice("On".length)
  ok("Menu: enabled item shows its shortcut", keys.length > 0, on.outerHTML)
  ok("Menu: disabled item shows its shortcut", off.textContent === `Off${keys}`, off.outerHTML)
  ok(
    "Menu: disabled item keeps aria-keyshortcuts",
    attr(off, "aria-keyshortcuts") === attr(on, "aria-keyshortcuts"),
    off.outerHTML,
  )
  ok(
    "Menu: disabled link shows its shortcut",
    link.textContent === `Invoices${keys}`,
    link.outerHTML,
  )
})

// Focus must not move when a disabled toggle leaves the focused node alone.
await t("DropdownMenu another item becomes disabled", async () => {
  function App({ busy }: { busy: boolean }) {
    return (
      <DropdownMenu defaultOpen>
        <DropdownMenuTrigger>Options</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>Keep</DropdownMenuItem>
          <DropdownMenuItem disabled={busy}>Other</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    )
  }
  const view = render(<App busy={false} />)
  const keep = await screen.findByRole("menuitem", { name: "Keep" })
  await act(async () => keep.focus())
  view.rerender(<App busy />)
  ok("Menu: focus stays on an untouched item", document.activeElement === keep)
})

console.log(`\n${pass} passed, ${fail} failed`)
await GlobalRegistrator.unregister()
if (fail) throw new Error(`${fail} failed`)
