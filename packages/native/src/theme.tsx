import { type Mode, nativeTheme, type ThemeName } from "@dapplelight/signet-tokens/native"
import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from "react"
import { AccessibilityInfo, useColorScheme } from "react-native"

export type SignetNativeTheme = ReturnType<typeof nativeTheme> & { mode: Mode }

/**
 * What `nativeTheme()` does not carry yet but React Native components need.
 * Everything else a component draws comes from the theme; this is the whole
 * list, so a token can replace each line in turn (see README).
 */
export const gaps = {
  /** Smallest touch target, in points (Apple HIG, Material 48dp rounded down). */
  minTarget: 44,
  /** Animation length in ms; the web themes' `--ease-*` have no duration or native form. */
  duration: 150,
  /** Faded look of a disabled control. */
  disabledOpacity: 0.5,
  borderWidth: 1,
  /** React Native wants string weights; the themes' `--font-weight-*` are not exported. */
  weight: { medium: "500", semibold: "600" },
} as const

const Context = createContext<SignetNativeTheme | null>(null)

/**
 * Picks the theme for everything below. `scheme` defaults to the device's
 * (`useColorScheme()`); anything but "dark" is light. Without a provider,
 * components use the "editorial" theme.
 */
export function SignetNativeProvider({
  theme = "editorial",
  scheme,
  children,
}: {
  theme?: ThemeName
  scheme?: Mode | null
  children?: ReactNode
}) {
  const device = useColorScheme()
  const mode: Mode = (scheme ?? device) === "dark" ? "dark" : "light"
  const value = useMemo(() => ({ ...nativeTheme(theme, mode), mode }), [theme, mode])
  return <Context.Provider value={value}>{children}</Context.Provider>
}

/** The theme components draw from: the provider's, else editorial for the device's scheme. */
export function useNativeTheme(): SignetNativeTheme {
  const provided = useContext(Context)
  const device = useColorScheme()
  return useMemo(() => {
    if (provided) return provided
    const mode: Mode = device === "dark" ? "dark" : "light"
    return { ...nativeTheme("editorial", mode), mode }
  }, [provided, device])
}

/** True while the system asks for less motion. Animate for `reduced ? 0 : duration`. */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false)
  useEffect(() => {
    let live = true
    AccessibilityInfo.isReduceMotionEnabled().then((on) => live && setReduced(on))
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduced)
    return () => {
      live = false
      sub.remove()
    }
  }, [])
  return reduced
}

/** Insets that grow a `size`-point control to the minimum touch target. */
export function hitSlop(height: number, width = height) {
  const y = Math.max(0, (gaps.minTarget - height) / 2)
  const x = Math.max(0, (gaps.minTarget - width) / 2)
  return { top: y, bottom: y, left: x, right: x }
}
