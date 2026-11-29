/**
 * signet-native render tests. Runs without React Native or `@ui-sdk/react-native`:
 * ./stubs.tsx stands in for both and the components render into happy-dom.
 */

import { nativeTheme } from "@dapplelight/signet-tokens/native"
import { GlobalRegistrator } from "@happy-dom/global-registrator"

GlobalRegistrator.register()
const { env, mode } = await import("./stubs")
console.log("adapter:", mode)
const { act, cleanup, fireEvent, render, screen } = await import("@testing-library/react")
const N = await import("../src/index")
const { Switch, Tabs, TabsList, TabsTrigger, TabsContent, Menu, MenuTrigger, MenuContent } = N
const { MenuItem, MenuSeparator, SignetNativeProvider, gaps } = N

let pass = 0,
  fail = 0
const ok = (n: string, c: boolean, d: unknown = "") => {
  c ? (pass++, console.log("  PASS", n)) : (fail++, console.log("  FAIL", n, d))
}
async function t(name: string, fn: () => void | Promise<void>) {
  env.scheme = "light"
  env.reduceMotion = false
  env.timings.length = 0
  try {
    await fn()
  } catch (e) {
    ok(`${name} (threw: ${(e as Error).message.split("\n")[0]})`, false, process.env.DEBUG ? e : "")
  } finally {
    cleanup()
  }
}

type S = Record<string, any>
const sty = (el: Element): S => JSON.parse(el.getAttribute("data-style") ?? "{}")
const role = (r: string, name?: string) => screen.getByRole(r, name ? { name } : undefined)
/** Colours (in a style) that are neither transparent nor a token of `t`. */
const strays = (style: S, t: ReturnType<typeof nativeTheme>) =>
  Object.entries(style)
    .filter(([k]) => /color/i.test(k))
    .filter(([, v]) => v !== "transparent" && !Object.values(t.colors).includes(v as string))
const slop = (el: Element) => JSON.parse(el.getAttribute("data-hitslop") ?? "{}")

for (const mode of ["light", "dark"] as const) {
  const T = nativeTheme("editorial", mode)

  await t(`Switch (${mode})`, async () => {
    env.scheme = mode
    const seen: boolean[] = []
    render(<Switch aria-label="Wi-Fi" onCheckedChange={(v) => seen.push(v)} />)
    const sw = role("switch", "Wi-Fi")
    ok(`${mode}: off track is the input token`, sty(sw).backgroundColor === T.colors.input)
    ok(`${mode}: role, label and aria-checked`, sw.getAttribute("aria-checked") === "false")
    await act(async () => {
      fireEvent.click(sw)
    })
    ok(`${mode}: press turns it on`, seen[0] === true && sw.getAttribute("aria-checked") === "true")
    ok(`${mode}: on track is the primary token`, sty(sw).backgroundColor === T.colors.primary)
    ok(`${mode}: pill radius from tokens`, sty(sw).borderRadius === T.radius.full)
    ok(`${mode}: size from the spacing unit`, sty(sw).padding === T.spacing * 0.5)
    ok(`${mode}: no colour outside the theme`, strays(sty(sw), T).length === 0)
    const knob = document.querySelector('[data-host="Animated.View"]') as Element
    ok(`${mode}: knob uses bgBase`, sty(knob).backgroundColor === T.colors.bgBase)
    const s = sty(sw)
    const h = slop(sw)
    ok(
      `${mode}: touch target is 44+ both ways`,
      s.height + h.top + h.bottom >= 44 && s.width + h.left + h.right >= 44,
      { s, h },
    )
  })

  await t(`Tabs (${mode})`, async () => {
    env.scheme = mode
    render(
      <Tabs defaultValue="a">
        <TabsList aria-label="Sections">
          <TabsTrigger value="a" label="Overview" />
          <TabsTrigger value="b" label="Billing" />
          <TabsTrigger value="c" label="Admin" disabled />
        </TabsList>
        <TabsContent value="a" />
        <TabsContent value="b" />
      </Tabs>,
    )
    const a = role("tab", "Overview")
    const b = role("tab", "Billing")
    ok(
      `${mode}: list is the bgElevated surface`,
      sty(role("tablist")).backgroundColor === T.colors.bgElevated,
    )
    ok(`${mode}: selected tab is bgBase`, sty(a).backgroundColor === T.colors.bgBase)
    ok(`${mode}: unselected tab is clear`, sty(b).backgroundColor === "transparent")
    ok(
      `${mode}: selected label primary, other muted`,
      sty(a.firstElementChild as Element).color === T.colors.textPrimary &&
        sty(b.firstElementChild as Element).color === T.colors.textMuted,
    )
    ok(
      `${mode}: label size from tokens`,
      sty(a.firstElementChild as Element).fontSize === T.fontSize.sm,
    )
    ok(`${mode}: tabs are 44+ high`, sty(a).minHeight >= 44 && sty(a).minWidth >= 44)
    ok(`${mode}: tab radius from tokens`, sty(a).borderRadius === T.radius.md)
    ok(`${mode}: aria-selected`, a.getAttribute("aria-selected") === "true")
    await act(async () => {
      fireEvent.click(b)
    })
    ok(
      `${mode}: press selects`,
      b.getAttribute("aria-selected") === "true" && sty(b).backgroundColor === T.colors.bgBase,
    )
    const c = role("tab", "Admin")
    ok(
      `${mode}: disabled fades and says so`,
      sty(c).opacity === gaps.disabledOpacity && c.getAttribute("aria-disabled") === "true",
    )
    await act(async () => {
      fireEvent.click(c)
    })
    ok(`${mode}: disabled tab does not select`, c.getAttribute("aria-selected") === "false")
    ok(
      `${mode}: no colour outside the theme`,
      [a, b, c, role("tablist")].every((e) => strays(sty(e), T).length === 0),
    )
  })

  await t(`Menu (${mode})`, async () => {
    env.scheme = mode
    const picked: string[] = []
    render(
      <Menu>
        <MenuTrigger aria-label="Actions" />
        <MenuContent>
          <MenuItem label="Rename" onSelect={() => picked.push("rename")} />
          <MenuSeparator />
          <MenuItem label="Delete" variant="destructive" onSelect={() => picked.push("delete")} />
          <MenuItem label="Archive" disabled onSelect={() => picked.push("archive")} />
        </MenuContent>
      </Menu>,
    )
    const trigger = role("button", "Actions")
    ok(`${mode}: closed hides items`, screen.queryByRole("menu") === null)
    ok(`${mode}: trigger is 44+`, sty(trigger).minHeight >= 44 && sty(trigger).minWidth >= 44)
    await act(async () => {
      fireEvent.click(trigger)
    })
    const menu = role("menu")
    ok(
      `${mode}: popup is the popover token`,
      sty(menu).backgroundColor === T.colors.popover && sty(menu).borderColor === T.colors.border,
    )
    ok(
      `${mode}: popup radius and padding from tokens`,
      sty(menu).borderRadius === T.radius.lg && sty(menu).padding === T.spacing,
    )
    const del = role("menuitem", "Delete")
    ok(`${mode}: items are 44+ high`, sty(del).minHeight >= 44)
    ok(
      `${mode}: destructive label colour`,
      sty(del.firstElementChild as Element).color === T.colors.destructive,
    )
    ok(
      `${mode}: default label colour`,
      sty(role("menuitem", "Rename").firstElementChild as Element).color ===
        T.colors.popoverForeground,
    )
    ok(`${mode}: separator uses border`, sty(role("separator")).backgroundColor === T.colors.border)
    const arch = role("menuitem", "Archive")
    ok(
      `${mode}: disabled item fades`,
      sty(arch).opacity === gaps.disabledOpacity && arch.getAttribute("aria-disabled") === "true",
    )
    await act(async () => {
      fireEvent.click(arch)
    })
    ok(`${mode}: disabled item does nothing`, picked.length === 0)
    await act(async () => {
      fireEvent.click(del)
    })
    ok(
      `${mode}: choosing runs onSelect and closes`,
      picked[0] === "delete" && screen.queryByRole("menu") === null,
    )
  })
}

