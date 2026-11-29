/**
 * Stand-ins for `react-native` and `@ui-sdk/react-native`, so the suite runs
 * with neither installed. SIGNET_RN_ADAPTER swaps in the real adapter source. The host stub draws DOM nodes that keep each style
 * as JSON in `data-style`; the behaviour stub implements just the contract the
 * components rely on: roles, `aria-*`, and `style`/`children` as functions of
 * state. Replace it with the real package when it ships (see README).
 */
import { plugin } from "bun"
import * as React from "react"

export const env = {
  scheme: "light" as string | null,
  reduceMotion: false,
  timings: [] as { toValue: number; duration: number }[],
}

const resolve = (s: unknown, state: unknown): unknown => {
  const v = typeof s === "function" ? (s as (x: unknown) => unknown)(state) : s
  return Array.isArray(v) ? Object.assign({}, ...v.map((x) => resolve(x, state))) : v
}
const styleAttr = (style: unknown, state: unknown = {}) =>
  JSON.stringify(resolve(style, state), (_k, v) =>
    v instanceof AnimatedValue ? { translateX: v.v } : v,
  )

class AnimatedValue {
  constructor(public v: number) {}
}

const host = (tag: string) =>
  function Host({
    style,
    children,
    hitSlop,
    onPress,
    accessibilityState: a11y,
    nativeID,
    focusable,
    onLayout,
    disabled,
    ...rest
  }: Record<string, any>) {
    // React Native maps accessibilityState onto the platform's ARIA; do the same.
    for (const k of ["checked", "selected", "disabled", "expanded"])
      if (a11y?.[k] !== undefined && rest[`aria-${k}`] === undefined) rest[`aria-${k}`] = a11y[k]
    return React.createElement(
      "div",
      {
        ...rest,
        id: nativeID,
        "data-focusable": focusable,
        "data-host": tag,
        "data-style": styleAttr(style),
        "data-hitslop": hitSlop ? JSON.stringify(hitSlop) : undefined,
        onClick: disabled ? undefined : onPress,
      },
      children,
    )
  }

const reactNative = {
  View: host("View"),
  Text: host("Text"),
  Pressable: host("Pressable"),
  ScrollView: host("ScrollView"),
  useColorScheme: () => env.scheme,
  AccessibilityInfo: {
    isReduceMotionEnabled: async () => env.reduceMotion,
    addEventListener: () => ({ remove() {} }),
  },
  Animated: {
    Value: AnimatedValue,
    View: host("Animated.View"),
    timing: (_v: AnimatedValue, c: { toValue: number; duration: number }) => ({
      start: () => {
        env.timings.push({ toValue: c.toValue, duration: c.duration })
        _v.v = c.toValue
      },
    }),
  },
}

// A 30-line behaviour layer: state, roles, and state-driven props.
const { Pressable, View } = reactNative
const use = <T,>(value: T | undefined, def: T, cb?: (v: T) => void) => {
  const [own, set] = React.useState(def)
  const v = value !== undefined ? value : own
  return [v, (n: T) => (value === undefined && set(n), cb?.(n))] as const
}
const R = (p: Record<string, any>, state: unknown) => ({
  style: (p.style && ((s: unknown) => resolve(p.style, s))) as never,
  children: typeof p.children === "function" ? p.children(state) : p.children,
})

const TabsCtx = React.createContext<[string, (v: string) => void]>(["", () => {}])
const MenuCtx = React.createContext<[boolean, (o: boolean) => void]>([false, () => {}])

