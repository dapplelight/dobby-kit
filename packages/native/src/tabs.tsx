import type { ComponentProps, ReactNode } from "react"
import { Text } from "react-native"
import {
  TabsPanel as Panel,
  TabsTab as Tab,
  TabsBar,
  TabsRoot,
  type TabsTabState,
} from "./behavior.js"
import { gaps, type SignetNativeTheme, useNativeTheme } from "./theme.js"

type Style = Record<string, unknown>

export type TabsProps = ComponentProps<typeof TabsRoot>
/** `default` is a filled segmented bar; `line` marks the selected tab with an underline. */
export type TabsListProps = Omit<ComponentProps<typeof TabsBar>, "style"> & {
  variant?: "default" | "line"
  style?: Style
}
export type TabsTriggerProps = Omit<ComponentProps<typeof Tab>, "children" | "style"> & {
  /** Text label; wrapped in a themed `Text`. Use `children` for your own content. */
  label?: string
  children?: ReactNode | ((state: TabsTabState) => ReactNode)
  variant?: "default" | "line"
  style?: Style
  labelStyle?: Style
}
export type TabsContentProps = ComponentProps<typeof Panel>

export const tabHeight = (t: SignetNativeTheme) => Math.max(t.spacing * 10, gaps.minTarget)

/** Root: lays the list above its panels. */
export function Tabs(props: TabsProps) {
  const t = useNativeTheme()
  return <TabsRoot {...props} style={{ gap: t.spacing * 2 }} />
}

export function TabsList({ variant = "default", style, ...props }: TabsListProps) {
  const t = useNativeTheme()
  return (
    <TabsBar
      {...props}
      style={[
        {
          flexDirection: "row",
          alignSelf: "flex-start",
          padding: t.spacing * 0.75,
          gap: t.spacing,
          borderRadius: variant === "line" ? 0 : t.radius.lg,
          backgroundColor: variant === "line" ? "transparent" : t.colors.bgElevated,
        },
        style ?? {},
      ]}
    />
  )
}

export function TabsTrigger({
  label,
  children,
  variant = "default",
  style,
  labelStyle,
  ...props
}: TabsTriggerProps) {
  const t = useNativeTheme()
  const line = variant === "line"
  return (
    <Tab
      {...props}
      style={(s: TabsTabState) => [
        {
          minHeight: tabHeight(t),
          minWidth: gaps.minTarget,
          paddingHorizontal: t.spacing * 3,
          alignItems: "center",
          justifyContent: "center",
          borderRadius: t.radius.md,
          borderBottomWidth: line ? gaps.borderWidth * 2 : 0,
          borderBottomColor: line && s.selected ? t.colors.foreground : "transparent",
          backgroundColor: !line && s.selected ? t.colors.bgBase : "transparent",
          opacity: s.disabled ? gaps.disabledOpacity : 1,
        },
        style ?? {},
      ]}
    >
      {(s: TabsTabState) => {
        const content = typeof children === "function" ? children(s) : (children ?? label)
        return typeof content === "string" ? (
          <Text
            style={[
              {
                fontSize: t.fontSize.sm,
                fontWeight: gaps.weight.medium,
                color: s.selected ? t.colors.textPrimary : t.colors.textMuted,
              },
              labelStyle ?? {},
            ]}
          >
            {content}
          </Text>
        ) : (
          content
        )
      }}
    </Tab>
  )
}

export function TabsContent(props: TabsContentProps) {
  return <Panel {...props} />
}
