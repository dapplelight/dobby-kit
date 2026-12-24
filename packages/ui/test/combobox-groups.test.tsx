import { afterEach, describe, expect, test } from "bun:test"
import { GlobalRegistrator } from "@happy-dom/global-registrator"

if (typeof document === "undefined") {
  GlobalRegistrator.register()
}

const { cleanup, fireEvent, render, waitFor } = await import("@testing-library/react")
const {
  Combobox,
  ComboboxCollection,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxGroup,
  ComboboxInput,
  ComboboxItem,
  ComboboxLabel,
  ComboboxList,
} = await import("../src/components/ui/combobox")

afterEach(cleanup)

const GROUPS = [
  { type: "group" as const, label: "Recent", items: ["Northwind", "Contoso"] },
  { type: "group" as const, label: "All", items: ["Adventure", "Litware"] },
]

type Entry = (typeof GROUPS)[number]

function Grouped() {
  return (
    <Combobox<string> items={GROUPS} open>
      <ComboboxInput placeholder="Vendor" />
      <ComboboxContent>
        <ComboboxEmpty>None</ComboboxEmpty>
        <ComboboxList>
          {(group: Entry) => (
            <ComboboxGroup key={group.label}>
              <ComboboxLabel>{group.label}</ComboboxLabel>
              <ComboboxCollection items={group.items}>
                {(item: string) => (
                  <ComboboxItem key={item} value={item}>
                    {item}
                  </ComboboxItem>
                )}
              </ComboboxCollection>
            </ComboboxGroup>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  )
}

const labels = () =>
  [...document.querySelectorAll("[data-slot=combobox-label]")].map((e) => e.textContent)
const options = () => [...document.querySelectorAll("[role=option]")].map((e) => e.textContent)

describe("Combobox groups as data", () => {
  test("a group's label and options render", () => {
    render(<Grouped />)
    expect(labels()).toEqual(["Recent", "All"])
    expect(options()).toEqual(["Northwind", "Contoso", "Adventure", "Litware"])
  })

  test("typing leaves only the matching options, and a group with none drops out", async () => {
    render(<Grouped />)
    fireEvent.change(document.querySelector("input[role=combobox]") as HTMLInputElement, {
      target: { value: "lit" },
    })
    await waitFor(() => expect(options()).toEqual(["Litware"]))
    expect(labels()).toEqual(["All"])
  })
})
