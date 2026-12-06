type Listener = (event: Event) => void

/**
 * What core binds in place of a DOM element: the part's host component, with
 * the few element methods core calls. Attributes core writes to it after
 * render, like a highlighted item's, reach the part through `subscribe`.
 */
type HostElement = ReturnType<typeof createHostElement>

type Host = {
  focus?: () => void
  blur?: () => void
  scrollTo?: (options: { x?: number; y?: number; animated?: boolean }) => void
  measureInWindow?: (
    done: (x: number, y: number, width: number, height: number) => void
  ) => void
}

// Core checks what an element is with `instanceof`, which throws where the
// class doesn't exist. These are classes nothing is an instance of.
const domClasses =
  "MouseEvent KeyboardEvent PointerEvent TouchEvent Element HTMLElement Node ShadowRoot Document HTMLInputElement HTMLTextAreaElement HTMLSelectElement HTMLLabelElement HTMLButtonElement HTMLSlotElement HTMLProgressElement HTMLOutputElement HTMLMeterElement HTMLIFrameElement HTMLFormElement HTMLFieldSetElement HTMLDialogElement HTMLAnchorElement".split(
    " "
  )

function defineDomClasses() {
  const scope = globalThis as Record<string, unknown>
  for (const name of domClasses) {
    scope[name] ??= class {}
  }
}

type Layout = { x: number; y: number; width: number; height: number }

// What `element.ownerDocument` gives core: the element that has focus, which
// is the only state it reads. Nothing on a phone fires document events.
const hostDocument = {
  activeElement: null as object | null,
  addEventListener() {},
  removeEventListener() {},
  body: null,
  documentElement: null,
  defaultView: null,
  getElementById: () => null,
}

// Whoever shows something laid out, like an indicator, hears every host's layout.
const layoutListeners = new Set<(element: object) => void>()

function onLayout(listener: (element: object) => void) {
  layoutListeners.add(listener)
  return () => {
    layoutListeners.delete(listener)
  }
}

// Hosts have no document order, so it is the order they first attached in.
let attached = 0

function createHostElement() {
  defineDomClasses()
  let order = 0
  let layout: Layout = { x: 0, y: 0, width: 0, height: 0 }
  const attributes = new Map<string, string>()
  const listeners = new Map<string, Set<Listener>>()
  const watchers = new Set<() => void>()
  const sizeWatchers = new Set<() => void>()
  let component: Host | null = null

  const changed = () => watchers.forEach((watcher) => watcher())

  const element = {
    isConnected: true,
    tagName: "VIEW",
    ownerDocument: hostDocument,
    parentNode: null,
    get host() {
      return component
    },
    attach(next: Host | null) {
      component = next
      if (!next && hostDocument.activeElement === element) {
        hostDocument.activeElement = null
      }
      if (next && !order) {
        order = ++attached
      }
      if (!next && hostDocument.activeElement === element) {
        hostDocument.activeElement = null
      }
    },
    // What the DOM's `id` property says: the part's id attribute.
    id: "",
    role: undefined as string | undefined,
    // The text the host shows, which typeahead reads where the DOM has text nodes.
    textContent: "",
    setLayout(next: Layout) {
      const resized =
        next.width !== layout.width || next.height !== layout.height
      layout = next
      layoutListeners.forEach((listener) => listener(element))
      if (resized) {
        sizeWatchers.forEach((watcher) => watcher())
      }
    },
    onResize(watcher: () => void) {
      sizeWatchers.add(watcher)
      return () => {
        sizeWatchers.delete(watcher)
      }
    },
    // Where it is in the window, which `onLayout` doesn't say: that is relative
    // to the parent. Falls back to the layout when the host can't measure.
    measure() {
      const measure = component?.measureInWindow
      if (!measure) {
        return Promise.resolve(layout)
      }
      return new Promise<Layout>((resolve) =>
        measure.call(component, (x, y, width, height) =>
          resolve({ x, y, width, height })
        )
      )
    },
    // Scrolling is the host's own, so core finds nothing to scroll.
    scrollWidth: 0,
    clientWidth: 0,
    scrollHeight: 0,
    clientHeight: 0,
    getBoundingClientRect: () => ({
      ...layout,
      left: layout.x,
      top: layout.y,
      right: layout.x + layout.width,
      bottom: layout.y + layout.height,
    }),
    compareDocumentPosition: (other: { order?: () => number }) =>
      (other.order?.() ?? 0) > order ? 4 : 2,
    order: () => order,
    matches: () => false,
    attributes,
    subscribe(watcher: () => void) {
      watchers.add(watcher)
      return () => {
        watchers.delete(watcher)
      }
    },
    getAttribute: (name: string) => attributes.get(name) ?? null,
    hasAttribute: (name: string) => attributes.has(name),
    setAttribute(name: string, value: string) {
      if (attributes.get(name) !== value) {
        attributes.set(name, value)
        changed()
      }
    },
    toggleAttribute(name: string, force?: boolean) {
      const on = force ?? !attributes.has(name)
      if (on) {
        element.setAttribute(name, "")
      } else {
        element.removeAttribute(name)
      }
      return on
    },
    removeAttribute(name: string) {
      if (attributes.delete(name)) {
        changed()
      }
    },
    addEventListener(type: string, listener: Listener) {
      let set = listeners.get(type)
      if (!set) {
        listeners.set(type, (set = new Set()))
      }
      set.add(listener)
    },
    removeEventListener(type: string, listener: Listener) {
      listeners.get(type)?.delete(listener)
    },
    dispatchEvent(event: Event) {
      listeners.get(event.type)?.forEach((listener) => listener(event))
      return !event.defaultPrevented
    },
    focus() {
      hostDocument.activeElement = element
      component?.focus?.()
    },
    // There is no scroll position to move; a list in a ScrollView is the app's.
    scrollIntoView() {},
    blur() {
      if (hostDocument.activeElement === element) {
        hostDocument.activeElement = null
      }
      component?.blur?.()
    },
    // Set by the part: a key that core turns into a click presses it.
    click() {},
    getAnimations: () => [],
    querySelector: () => null,
    querySelectorAll: () => [],
    // The host that renders this one's parts around it, so an item is inside its menu.
    parent: null as { parent: unknown } | null,
    contains(other: unknown) {
      for (
        let node = other;
        node;
        node = (node as { parent?: unknown }).parent
      ) {
        if (node === element) {
          return true
        }
      }
      return false
    },
    closest(selector: string) {
      if (selector === "[hidden]") {
        return attributes.has("hidden") ? element : null
      }
      const role = /^\[role="(.+)"\]$/.exec(selector)?.[1]
      for (let node: any = element; role && node; node = node.parent) {
        if (node.role === role) {
          return node
        }
      }
      return null
    },
    getRootNode: () => hostDocument,
  }
  return element
}

export {
  createHostElement,
  type Host,
  type HostElement,
  hostDocument,
  onLayout,
}
