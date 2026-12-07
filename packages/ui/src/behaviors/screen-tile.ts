// A screenshot viewer's zoom and pan, written once for every renderer: the web
// ScreenTile (kit-ui) and the React Native one (kit-native) both draw this
// definition. It owns the zoom level (clamped, in steps) and where the picture
// has been dragged to; going back to 100% or below centres it again. Opening the
// viewer, drawing it and reading gestures stay with each renderer.
import { defineComponent } from "./define.js"

export const MIN_ZOOM = 0.5
export const MAX_ZOOM = 4
export const ZOOM_STEP = 0.25

export type ScreenDevice = "phone" | "tablet" | "desktop"
export type ScreenTheme = "light" | "dark"

/** `z` held between the zoom limits. */
export const clampZoom = (z: number) =>
  Number.isNaN(z) ? 1 : Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z))

/** 1.25 reads "125". */
export const zoomPercent = (zoom: number) => Math.round(zoom * 100)

export interface ScreenTileState {
  zoom: number
  pan: { x: number; y: number }
}

export interface ScreenTileApi {
  setZoom(zoom: number): void
  zoomIn(): void
  zoomOut(): void
  /** Back to 100%, centred. */
  reset(): void
  /** Moves the picture; only while zoomed in. */
  panTo(x: number, y: number): void
}

export const screenTile = defineComponent<Record<never, never>, ScreenTileState, ScreenTileApi>({
  name: "screen-tile",
  state: () => ({ zoom: 1, pan: { x: 0, y: 0 } }),
  api: ({ store }) => {
    const setZoom = (z: number) => {
      const zoom = clampZoom(z)
      store.set(zoom <= 1 ? { zoom, pan: { x: 0, y: 0 } } : { zoom })
    }
    return {
      setZoom,
      zoomIn: () => setZoom(store.get().zoom + ZOOM_STEP),
      zoomOut: () => setZoom(store.get().zoom - ZOOM_STEP),
      reset: () => store.set({ zoom: 1, pan: { x: 0, y: 0 } }),
      panTo: (x, y) => {
        if (store.get().zoom > 1) store.set({ pan: { x, y } })
      },
    }
  },
  slots: (slot) => ({ root: slot({}) }),
})
