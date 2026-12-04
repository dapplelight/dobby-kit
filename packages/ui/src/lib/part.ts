// A part with a `render` prop and `data-*` state, on UI SDK's `renderElement`.
// UI SDK's own merging differs (it adds no state attributes, skips `undefined`,
// orders class names the other way and lets `preventDefault()` skip a handler),
// so the merging apps rely on is spelled out here.
import { mergeProps, renderElement } from "@ui-sdk/react/primitive"
import * as React from "react"
import { cn } from "./utils.js"

type Props = Record<string, unknown>

/** A tag's props, plus `render`: an element, or a function of the props and state. */
export type PartProps<T extends keyof React.JSX.IntrinsicElements> =
  React.ComponentPropsWithRef<T> & {
    render?:
      | React.ReactElement
      | ((
          // biome-ignore lint/suspicious/noExplicitAny: the props are spread onto whatever element the caller picks
          props: React.HTMLAttributes<any> & { ref?: React.Ref<any> | undefined },
          state: Props,
        ) => React.ReactElement)
      | undefined
  }

/**
 * `over` wins, `undefined` included. Class names join (`over` first), styles
 * merge, and both event handlers run (`over` first, even after `preventDefault()`).
 */
function merge(base: Props, over: Props) {
  const out = { ...base }
  for (const key in over) {
    const a = out[key]
    const b = over[key]
    if (key === "className") out[key] = a && b ? `${b} ${a}` : b || a
    else if (key === "style") out[key] = a && b ? { ...a, ...b } : a || b
    else if (/^on[A-Z]/.test(key) && (b === undefined || typeof b === "function")) {
      if (b === undefined) out[key] = a
      else if (typeof a !== "function") out[key] = b
      else
        out[key] = (...args: unknown[]) => {
          const result = b(...args)
          a(...args)
          return result
        }
    } else out[key] = b
  }
  return out
}

/** `true` is an empty attribute; falsy values are left out. */
function dataAttributes(state: Props) {
  const out: Props = {}
  for (const [key, value] of Object.entries(state))
    if (value) out[`data-${key.toLowerCase()}`] = value === true ? "" : String(value)
  return out
}

/**
 * One part element: `render` swaps it, `className` merges over the defaults,
 * `state` becomes `data-*`. Calls no hooks, so a Server Component can render it.
 */
export function usePart<T extends keyof React.JSX.IntrinsicElements>(
  tag: T,
  slot: string,
  base: string,
  part: PartProps<T>,
  extra: Props = {},
  state: Props = {},
) {
  const { className, render, ...rest } = part as PartProps<"div">
  const fullState = { slot, ...state }
  const props = {
    ...dataAttributes(fullState),
    ...merge({ ...extra, className: cn(base, className) }, rest as Props),
  } as Props

  if (!render) return renderElement(tag, tag === "button" ? { type: "button", ...props } : props)
  if (typeof render === "function") return renderElement(tag, props, render, fullState)

  // An element passed in from a Server Component can arrive wrapped in a lazy (react#32392).
  const element = (
    React.isValidElement(render) ? render : React.Children.toArray(render)[0]
  ) as React.ReactElement<Props>
  const merged = merge(props, element.props)
  const { ref } = mergeProps({ ref: props.ref }, { ref: element.props.ref })
  if (ref) merged.ref = ref
  return React.cloneElement(element, merged)
}
