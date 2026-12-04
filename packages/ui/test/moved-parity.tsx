/**
 * Button, Input, Tabs and Slider on UI SDK: what apps get from each, including where it
 * differs from the Base UI they ran on (MIGRATION.md lists every difference).
 */
import { GlobalRegistrator } from "@happy-dom/global-registrator"

GlobalRegistrator.register()

const { act, cleanup, render, screen } = await import("@testing-library/react")
const { default: userEvent } = await import("@testing-library/user-event")
const { Button } = await import("../src/components/ui/button")
const { Input } = await import("../src/components/ui/input")
const F = await import("../src/components/ui/field")
const G = await import("../src/components/ui/input-group")
const { Slider } = await import("../src/components/ui/slider")
const T = await import("../src/components/ui/tabs")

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
const slot = (name: string) => document.querySelector(`[data-slot=${name}]`) as HTMLElement
/** Every attribute but `class`, sorted. */
const attrs = (el: Element) =>
  Object.fromEntries(
    [...el.attributes]
      .filter((a) => a.name !== "class")
      .map((a) => [a.name, a.value] as const)
      .sort(([a], [b]) => a.localeCompare(b)),
  )

// ---- Button ----

await t("Button: markup", () => {
  render(<Button>go</Button>)
  same("enabled", attrs(slot("button")), { "data-slot": "button", tabindex: "0", type: "button" })
})

await t("Button: a disabled fieldset adds no state attribute", async () => {
  render(
    <fieldset disabled>
      <Button>go</Button>
    </fieldset>,
  )
  await tick()
  same("attributes", attrs(slot("button")), {
    "data-slot": "button",
    tabindex: "0",
    type: "button",
  })
})

await t("Button: an onClick that returns a Promise does not hold the button", async () => {
  let calls = 0
  const onClick = () => {
    calls++
    return new Promise<void>(() => {})
  }
  render(<Button onClick={onClick}>go</Button>)
  await u.click(slot("button"))
  await u.click(slot("button"))
  same("presses", calls, 2)
})

await t("Button: a link acts as a button, Space included", async () => {
  let calls = 0
  render(
    <Button
      nativeButton={false}
      render={<a href="#x">Read the guide</a>}
      onClick={(e) => {
        e.preventDefault()
        calls++
      }}
    />,
  )
  same("role", slot("button").getAttribute("role"), "button")
  slot("button").focus()
  await press(" ")
  same("Space", calls, 1)
})

// ---- Input ----

await t("Input: joins a Field by itself", async () => {
  render(
    <F.Field>
      <F.FieldLabel>Name</F.FieldLabel>
      <Input />
      <F.FieldDescription>help</F.FieldDescription>
    </F.Field>,
  )
  const input = screen.getByLabelText("Name")
  same("described once", input.getAttribute("aria-describedby")?.split(" ").length, 1)
  same("description text", screen.getByText("help").id, input.getAttribute("aria-describedby"))
})

await t("Input: FieldControl renders it without listing the description twice", () => {
  render(
    <F.Field>
      <F.FieldLabel>Email</F.FieldLabel>
      <F.FieldControl type="email" />
      <F.FieldDescription>help</F.FieldDescription>
    </F.Field>,
  )
  const input = slot("field-control") as HTMLInputElement
  same("type", input.type, "email")
  same("described once", input.getAttribute("aria-describedby")?.split(" ").length, 1)
})

await t("Input: in an InputGroup, controlled", async () => {
  render(
    <G.InputGroup>
      <G.InputGroupInput aria-label="Amount" type="number" value="5" onChange={() => {}} />
    </G.InputGroup>,
  )
  const input = screen.getByLabelText("Amount") as HTMLInputElement
  same("slot", input.getAttribute("data-slot"), "input-group-control")
  same("value", input.value, "5")
})

// ---- Tabs ----

const tabs = (props: object = {}) => (
  <T.Tabs defaultValue="a" {...props}>
    <T.TabsList aria-label="Letters">
      <T.TabsTrigger value="a">A</T.TabsTrigger>
      <T.TabsTrigger value="b" disabled>
        B
      </T.TabsTrigger>
      <T.TabsTrigger value="c">C</T.TabsTrigger>
    </T.TabsList>
    <T.TabsContent value="a">panel a</T.TabsContent>
    <T.TabsContent value="c">panel c</T.TabsContent>
  </T.Tabs>
)

await t(
  "Tabs: arrows focus, Enter selects (manual by default), a disabled tab takes focus",
  async () => {
    const calls: [string | null, string][] = []
    render(
      tabs({
        onValueChange: (v: string | null, d: { reason: string }) => calls.push([v, d.reason]),
      }),
    )
    await tick()
    same("selected by default", screen.getByText("A").getAttribute("aria-selected"), "true")
    same("data-active", slot("tabs-trigger")?.hasAttribute("data-active"), true)
    screen.getByText("A").focus()
    await press("{ArrowRight}")
    same("a disabled tab can be focused", document.activeElement?.textContent, "B")
    await press("{ArrowRight}")
    same("focus", document.activeElement?.textContent, "C")
    same("not selected yet", screen.getByText("C").getAttribute("aria-selected"), "false")
    await press("{Enter}")
    same("selected", screen.getByText("C").getAttribute("aria-selected"), "true")
    same("one change", calls.length, 1)
    same("value", calls[0]?.[0], "c")
    same("shown", screen.getByText("panel c").textContent, "panel c")
    same("slots", [slot("tabs-list") && 1, slot("tabs-content") && 1], [1, 1])
  },
)

await t("Tabs: activation=automatic selects on arrow", async () => {
  render(tabs({ activation: "automatic" }))
  await tick()
  screen.getByText("A").focus()
  await press("{ArrowRight}{ArrowRight}")
  same("selected", screen.getByText("C").getAttribute("aria-selected"), "true")
})

await t("Tabs: loop wraps, loop=false stops", async () => {
  render(tabs())
  await tick()
  screen.getByText("C").focus()
  await press("{ArrowRight}")
  same("wraps", document.activeElement?.textContent, "A")
  cleanup()
  render(tabs({ loop: false }))
  await tick()
  screen.getByText("C").focus()
  await press("{ArrowRight}")
  same("stops", document.activeElement?.textContent, "C")
})

// ---- Slider ----

await t("Slider: a number is one thumb, an array one per number, a range submits start/end", () => {
  render(<Slider defaultValue={30} aria-label="One" name="one" />)
  same("one thumb", document.querySelectorAll("[data-slot=slider-thumb]").length, 1)
  cleanup()
  render(<Slider defaultValue={[20, 80]} name="range" />)
  same("two thumbs", document.querySelectorAll("[data-slot=slider-thumb]").length, 2)
  same(
    "submitted",
    document.querySelector<HTMLInputElement>("[data-slot=slider-input]")?.value,
    "20/80",
  )
})

await t("Slider: onValueCommitted runs when a key press ends", async () => {
  const committed: unknown[] = []
  render(
    <Slider defaultValue={[30]} aria-label="Budget" onValueCommitted={(v) => committed.push(v)} />,
  )
  const thumb = screen.getByLabelText("Budget") as HTMLInputElement
  thumb.focus()
  await press("{ArrowRight}")
  same("committed", committed, [[31]])
})

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
