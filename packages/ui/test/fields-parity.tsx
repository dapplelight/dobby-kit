/**
 * Textarea and SearchInput on UI SDK: markup, typing, forms, refs and Field.
 * Every expected value was captured from the plain native versions of these
 * components, so a difference here is a change an app would see.
 */
import { GlobalRegistrator } from "@happy-dom/global-registrator"

GlobalRegistrator.register()

const React = await import("react")
const { renderToString } = await import("react-dom/server")
const { act, cleanup, render } = await import("@testing-library/react")
const { default: userEvent } = await import("@testing-library/user-event")
const { Textarea } = await import("../src/components/ui/textarea")
const { SearchInput } = await import("../src/components/ui/search-input")
const { InputGroup, InputGroupTextarea } = await import("../src/components/ui/input-group")
const { Field, FieldControl, FieldDescription, FieldError, FieldLabel } = await import(
  "../src/components/ui/field"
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
const same = (n: string, got: unknown, want: unknown) =>
  ok(n, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}`)

const u = userEvent.setup()

/** The state attributes UI SDK adds. The only accepted difference. */
const ADDED = ["data-filled", "data-disabled", "data-readonly", "data-required"]

/** Attributes of an element, sorted, without the added state attributes. */
const attrs = (el: Element) =>
  Object.fromEntries(
    [...el.attributes]
      .filter((a) => !ADDED.includes(a.name))
      .map((a) => [a.name, a.value] as const)
      .sort(([a], [b]) => a.localeCompare(b)),
  )

const one = <T extends Element = HTMLElement>(root: ParentNode, selector: string) =>
  root.querySelector(selector) as unknown as T
const area = () => one<HTMLTextAreaElement>(document, "textarea")
const box = () => one<HTMLInputElement>(document, "input")

const server = (node: React.ReactNode, selector: string) => {
  const host = document.createElement("div")
  host.innerHTML = renderToString(node)
  const el = one(host, selector)
  return { ...attrs(el), text: el.textContent }
}

const TEXTAREA =
  "flex field-sizing-content min-h-16 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-base transition-colors outline-none placeholder:text-text-muted focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30 dark:disabled:bg-input/80 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40"
const SEARCH =
  "flex-1 bg-transparent text-[13px] text-text-primary outline-none placeholder:text-text-muted"
const WRAP =
  "flex h-8 items-center gap-2 rounded-lg border border-border-default bg-bg-elevated px-3"

// ---- Markup ----

await t("Textarea: default markup", () => {
  render(<Textarea />)
  same("attributes", attrs(area()), { class: TEXTAREA, "data-slot": "textarea" })
})

await t("Textarea: passed attributes", () => {
  render(
    <Textarea
      id="i"
      name="n"
      className="extra"
      placeholder="p"
      rows={4}
      maxLength={9}
      disabled
      readOnly
      required
      aria-invalid
      aria-label="a"
      aria-describedby="d"
    />,
  )
  same("attributes", attrs(area()), {
    "aria-describedby": "d",
    "aria-invalid": "true",
    "aria-label": "a",
    class: `${TEXTAREA} extra`,
    "data-slot": "textarea",
    disabled: "",
    id: "i",
    maxlength: "9",
    name: "n",
    placeholder: "p",
    readonly: "",
    required: "",
    rows: "4",
  })
})

await t("SearchInput: default markup", () => {
  const { container } = render(<SearchInput />)
  const wrap = container.firstElementChild as HTMLElement
  same("wrapper", attrs(wrap), { class: WRAP })
  same(
    "children",
    [...wrap.children].map((c) => c.tagName),
    ["svg", "INPUT"],
  )
  same("field", attrs(box()), { class: SEARCH, type: "text" })
  same("displayName", SearchInput.displayName, "SearchInput")
})

await t("SearchInput: passed attributes", () => {
  const { container } = render(
    <SearchInput
      id="i"
      name="n"
      className="extra"
      containerClassName="outer"
      placeholder="p"
      disabled
      readOnly
      required
      aria-invalid
      aria-label="a"
    />,
  )
  same("wrapper", attrs(container.firstElementChild as Element), { class: `${WRAP} outer` })
  same("field", attrs(box()), {
    "aria-invalid": "true",
    "aria-label": "a",
    class: `${SEARCH} extra`,
    disabled: "",
    id: "i",
    name: "n",
    placeholder: "p",
    readonly: "",
    required: "",
    type: "text",
  })
})

await t("server render keeps value and defaultValue", () => {
  const ta = { class: TEXTAREA, "data-slot": "textarea" }
  same("textarea value", server(<Textarea value="v" onChange={() => {}} />, "textarea"), {
    ...ta,
    text: "v",
  })
  same("textarea value, no onChange", server(<Textarea value="v" readOnly />, "textarea"), {
    ...ta,
    readonly: "",
    text: "v",
  })
  same("textarea defaultValue", server(<Textarea defaultValue="d" />, "textarea"), {
    ...ta,
    text: "d",
  })
  same("textarea number", server(<Textarea defaultValue={0} />, "textarea"), { ...ta, text: "0" })
  const field = { class: SEARCH, type: "text" }
  same("search value", server(<SearchInput value="v" onChange={() => {}} />, "input"), {
    ...field,
    value: "v",
    text: "",
  })
  same("search defaultValue", server(<SearchInput defaultValue="d" />, "input"), {
    ...field,
    value: "d",
    text: "",
  })
  same("search number", server(<SearchInput value={0} onChange={() => {}} />, "input"), {
    ...field,
    value: "0",
    text: "",
  })
})

// ---- Behaviour, the same for both ----

type Props = React.InputHTMLAttributes<HTMLInputElement & HTMLTextAreaElement> & {
  ref?: React.Ref<HTMLInputElement & HTMLTextAreaElement>
}
const controls: [string, React.ComponentType<Props>, string][] = [
  ["Textarea", Textarea as React.ComponentType<Props>, "textarea"],
  ["SearchInput", SearchInput as React.ComponentType<Props>, "input"],
]

for (const [name, Control, tag] of controls) {
  const el = () => one<HTMLInputElement>(document, tag)

  await t(`${name}: typing fires onChange once per key`, async () => {
    const seen: string[] = []
    render(<Control onChange={(e) => seen.push(e.target.value)} />)
    await u.type(el(), "ab")
    same(`${name} onChange`, seen, ["a", "ab"])
  })

  await t(`${name}: controlled value reverts when the parent ignores a change`, async () => {
    const seen: string[] = []
    render(<Control value="x" onChange={(e) => seen.push(e.target.value)} />)
    await u.type(el(), "y")
    same(`${name} reported`, seen, ["xy"])
    same(`${name} reverted`, el().value, "x")
  })

  await t(`${name}: controlled value follows the parent`, async () => {
    const view = render(<Control value="a" onChange={() => {}} />)
    view.rerender(<Control value="b" onChange={() => {}} />)
    same(`${name} external update`, el().value, "b")
    view.rerender(<Control value="" onChange={() => {}} />)
    same(`${name} cleared`, el().value, "")
  })

  await t(`${name}: value without onChange stays put, numbers work`, async () => {
    const error = console.error
    console.error = () => {}
    try {
      render(<Control value="fixed" />)
      await u.type(el(), "z")
      same(`${name} fixed`, el().value, "fixed")
      cleanup()
      render(<Control value={42} onChange={() => {}} />)
      same(`${name} number`, el().value, "42")
    } finally {
      console.error = error
    }
  })

  await t(`${name}: form data and reset`, async () => {
    const { container } = render(
      <form>
        <Control name="n" defaultValue="d" />
      </form>,
    )
    const form = one<HTMLFormElement>(container, "form")
    await u.type(el(), "e")
    same(`${name} submits`, [...new FormData(form)], [["n", "de"]])
    await act(async () => {
      form.reset()
      await new Promise((r) => setTimeout(r, 0))
    })
    same(`${name} reset`, el().value, "d")
  })

  await t(`${name}: ref, caller id, name, data-slot and onKeyDown`, async () => {
    const ref = React.createRef<HTMLInputElement & HTMLTextAreaElement>()
    const keys: string[] = []
    const view = render(
      <Control
        ref={ref}
        id="mine"
        name="named"
        data-slot="theirs"
        onKeyDown={(e) => keys.push(e.key)}
      />,
    )
    same(`${name} ref`, ref.current === el(), true)
    same(
      `${name} caller attributes`,
      ["id", "name", "data-slot"].map((a) => el().getAttribute(a)),
      ["mine", "named", "theirs"],
    )
    await u.type(el(), "k")
    same(`${name} onKeyDown`, keys, ["k"])
    view.unmount()
    same(`${name} ref cleared`, ref.current, null)
  })

  await t(`${name}: inside a Field without FieldControl it takes the Field's wiring`, () => {
    const { container } = render(
      <Field name="fieldname" disabled invalid>
        <FieldLabel>L</FieldLabel>
        <Control />
        <FieldDescription>D</FieldDescription>
        <FieldError>E</FieldError>
      </Field>,
    )
    same(`${name} label`, one(container, "label").getAttribute("for"), el().id)
    same(`${name} name`, el().name, "fieldname")
    same(`${name} disabled`, el().disabled, true)
    same(`${name} invalid`, el().getAttribute("aria-invalid"), "true")
    same(`${name} one control`, container.querySelectorAll(`#${CSS.escape(el().id)}`).length, 1)
  })

  await t(`${name}: as a FieldControl's render it is wired once`, () => {
    const { container } = render(
      <Field name="fieldname" invalid errors={["bad"]}>
        <FieldLabel>L</FieldLabel>
        <FieldControl render={<Control />} />
        <FieldDescription>D</FieldDescription>
        <FieldError />
      </Field>,
    )
    const label = one(container, "label")
    same(`${name} label`, label.getAttribute("for"), el().id)
    same(`${name} name`, el().name, "fieldname")
    same(`${name} invalid`, el().getAttribute("aria-invalid"), "true")
    const ids = (el().getAttribute("aria-describedby") ?? "").split(" ")
    same(`${name} described once each`, [ids.length, new Set(ids).size], [2, 2])
    same(`${name} one control`, container.querySelectorAll(`#${CSS.escape(el().id)}`).length, 1)
  })
}

