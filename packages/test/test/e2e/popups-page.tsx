// The page popups.spec.ts loads: kit-ui's Dialog from source with the Base UI
// popups (Combobox, Drawer) inside it, and the picked values shown beside it.
import { useState } from "react"
import { createRoot } from "react-dom/client"
import {
  Combobox,
  ComboboxContent,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "../../../ui/src/components/ui/combobox"
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "../../../ui/src/components/ui/dialog"
import {
  Drawer,
  DrawerContent,
  DrawerTitle,
  DrawerTrigger,
} from "../../../ui/src/components/ui/drawer"

const FRUIT = ["Apple", "Banana", "Cherry", "Damson", "Elderberry", "Fig", "Grape", "Hazelnut"]

function Fruit({ label }: { label: string }) {
  const [value, setValue] = useState<string | null>(null)
  return (
    <>
      <Combobox items={FRUIT} value={value} onValueChange={setValue}>
        <ComboboxInput aria-label={label} />
        <ComboboxContent>
          <ComboboxList>
            {(item: string) => (
              <ComboboxItem key={item} value={item}>
                {item}
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
      <output aria-label={`${label} picked`}>{value}</output>
    </>
  )
}

function App() {
  const auto = new URLSearchParams(location.search).has("auto")
  return (
    <Dialog presentation={auto ? "auto" : undefined}>
      <DialogTrigger>Open dialog</DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogTitle>Form</DialogTitle>
        <Fruit label="Fruit" />
        <Drawer>
          <DrawerTrigger>Open drawer</DrawerTrigger>
          <DrawerContent>
            <DrawerTitle>Drawer</DrawerTitle>
            <Fruit label="Drawer fruit" />
          </DrawerContent>
        </Drawer>
      </DialogContent>
    </Dialog>
  )
}

const root = document.getElementById("root")
if (root) createRoot(root).render(<App />)
