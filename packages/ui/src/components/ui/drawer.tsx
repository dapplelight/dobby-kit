"use client"

// A swipeable sheet on UI SDK's drawer: drag to close, snap points, nested sheets, focus trap and
// Escape. `swipeDirection` still names the edge it slides back to (`"down"` is a bottom sheet).
// UI SDK moves the sheet itself with a spring, so the swipe CSS variables (`--drawer-swipe-*`,
// `--drawer-height`, `--nested-drawers`) and `data-swiping` are gone; see MIGRATION.md.
// Put back from Base UI: the trigger's `aria-expanded`, the parent's `data-nested-drawer-open`
// while a nested sheet is open, and the Tab loop (UI SDK only loops Tab inside an element whose
// `data-slot` is `drawer-content`, and here that is the inner div, not the popup).
// Recipe: popup + focus-trap + dismiss + swipe
import {
  DrawerBackdrop,
  DrawerClose as DrawerClosePrimitive,
  DrawerContent as DrawerContentPrimitive,
  DrawerDescription as DrawerDescriptionPrimitive,
  Drawer as DrawerPrimitive,
  DrawerTitle as DrawerTitlePrimitive,
  DrawerTrigger as DrawerTriggerPrimitive,
} from "@ui-sdk/react/drawer"
import { renderElement } from "@ui-sdk/react/primitive"
import type * as React from "react"
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"
import { slotRender } from "../../lib/sdk-part.js"
import { cn } from "../../lib/utils.js"

const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect

function setRef<T>(ref: React.Ref<T> | undefined, value: T | null): (() => void) | undefined {
  if (typeof ref === "function") {
    const cleanup = ref(value)
    return typeof cleanup === "function" ? cleanup : undefined
  }
  if (ref && "current" in ref) {
    ;(ref as React.MutableRefObject<T | null>).current = value
  }
  return undefined
}

const composedPopupRefs = new WeakMap<object, WeakMap<object, React.RefCallback<HTMLElement>>>()

function composePopupRef(
  a: React.Ref<HTMLElement> | undefined,
  b: React.Ref<HTMLElement> | undefined,
): React.Ref<HTMLElement> | undefined {
  if (!a) return b
  if (!b) return a
  if (a === b) return a
  let inner = composedPopupRefs.get(a)
  if (!inner) {
    inner = new WeakMap()
    composedPopupRefs.set(a, inner)
  }
  let composed = inner.get(b)
  if (!composed) {
    composed = (el: HTMLElement | null) => {
      const cleanupA = setRef(a, el)
      const cleanupB = setRef(b, el)
      if (el === null) return
      return () => {
        if (cleanupA) cleanupA()
        else setRef(a, null)
        if (cleanupB) cleanupB()
        else setRef(b, null)
      }
    }
    inner.set(b, composed)
  }
  return composed
}

type ControllerContentIdEntry = {
  owner: object | undefined
  value: string | undefined
  listeners: Set<() => void>
}

const controllerContentIds = new WeakMap<object, ControllerContentIdEntry>()

function getControllerContentIdEntry(controller: object): ControllerContentIdEntry {
  let entry = controllerContentIds.get(controller)
  if (!entry) {
    entry = { owner: undefined, value: undefined, listeners: new Set() }
    controllerContentIds.set(controller, entry)
  }
  return entry
}

function setControllerContentId(
  controller: object | undefined,
  owner: object,
  id: string | undefined,
) {
  if (!controller) return
  const entry = getControllerContentIdEntry(controller)
  entry.owner = owner
  if (entry.value === id) return
  entry.value = id
  for (const listener of entry.listeners) listener()
}

function clearControllerContentId(controller: object | undefined, owner: object) {
  if (!controller) return
  const entry = controllerContentIds.get(controller)
  if (!entry || entry.owner !== owner) return
  entry.owner = undefined
  if (entry.value === undefined) return
  entry.value = undefined
  for (const listener of entry.listeners) listener()
}

const noopSubscribe = () => () => {}

