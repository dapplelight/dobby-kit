// A stand-in for react-native so a part renders to markup in plain bun: each
// part becomes a tag, `accessibilityLabel` becomes aria-label, children are kept.
// Import this first, then import the component dynamically.
import { createRequire } from "node:module"

const req = createRequire(import.meta.url)
export const { createElement } = req("../../ui/node_modules/react")
const { renderToStaticMarkup } = req("../../ui/node_modules/react-dom/server")

type Style = Record<string, unknown> | Style[] | null | undefined | false
const flat = (s: Style): Record<string, unknown> =>
  Array.isArray(s) ? Object.assign({}, ...s.map(flat)) : s || {}

const part = (tag: string) => (p: Record<string, unknown>) => {
  const kids = typeof p.children === "function" ? (p.children as () => unknown)() : p.children
  const style = typeof p.style === "function" ? {} : flat(p.style as Style)
  return createElement(
    tag,
    {
      "data-font": style.fontFamily,
      "data-height": style.height,
      "data-min-height": style.minHeight,
      "aria-label": p["aria-label"] ?? p.accessibilityLabel,
      "data-hint": p.accessibilityHint,
    },
    kids as never,
  )
}
class Value {
  constructor(public v: number) {}
  setValue(v: number) {
    this.v = v
  }
  stopAnimation() {}
  interpolate() {
    return 0
  }
}
const anim = () => ({ start() {}, stop() {} })
const animated = part("div")
Object.assign(animated, {})

Bun.plugin({
  name: "rn-stub",
  setup(b) {
    b.module("react-native", () => ({
      exports: {
        View: part("div"),
        Text: part("span"),
        Pressable: part("button"),
        Image: Object.assign(part("img"), {
          resolveAssetSource: () => ({ width: 100, height: 200 }),
        }),
        ScrollView: part("div"),
        KeyboardAvoidingView: part("div"),
        TextInput: part("input"),
        FlatList: (p: {
          data: unknown[]
          renderItem: (i: { item: unknown; index: number }) => unknown
          ListEmptyComponent?: unknown
        }) =>
          createElement(
            "div",
            null,
            ...(p.data.length
              ? p.data.map((item, index) =>
                  createElement("div", { key: index }, p.renderItem({ item, index }) as never),
                )
              : [p.ListEmptyComponent as never]),
          ),
        Modal: (p: { visible?: boolean; children?: unknown }) =>
          p.visible ? (p.children as never) : null,
        Platform: { OS: "android", select: (o: Record<string, unknown>) => o.default },
        PanResponder: { create: () => ({ panHandlers: {} }) },
        Easing: { linear: 0, out: () => 0, quad: 0 },
        Animated: {
          Value,
          View: animated,
          Text: part("span"),
          timing: anim,
          spring: anim,
          loop: anim,
          sequence: anim,
        },
        AppState: { addEventListener: () => ({ remove() {} }) },
        BackHandler: { addEventListener: () => ({ remove() {} }) },
        useColorScheme: () => "light",
        useWindowDimensions: () => ({ width: 400, height: 800 }),
        AccessibilityInfo: {
          isReduceMotionEnabled: () => Promise.resolve(false),
          addEventListener: () => ({ remove() {} }),
        },
      },
      loader: "object",
    }))
  },
})

export const html = (el: unknown): string => renderToStaticMarkup(el)
