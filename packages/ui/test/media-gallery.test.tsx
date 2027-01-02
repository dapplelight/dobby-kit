import { afterEach, describe, expect, test } from "bun:test"
import { GlobalRegistrator } from "@happy-dom/global-registrator"

if (typeof document === "undefined") {
  GlobalRegistrator.register()
}

const { act, cleanup, fireEvent, render, waitFor } = await import("@testing-library/react")
const { default: userEvent } = await import("@testing-library/user-event")
const { LabelsProvider } = await import("../src/lib/labels")
const { Badge } = await import("../src/components/ui/badge")
const { Button } = await import("../src/components/ui/button")
const { MediaGallery } = await import("../src/components/ui/media-gallery")
const { ScreenTile } = await import("../src/components/ui/screen-tile")
const { mediaGallery, normalizeSelectedIds, resolveFocusFallbackId } = await import(
  "../src/behaviors/media-gallery"
)

const svg = (fill: string) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="320" height="240"><rect width="320" height="240" fill="${fill}"/></svg>`)}`

const PHOTOS = [
  { id: "photo-a", src: svg("#cde"), title: "Harbor Dawn", caption: "Dock 4" },
  { id: "photo-b", src: svg("#edc"), title: "Cedar Trail", caption: "North ridge" },
  { id: "photo-c", src: svg("#dec"), title: "Stone Bridge", caption: "River bend" },
] as const

function setViewport({ width = 1280, reducedMotion = false } = {}) {
  Object.defineProperty(window, "innerWidth", { value: width, configurable: true, writable: true })
  window.matchMedia = ((q: string) => {
    let matches = false
    if (q.includes("prefers-reduced-motion")) {
      matches = reducedMotion
    } else {
      const minMatch = q.match(/min-width:\s*(\d+)px/)
      const maxMatch = q.match(/max-width:\s*(\d+)px/)
      if (minMatch) matches = width >= Number(minMatch[1])
      else if (maxMatch) matches = width <= Number(maxMatch[1])
    }
    return {
      matches,
      media: q,
      onchange: null,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      dispatchEvent() {
        return false
      },
    }
  }) as unknown as typeof window.matchMedia
}

afterEach(() => {
  cleanup()
  setViewport({ width: 1280, reducedMotion: false })
})

describe("mediaGallery behavior", () => {
  test("preserves selection and active item by stable ID across reorders", () => {
    const inst = mediaGallery({
      id: "g1",
      itemIds: ["a", "b", "c"],
      selectable: true,
      defaultActiveId: "b",
      defaultSelectedIds: ["a", "c"],
    })
    expect(inst.get().activeId).toBe("b")
    expect(JSON.stringify(inst.get().selectedIds)).toBe(JSON.stringify(["a", "c"]))

    inst.setOptions({
      itemIds: ["c", "b", "a"],
      selectable: true,
    })
    expect(inst.get().activeId).toBe("b")
    inst.api.next()
    expect(inst.get().activeId).toBe("a")
    inst.api.next()
    // Clamped at last item
    expect(inst.get().activeId).toBe("a")
    inst.destroy()
  })

  test("normalizeSelectedIds drops unknown IDs and resolveFocusFallbackId clamps cleanly", () => {
    expect(JSON.stringify(normalizeSelectedIds(["z", "b", "a", "b"], ["a", "b", "c"]))).toBe(
      JSON.stringify(["a", "b"]),
    )
    expect(resolveFocusFallbackId(["a", "b", "c"], "b", 1)).toBe("b")
    expect(resolveFocusFallbackId(["a", "c"], "b", 1)).toBe("c")
    expect(resolveFocusFallbackId(["a"], "b", 5)).toBe("a")
    expect(resolveFocusFallbackId([], "b", 1)).toBeNull()
  })

  test("clearSelection empties hidden selected IDs so they do not reappear when items return", () => {
    const inst = mediaGallery({
      id: "g-clear-hidden",
      itemIds: ["a", "b"],
      selectable: true,
    })
    inst.api.toggleSelect("a")
    expect(JSON.stringify(inst.get().selectedIds)).toBe(JSON.stringify(["a"]))

    // Replace collection with B only so A is hidden, then clear selection
    inst.setOptions({ itemIds: ["b"], selectable: true })
    inst.api.clearSelection()

    // Bring A back: it must remain unselected
    inst.setOptions({ itemIds: ["a", "b"], selectable: true })
    expect(JSON.stringify(inst.get().selectedIds)).toBe(JSON.stringify([]))
    inst.destroy()
  })
})