function useControllerContentId(controller: object | undefined): string | undefined {
  const subscribe = useCallback(
    (listener: () => void) => {
      if (!controller) return () => {}
      const { listeners } = getControllerContentIdEntry(controller)
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    [controller],
  )
  const getSnapshot = () => (controller ? controllerContentIds.get(controller)?.value : undefined)
  return useSyncExternalStore(controller ? subscribe : noopSubscribe, getSnapshot, () => undefined)
}

type SwipeDirection = "down" | "up" | "left" | "right"
const SIDE = { down: "bottom", up: "top", left: "left", right: "right" } as const

type DrawerContextProps = {
  modal: boolean | "trap-focus" | undefined
  hasSnapPoints: boolean
  showSwipeHandle: boolean
  swipeDirection: SwipeDirection
  contentId: string | undefined
  setContentId: (id: string | undefined) => void
}

const DrawerContext = createContext<DrawerContextProps | null>(null)

function useDrawer() {
  const context = useContext(DrawerContext)
  if (!context) {
    throw new Error("useDrawer must be used within a Drawer.")
  }
  return context
}

function Drawer({
  controller,
  modal = true,
  showSwipeHandle = false,
  snapPoints,
  swipeDirection = "down",
  ...props
}: Omit<React.ComponentProps<typeof DrawerPrimitive>, "side"> & {
  showSwipeHandle?: boolean
  swipeDirection?: SwipeDirection
}) {
  const [contentId, setLocalContentId] = useState<string | undefined>(undefined)
  const ownerRef = useRef({})
  const controllerRef = useRef(controller)
  controllerRef.current = controller
  const setContentId = useCallback((id: string | undefined) => {
    setLocalContentId(id)
    setControllerContentId(controllerRef.current, ownerRef.current, id)
  }, [])
  useIsomorphicLayoutEffect(() => {
    if (!controller) return
    const owner = ownerRef.current
    setControllerContentId(controller, owner, contentId)
    return () => {
      clearControllerContentId(controller, owner)
    }
  }, [controller, contentId])
  const hasSnapPoints = snapPoints != null && snapPoints.length > 0
  const contextValue = useMemo(
    () => ({ modal, hasSnapPoints, showSwipeHandle, swipeDirection, contentId, setContentId }),
    [modal, hasSnapPoints, showSwipeHandle, swipeDirection, contentId, setContentId],
  )

  return (
    <DrawerContext.Provider value={contextValue}>
      <DrawerPrimitive
        controller={controller}
        modal={modal}
        snapPoints={snapPoints}
        side={SIDE[swipeDirection]}
        {...props}
      />
    </DrawerContext.Provider>
  )
}

function DrawerTrigger({
  className,
  controller,
  render,
  ...props
}: Omit<React.ComponentProps<typeof DrawerTriggerPrimitive>, "className"> & {
  className?: string
}) {
  const contextContentId = useContext(DrawerContext)?.contentId
  const controlledContentId = useControllerContentId(controller)
  const contentId = controller ? controlledContentId : contextContentId
  return (
    <DrawerTriggerPrimitive
      controller={controller}
      data-slot="drawer-trigger"
      className={className}
      render={(p: Record<string, unknown>, s: { open: boolean }) =>
        renderElement(
          "button",
          {
            ...p,
            "data-slot": "drawer-trigger",
            "aria-expanded": s.open,
            ...(p["aria-controls"] && contentId ? { "aria-controls": contentId } : {}),
          },
          render as never,
          s as never,
        )
      }
      {...props}
    />
  )
}

const TABBABLE = [
  "a[href]",
  "area[href]",
  "button",
  "input:not([type=hidden])",
  "select",
  "textarea",
  "iframe",
  "audio[controls]",
  "video[controls]",
  "details > summary:first-of-type",
  '[contenteditable]:not([contenteditable="false"])',
  "[tabindex]",
].join(",")

let uaHidesHiddenAttr: boolean | undefined

function supportsUaHidden(doc: Document) {
  if (uaHidesHiddenAttr !== undefined) return uaHidesHiddenAttr
  const probe = doc.createElement("div")
  probe.hidden = true
  doc.documentElement.appendChild(probe)
  uaHidesHiddenAttr = getComputedStyle(probe).display === "none"
  probe.remove()
  return uaHidesHiddenAttr
}

function isVisible(el: HTMLElement, root: HTMLElement) {
  const ownStyle = getComputedStyle(el)
  if (ownStyle.visibility === "hidden" || ownStyle.visibility === "collapse") return false
  const uaHidden = supportsUaHidden(el.ownerDocument)
  for (let node: HTMLElement | null = el; node && node !== root; node = node.parentElement) {
    const style = node === el ? ownStyle : getComputedStyle(node)
    if (style.display === "none") return false
    // Happy DOM omits the HTML UA rule `[hidden] { display: none }`, so fall back to
    // `[hidden]` only when the environment lacks it and no inline `display` overrides it.
    if (!uaHidden && node.hasAttribute("hidden") && !node.style.display) return false
  }
  return true
}

/** Tab from the last stop goes to the first, Shift+Tab from the first to the last. */
function loopTab(e: React.KeyboardEvent<HTMLElement>) {
  const popup = e.currentTarget
  // A nested sheet's keys bubble here through the React tree; it loops its own.
  if (e.key !== "Tab" || e.defaultPrevented || !popup.contains(e.target as Node)) return
  // ponytail: DOM order only, positive tabindex is not sorted first
  const stops = Array.from(popup.querySelectorAll<HTMLElement>(TABBABLE)).filter(
    (el) =>
      el.tabIndex >= 0 &&
      !el.matches(":disabled") &&
      !el.closest("[inert]") &&
      isVisible(el, popup),
  )
  if (stops.length === 0) {
    e.preventDefault()
    popup.focus()
    return
  }
  const active = document.activeElement
  const atEdge = e.shiftKey ? active === stops[0] || active === popup : active === stops.at(-1)
  if (!atEdge) return
  e.preventDefault()
  ;(e.shiftKey ? stops.at(-1) : stops[0])?.focus()
}

/** The sheet portals itself; this only passes its children through. */
function DrawerPortal({ children }: { children?: React.ReactNode }) {
  return <>{children}</>
}

function DrawerClose({
  className,
  ...props
}: Omit<React.ComponentProps<typeof DrawerClosePrimitive>, "className"> & { className?: string }) {
  return <DrawerClosePrimitive data-slot="drawer-close" className={className} {...props} />
}

function DrawerOverlay({
  className,
  render,
  ...props
}: Omit<React.ComponentProps<typeof DrawerBackdrop>, "className"> & { className?: string }) {
  return (
    <DrawerBackdrop
      render={slotRender("div", "drawer-overlay", render)}
      className={cn(
        "fixed inset-0 z-50 min-h-dvh bg-black/10 select-none supports-backdrop-filter:backdrop-blur-xs supports-[-webkit-touch-callout:none]:absolute",
        className,
      )}
      {...props}
    />
  )
}

function DrawerSwipeHandle({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="drawer-swipe-handle"
      aria-hidden="true"
      className={cn(
        "relative z-10 flex shrink-0 cursor-grab transition-opacity duration-200 group-data-[swipe-axis=x]/drawer-popup:h-full group-data-[swipe-axis=x]/drawer-popup:w-3 group-data-[swipe-axis=x]/drawer-popup:items-center group-data-[swipe-axis=y]/drawer-popup:h-3 group-data-[swipe-axis=y]/drawer-popup:w-full group-data-[swipe-axis=y]/drawer-popup:justify-center group-data-[swipe-direction=down]/drawer-popup:items-end group-data-[swipe-direction=left]/drawer-popup:order-last group-data-[swipe-direction=left]/drawer-popup:justify-start group-data-[swipe-direction=right]/drawer-popup:justify-end group-data-[swipe-direction=up]/drawer-popup:order-last group-data-[swipe-direction=up]/drawer-popup:items-start after:block after:shrink-0 after:rounded-full after:bg-muted group-data-[swipe-axis=x]/drawer-popup:after:h-24 group-data-[swipe-axis=x]/drawer-popup:after:w-1 group-data-[swipe-axis=y]/drawer-popup:after:h-1 group-data-[swipe-axis=y]/drawer-popup:after:w-24 active:cursor-grabbing",
        className,
      )}
      {...props}
    />
  )
}

function DrawerContent({
  className,
  children,
  onKeyDown,
  render,
  ...props
}: Omit<React.ComponentProps<typeof DrawerContentPrimitive>, "className" | "children"> & {
  className?: string
  children?: React.ReactNode
}) {
  const { modal, hasSnapPoints, showSwipeHandle, swipeDirection, setContentId } = useDrawer()
  const swipeAxis = swipeDirection === "down" || swipeDirection === "up" ? "y" : "x"
  const popupRef = useRef<HTMLElement | null>(null)
  const trackPopup = useCallback(
    (el: HTMLElement | null) => {
      popupRef.current = el
      setContentId(el?.id || undefined)
      if (!el) return
      return () => {
        if (popupRef.current === el) popupRef.current = null
        setContentId(undefined)
      }
    },
    [setContentId],
  )

  useIsomorphicLayoutEffect(() => {
    setContentId(popupRef.current?.id || undefined)
  })
  useIsomorphicLayoutEffect(() => () => setContentId(undefined), [setContentId])

  return (
    <>
      {modal === true && <DrawerOverlay data-snap-points={hasSnapPoints ? "" : undefined} />}
      <DrawerContentPrimitive
        render={(p: Record<string, unknown>, state: object) =>
          renderElement(
            "div",
            {
              ...p,
              ref: composePopupRef(trackPopup, p.ref as React.Ref<HTMLElement> | undefined),
              "data-slot": "drawer-popup",
              "data-nested-drawer-open": p["data-nested-open"],
            },
            render as never,
            state as never,
          )
        }
        onKeyDown={(e: React.KeyboardEvent<HTMLElement>) => {
          onKeyDown?.(e as never)
          if (modal !== false) loopTab(e)
        }}
        data-swipe-axis={swipeAxis}
        data-swipe-direction={swipeDirection}
        data-snap-points={hasSnapPoints ? "" : undefined}
        className={cn(
          "group/drawer-popup z-50 flex min-h-0 flex-col bg-bg-surface text-sm text-text-primary outline-none select-none",
          "data-[swipe-direction=down]:rounded-t-xl data-[swipe-direction=down]:border-t data-[swipe-direction=left]:rounded-r-xl data-[swipe-direction=left]:border-r data-[swipe-direction=right]:rounded-l-xl data-[swipe-direction=right]:border-l data-[swipe-direction=up]:rounded-b-xl data-[swipe-direction=up]:border-b",
          "data-[swipe-axis=y]:max-h-[calc(100dvh-6rem)] data-[swipe-axis=y]:data-snap-points:h-[calc(100dvh-3rem)] data-[swipe-axis=y]:data-snap-points:max-h-none",
          "data-[swipe-axis=x]:h-full data-[swipe-axis=x]:w-3/4 data-[swipe-axis=x]:flex-row data-[swipe-axis=x]:sm:w-96",
          className,
        )}
        {...props}
      >
        {showSwipeHandle && <DrawerSwipeHandle />}
        <div
          data-slot="drawer-content"
          className="flex min-h-0 flex-1 flex-col overflow-hidden overscroll-contain rounded-[inherit] select-text"
        >
          {children}
        </div>
      </DrawerContentPrimitive>
    </>
  )
}

function DrawerHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="drawer-header"
      className={cn(
        "flex shrink-0 flex-col gap-0.5 p-4 pb-0 group-data-[swipe-axis=y]/drawer-popup:text-center md:gap-0.5 md:text-left",
        className,
      )}
      {...props}
    />
  )
}

function DrawerFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="drawer-footer"
      className={cn("mt-auto flex shrink-0 flex-col gap-2 p-4 pt-0", className)}
      {...props}
    />
  )
}

function DrawerTitle({
  className,
  ...props
}: Omit<React.ComponentProps<typeof DrawerTitlePrimitive>, "className"> & { className?: string }) {
  return (
    <DrawerTitlePrimitive
      data-slot="drawer-title"
      className={cn("text-base leading-none font-medium text-text-primary", className)}
      {...props}
    />
  )
}

function DrawerDescription({
  className,
  ...props
}: Omit<React.ComponentProps<typeof DrawerDescriptionPrimitive>, "className"> & {
  className?: string
}) {
  return (
    <DrawerDescriptionPrimitive
      data-slot="drawer-description"
      className={cn("text-sm text-balance text-text-muted", className)}
      {...props}
    />
  )
}

export {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerOverlay,
  DrawerPortal,
  DrawerSwipeHandle,
  DrawerTitle,
  DrawerTrigger,
}
