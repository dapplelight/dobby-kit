// Demo page for CompareSlider, ScreenTile and PinComment. Open compare.html in
// `bun run dev`; ?theme=cinematic and ?dark=1 pick the look, ?pos=38 sets the split,
// ?pin=2 opens that pin's note.

import { CompareSlider } from "@dobby-ai/kit-ui/components/compare-slider"
import { type Pin, PinComment } from "@dobby-ai/kit-ui/components/pin-comment"
import { ScreenTile } from "@dobby-ai/kit-ui/components/screen-tile"
import { StrictMode, useState } from "react"
import { createRoot } from "react-dom/client"
import { mockShot } from "./mock-shots"
import { applyTheme, initialTheme } from "./themes"

const params = new URLSearchParams(location.search)
if (params.has("dark"))
  document.documentElement.classList.toggle("dark", params.get("dark") === "1")
await applyTheme(initialTheme())

const SIZES = { phone: [390, 760], tablet: [834, 1112], desktop: [1440, 900] } as const
const shot = (device: keyof typeof SIZES, dark: boolean, accent?: string, flat?: boolean) =>
  mockShot({ w: SIZES[device][0], h: SIZES[device][1], dark, accent, flat })

const TILES = [
  { title: "Orders overview", caption: "/orders", device: "desktop", dark: false },
  { title: "Orders overview", caption: "/orders", device: "desktop", dark: true },
  { title: "Order detail", caption: "/orders/:id", device: "tablet", dark: false },
  { title: "Order detail", caption: "/orders/:id", device: "phone", dark: true },
  { title: "Courier map", caption: "/couriers", device: "tablet", dark: true },
  { title: "Courier list", caption: "/couriers", device: "phone", dark: false },
] as const

const ratio = { phone: "9 / 14", tablet: "4 / 3", desktop: "16 / 10" } as const

const heading = "text-sm font-semibold text-text-primary"
const sub = "mb-3 text-sm text-text-muted"

function Page() {
  const dark = document.documentElement.classList.contains("dark")
  const [pins, setPins] = useState<Pin[]>([
    { id: "p1", x: 0.3, y: 0.18, note: "Title is too faint on this background." },
    { id: "p2", x: 0.62, y: 0.52, note: "The highlighted bar needs a label." },
    { id: "p3", x: 0.84, y: 0.8, note: "Row spacing differs from the list above." },
  ])
  const pinParam = params.get("pin")
  const [picked, setPicked] = useState<string | null>(pinParam ? `p${pinParam}` : null)
  return (
    <main className="min-h-dvh bg-background px-4 py-8 text-foreground sm:px-8">
      <div className="mx-auto flex max-w-6xl flex-col gap-10">
        <header>
          <h1 className="text-lg font-semibold">Checkout redesign</h1>
          <p className="text-sm text-text-muted">Review the new screens against the old ones.</p>
        </header>

        <section>
          <h2 className={heading}>Compare</h2>
          <p className={sub}>Drag, or use the arrow keys. From 834px you can switch to side by side.</p>
          <CompareSlider
            before={shot("desktop", dark, "#9aa3b5", true)}
            after={shot("desktop", dark)}
            beforeAlt="The old orders screen"
            afterAlt="The new orders screen"
            defaultValue={Number(params.get("pos") ?? 50)}
          />
        </section>

        <section>
          <h2 className={heading}>Screens</h2>
          <p className={sub}>Press a tile to open it full screen, then zoom.</p>
          <div className="grid grid-cols-2 items-start gap-4 min-[834px]:grid-cols-3">
            {TILES.map((t, i) => (
              <ScreenTile
                key={`${t.title}-${t.device}-${t.dark}`}
                src={shot(t.device, t.dark)}
                alt={`${t.title} on ${t.device}`}
                title={t.title}
                caption={t.caption}
                device={t.device}
                theme={t.dark ? "dark" : "light"}
                aspectRatio={ratio[t.device]}
                defaultOpen={params.has("open") && i === 0}
              />
            ))}
          </div>
        </section>

        <section className="max-w-3xl">
          <h2 className={heading}>Pins</h2>
          <p className={sub}>Click the image to drop a pin. {pins.length} so far.</p>
          <PinComment
            src={shot("desktop", dark)}
            alt="The new orders screen"
            pins={pins}
            selectedId={picked}
            onSelectPin={setPicked}
            onAddPin={({ x, y }) => {
              const id = `p${pins.length + 1}-${Math.round(x * 1000)}`
              setPins([...pins, { id, x, y, note: "New pin. Add a note in your app." }])
              setPicked(id)
            }}
          />
        </section>
      </div>
    </main>
  )
}

const root = document.getElementById("root")
if (root)
  createRoot(root).render(
    <StrictMode>
      <Page />
    </StrictMode>,
  )