describe("MediaGallery grid, states, and responsive viewports", () => {
  test("renders responsive grid classes, accessible triggers, badges, and separate actions", () => {
    setViewport({ width: 1280 })
    const clickedActions: string[] = []
    const { container, getByRole, queryByRole } = render(
      <MediaGallery
        items={[
          {
            ...PHOTOS[0],
            badges: <Badge>RAW</Badge>,
            actions: (
              <Button
                size="sm"
                onClick={() => clickedActions.push(PHOTOS[0].id)}
                aria-label="Favorite Harbor Dawn"
              >
                Fav
              </Button>
            ),
          },
          PHOTOS[1],
        ]}
        renderBadges={(item) => (item.id === "photo-b" ? <Badge>HDR</Badge> : null)}
        renderItemActions={(item) =>
          item.id === "photo-b" ? (
            <Button
              size="sm"
              onClick={() => clickedActions.push(item.id)}
              aria-label={`Archive ${item.title}`}
            >
              Archive
            </Button>
          ) : null
        }
      />,
    )

    const grid = container.querySelector("[data-slot=media-gallery-grid]") as HTMLElement
    expect(grid.className).toContain("grid-cols-2")
    expect(grid.className).toContain("md:grid-cols-3")
    expect(grid.className).toContain("lg:grid-cols-4")
    expect(grid.className).toContain("xl:grid-cols-5")
    expect(grid.className).toContain("min-w-0")
    expect(grid.className).toContain("max-w-full")

    const triggerA = getByRole("button", { name: "Open Harbor Dawn" })
    const favBtn = getByRole("button", { name: "Favorite Harbor Dawn" })
    expect(triggerA.contains(favBtn)).toBe(false)
    expect(container.textContent).toContain("RAW")
    expect(container.textContent).toContain("HDR")

    // Clicking item action runs handler and leaves lightbox closed
    fireEvent.click(favBtn)
    fireEvent.click(getByRole("button", { name: "Archive Cedar Trail" }))
    expect(JSON.stringify(clickedActions)).toBe(JSON.stringify(["photo-a", "photo-b"]))
    expect(queryByRole("dialog")).toBeNull()
  })

  test("adapts lightbox controls and floating capsule bars across mobile (360px), tablet (768px, 1024px), and desktop (1280px)", () => {
    for (const width of [360, 768, 1024] as const) {
      setViewport({ width })
      const { getByRole, unmount } = render(
        <MediaGallery
          items={PHOTOS}
          selectable
          defaultSelectedIds={["photo-a"]}
          defaultActiveId="photo-b"
        />,
      )

      const bar = document.querySelector("[data-slot=media-gallery-lightbox-bar]") as HTMLElement
      expect(bar).not.toBeNull()
      // Floating pill/capsule bar inset above safe area, never edge-to-edge full width
      expect(bar.className).toContain("rounded-full")
      expect(bar.className).toContain("max-w-[calc(100vw-2rem)]")
      expect(bar.className).toContain("env(safe-area-inset-bottom)")
      expect(bar.className).not.toContain("inset-x-0")

      // On mobile & tablet, prev/next live inside the floating bottom capsule bar
      const prevBtn = getByRole("button", { name: "Previous photo" })
      const nextBtn = getByRole("button", { name: "Next photo" })
      expect(bar.contains(prevBtn)).toBe(true)
      expect(bar.contains(nextBtn)).toBe(true)
      expect(prevBtn.className).toContain("size-11")
      expect(nextBtn.className).toContain("size-11")

      const selBar = document.querySelector(
        "[data-slot=media-gallery-selection-bar]",
      ) as HTMLElement
      expect(selBar).not.toBeNull()
      expect(selBar.className).toContain("rounded-full")
      expect(selBar.className).toContain("max-w-[calc(100vw-2rem)]")
      expect(selBar.className).toContain("env(safe-area-inset-bottom)")
      expect(selBar.className).not.toContain("inset-x-0")

      unmount()
    }

    // Desktop (1280px+): side arrows sit outside the bottom capsule bar
    setViewport({ width: 1280 })
    const { getByRole } = render(<MediaGallery items={PHOTOS} defaultActiveId="photo-b" />)
    const bar = document.querySelector("[data-slot=media-gallery-lightbox-bar]") as HTMLElement
    const prevBtn = getByRole("button", { name: "Previous photo" })
    const nextBtn = getByRole("button", { name: "Next photo" })
    expect(bar.contains(prevBtn)).toBe(false)
    expect(bar.contains(nextBtn)).toBe(false)
    expect(prevBtn.className).toContain("left-4")
    expect(nextBtn.className).toContain("right-4")
  })

  test("renders empty, loading, error, broken image fallback, and LabelsProvider overrides", () => {
    // Empty state
    const empty = render(<MediaGallery items={[]} emptyAction={<Button>Upload photos</Button>} />)
    expect(empty.container.textContent).toContain("No photos")
    expect(empty.container.textContent).toContain("Photos will appear here when added.")
    expect(empty.getByRole("button", { name: "Upload photos" })).not.toBeNull()
    empty.unmount()

    // Loading state
    const loading = render(<MediaGallery items={[]} loading skeletonCount={4} />)
    const root = loading.container.querySelector("[data-slot=media-gallery]") as HTMLElement
    expect(root.getAttribute("aria-busy")).toBe("true")
    expect(loading.container.querySelectorAll("[data-slot=media-gallery-skeleton]").length).toBe(4)
    loading.unmount()

    // Error state
    let retried = 0
    const err = render(
      <MediaGallery items={[]} error="Network timeout" onRetry={() => retried++} />,
    )
    expect(err.container.textContent).toContain("Something went wrong")
    expect(err.container.textContent).toContain("Network timeout")
    fireEvent.click(err.getByRole("button", { name: "Try again" }))
    expect(retried).toBe(1)
    err.unmount()

    // Broken image fallback + LabelsProvider override
    const broken = render(
      <LabelsProvider labels={{ mediaImageUnavailable: "Photo failed to load" }}>
        <MediaGallery items={[PHOTOS[0]]} />
      </LabelsProvider>,
    )
    const img = broken.container.querySelector("img") as HTMLImageElement
    fireEvent.error(img)
    expect(broken.container.textContent).toContain("Photo failed to load")
    expect(broken.container.querySelector("[data-slot=media-gallery-fallback]")).not.toBeNull()
  })
})

