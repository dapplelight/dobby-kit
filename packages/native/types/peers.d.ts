// Stand-ins for the two peers while `@ui-sdk/react-native` is unpublished and
// so that this package type-checks without React Native installed. Delete a
// block once the real package's types are installed.
declare module "react-native" {
  import type * as React from "react"

  type Style = Record<string, unknown>
  type Styles = Style | Style[] | undefined | null | false
  type A11y = {
    accessible?: boolean
    accessibilityRole?: string
    accessibilityLabel?: string
    accessibilityState?: Record<string, boolean | undefined>
    testID?: string
    hitSlop?: { top: number; bottom: number; left: number; right: number }
    onPress?: () => void
  }
  export type ViewProps = A11y & { style?: Styles; children?: React.ReactNode }
  export const View: React.ComponentType<ViewProps>
  export const Text: React.ComponentType<ViewProps & { numberOfLines?: number }>
  export const Pressable: React.ComponentType<ViewProps>
  export type ColorSchemeName = "light" | "dark" | "unspecified" | null | undefined
  export function useColorScheme(): ColorSchemeName
  export const AccessibilityInfo: {
    isReduceMotionEnabled(): Promise<boolean>
    addEventListener(
      name: "reduceMotionChanged",
      handler: (on: boolean) => void,
    ): { remove(): void }
  }
  export class AnimatedValue {
    constructor(v: number)
  }
  export const Animated: {
    Value: typeof AnimatedValue
    View: React.ComponentType<ViewProps>
    timing(
      value: AnimatedValue,
      config: { toValue: number; duration: number; useNativeDriver: boolean },
    ): { start(): void }
  }
}

// Mirrors the renderer's per-component subpaths (it has no root export). Parts
// take `style` and `children` as values or as functions of the part's state.
// `tsconfig.real.json` swaps these for the adapter's real types.
declare module "signet-peer-part" {
  import type * as React from "react"

  type Style = Record<string, unknown>
  type Resolve<S, T> = T | ((state: S) => T)
  export type Part<S, Own = unknown> = React.ComponentType<
    Own & {
      style?: Resolve<S, Style | Style[] | undefined>
      children?: Resolve<S, React.ReactNode>
      hitSlop?: { top: number; bottom: number; left: number; right: number }
      "aria-label"?: string
      testID?: string
    }
  >
}

declare module "@ui-sdk/react-native/switch" {
  import type { Part } from "signet-peer-part"
  export type SwitchState = { checked: boolean; disabled: boolean }
  export const Switch: Part<
    SwitchState,
    {
      checked?: boolean
      defaultChecked?: boolean
      disabled?: boolean
      onCheckedChange?: (checked: boolean) => void
    }
  >
  export const SwitchThumb: Part<SwitchState>
}

declare module "@ui-sdk/react-native/tabs" {
  import type { Part } from "signet-peer-part"
  export type TabsTabState = { selected: boolean; disabled: boolean }
  export const Tabs: Part<
    unknown,
    { value?: string; defaultValue?: string; onValueChange?: (value: string) => void }
  >
  export const TabsList: Part<unknown>
  export const TabsTab: Part<TabsTabState, { value: string; disabled?: boolean }>
  export const TabsPanel: Part<unknown, { value: string }>
}

// Not in the adapter yet (feat/rn-menu is in progress).
declare module "@ui-sdk/react-native/menu" {
  import type { Part } from "signet-peer-part"
  export type MenuItemState = { highlighted: boolean; disabled: boolean }
  export const Menu: Part<
    unknown,
    { open?: boolean; defaultOpen?: boolean; onOpenChange?: (open: boolean) => void }
  >
  export const MenuTrigger: Part<unknown>
  export const MenuContent: Part<unknown>
  export const MenuItem: Part<MenuItemState, { disabled?: boolean; onSelect?: () => void }>
  export const MenuSeparator: Part<unknown>
}
