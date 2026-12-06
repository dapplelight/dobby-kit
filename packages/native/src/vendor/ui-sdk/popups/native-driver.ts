import {
  computePlacement,
  layerInput,
  setPopupDriver,
  type PopupDriver,
} from "@ui-sdk/core/renderer"
import { AppState, BackHandler } from "react-native"
import type React from "react"
import {
  createHostElement,
  type HostElement,
  hostDocument,
} from "../host-element"

type Rect = { x: number; y: number; width: number; height: number }

/** One popup in a host: what it renders, whether core has shown it, and where it sits. */
type Entry = {
  id: string
  el: HostElement
  element: React.ReactNode
  shown: boolean
  order: number
  /** A backdrop under the popup swallows touches outside it. */
  backdrop: boolean
  /** Assistive technology reads only this popup and what is above it. */
  modal: boolean
  at?: { x: number; y: number; side: string; align: string }
  /** The popup's rectangle in the window, once placed. */
  window?: Rect
  /** The anchor's, as last measured. */
  anchor?: Rect
  anchorEl?: HostElement
  host: HostStore
  /** Measures and places it again. */
  replace?: () => void
}

/** What a `PopupHost` keeps: its popups, and what it tells them about the screen. */
type HostStore = {
  entries: Set<Entry>
  /** The room popups may use: the window less the insets. */
  viewport: Rect
  /** How long an exit keeps the popup mounted, in milliseconds. */
  exitDuration: number
  /** How many modal popups hide the app from assistive technology. */
  hidden: number
  version: number
  subscribe: (listener: () => void) => () => void
  notify: () => void
}

function createHostStore() {
  const listeners = new Set<() => void>()
  const store: HostStore = {
    entries: new Set(),
    viewport: { x: 0, y: 0, width: 0, height: 0 },
    exitDuration: 0,
    hidden: 0,
    version: 0,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    notify() {
      store.version++
      listeners.forEach((listener) => listener())
    },
  }
  return store
}

const entries = new Map<HostElement, Entry>()
let shownCount = 0

const inside = (rect: Rect | undefined, x: number, y: number) =>
  !!rect &&
  x >= rect.x &&
  x <= rect.x + rect.width &&
  y >= rect.y &&
  y <= rect.y + rect.height

const outside = createHostElement()

function targetAt(store: HostStore, x: number, y: number) {
  const open = [...store.entries]
    .filter((entry) => entry.shown)
    .sort((a, b) => b.order - a.order)
  for (const entry of open) {
    if (inside(entry.window, x, y)) {
      return entry.el
    }
  }
  for (const entry of open) {
    if (!entry.backdrop && entry.anchorEl && inside(entry.anchor, x, y)) {
      return entry.anchorEl
    }
  }
  return outside
}

function pressAt(store: HostStore, x: number, y: number) {
  const target = targetAt(store, x, y)
  const event = {
    type: "click",
    target,
    defaultPrevented: false,
    preventDefault() {},
  } as unknown as Event
  layerInput.press(target as unknown as Node, event, { x, y })
}

function pressEscape(event: { key?: string; defaultPrevented?: boolean }) {
  if (event.key === "Escape" && !event.defaultPrevented) {
    layerInput.escape({
      key: "Escape",
      defaultPrevented: false,
      preventDefault() {},
    } as KeyboardEvent)
  }
}

let watching = 0
let appState: { remove: () => void } | undefined

function watchApp() {
  if (watching++ === 0) {
    appState = AppState.addEventListener("change", (state) => {
      if (state !== "active") {
        layerInput.blur({ type: "blur" } as FocusEvent)
      }
    })
  }
  return () => {
    if (--watching === 0) {
      appState?.remove()
      appState = undefined
    }
  }
}

const noop = () => {}

function after(done: () => void, ms: number) {
  if (ms > 0) {
    const timer = setTimeout(done, ms)
    return () => clearTimeout(timer)
  }
  let stopped = false
  queueMicrotask(() => stopped || done())
  return () => {
    stopped = true
  }
}

// Core keeps a popup as wide as its anchor inside the anchor, for a context area. A submenu
// beside its trigger flips to the side with room and is clamped on screen instead.
function beside(
  anchor: Rect,
  width: number,
  viewport: Rect,
  preferred: string,
  options: { sideOffset?: unknown; collisionPadding?: unknown }
) {
  const offset = Number(options.sideOffset ?? 4)
  const pad = Number(options.collisionPadding ?? 8)
  const min = viewport.x + pad
  const max = viewport.x + viewport.width - pad - width
  const right = anchor.x + anchor.width + offset
  const left = anchor.x - width - offset
  const [first, second] = preferred === "left" ? [left, right] : [right, left]
  const over = (x: number) => Math.max(min - x, x - max, 0)
  const x = over(first) <= over(second) ? first : second
  return Math.min(Math.max(x, min), Math.max(min, max))
}

