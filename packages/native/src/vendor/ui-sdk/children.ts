import * as React from "react"

// Whether an element of this type is among the children, inside fragments and
// wrapping elements too, so a root never renders a part the app placed.
function hasChild(children: React.ReactNode, type: React.ElementType) {
  for (const child of React.Children.toArray(children)) {
    if (
      React.isValidElement<{ children?: React.ReactNode }>(child) &&
      (child.type === type || hasChild(child.props.children, type))
    ) {
      return true
    }
  }
  return false
}

// Where a root's content part says it's there. `hasChild` can't see a part
// inside a component of the app's own, like a styled `SelectContent`, so the
// part tells its root when it mounts, before the page paints.
const PlacedContext = React.createContext<(() => () => void) | null>(null)

/**
 * For a root that renders its own content part when the app places none:
 * whether one is placed, and the value of the provider its children go in.
 * Its own part goes in `<Placed value={null}>`, so it doesn't count. `wanted`
 * is whether the root would render its own part now. Placed parts always
 * count, so a root that gets its items later already knows about them, but
 * only one it renders a part for renders again when they mount or leave.
 */
function usePlacedContent(wanted: boolean) {
  const placed = React.useRef(0)
  const rendersOwn = React.useRef(wanted)
  const [, rerender] = React.useReducer((count: number) => count + 1, 0)
  const seen = placed.current > 0
  // Children's effects run first, so this sees parts placed or removed in the
  // same commit, whose own calls still read the last commit's `rendersOwn`.
  React.useLayoutEffect(() => {
    rendersOwn.current = wanted
    if (wanted && placed.current > 0 !== seen) {
      rerender()
    }
  })
  const register = React.useCallback(() => {
    placed.current += 1
    if (rendersOwn.current) {
      rerender()
    }
    return () => {
      placed.current -= 1
      if (rendersOwn.current && !placed.current) {
        rerender()
      }
    }
  }, [])
  return [seen, register] as const
}

const Placed = PlacedContext.Provider

/** Called by a content part, so its root doesn't render one of its own as well. */
function usePlaceContent() {
  const register = React.useContext(PlacedContext)
  React.useLayoutEffect(() => register?.(), [register])
}

const notLabelKey = Symbol.for("ui-sdk.not-label")

// Marks a part inside an item that isn't its label, like an icon, so `textOf` skips its text.
function notLabel<Part extends object>(part: Part) {
  ;(part as Record<symbol, boolean>)[notLabelKey] = true
  return part
}

// The text an item shows, from its children, since there is no DOM to read it
// from. An item with a function for children, or a component of the app's that
// renders its text elsewhere, has none, and needs a `label`.
// check-code: allow return-type recursive, so TypeScript cannot infer it.
function textOf(node: React.ReactNode): string {
  if (typeof node === "string" || typeof node === "number") {
    return String(node)
  }
  if (Array.isArray(node)) {
    return node.map(textOf).join("")
  }
  if (!React.isValidElement<Record<string, unknown>>(node)) {
    return ""
  }
  const skipped =
    (node.type as unknown as Record<symbol, boolean>)[notLabelKey] ||
    node.props["aria-hidden"]
  return skipped ? "" : textOf(node.props.children as React.ReactNode)
}

export { hasChild, notLabel, Placed, textOf, usePlaceContent, usePlacedContent }
