type Attrs = Record<string, string | undefined>

// Copied from the UI SDK React Native renderer (packages/react-native/src/native-props.ts).
// ARIA attributes React Native reads as they are.
const ariaProps = new Set([
  "aria-label",
  "aria-labelledby",
  "aria-live",
  "aria-modal",
  "aria-hidden",
  "aria-valuemin",
  "aria-valuemax",
  "aria-valuenow",
  "aria-valuetext",
])

// ARIA attributes that become a key of `accessibilityState`. Native has no
// pressed state, so a toggle button reports it as checked.
const stateNames: Record<string, string> = {
  "aria-checked": "checked",
  "aria-pressed": "checked",
  "aria-disabled": "disabled",
  "aria-selected": "selected",
  // The current page or step is the nearest native has to "selected", unless
  // the part says whether it is selected itself, as a calendar's today does.
  "aria-current": "selected",
  "aria-expanded": "expanded",
  "aria-busy": "busy",
}

const hiddenStyle = { display: "none" } as const

function stateValue(name: string, value: string) {
  return name === "aria-checked" && value === "mixed"
    ? "mixed"
    : name === "aria-current"
      ? value !== "false"
      : value === "true"
}

/**
 * React Native props for a part's attributes: its role, `aria-*` props the
 * platform reads, and `accessibilityState` for the rest of its state. `data-*`
 * and attributes with no native meaning, like `type` or `aria-controls`, stay
 * out; state reaches `render`, `style` and `children` as functions instead.
 */
function toNativeProps(attrs: Attrs) {
  const props: Record<string, unknown> = {}
  const state: Record<string, unknown> = {}
  for (const name in attrs) {
    const value = attrs[name]
    if (value === undefined) {
      continue
    }
    if (name === "role") {
      props.role = value
    } else if (name === "id") {
      props.nativeID = value
    } else if (name === "disabled") {
      props.disabled = true
    } else if (name === "hidden") {
      props.style = hiddenStyle
    } else if (name === "tabindex") {
      props.focusable = value !== "-1"
    } else if (name === "aria-current" && attrs["aria-selected"] !== undefined) {
      // `aria-selected` says it, so being current doesn't select the part.
    } else if (name in stateNames) {
      state[stateNames[name]] = stateValue(name, value)
    } else if (ariaProps.has(name)) {
      props[name] = value === "true" ? true : value === "false" ? false : value
    }
  }
  if (Object.keys(state).length) {
    props.accessibilityState = state
  }
  return props
}

export { toNativeProps }