const behaviour = {
  Switch(p: Record<string, any>) {
    const [checked, set] = use(p.checked, p.defaultChecked ?? false, p.onCheckedChange)
    const state = { checked, disabled: !!p.disabled }
    return (
      <Pressable
        role="switch"
        aria-label={p["aria-label"]}
        aria-checked={checked}
        aria-disabled={state.disabled}
        hitSlop={p.hitSlop}
        onPress={() => !p.disabled && set(!checked)}
        style={resolve(p.style, state) as never}
      >
        {R(p, state).children}
      </Pressable>
    )
  },
  SwitchThumb: (p: Record<string, any>) => <View style={p.style}>{p.children}</View>,
  Tabs(p: Record<string, any>) {
    const tuple = use(p.value, p.defaultValue ?? "", p.onValueChange)
    return (
      <TabsCtx.Provider value={[tuple[0], tuple[1]]}>
        <View style={p.style}>{p.children}</View>
      </TabsCtx.Provider>
    )
  },
  TabsList: (p: Record<string, any>) => (
    <View role="tablist" style={p.style}>
      {p.children}
    </View>
  ),
  TabsTab(p: Record<string, any>) {
    const [val, set] = React.useContext(TabsCtx)
    const state = { selected: val === p.value, disabled: !!p.disabled }
    return (
      <Pressable
        role="tab"
        aria-selected={state.selected}
        aria-disabled={state.disabled}
        hitSlop={p.hitSlop}
        onPress={() => !p.disabled && set(p.value)}
        style={resolve(p.style, state) as never}
      >
        {R(p, state).children}
      </Pressable>
    )
  },
  TabsPanel(p: Record<string, any>) {
    const [val] = React.useContext(TabsCtx)
    return val === p.value ? (
      <View role="tabpanel" style={p.style}>
        {p.children}
      </View>
    ) : null
  },
  Menu(p: Record<string, any>) {
    const tuple = use(p.open, p.defaultOpen ?? false, p.onOpenChange)
    return (
      <MenuCtx.Provider value={[tuple[0], tuple[1]]}>
        <View style={p.style}>{p.children}</View>
      </MenuCtx.Provider>
    )
  },
  MenuTrigger(p: Record<string, any>) {
    const [open, set] = React.useContext(MenuCtx)
    return (
      <Pressable
        role="button"
        aria-label={p["aria-label"]}
        aria-expanded={open}
        hitSlop={p.hitSlop}
        onPress={() => set(!open)}
        style={p.style}
      >
        {p.children}
      </Pressable>
    )
  },
  MenuContent(p: Record<string, any>) {
    const [open] = React.useContext(MenuCtx)
    return open ? (
      <View role="menu" style={p.style}>
        {p.children}
      </View>
    ) : null
  },
  MenuItem(p: Record<string, any>) {
    const [, set] = React.useContext(MenuCtx)
    const state = { highlighted: false, disabled: !!p.disabled }
    return (
      <Pressable
        role="menuitem"
        aria-disabled={state.disabled}
        onPress={() => {
          if (p.disabled) return
          p.onSelect?.()
          set(false)
        }}
        style={resolve(p.style, state) as never}
      >
        {R(p, state).children}
      </Pressable>
    )
  },
  MenuSeparator: (p: Record<string, any>) => <View role="separator" style={p.style} />,
}

// SIGNET_RN_ADAPTER=<path to ui-sdk/packages/react-native> swaps the behaviour
// stub for the real adapter (source). Only the host primitives stay stubbed.
const real = process.env.SIGNET_RN_ADAPTER
// The adapter's host elements are not DOM nodes; core skips its id observer
// when the global is missing (as in the adapter's own node tests).
if (real) delete (globalThis as { MutationObserver?: unknown }).MutationObserver
export const mode = real ? "real" : "stub"
const parts = {
  switch: ["Switch", "SwitchThumb"],
  tabs: ["Tabs", "TabsList", "TabsTab", "TabsPanel"],
  menu: ["Menu", "MenuTrigger", "MenuContent", "MenuItem", "MenuSeparator"],
}

const ours: Record<string, Record<string, unknown>> = {
  react: React,
  "react/jsx-runtime": await import("react/jsx-runtime"),
  "react/jsx-dev-runtime": await import("react/jsx-dev-runtime"),
}

plugin({
  name: "rn-host",
  setup(build) {
    build.module("react-native", () => ({ exports: reactNative, loader: "object" }))
    // The adapter lives in another repo with its own react; use ours.
    for (const m of ["react", "react/jsx-runtime", "react/jsx-dev-runtime"])
      build.module(m, () => ({ exports: ours[m]!, loader: "object" }))
  },
})

// Real mode loads the adapter's source (after react-native is stubbed above);
// Menu stays stubbed there until the adapter ships it.
const real_ = real
  ? { ...(await import(`${real}/src/switch.tsx`)), ...(await import(`${real}/src/tabs.tsx`)) }
  : {}
const source = { ...behaviour, ...real_ } as Record<string, unknown>

plugin({
  name: "rn-behaviour",
  setup(build) {
    for (const [sub, names] of Object.entries(parts))
      build.module(`@ui-sdk/react-native/${sub}`, () => ({
        exports: Object.fromEntries(names.map((n) => [n, source[n]])),
        loader: "object",
      }))
  },
})
