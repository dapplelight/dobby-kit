// A before / after split's position, written once for every renderer: the web
// CompareSlider (kit-ui) and the React Native one (kit-native) both draw this
// definition. It owns the split (0 to 100, the share showing "before"), the
// keyboard steps and the clamping. Drawing, hit-testing and gestures stay with
// each renderer.
import { defineComponent } from "./define.js"

export const COMPARE_STEP = 1
export const COMPARE_BIG_STEP = 10

/** `n` held between 0 and 100. */
export const clampSplit = (n: number) => (Number.isNaN(n) ? 50 : Math.min(100, Math.max(0, n)))

/** Where a key sends the split from `pos`, or null if the key does nothing. */
export function splitForKey(key: string, shift: boolean, pos: number): number | null {
  const step = shift ? COMPARE_BIG_STEP : COMPARE_STEP
  if (key === "ArrowLeft" || key === "ArrowDown") return clampSplit(pos - step)
  if (key === "ArrowRight" || key === "ArrowUp") return clampSplit(pos + step)
  if (key === "Home") return 0
  if (key === "End") return 100
  return null
}

export interface CompareSliderOptions {
  defaultValue?: number
}

export interface CompareSliderState {
  pos: number
}

export interface CompareSliderApi {
  /** Moves the split, rounded and clamped. */
  setPos(pos: number): void
  /** Moves it to where `x` falls in a frame `width` wide. */
  setFromX(x: number, width: number): void
  increment(big?: boolean): void
  decrement(big?: boolean): void
}

export const compareSlider = defineComponent<
  CompareSliderOptions,
  CompareSliderState,
  CompareSliderApi
>({
  name: "compare-slider",
  options: { defaultValue: "number" },
  state: (o) => ({ pos: clampSplit(o.defaultValue ?? 50) }),
  api: ({ store }) => {
    const setPos = (pos: number) => store.set({ pos: clampSplit(Math.round(pos)) })
    return {
      setPos,
      setFromX: (x, width) => width > 0 && setPos((x / width) * 100),
      increment: (big) => setPos(store.get().pos + (big ? COMPARE_BIG_STEP : COMPARE_STEP)),
      decrement: (big) => setPos(store.get().pos - (big ? COMPARE_BIG_STEP : COMPARE_STEP)),
    }
  },
  slots: (slot) => ({ root: slot({}) }),
})