describe("MediaGallery lightbox navigation, zoom, pan, and focus restoration", () => {
  test("navigates with buttons and arrow keys, respects boundaries, zooms with buttons and keys, and resets zoom on navigation", () => {
    setViewport({ width: 1280 })
    const { getByRole } = render(<MediaGallery items={PHOTOS} />)

    // Open first photo
    fireEvent.click(getByRole("button", { name: "Open Harbor Dawn" }))
    const dialog = getByRole("dialog")
    expect(document.querySelector("[data-slot=media-gallery-counter]")?.textContent).toBe("1 / 3")

    const prevBtn = getByRole("button", { name: "Previous photo" }) as HTMLButtonElement
    const nextBtn = getByRole("button", { name: "Next photo" }) as HTMLButtonElement
    expect(prevBtn.disabled).toBe(true)
    expect(nextBtn.disabled).toBe(false)

    // ArrowLeft at first boundary is a no-op
    fireEvent.keyDown(dialog, { key: "ArrowLeft" })
    expect(document.querySelector("[data-slot=media-gallery-counter]")?.textContent).toBe("1 / 3")

    // Zoom in via button and keyboard, pan while zoomed
    fireEvent.click(getByRole("button", { name: "Zoom in" }))
    expect(getByRole("button", { name: "Zoom 125%, reset to 100%" })).not.toBeNull()
    fireEvent.keyDown(dialog, { key: "+" })
    expect(getByRole("button", { name: "Zoom 150%, reset to 100%" })).not.toBeNull()

    const viewport = document.querySelector("[data-slot=media-gallery-viewport]") as HTMLElement
    fireEvent.pointerDown(viewport, { pointerId: 1, clientX: 100, clientY: 100 })
    fireEvent.pointerMove(viewport, { pointerId: 1, clientX: 140, clientY: 120 })
    fireEvent.pointerUp(viewport, { pointerId: 1 })
    const zoomedImg = document.querySelector("[data-slot=media-gallery-zoomed]") as HTMLElement
    expect(zoomedImg.style.transform).toContain("translate(40px, 20px)")

    // Navigating to next photo resets zoom and pan to 100% / (0, 0)
    fireEvent.click(nextBtn)
    expect(document.querySelector("[data-slot=media-gallery-counter]")?.textContent).toBe("2 / 3")
    expect(getByRole("button", { name: "Zoom 100%, reset to 100%" })).not.toBeNull()
    const afterNextImg = document.querySelector("[data-slot=media-gallery-zoomed]") as HTMLElement
    expect(afterNextImg.style.transform).toBe("translate(0px, 0px) scale(1)")

    // Zoom out and reset with keyboard
    fireEvent.keyDown(dialog, { key: "-" })
    expect(getByRole("button", { name: "Zoom 75%, reset to 100%" })).not.toBeNull()
    fireEvent.keyDown(dialog, { key: "0" })
    expect(getByRole("button", { name: "Zoom 100%, reset to 100%" })).not.toBeNull()

    // ArrowRight to last photo, boundary disables next
    fireEvent.keyDown(dialog, { key: "ArrowRight" })
    expect(document.querySelector("[data-slot=media-gallery-counter]")?.textContent).toBe("3 / 3")
    expect((getByRole("button", { name: "Next photo" }) as HTMLButtonElement).disabled).toBe(true)

    // ArrowRight at last boundary is a no-op
    fireEvent.keyDown(dialog, { key: "ArrowRight" })
    expect(document.querySelector("[data-slot=media-gallery-counter]")?.textContent).toBe("3 / 3")

    // ArrowLeft steps back
    fireEvent.keyDown(dialog, { key: "ArrowLeft" })
    expect(document.querySelector("[data-slot=media-gallery-counter]")?.textContent).toBe("2 / 3")
  })

  test("Escape closes the viewer and restores focus to the photo trigger that opened it", async () => {
    setViewport({ width: 1280 })
    const user = userEvent.setup()
    const { getByRole, queryByRole } = render(<MediaGallery items={PHOTOS} />)

    const triggerB = getByRole("button", { name: "Open Cedar Trail" })
    triggerB.focus()
    await user.keyboard("{Enter}")
    expect(getByRole("dialog")).not.toBeNull()

    await user.keyboard("{Escape}")
    expect(queryByRole("dialog")).toBeNull()
    expect(document.activeElement).toBe(triggerB)
  })

  test("restores focus to nearest remaining item (or gallery root) when the opening item is removed", async () => {
    setViewport({ width: 1280 })
    const user = userEvent.setup()
    const { getByRole, queryByRole, rerender } = render(<MediaGallery items={PHOTOS} />)

    const triggerB = getByRole("button", { name: "Open Cedar Trail" })
    await user.click(triggerB)
    expect(getByRole("dialog")).not.toBeNull()

    // Navigate to C, then remove the opening item B
    await user.click(getByRole("button", { name: "Next photo" }))
    expect(document.querySelector("[data-slot=media-gallery-counter]")?.textContent).toBe("3 / 3")

    rerender(<MediaGallery items={[PHOTOS[0], PHOTOS[2]]} />)
    expect(document.querySelector("[data-slot=media-gallery-counter]")?.textContent).toBe("2 / 2")

    // Escape closes viewer; opening item B is gone, so focus falls back to nearest remaining item (index 1 -> C)
    await user.keyboard("{Escape}")
    expect(queryByRole("dialog")).toBeNull()
    expect(document.activeElement).toBe(getByRole("button", { name: "Open Stone Bridge" }))

    // Now open Stone Bridge and remove all items while open -> viewer closes and focuses gallery root
    await user.click(getByRole("button", { name: "Open Stone Bridge" }))
    expect(getByRole("dialog")).not.toBeNull()
    await act(async () => {
      rerender(<MediaGallery items={[]} />)
    })
    expect(queryByRole("dialog")).toBeNull()
    expect(document.activeElement).toBe(document.querySelector("[data-slot=media-gallery]"))
  })

  test("keeps the same photo open when items are reordered", () => {
    setViewport({ width: 1280 })
    const { getByRole, rerender } = render(<MediaGallery items={PHOTOS} />)
    fireEvent.click(getByRole("button", { name: "Open Harbor Dawn" }))
    expect(document.querySelector("[data-slot=media-gallery-counter]")?.textContent).toBe("1 / 3")

    // Move Harbor Dawn to the end
    rerender(<MediaGallery items={[PHOTOS[1], PHOTOS[2], PHOTOS[0]]} />)
    expect(getByRole("dialog").textContent).toContain("Harbor Dawn")
    expect(document.querySelector("[data-slot=media-gallery-counter]")?.textContent).toBe("3 / 3")
    expect((getByRole("button", { name: "Next photo" }) as HTMLButtonElement).disabled).toBe(true)
  })
})

