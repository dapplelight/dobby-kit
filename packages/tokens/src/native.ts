/**
 * Every theme's tokens as plain JS for React Native (and anything else that
 * cannot read CSS variables): colours as `#rrggbb` or `rgba(r, g, b, a)`
 * strings, lengths as numbers (px at a 16px root).
 *
 *   import { nativeTheme } from "@dobbykit/tokens/native"
 *   const t = nativeTheme("dobby", colorScheme ?? "light")
 *   <View style={{ backgroundColor: t.colors.background, borderRadius: t.radius.md }} />
 *
 * Generated from the theme CSS by `scripts/gen-native.ts`; never edit
 * `native-themes.ts` by hand.
 */

import data from "./native-themes.js"

export type ThemeName = keyof typeof data
export type Mode = "light" | "dark"
/** Contract colour names in camelCase (`--color-card-foreground` -> `cardForeground`). */
export type NativeColors = Record<keyof (typeof data)["dobby"]["light"], string> &
  Record<string, string>
export type NativeNumeric = {
  tabular: { fontVariant: "tabular-nums"[] }
  decimalScale: number
  sizes: { hero: number; stat: number; lg: number; md: number; sm: number }
}
export type NativeDensityPreset = {
  rowMin: number
  touchMin: number
  keypadKey: number
  gutter: number
  cardPad: number
  rowGap: number
}
export type NativeDensity = {
  touch: NativeDensityPreset
  compact: NativeDensityPreset
}
export type NativeTokens = {
  light: NativeColors
  dark: NativeColors
  radius: {
    default: number
    sm: number
    md: number
    lg: number
    xl: number
    "2xl": number
    "4xl": number
    full: number
  }
  /** The density unit: `p-4` is `4 * spacing`. */
  spacing: number
  /** Milliseconds and px. Zero them yourself when the OS asks to reduce motion. */
  motion: {
    duration: { fast: number; base: number; slow: number }
    distance: number
    stagger: number
  }
  fontSize: { xs: number; sm: number; base: number; lg: number; xl: number }
  numeric?: NativeNumeric
  density?: NativeDensity
}

export const NATIVE_THEMES = data as unknown as Record<ThemeName, NativeTokens>
export const THEME_NAMES = Object.keys(data) as ThemeName[]

/**
 * One theme in one mode: `colors` for that mode plus the mode-free scales.
 * `mode` takes what React Native's `useColorScheme()` returns as is: anything
 * but "dark" (null, undefined, "unspecified") is light.
 */
export function nativeTheme(name: ThemeName, scheme?: Mode | "unspecified" | null) {
  const mode: Mode = scheme === "dark" ? "dark" : "light"
  const t = NATIVE_THEMES[name]
  if (!t) throw new Error(`Unknown theme "${name}". Use ${THEME_NAMES.join(", ")}.`)
  return {
    colors: t[mode],
    radius: t.radius,
    spacing: t.spacing,
    motion: t.motion,
    fontSize: t.fontSize,
    ...(t.numeric ? { numeric: t.numeric } : {}),
    ...(t.density ? { density: t.density } : {}),
  }
}
