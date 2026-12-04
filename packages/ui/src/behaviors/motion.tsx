"use client"

// Motion behaviours: rows that slide to new places, numbers that roll, lists
// you reorder, rows you swipe aside, and parts that animate in and out. Thin
// React wrappers over UI SDK (createReorder, createSwipeActions, bindHold,
// animateIn / animateOut); FLIP and the roll use the platform (Web Animations,
// CSS transitions). Every one reads usePrefersReducedMotion and stops moving
// when it is on: things still change place, they just do not travel.
import { animateIn, animateOut, bindHold, createReorder, createSwipeActions } from "@ui-sdk/core"
import * as React from "react"

import { useMediaQuery } from "../hooks/use-media-query.js"
import { cn } from "../lib/utils.js"

const EASE = "cubic-bezier(.2,.8,.2,1)"

/** Whether the user asked the OS for reduced motion. False on the server. */
export function usePrefersReducedMotion(): boolean {
  return useMediaQuery("(prefers-reduced-motion: reduce)")
}

// The smallest store UI SDK's builders accept: get, a merging set, subscribe.
type Store<S> = {
  get(): S
  set(patch: Partial<S>): void
  subscribe(listener: () => void): () => void
}
function makeStore<S extends object>(initial: S): Store<S> {
  let state = initial
  const listeners = new Set<() => void>()
  return {
    get: () => state,
    set(patch) {
      const keys = Object.keys(patch) as (keyof S)[]
      if (keys.every((k) => Object.is(state[k], patch[k]))) return
      state = { ...state, ...patch }
      for (const l of listeners) l()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

/** One store and one SDK builder per component, destroyed on unmount. */
function useSdk<S extends object, T>(
  initial: () => S,
  build: (context: { store: Store<S>; onDestroy: (fn: () => void) => void }) => T,
): [S, T, Store<S>] {
  const ref = React.useRef<{ store: Store<S>; api: T; destroy: (() => void)[] } | null>(null)
  if (!ref.current) {
    const store = makeStore(initial())
    const destroy: (() => void)[] = []
    const api = build({ store, onDestroy: (fn: () => void) => destroy.push(fn) })
    ref.current = { store, api, destroy }
  }
  const { store, api, destroy } = ref.current
  React.useEffect(
    () => () => {
      for (const fn of destroy) fn()
    },
    [destroy],
  )
  const state = React.useSyncExternalStore(store.subscribe, store.get, store.get)
  return [state, api, store]
}

/** A ref callback per key that stays the same between renders. */
function useKeyedRefs(attach: (key: string, el: HTMLElement) => (() => void) | undefined) {
  const fn = React.useRef(attach)
  fn.current = attach
  const cache = React.useRef(new Map<string, (el: HTMLElement | null) => () => void>())
  return React.useCallback((key: string) => {
    let ref = cache.current.get(key)
    if (!ref) {
      ref = (el) => {
        const cleanup = el ? fn.current(key, el) : undefined
        return () => cleanup?.()
      }
      cache.current.set(key, ref)
    }
    return ref
  }, [])
}

export interface RowSlideOptions {
  /** Milliseconds. Default 220. */
  duration?: number
}

/**
 * Slides rows to their new places when `keys` changes order (FLIP: measure,
 * then play the move from the old spot). Put the returned ref on each row:
 * `<li ref={slide(row.id)}>`. Rows being dragged are left alone. Reduced
 * motion: rows jump.
 */
export function useRowSlide(
  keys: readonly string[],
  { duration = 220 }: RowSlideOptions = {},
): (key: string) => React.RefCallback<HTMLElement> {
  const els = React.useRef(new Map<string, HTMLElement>())
  const rects = React.useRef(new Map<string, DOMRect>())
  const reduced = usePrefersReducedMotion()
  const ref = useKeyedRefs((key, el) => {
    els.current.set(key, el)
    return () => {
      if (els.current.get(key) === el) els.current.delete(key)
    }
  })
  const signature = keys.join("\u0000")
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measure when the order changes
  React.useLayoutEffect(() => {
    const next = new Map<string, DOMRect>()
    for (const [key, el] of els.current) {
      const now = el.getBoundingClientRect()
      next.set(key, now)
      const was = rects.current.get(key)
      if (reduced || !was || el.hasAttribute("data-dragging") || !el.animate) continue
      const dx = was.left - now.left
      const dy = was.top - now.top
      if (!dx && !dy) continue
      el.animate([{ translate: `${dx}px ${dy}px` }, { translate: "0 0" }], {
        duration,
        easing: EASE,
      })
    }
    rects.current = next
  }, [signature, reduced, duration])
  return ref
}

export interface NumberRollProps extends Omit<React.ComponentProps<"span">, "children"> {
  value: number
  /** Turns the number into text. Default `toLocaleString()`. Digits roll, other characters swap. */
  format?: (value: number) => string
}

/**
 * A number whose digits roll to their new values, like a counter. Screen
 * readers hear the formatted value once. Reduced motion: digits swap.
 */
export function NumberRoll({ value, format, className, ...props }: NumberRollProps) {
  const reduced = usePrefersReducedMotion()
  const text = format ? format(value) : value.toLocaleString()
  const chars = [...text]
  return (
    <span
      data-slot="number-roll"
      className={cn("relative inline-flex whitespace-nowrap tabular-nums", className)}
      {...props}
    >
      <span className="sr-only">{text}</span>
      <span aria-hidden="true" className="inline-flex">
        {chars.map((char, i) => {
          // Keyed from the right so the ones digit stays the ones digit.
          const key = chars.length - i
          const digit = char >= "0" && char <= "9" ? Number(char) : -1
          if (digit < 0) return <span key={`c${key}${char}`}>{char}</span>
          return (
            <span key={`d${key}`} className="relative inline-block h-[1lh] overflow-hidden">
              <span
                data-slot="number-roll-digit"
                className={cn(
                  "flex flex-col",
                  !reduced && "transition-transform duration-500 ease-[cubic-bezier(.2,.8,.2,1)]",
                )}
                style={{ transform: `translateY(-${digit * 10}%)` }}
              >
                {"0123456789".split("").map((d) => (
                  <span key={d}>{d}</span>
                ))}
              </span>
            </span>
          )
        })}
      </span>
    </span>
  )
}

export interface ReorderOptions {
  /** The keys in their current order. */
  order: readonly string[]
  /** Runs with the new order on a drop, a keyboard move or `move`. */
  onOrderChange: (order: string[]) => void
  /** Default `vertical`. */
  orientation?: "vertical" | "horizontal" | "grid"
  /** What screen readers call an item. Default its text. */
  label?: (key: string) => string | undefined
  /** How long a finger presses a row before it lifts, in milliseconds. Default 400. */
  longPressMs?: number
}

export interface Reorder {
  /** Render the items in this order: it follows a drag as it happens. */
  order: string[]
  /** Spread on each item. Alt+Up/Down (Left/Right across) moves it; a long press drags it on touch. */
  itemProps(key: string): {
    ref: React.RefCallback<HTMLElement>
    onKeyDown: React.KeyboardEventHandler
    "data-moving"?: ""
    "data-dragging"?: ""
    style?: React.CSSProperties
  }
  /** Spread on the item's drag handle (a button). Drag it, or Space to lift, arrows to move, Space to drop. */
  handleProps(key: string): {
    onPointerDown: React.PointerEventHandler
    onKeyDown: React.KeyboardEventHandler
    style: React.CSSProperties
  }
  /** Moves an item to `index` now, like a "Move to top" menu item. */
  move(key: string, index: number): boolean
}

/**
 * A list people reorder by dragging a handle, a long press on touch, or the
 * keyboard. Screen readers hear each step. Pair with useRowSlide so the other
 * rows slide aside. Reduced motion: no slide, the dragged row still follows.
 */
export function useReorder({
  order,
  onOrderChange,
  orientation = "vertical",
  label,
  longPressMs = 400,
}: ReorderOptions): Reorder {
  const latest = React.useRef({ onOrderChange, orientation, label })
  latest.current = { onOrderChange, orientation, label }
  type S = { order: string[]; draft: unknown }
  const [state, reorder, store] = useSdk<S, ReturnType<typeof createReorder<S>>>(
    () => ({ order: [...order], draft: null }),
    (context) =>
      // The SDK types its full store; these builders only call get, set and subscribe.
      createReorder<S>(context as never, {
        slot: "item",
        key: "order",
        draft: "draft",
        orientation: () => latest.current.orientation,
        label: (key) => latest.current.label?.(key),
        set: (value) => {
          context.store.set({ order: value })
          latest.current.onOrderChange(value)
          return true
        },
      }),
  )
  // The caller owns the order: follow it between drags.
  const signature = order.join("\u0000")
  // biome-ignore lint/correctness/useExhaustiveDependencies: compare by content
  React.useLayoutEffect(() => {
    if (!state.draft) store.set({ order: [...order] })
  }, [signature])

  const ref = useKeyedRefs((key, el) => {
    const unbind = reorder.bind(el, { key, props: {} })
    // Long press lifts a row on touch; then stop the page scrolling under it.
    let lifted = false
    const unhold = bindHold(el, {
      delay: longPressMs,
      keys: [],
      onPress: ({ input }) => input === "touch" || input === "pen",
      onHold: ({ event }) => {
        lifted = true
        reorder.pointerdown(event as PointerEvent, key)
        return false
      },
      onEnd: () => {
        lifted = false
      },
    })
    const noScroll = (e: TouchEvent) => lifted && e.preventDefault()
    el.addEventListener("touchmove", noScroll, { passive: false })
    return () => {
      unbind()
      unhold()
      el.removeEventListener("touchmove", noScroll)
    }
  })

  const current = reorder.order(state)
  return {
    order: current,
    itemProps: (key) => {
      const dragging = reorder.dragging(state, key)
      return {
        ref: ref(key),
        onKeyDown: (e) => {
          if (!e.altKey || e.target !== e.currentTarget) return
          const across = latest.current.orientation !== "vertical"
          const back = e.key === (across ? "ArrowLeft" : "ArrowUp")
          const fwd = e.key === (across ? "ArrowRight" : "ArrowDown")
          if (!back && !fwd) return
          e.preventDefault()
          const index = current.indexOf(key)
          reorder.move(key, back ? index - 1 : index + 1)
        },
        "data-moving": reorder.moving(state, key) ? "" : undefined,
        "data-dragging": dragging ? "" : undefined,
        style: dragging
          ? { translate: "var(--drag-x, 0px) var(--drag-y, 0px)", position: "relative", zIndex: 1 }
          : undefined,
      }
    },
    handleProps: (key) => ({
      onPointerDown: (e) => reorder.pointerdown(e.nativeEvent, key),
      onKeyDown: (e) => {
        if (reorder.keydown(e.nativeEvent, key)) e.stopPropagation()
      },
      style: { touchAction: "none", cursor: "grab" },
    }),
    move: (key, index) => reorder.move(key, index),
  }
}

export type SwipeSide = "start" | "end"

export interface SwipeActionsOptions {
  /** Runs a side's first action on a long swipe (past `fullSwipe` of the width). Return whether it ran. */
  onFullSwipe?: (key: string, side: SwipeSide) => boolean
  /** Share of the row's width a swipe must pass to run the first action. Default 0.6. */
  fullSwipe?: number
  /** Whether a row can't be swiped. */
  disabled?: (key: string) => boolean
}

export interface SwipeActions {
  /** The row whose actions show, if any. */
  open: { key: string; side: SwipeSide } | null
  /** Spread on the row (relative, overflow hidden). Touch swipes it; Left/Right open its actions. */
  rowProps(key: string): {
    ref: React.RefCallback<HTMLElement>
    onPointerDown: React.PointerEventHandler
    onKeyDown: React.KeyboardEventHandler
    style: React.CSSProperties
  }
  /** Spread on the row's sliding content. */
  contentProps(key: string): {
    style: React.CSSProperties
    "data-swipe"?: SwipeSide
    "data-swiping"?: ""
    "data-full"?: ""
  }
  /** Spread on the actions sitting under one side of the row. Hidden ones are inert. */
  actionsProps(
    key: string,
    side: SwipeSide,
  ): { ref: React.RefCallback<HTMLElement>; "data-side": SwipeSide; inert?: boolean }
  show(key: string, side: SwipeSide, options?: { focus?: boolean }): boolean
  close(options?: { focus?: boolean }): boolean
}

/**
 * Rows a finger swipes aside to their actions, like Mail. A mouse doesn't
 * swipe: show the same actions on hover instead (`[@media(hover:hover)]`).
 * Reduced motion: the row still follows the finger but snaps open and shut.
 */
export function useSwipeActions({
  onFullSwipe,
  fullSwipe = 0.6,
  disabled,
}: SwipeActionsOptions = {}): SwipeActions {
  const latest = React.useRef({ onFullSwipe, fullSwipe, disabled })
  latest.current = { onFullSwipe, fullSwipe, disabled }
  const reduced = usePrefersReducedMotion()
  type S = { open: { key: string; side: SwipeSide } | null; draft: unknown }
  const [state, swipe] = useSdk<S, ReturnType<typeof createSwipeActions<S>>>(
    () => ({ open: null, draft: null }),
    (context) =>
      createSwipeActions<S>(context as never, {
        key: "open",
        draft: "draft",
        fullSwipe: () => latest.current.fullSwipe,
        disabled: (key) => latest.current.disabled?.(key) ?? false,
        onFullSwipe: (key, side) => latest.current.onFullSwipe?.(key, side) ?? false,
      }),
  )
  const rowRef = useKeyedRefs((key, el) => swipe.bindRow(el, key))
  const actionRefs = useKeyedRefs((id, el) => {
    const [key, side] = JSON.parse(id) as [string, SwipeSide]
    return swipe.bindActions(el, key, side)
  })
  return {
    open: state.open,
    rowProps: (key) => ({
      ref: rowRef(key),
      onPointerDown: (e) => {
        if (e.pointerType !== "mouse")
          swipe.pointerdown(e.nativeEvent, key, e.currentTarget as HTMLElement)
      },
      onKeyDown: (e) => {
        if (swipe.keydown(e.nativeEvent, key)) e.preventDefault()
      },
      // The page may scroll up and down; sideways moves are the swipe's.
      style: { touchAction: "pan-y" },
    }),
    contentProps: (key) => {
      const a = swipe.contentAttrs(state, key)
      const swiping = a["data-swiping"] !== undefined
      return {
        style: {
          translate: `${swipe.offset(state, key)}px 0`,
          transition: swiping || reduced ? "none" : `translate 260ms ${EASE}`,
        },
        "data-swipe": a["data-swipe"],
        "data-swiping": a["data-swiping"] as "" | undefined,
        "data-full": a["data-full"] as "" | undefined,
      }
    },
    actionsProps: (key, side) => {
      const a = swipe.actionsAttrs(state, key, side)
      return {
        ref: actionRefs(JSON.stringify([key, side])),
        "data-side": side,
        inert: a.inert === undefined ? undefined : true,
      }
    },
    show: (key, side, options) => swipe.show(key, side, options),
    close: (options) => swipe.close(options),
  }
}

/**
 * Keeps a part mounted while it animates out. Render it while `mounted`, put
 * `ref` on it, and style its enter and exit with `data-starting-style:` and
 * `data-ending-style:` classes (like `data-starting-style:opacity-0`).
 * Reduced motion: it appears and goes at once.
 */
export function usePresence(open: boolean): {
  mounted: boolean
  ref: React.RefCallback<HTMLElement>
} {
  const [mounted, setMounted] = React.useState(open)
  const [el, setEl] = React.useState<HTMLElement | null>(null)
  const reduced = usePrefersReducedMotion()
  if (open && !mounted) setMounted(true)
  React.useLayoutEffect(() => {
    if (!el || !mounted) return
    if (open) return reduced ? undefined : animateIn(el)
    if (reduced) {
      setMounted(false)
      return
    }
    return animateOut(el, () => setMounted(false))
  }, [el, open, mounted, reduced])
  return { mounted, ref: setEl }
}