const position = ((anchorOrGetter, popup, optionsOrGetter = {}) => {
  const el = popup as unknown as HostElement
  const anchorOf = () =>
    typeof anchorOrGetter === "function" ? anchorOrGetter() : anchorOrGetter
  const optionsOf = () =>
    typeof optionsOrGetter === "function" ? optionsOrGetter() : optionsOrGetter
  const entry = entries.get(el)
  let stopped = false
  let ticket = 0
  async function update() {
    const anchor = anchorOf()
    if (!entry || !anchor) {
      return
    }
    const mine = ++ticket
    const target = anchor as unknown as {
      measure?: () => Promise<Rect>
      getBoundingClientRect?: () => Rect
      x?: number
      y?: number
    }
    const box = (await target.measure?.()) ??
      target.getBoundingClientRect?.() ?? {
        width: 0,
        height: 0,
        x: target.x ?? 0,
        y: target.y ?? 0,
      }
    if (stopped || mine !== ticket) {
      return
    }
    entry.anchor = box
    entry.anchorEl = "measure" in target ? (anchor as HostElement) : undefined
    const { width, height } = el.getBoundingClientRect()
    const options = optionsOf()
    const { viewport } = entry.host
    const result = computePlacement(box, { width, height }, viewport, {
      side: options.side ?? "bottom",
      align: options.align ?? "start",
      sideOffset: Number(options.sideOffset ?? 4),
      alignOffset: Number(options.alignOffset ?? 0),
      collisionPadding: Number(options.collisionPadding ?? 8),
    })
    const x =
      result.inside || result.side === "left" || result.side === "right"
        ? beside(box, width, viewport, result.side, options)
        : result.x
    entry.at = {
      x,
      y: result.y,
      side: result.side,
      align: result.align,
    }
    entry.window = { x, y: result.y, width, height }
    entry.host.notify()
  }
  const stopResize = el.onResize(update)
  if (entry) {
    entry.replace = () => void update()
  }
  void update()
  return Object.assign(
    () => {
      stopped = true
      stopResize()
      if (entry) {
        entry.at = entry.window = entry.replace = undefined
      }
    },
    {
      follow: () => void update(),
      place: () => void update(),
    }
  )
}) as NonNullable<PopupDriver["position"]>

const nativeDriver: PopupDriver = {
  live: () => true,
  tree: false,
  focused: () => hostDocument.activeElement as HTMLElement | null,
  isRoot: () => false,
  top: {
    show(el) {
      const entry = entries.get(el as unknown as HostElement)
      if (entry) {
        entry.shown = true
        entry.order = ++shownCount
        entry.host.notify()
      }
    },
    hide(el) {
      const entry = entries.get(el as unknown as HostElement)
      if (entry) {
        entry.shown = false
        entry.host.notify()
      }
    },
  },
  presence: {
    in: (_el, done) => (done ? after(done, 0) : noop),
    out(els, done) {
      const entry = entries.get(els[0] as unknown as HostElement)
      return after(done, entry?.host.exitDuration ?? 0)
    },
    mark: (el, open) => {
      const host = el as unknown as HostElement
      host.setAttribute(open ? "data-open" : "data-closed", "")
      host.removeAttribute(open ? "data-closed" : "data-open")
    },
  },
  modal: {
    lock: () => noop,
    inert(keep) {
      const kept = keep
        .map((el) => entries.get(el as unknown as HostElement))
        .filter((entry): entry is Entry => !!entry)
      for (const entry of kept) {
        entry.modal = true
        entry.host.hidden++
        entry.host.notify()
      }
      const release = () => {
        for (const entry of kept) {
          if (entry.modal) {
            entry.modal = false
            entry.host.hidden--
            entry.host.notify()
          }
        }
      }
      return Object.assign(release, { keep: () => noop })
    },
  },
  listen(layer) {
    const entry = entries.get(layer.el as unknown as HostElement)
    if (entry) {
      entry.backdrop = !!layer.modal
      entry.host.notify()
    }
    const unwatch = watchApp()
    return () => {
      if (entry) {
        entry.backdrop = false
        entry.host.notify()
      }
      unwatch()
    }
  },
  back(close) {
    const subscription = BackHandler.addEventListener(
      "hardwareBackPress",
      () => {
        close({ type: "close", preventDefault() {} } as unknown as Event)
        return true
      }
    )
    return () => subscription.remove()
  },
  // A press reports on release, so the one that closed a popup is already over.
  pressEnd(settle) {
    const timer = setTimeout(settle, 0)
    return () => clearTimeout(timer)
  },
  position,
}

let installed = false

/** Makes popups run on the native driver. Called by every popup part, and safe to call again. */
function installPopupDriver() {
  if (!installed) {
    installed = true
    setPopupDriver(nativeDriver)
  }
}

export {
  createHostStore,
  type Entry,
  entries,
  type HostStore,
  installPopupDriver,
  nativeDriver,
  pressAt,
  pressEscape,
  targetAt,
}
