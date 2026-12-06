import type { Primitive } from "@ui-sdk/core"
import type * as React from "react"
import { useControllerTarget } from "./controller-target"
import { HandleScope, useNearest } from "./use-primitive"

// A part that can sit outside its component, like a trigger in a list row. It
// renders with the instance `controller` names, else the nearest one.
function Connected({
  primitive,
  controller,
  fallback,
  children,
}: {
  primitive: Primitive
  controller: object | undefined
  fallback: () => React.ReactNode
  children: React.ReactNode
}) {
  const nearest = useNearest(primitive)
  const handle = useControllerTarget(controller, nearest)
  if (!handle) {
    return fallback()
  }
  return controller ? (
    <HandleScope handle={handle}>{children}</HandleScope>
  ) : (
    children
  )
}

export { Connected }
