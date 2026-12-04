// Helpers for wrapping UI SDK parts so they keep Radix's shape: `asChild` and
// a `data-state` attribute apps style against.
import { mergeProps, renderElement } from "@ui-sdk/react/primitive"
import * as React from "react"

/** The one child element `asChild` hands the part's props to, or undefined. */
export function asChildElement(asChild: boolean | undefined, children: React.ReactNode) {
  return asChild && React.isValidElement(children)
    ? (children as React.ReactElement<Record<string, unknown>>)
    : undefined
}

/**
 * A `render` function that renders `tag` (or the `asChild` element, with its own props
 * merged in) and adds `data-state` computed from the part's state.
 */
export function renderWithState<State>(
  tag: string,
  dataState: (state: State) => string | undefined,
  child?: React.ReactElement<Record<string, unknown>>,
) {
  return (props: Record<string, unknown>, state: State) => {
    const merged = { ...props, "data-state": dataState(state) }
    return child
      ? React.cloneElement(child, mergeProps(child.props, merged))
      : React.createElement(tag, merged)
  }
}

/**
 * A `render` function for a UI SDK part that puts back the `data-slot` the component
 * names (UI SDK writes its own over it), adds `extra` attributes from the part's state,
 * and hands the caller's own `render` (element or function) the props as usual.
 */
export function slotRender<State>(
  tag: string,
  slot: string,
  userRender?: unknown,
  extra?: (state: State) => Record<string, unknown>,
) {
  return (props: Record<string, unknown>, state: State) =>
    renderElement(
      tag,
      { ...props, "data-slot": slot, ...extra?.(state) },
      userRender as never,
      state as never,
    )
}