await t("Switch: disabled", async () => {
  let called = 0
  render(<Switch aria-label="x" disabled onCheckedChange={() => called++} />)
  const sw = role("switch", "x")
  await act(async () => {
    fireEvent.click(sw)
  })
  ok(
    "disabled: fades, says so, does not toggle",
    sty(sw).opacity === gaps.disabledOpacity &&
      sw.getAttribute("aria-disabled") === "true" &&
      called === 0,
  )
})

await t("Switch: sizes and style overrides", () => {
  render(
    <>
      <Switch aria-label="sm" size="sm" />
      <Switch aria-label="big" style={{ backgroundColor: "hotpink" }} />
    </>,
  )
  const T = nativeTheme("editorial", "light")
  ok(
    "sm is smaller than default",
    sty(role("switch", "sm")).height < sty(role("switch", "big")).height,
  )
  ok(
    "sm still reaches 44 with its hit slop",
    sty(role("switch", "sm")).height + slop(role("switch", "sm")).top * 2 >= 44,
  )
  ok("style prop wins over the token", sty(role("switch", "big")).backgroundColor === "hotpink")
  ok("size scales with spacing", sty(role("switch", "big")).height === T.spacing * 5)
})

await t("Switch: motion", async () => {
  render(<Switch aria-label="m" />)
  await act(async () => {
    fireEvent.click(role("switch", "m"))
  })
  ok("animates for the token duration", env.timings.at(-1)?.duration === gaps.duration, env.timings)
  cleanup()
  env.reduceMotion = true
  env.timings.length = 0
  render(<Switch aria-label="r" />)
  await act(async () => {
    await Promise.resolve()
  })
  await act(async () => {
    fireEvent.click(role("switch", "r"))
  })
  ok("reduced motion: duration 0", env.timings.at(-1)?.duration === 0, env.timings)
})

await t("Provider picks theme and mode", () => {
  render(
    <SignetNativeProvider theme="cinematic" scheme="dark">
      <Switch aria-label="p" defaultChecked />
    </SignetNativeProvider>,
  )
  const T = nativeTheme("cinematic", "dark")
  ok(
    "provider theme beats the device scheme",
    sty(role("switch", "p")).backgroundColor === T.colors.primary,
  )
  cleanup()
  env.scheme = "dark"
  render(<Switch aria-label="d" defaultChecked />)
  ok(
    "no provider: device dark scheme, editorial theme",
    sty(role("switch", "d")).backgroundColor === nativeTheme("editorial", "dark").colors.primary,
  )
  ok(
    "light and dark differ",
    nativeTheme("editorial", "dark").colors.input !==
      nativeTheme("editorial", "light").colors.input,
  )
})

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