await t("Textarea: Enter inserts a newline and does not submit", async () => {
  let submitted = 0
  render(
    <form
      onSubmit={(e) => {
        e.preventDefault()
        submitted++
      }}
    >
      <Textarea />
      <button type="submit">go</button>
    </form>,
  )
  await u.type(area(), "a{Enter}b")
  await u.type(area(), "{Control>}{Enter}{/Control}")
  ok("newline", area().value.startsWith("a\nb"), JSON.stringify(area().value))
  same("not submitted", submitted, 0)
})

await t("SearchInput: Enter submits its form", async () => {
  let submitted = 0
  render(
    <form
      onSubmit={(e) => {
        e.preventDefault()
        submitted++
      }}
    >
      <SearchInput />
    </form>,
  )
  await u.type(box(), "q{Enter}")
  same("submitted", submitted, 1)
})

for (const [name, Control, tag] of controls) {
  await t(`${name}: UI SDK's state attributes follow the control`, async () => {
    const view = render(<Control />)
    const el = () => one<HTMLInputElement>(document, tag)
    const state = () => ADDED.filter((a) => el().hasAttribute(a))
    same(`${name} empty`, state(), [])
    await u.type(el(), "a")
    same(`${name} filled`, state(), ["data-filled"])
    view.rerender(<Control disabled readOnly required />)
    same(`${name} flags`, state(), ADDED)
  })

  await t(`${name}: hydrates cleanly and keeps text typed before it`, async () => {
    const { hydrateRoot } = await import("react-dom/client")
    const host = document.body.appendChild(document.createElement("div"))
    const node = <Control defaultValue="server" />
    host.innerHTML = renderToString(node)
    const el = one<HTMLInputElement>(host, tag)
    el.value = "typed early"
    const errors: unknown[] = []
    const error = console.error
    console.error = (...a: unknown[]) => errors.push(a[0])
    let root!: ReturnType<typeof hydrateRoot>
    try {
      await act(async () => {
        root = hydrateRoot(host, node, { onRecoverableError: (e) => errors.push(e) })
      })
    } finally {
      console.error = error
    }
    same(`${name} no hydration errors`, errors.map(String), [])
    same(`${name} same element`, one(host, tag) === el, true)
    // React itself resets a textarea to the server's text; an input keeps what was typed.
    same(`${name} early text`, el.value, tag === "textarea" ? "server" : "typed early")
    await act(async () => root.unmount())
    host.remove()
  })
}

await t("InputGroupTextarea keeps its slot", () => {
  render(
    <InputGroup>
      <InputGroupTextarea />
    </InputGroup>,
  )
  same("slot", area().getAttribute("data-slot"), "input-group-control")
})

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
