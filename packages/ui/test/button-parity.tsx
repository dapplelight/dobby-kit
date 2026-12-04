/**
 * Button runs on UI SDK's button. Each scenario plays props, a click and some keys and
 * records the element's attributes, the calls made, where focus went and what a form saw;
 * EXPECTED is what Base UI's button (1.9.0) did for the same scenario, so any difference
 * from it fails here.
 */
import { GlobalRegistrator } from "@happy-dom/global-registrator"

GlobalRegistrator.register()
const { cleanup, render, act } = await import("@testing-library/react")
const { default: userEvent } = await import("@testing-library/user-event")
const { Button: S } = await import("../src/components/ui/button")

const EXPECTED: Record<string, string> = {
  plain:
    '[["data-slot","button"],["tabindex","0"],["type","button"]]|click:click|{Enter}:click:true| :click:true|{Shift>} {/Shift}:click:true|a::true|{Tab}::false',
  disabled:
    '[["data-disabled",""],["data-slot","button"],["disabled",""],["tabindex","0"],["type","button"]]|click:|{Enter}::false| ::false|{Shift>} {/Shift}::false|a::false|{Tab}::false',
  fwd: '[["aria-disabled","true"],["data-disabled",""],["data-slot","button"],["tabindex","0"],["type","button"]]|click:|{Enter}::true| ::true|{Shift>} {/Shift}::true|a::true|{Tab}::false',
  submit:
    '[["aria-invalid","true"],["data-slot","button"],["tabindex","0"],["type","submit"]]|click:submit|{Enter}:submit:true| :submit:true|{Shift>} {/Shift}:submit:true|a::true|{Tab}::false',
  link: '[["data-slot","button"],["href","#x"],["role","button"],["tabindex","0"]]|click:click|{Enter}:click:true| :click:true|{Shift>} {/Shift}:click:true|a::true|{Tab}::false',
  linkdis:
    '[["aria-disabled","true"],["data-disabled",""],["data-slot","button"],["href","#x"],["role","button"],["tabindex","-1"]]|click:|{Enter}::true| ::true|{Shift>} {/Shift}::true|a::true|{Tab}::false',
  div: '[["data-slot","button"],["role","button"],["tabindex","0"]]|click:click|{Enter}:click:true| :click:true|{Shift>} {/Shift}:click:true|a::true|{Tab}::false',
  divdis:
    '[["aria-disabled","true"],["data-disabled",""],["data-slot","button"],["role","button"],["tabindex","-1"]]|click:|{Enter}::true| ::true|{Shift>} {/Shift}::true|a::true|{Tab}::false',
  fnclass:
    '[["data-disabled",""],["data-slot","button"],["disabled",""],["tabindex","0"],["type","button"]]|click:|{Enter}::false| ::false|{Shift>} {/Shift}::false|a::false|{Tab}::false',
  slot: '[["data-slot","custom"],["tabindex","0"],["type","button"]]|click:|{Enter}::true| ::true|{Shift>} {/Shift}::true|a::true|{Tab}::false',
  tab: '[["data-slot","button"],["tabindex","-1"],["type","button"]]|click:|{Enter}:kd:true| :kd:true|{Shift>} {/Shift}:kd,kd:true|a:kd:true|{Tab}:kd:false',
  promise:
    '[["data-slot","button"],["tabindex","0"],["type","button"]]|click:click|{Enter}:click:true| :click:true|{Shift>} {/Shift}:click:true|a::true|{Tab}::false',
  fnrender:
    '[["data-s","{\\"disabled\\":false}"],["data-slot","button"],["tabindex","0"],["type","button"]]|click:|{Enter}::true| ::true|{Shift>} {/Shift}::true|a::true|{Tab}::false',
}
const u = userEvent.setup()
const attrs = (el: Element) =>
  JSON.stringify(
    [...el.attributes]
      .filter((a) => a.name !== "class")
      .map((a) => [a.name, a.value])
      .sort(),
  )
const scenarios: Record<string, (X: any, log: (s: string) => void) => any> = {
  plain: (X, l) => <X onClick={() => l("click")}>go</X>,
  disabled: (X, l) => (
    <X disabled onClick={() => l("click")}>
      go
    </X>
  ),
  fwd: (X, l) => (
    <X disabled focusableWhenDisabled onClick={() => l("click")}>
      go
    </X>
  ),
  submit: (X) => (
    <X type="submit" aria-invalid>
      go
    </X>
  ),
  link: (X, l) => (
    <X
      nativeButton={false}
      render={<a href="#x">x</a>}
      onClick={(e: any) => {
        e.preventDefault()
        l("click")
      }}
    />
  ),
  linkdis: (X, l) => (
    <X nativeButton={false} disabled render={<a href="#x">x</a>} onClick={() => l("click")} />
  ),
  div: (X, l) => (
    <X nativeButton={false} render={<div />} onClick={() => l("click")}>
      d
    </X>
  ),
  divdis: (X, l) => (
    <X nativeButton={false} disabled render={<div />} onClick={() => l("click")}>
      d
    </X>
  ),
  fnclass: (X) => (
    <X className={(s: any) => (s.disabled ? "d" : "e")} disabled>
      g
    </X>
  ),
  slot: (X) => <X data-slot="custom">g</X>,
  tab: (X, l) => (
    <X tabIndex={-1} onKeyDown={() => l("kd")}>
      g
    </X>
  ),
  promise: (X, l) => (
    <X
      onClick={() => {
        l("click")
        return new Promise(() => {})
      }}
    >
      g
    </X>
  ),
  fnrender: (X) => (
    <X render={(p: any, s: any) => <button {...p} data-s={JSON.stringify(s)} />}>g</X>
  ),
}
const keys = ["{Enter}", " ", "{Shift>} {/Shift}", "a", "{Tab}"]
let bad = 0
for (const [name, mk] of Object.entries(scenarios)) {
  const log: string[] = []
  const { container } = render(
    <form
      onSubmit={(e) => {
        e.preventDefault()
        log.push("submit")
      }}
    >
      {mk(S, (s) => log.push(s))}
    </form>,
  )
  const target = container.querySelector("form")!.firstElementChild as HTMLElement
  let res = attrs(target)
  await u.click(target)
  res += `|click:${log.join(",")}`
  for (const k of keys) {
    log.length = 0
    target.focus()
    await act(async () => {
      await u.keyboard(k)
    })
    res += `|${k}:${log.join(",")}:${document.activeElement === target}`
  }
  cleanup()
  const same = res === EXPECTED[name]
  if (!same) bad++
  console.log(same ? "  PASS" : "  FAIL", name)
  if (!same) {
    console.log("  want", EXPECTED[name])
    console.log("  got ", res)
  }
}
console.log(`\n${bad} differences`)
process.exit(bad ? 1 : 0)
