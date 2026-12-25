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

/**
 * Add the names you pass to `defineNativeTheme`, so `theme="mine"` type-checks:
 *
 *   declare module "@dobbykit/tokens/native" {
 *     interface CustomNativeThemes { mine: true }
 *   }
 */
// biome-ignore lint/suspicious/noEmptyInterface: apps add their theme names to it
export interface CustomNativeThemes {}
export type ThemeName = keyof typeof data | keyof CustomNativeThemes
export type Mode = "light" | "dark"
/** Contract colour names in camelCase (`--color-card-foreground` -> `cardForeground`). */
export type NativeColors = Record<keyof (typeof data)["dobby"]["light"], string> &
  Record<string, string>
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
}

export const NATIVE_THEMES = data as Record<ThemeName, NativeTokens>
export const THEME_NAMES = Object.keys(data) as ThemeName[]

export interface NativeThemeInput {
  /** The theme that fills in whatever is left out. Default "dobby". */
  base?: ThemeName
  light?: Partial<NativeColors>
  dark?: Partial<NativeColors>
  radius?: Partial<NativeTokens["radius"]>
  fontSize?: Partial<NativeTokens["fontSize"]>
}

/**
 * Register your own theme. Call it once, before the first render:
 *
 *   defineNativeTheme("mine", { light: { primary: "#15171b" }, dark: { primary: "#f3f3f5" } })
 *
 * Register it as "dobby", the default of every part, to restyle them all with no `theme` prop.
 */
export function defineNativeTheme(name: ThemeName, input: NativeThemeInput) {
  const base = NATIVE_THEMES[input.base ?? "dobby"]
  NATIVE_THEMES[name] = {
    ...base,
    light: { ...base.light, ...input.light } as NativeColors,
    dark: { ...base.dark, ...input.dark } as NativeColors,
    radius: { ...base.radius, ...input.radius },
    fontSize: { ...base.fontSize, ...input.fontSize },
  }
}

/**
 * One theme in one mode: `colors` for that mode plus the mode-free scales.
 * `mode` takes what React Native's `useColorScheme()` returns as is: anything
 * but "dark" (null, undefined, "unspecified") is light.
 */
export function nativeTheme(name: ThemeName, scheme?: Mode | "unspecified" | null) {
  const mode: Mode = scheme === "dark" ? "dark" : "light"
  const t = NATIVE_THEMES[name]
  if (!t) throw new Error(`Unknown theme "${name}". Use ${Object.keys(NATIVE_THEMES).join(", ")}.`)
  return {
    colors: t[mode],
    radius: t.radius,
    spacing: t.spacing,
    motion: t.motion,
    fontSize: t.fontSize,
  }
}
