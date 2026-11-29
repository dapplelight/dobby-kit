import type { ComponentProps, ReactNode } from "react"
import { Text } from "react-native"
import {
  MenuButton,
  MenuDivider,
  type MenuItemState,
  MenuPopup,
  MenuRoot,
  MenuRow,
} from "./behavior.js"
import { gaps, hitSlop, useNativeTheme } from "./theme.js"

type Style = Record<string, unknown>

export type MenuProps = ComponentProps<typeof MenuRoot>
export type MenuTriggerProps = Omit<ComponentProps<typeof MenuButton>, "style"> & { style?: Style }
export type MenuContentProps = Omit<ComponentProps<typeof MenuPopup>, "style"> & { style?: Style }
export type MenuItemProps = Omit<ComponentProps<typeof MenuRow>, "children" | "style"> & {
  /** Text label; wrapped in a themed `Text`. Use `children` for your own content. */
  label?: string
  children?: ReactNode
  /** `destructive` draws the label in the destructive colour. */
  variant?: "default" | "destructive"
  style?: Style
  labelStyle?: Style
}

export function Menu(props: MenuProps) {
  return <MenuRoot {...props} />
}

/** The button that opens the menu. Give it children and an `aria-label`. */
export function MenuTrigger({ style, ...props }: MenuTriggerProps) {
  const t = useNativeTheme()
  return (
    <MenuButton
      {...props}
      hitSlop={hitSlop(t.spacing * 8)}
      style={[
        {
          minHeight: gaps.minTarget,
          minWidth: gaps.minTarget,
          alignItems: "center",
          justifyContent: "center",
        },
        style ?? {},
      ]}
    />
  )
}

/** The popover surface the items sit on. */
export function MenuContent({ style, ...props }: MenuContentProps) {
  const t = useNativeTheme()
  return (
    <MenuPopup
      {...props}
      style={[
        {
          minWidth: t.spacing * 40,
          padding: t.spacing,
          borderRadius: t.radius.lg,
          borderWidth: gaps.borderWidth,
          borderColor: t.colors.border,
          backgroundColor: t.colors.popover,
        },
        style ?? {},
      ]}
    />
  )
}

export function MenuItem({
  label,
  children,
  variant = "default",
  style,
  labelStyle,
  ...props
}: MenuItemProps) {
  const t = useNativeTheme()
  return (
    <MenuRow
      {...props}
      style={(s: MenuItemState) => [
        {
          minHeight: Math.max(t.spacing * 10, gaps.minTarget),
          justifyContent: "center",
          paddingHorizontal: t.spacing * 3,
          borderRadius: t.radius.md,
          backgroundColor: s.highlighted ? t.colors.accent : "transparent",
          opacity: s.disabled ? gaps.disabledOpacity : 1,
        },
        style ?? {},
      ]}
    >
      {typeof (children ?? label) === "string" ? (
        <Text
          style={[
            {
              fontSize: t.fontSize.sm,
              color: variant === "destructive" ? t.colors.destructive : t.colors.popoverForeground,
            },
            labelStyle ?? {},
          ]}
        >
          {children ?? label}
        </Text>
      ) : (
        children
      )}
    </MenuRow>
  )
}

export function MenuSeparator({ style }: { style?: Style }) {
  const t = useNativeTheme()
  return (
    <MenuDivider
      style={[
        { height: gaps.borderWidth, marginVertical: t.spacing, backgroundColor: t.colors.border },
        style ?? {},
      ]}
    />
  )
}