describe("MediaGallery selection", () => {
  test("selection is off by default", () => {
    const { queryAllByRole } = render(<MediaGallery items={PHOTOS} />)
    expect(queryAllByRole("checkbox").length).toBe(0)
    expect(document.querySelector("[data-slot=media-gallery-selection-bar]")).toBeNull()
  })

  test("pointer and keyboard selection report the same photo IDs and leave the viewer closed", async () => {
    setViewport({ width: 1280 })
    const user = userEvent.setup()
    const reportedPointer: string[][] = []
    const reportedKeyboard: string[][] = []

    // Pointer selection
    const p = render(
      <MediaGallery
        items={PHOTOS}
        selectable
        onSelectedIdsChange={(ids) => reportedPointer.push(ids)}
      />,
    )
    await user.click(p.getByRole("checkbox", { name: "Select Harbor Dawn" }))
    await user.click(p.getByRole("checkbox", { name: "Select Stone Bridge" }))
    expect(p.queryByRole("dialog")).toBeNull()
    expect(document.querySelector("[data-slot=media-gallery-selection-count]")?.textContent).toBe(
      "2 selected",
    )
    p.unmount()

    // Keyboard selection (Space on checkbox)
    const k = render(
      <MediaGallery
        items={PHOTOS}
        selectable
        onSelectedIdsChange={(ids) => reportedKeyboard.push(ids)}
      />,
    )
    const cbA = k.getByRole("checkbox", { name: "Select Harbor Dawn" })
    const cbC = k.getByRole("checkbox", { name: "Select Stone Bridge" })
    cbA.focus()
    await user.keyboard(" ")
    cbC.focus()
    await user.keyboard(" ")
    expect(k.queryByRole("dialog")).toBeNull()

    expect(JSON.stringify(reportedKeyboard)).toBe(JSON.stringify(reportedPointer))
    expect(JSON.stringify(reportedKeyboard[reportedKeyboard.length - 1])).toBe(
      JSON.stringify(["photo-a", "photo-c"]),
    )

    // Select all and Clear leave viewer closed
    await user.click(k.getByRole("button", { name: "Select all" }))
    expect(document.querySelector("[data-slot=media-gallery-selection-count]")?.textContent).toBe(
      "3 selected",
    )
    await user.click(k.getByRole("button", { name: "Clear" }))
    expect(document.querySelector("[data-slot=media-gallery-selection-bar]")).toBeNull()
    expect(k.queryByRole("dialog")).toBeNull()
  })
})

