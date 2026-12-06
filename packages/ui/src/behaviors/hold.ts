// Hold to confirm, written once for every renderer: the web HoldButton
// (kit-ui) and the React Native one (kit-native) both draw this definition.
// It owns the state (holding, done), the timing (`holdMs`) and the event
// (`onConfirm`, once). A renderer only turns its own input into `api.press()`
// and `api.release()` and draws `holding` / `done` with its own primitives.
import { type ComponentInstance, defineComponent } from "./define.js"

/** How long a press must last before `onConfirm` runs, in milliseconds. */
export const HOLD_MS = 1200

export interface HoldOptions {
  /** Default 1200. */
  holdMs?: number
  disabled?: boolean
  /** Runs once, when a press lasts `holdMs`. */
  onConfirm?: () => void
}

export interface HoldState {
  holding: boolean
  done: boolean
  disabled: boolean
  holdMs: number
}

export interface HoldApi {
  /** Starts a hold. False when it cannot (done, disabled, already holding). */
  press(): boolean
  /** Ends a hold early: the fill drains and nothing runs. No-op once done. */
  release(): void
}

const baseHoldButton = defineComponent<HoldOptions, HoldState, HoldApi>({
  name: "hold-button",
  options: { holdMs: "number", disabled: "boolean", onConfirm: "callback" },
  state: (o) => ({
    holding: false,
    done: false,
    disabled: !!o.disabled,
    holdMs: o.holdMs ?? HOLD_MS,
  }),
  sync: (o) => ({ disabled: !!o.disabled, holdMs: o.holdMs ?? HOLD_MS }),
  api: ({ store, options }) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    return {
      press() {
        const s = store.get()
        if (s.holding || s.done || s.disabled) return false
        store.set({ holding: true })
        timer = setTimeout(() => {
          timer = undefined
          if (store.get().disabled) return store.set({ holding: false })
          store.set({ holding: false, done: true })
          options().onConfirm?.()
        }, s.holdMs)
        return true
      },
      release() {
        if (timer !== undefined) clearTimeout(timer)
        timer = undefined
        if (store.get().holding) store.set({ holding: false })
      },
    }
  },
  slots: (slot) => ({
    root: slot({
      role: "button",
      attrs: (s) => ({
        "data-holding": s.holding ? "" : undefined,
        "data-done": s.done ? "" : undefined,
        "aria-description": s.done ? undefined : "Press and hold to confirm",
      }),
    }),
  }),
})

export function holdButton(
  options: HoldOptions & { id: string },
): ComponentInstance<HoldState, HoldApi, HoldOptions> {
  const instance = baseHoldButton(options)
  return {
    ...instance,
    get api() {
      return instance.api
    },
    destroy() {
      instance.api.release()
      instance.destroy()
    },
  }
}