describe("MediaGallery reduced motion and ScreenTile regression", () => {
  test("reduced motion drops animation and hover-lift classes", () => {
    setViewport({ width: 1280, reducedMotion: false })
    const moving = render(<MediaGallery items={PHOTOS} defaultActiveId="photo-a" />)
    const movingHtml = document.body.innerHTML
    expect(movingHtml).toContain("motion-safe:transition-")
    expect(movingHtml).toContain("hover:motion-safe:-translate-y-0.5")
    moving.unmount()

    setViewport({ width: 1280, reducedMotion: true })
    render(<MediaGallery items={PHOTOS} defaultActiveId="photo-a" />)
    const stillHtml = document.body.innerHTML
    expect(stillHtml).not.toContain("motion-safe:transition-")
    expect(stillHtml).not.toContain("hover:motion-safe:-translate-y-0.5")
    expect(stillHtml).toContain("data-open:animate-none")
  })

  test("existing ScreenTile still opens and zooms as before", () => {
    setViewport({ width: 1280, reducedMotion: false })
    const { getByRole } = render(
      <ScreenTile src={PHOTOS[0].src} title="Home Screen" device="desktop" theme="light" />,
    )
    fireEvent.click(getByRole("button", { name: "Open Home Screen" }))
    const dialog = getByRole("dialog")
    expect(dialog).not.toBeNull()
    fireEvent.click(getByRole("button", { name: "Zoom in" }))
    expect(getByRole("button", { name: "Zoom 125%, reset to 100%" })).not.toBeNull()
    fireEvent.keyDown(dialog, { key: "0" })
    expect(getByRole("button", { name: "Zoom 100%, reset to 100%" })).not.toBeNull()
  })
})

describe("MediaGallery review regressions", () => {
  test("retries failed image URLs on viewer open or explicit retry and clears failure on load", async () => {
    setViewport({ width: 1280 })
    const { container, getByRole, queryByRole } = render(<MediaGallery items={[PHOTOS[0]]} />)

    // Fail the grid thumbnail
    const gridImg = container.querySelector("img") as HTMLImageElement
    fireEvent.error(gridImg)
    expect(container.querySelector("[data-slot=media-gallery-fallback]")).not.toBeNull()

    // Opening the viewer retries the image instead of staying stuck on fallback
    fireEvent.click(getByRole("button", { name: "Open Harbor Dawn" }))
    const viewerImg = document.querySelector("[data-slot=media-gallery-zoomed]") as HTMLImageElement
    expect(viewerImg).not.toBeNull()

    // Failing inside the viewer shows fallback with an explicit retry button
    fireEvent.error(viewerImg)
    expect(document.querySelector("[data-slot=media-gallery-lightbox-fallback]")).not.toBeNull()
    fireEvent.click(getByRole("button", { name: "Try again" }))

    const retriedImg = document.querySelector(
      "[data-slot=media-gallery-zoomed]",
    ) as HTMLImageElement
    expect(retriedImg).not.toBeNull()

    // Loading clears the broken state for both viewer and grid
    fireEvent.load(retriedImg)
    fireEvent.click(getByRole("button", { name: "Close" }))
    // UI SDK keeps a closing dialog mounted until its exit finishes.
    await waitFor(() => expect(queryByRole("dialog")).toBeNull())
    expect(container.querySelector("[data-slot=media-gallery-fallback]")).toBeNull()
    expect(container.querySelector("img")).not.toBeNull()
  })

  test("keeps the lightbox mounted across loading transitions and does not reopen after closing", async () => {
    setViewport({ width: 1280 })
    const { getByRole, queryByRole, rerender } = render(<MediaGallery items={PHOTOS} />)

    fireEvent.click(getByRole("button", { name: "Open Harbor Dawn" }))
    expect(getByRole("dialog")).not.toBeNull()

    // Entering loading keeps the dialog mounted instead of unmounting it with stale activeId
    rerender(<MediaGallery items={PHOTOS} loading />)
    expect(queryByRole("dialog")).not.toBeNull()

    // Closing while loading clears activeId so finishing the refresh does not reopen the modal
    fireEvent.click(getByRole("button", { name: "Close" }))
    // UI SDK keeps a closing dialog mounted until its exit finishes.
    await waitFor(() => expect(queryByRole("dialog")).toBeNull())

    rerender(<MediaGallery items={PHOTOS} loading={false} />)
    expect(queryByRole("dialog")).toBeNull()
  })

  test("skips viewer shortcuts when typing in editable controls or when a child handles the key", () => {
    setViewport({ width: 1280 })
    const { getByLabelText, getByRole } = render(
      <MediaGallery
        items={PHOTOS}
        defaultActiveId="photo-b"
        renderLightboxActions={() => (
          <>
            <input type="text" aria-label="Caption" defaultValue="Cedar" />
            <button type="button" onKeyDown={(e) => e.preventDefault()}>
              Custom control
            </button>
          </>
        )}
      />,
    )

    const captionInput = getByLabelText("Caption")
    captionInput.focus()

    // Zoom in once so pressing 0 would visibly reset if intercepted
    fireEvent.click(getByRole("button", { name: "Zoom in" }))
    expect(getByRole("button", { name: "Zoom 125%, reset to 100%" })).not.toBeNull()

    const leftEv = new KeyboardEvent("keydown", {
      key: "ArrowLeft",
      bubbles: true,
      cancelable: true,
    })
    captionInput.dispatchEvent(leftEv)
    expect(leftEv.defaultPrevented).toBe(false)
    expect(document.querySelector("[data-slot=media-gallery-counter]")?.textContent).toBe("2 / 3")

    const zeroEv = new KeyboardEvent("keydown", { key: "0", bubbles: true, cancelable: true })
    captionInput.dispatchEvent(zeroEv)
    expect(zeroEv.defaultPrevented).toBe(false)
    expect(getByRole("button", { name: "Zoom 125%, reset to 100%" })).not.toBeNull()

    const minusEv = new KeyboardEvent("keydown", { key: "-", bubbles: true, cancelable: true })
    captionInput.dispatchEvent(minusEv)
    expect(minusEv.defaultPrevented).toBe(false)
    expect(getByRole("button", { name: "Zoom 125%, reset to 100%" })).not.toBeNull()

    // Child that already prevented default also suppresses viewer navigation
    const customBtn = getByRole("button", { name: "Custom control" })
    fireEvent.keyDown(customBtn, { key: "ArrowLeft" })
    expect(document.querySelector("[data-slot=media-gallery-counter]")?.textContent).toBe("2 / 3")
  })

  test("separates tile selection and actions in a wrapping overlay and wraps narrow selection and lightbox bars", () => {
    setViewport({ width: 360 })
    const { container } = render(
      <MediaGallery
        items={PHOTOS}
        selectable
        defaultSelectedIds={["photo-a"]}
        defaultActiveId="photo-b"
        renderItemActions={() => (
          <>
            <Button size="sm" style={{ width: 72 }}>
              Edit
            </Button>
            <Button size="sm" style={{ width: 72 }}>
              Delete
            </Button>
          </>
        )}
        renderSelectionActions={() => (
          <>
            <Button size="sm" style={{ width: 100 }}>
              Download
            </Button>
            <Button size="sm" style={{ width: 100 }}>
              Archive
            </Button>
          </>
        )}
        renderLightboxActions={() => (
          <>
            <Button size="sm" style={{ width: 60 }}>
              Share
            </Button>
            <Button size="sm" style={{ width: 60 }}>
              Info
            </Button>
          </>
        )}
      />,
    )

    // Tile overlay: leading (checkbox) and actions share a wrapping row instead of overlapping absolute boxes
    const overlay = container.querySelector("[data-slot=media-gallery-overlay-top]") as HTMLElement
    const leading = container.querySelector("[data-slot=media-gallery-leading]") as HTMLElement
    const actions = container.querySelector("[data-slot=media-gallery-actions]") as HTMLElement
    expect(overlay).not.toBeNull()
    expect(overlay.className).toContain("flex-wrap")
    expect(overlay.contains(leading)).toBe(true)
    expect(overlay.contains(actions)).toBe(true)
    expect(actions.className).not.toContain("absolute")
    expect(actions.className).toContain("flex-wrap")
    expect(actions.className).toContain("max-w-full")

    // Selection bar wraps caller actions within the capsule width
    const selBar = document.querySelector("[data-slot=media-gallery-selection-bar]") as HTMLElement
    const selActions = document.querySelector(
      "[data-slot=media-gallery-selection-actions]",
    ) as HTMLElement
    expect(selBar.className).toContain("flex-wrap")
    expect(selBar.className).toContain("max-w-[calc(100vw-2rem)]")
    expect(selActions).not.toBeNull()
    expect(selActions.className).toContain("flex-wrap")
    expect(selActions.className).toContain("max-w-full")

    // Lightbox bar wraps caller actions onto a responsive second row
    const lightboxBar = document.querySelector(
      "[data-slot=media-gallery-lightbox-bar]",
    ) as HTMLElement
    const lightboxControls = document.querySelector(
      "[data-slot=media-gallery-lightbox-controls]",
    ) as HTMLElement
    const lightboxActions = document.querySelector(
      "[data-slot=media-gallery-lightbox-actions]",
    ) as HTMLElement
    expect(lightboxBar.className).toContain("flex-wrap")
    expect(lightboxBar.className).toContain("max-w-[calc(100vw-2rem)]")
    expect(lightboxControls).not.toBeNull()
    expect(lightboxActions).not.toBeNull()
    expect(lightboxActions.className).toContain("flex-wrap")
    expect(lightboxActions.className).toContain("max-w-full")
  })
})
