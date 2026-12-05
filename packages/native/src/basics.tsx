// Phone basics: the UI SDK React Native primitives (unstyled, accessible)
// drawn with Dobby Kit's native tokens. The primitives themselves are in ./ui-sdk.
import { type Mode, nativeTheme, type ThemeName } from "@dobbykit/tokens/native"
import * as React from "react"
import {
  type StyleProp,
  Text,
  TextInput,
  type TextInputProps,
  useColorScheme,
  View,
  type ViewStyle,
} from "react-native"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
  Meter,
  MeterIndicator,
  MeterLabel,
  MeterTrack,
  MeterValue,
  Progress,
  ProgressIndicator,
  ProgressLabel,
  ProgressTrack,
  ProgressValue,
  Button as SdkButton,
  Switch as SdkSwitch,
  Tabs as SdkTabs,
  Separator,
  SwitchThumb,
  TabsList,
  TabsPanel,
  TabsTab,
} from "./ui-sdk"

export interface ThemeProps {
  /** Default "editorial". */
  theme?: ThemeName
  /** Defaults to the OS scheme. */
  scheme?: Mode
}

function useTheme({ theme = "editorial", scheme }: ThemeProps) {
  const os = useColorScheme()
  return nativeTheme(theme, scheme ?? os)
}

type Tone = "default" | "secondary" | "ghost" | "danger"
const HEIGHT = { sm: 32, md: 40, lg: 48 } as const

export interface ButtonProps extends ThemeProps {
  children: React.ReactNode
  /** Return a Promise to show the pending state until it settles. */
  onPress?: () => unknown
  tone?: Tone
  size?: keyof typeof HEIGHT
  disabled?: boolean
  style?: StyleProp<ViewStyle>
}

export function Button({
  children,
  onPress,
  tone = "default",
  size = "md",
  disabled,
  style,
  ...theme
}: ButtonProps) {
  const t = useTheme(theme)
  const c = t.colors
  const look = {
    default: { bg: c.primary, fg: c.primaryForeground, border: "transparent" },
    secondary: { bg: c.secondary, fg: c.secondaryForeground, border: "transparent" },
    ghost: { bg: "transparent", fg: c.foreground, border: c.border },
    danger: { bg: c.destructive, fg: c.background, border: "transparent" },
  }[tone]
  return (
    <SdkButton
      disabled={disabled}
      onPress={onPress ? () => onPress() : undefined}
      style={(s) => [
        {
          height: HEIGHT[size],
          paddingHorizontal: HEIGHT[size] / 2.5,
          borderRadius: t.radius.lg,
          borderWidth: 1,
          borderColor: look.border,
          backgroundColor: look.bg,
          alignItems: "center",
          justifyContent: "center",
          opacity: s.disabled || s.pending ? 0.5 : 1,
        },
        style,
      ]}
    >
      {typeof children === "string" ? (
        <Text style={{ color: look.fg, fontSize: t.fontSize.base, fontWeight: "600" }}>
          {children}
        </Text>
      ) : (
        children
      )}
    </SdkButton>
  )
}

export interface SwitchProps extends ThemeProps {
  checked?: boolean
  defaultChecked?: boolean
  onCheckedChange?: (checked: boolean) => void
  disabled?: boolean
  /** Screen reader name. */
  label: string
}

export function Switch({ label, ...rest }: SwitchProps) {
  const { theme, scheme, ...props } = rest
  const c = useTheme({ theme, scheme }).colors
  return (
    <SdkSwitch
      {...props}
      aria-label={label}
      style={(s) => ({
        width: 46,
        height: 28,
        borderRadius: 14,
        padding: 2,
        justifyContent: "center",
        backgroundColor: s.checked ? c.primary : c.input,
        opacity: s.disabled ? 0.5 : 1,
      })}
    >
      <SwitchThumb
        style={(s) => ({
          width: 24,
          height: 24,
          borderRadius: 12,
          backgroundColor: s.checked ? c.primaryForeground : c.background,
          alignSelf: s.checked ? "flex-end" : "flex-start",
        })}
      />
    </SdkSwitch>
  )
}

export interface TabItem {
  value: string
  label: string
  content?: React.ReactNode
}

export interface TabsProps extends ThemeProps {
  items: TabItem[]
  value?: string
  defaultValue?: string
  onValueChange?: (value: string | null) => void
}

export function Tabs({ items, theme, scheme, ...props }: TabsProps) {
  const t = useTheme({ theme, scheme })
  const c = t.colors
  return (
    <SdkTabs defaultValue={items[0]?.value} {...props} style={{ gap: 12 }}>
      <TabsList
        style={{
          flexDirection: "row",
          backgroundColor: c.muted,
          borderRadius: t.radius.lg,
          padding: 3,
        }}
      >
        {items.map((i) => (
          <TabsTab
            key={i.value}
            value={i.value}
            style={(s) => ({
              flex: 1,
              height: 34,
              borderRadius: t.radius.md,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: s.selected ? c.background : "transparent",
            })}
          >
            {(s: { selected: boolean }) => (
              <Text
                style={{
                  color: s.selected ? c.foreground : c.mutedForeground,
                  fontSize: t.fontSize.sm,
                  fontWeight: "600",
                }}
              >
                {i.label}
              </Text>
            )}
          </TabsTab>
        ))}
      </TabsList>
      {items.map((i) => (
        <TabsPanel key={i.value} value={i.value}>
          {i.content}
        </TabsPanel>
      ))}
    </SdkTabs>
  )
}

export interface BarProps extends ThemeProps {
  /** Progress takes null for unknown. */
  value: number | null
  label: string
  min?: number
  max?: number
  /** Show the formatted value beside the label. */
  showValue?: boolean
}

function Bar({
  kind,
  value,
  label,
  showValue = true,
  theme,
  scheme,
  min,
  max,
}: BarProps & { kind: "progress" | "meter" }) {
  const t = useTheme({ theme, scheme })
  const c = t.colors
  const Root = (kind === "progress" ? Progress : Meter) as typeof Progress
  const Label = (kind === "progress" ? ProgressLabel : MeterLabel) as typeof ProgressLabel
  const Value = (kind === "progress" ? ProgressValue : MeterValue) as typeof ProgressValue
  const Track = (kind === "progress" ? ProgressTrack : MeterTrack) as typeof ProgressTrack
  const Fill = (
    kind === "progress" ? ProgressIndicator : MeterIndicator
  ) as typeof ProgressIndicator
  return (
    <Root value={value as number} min={min} max={max} style={{ gap: 6 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
        <Label style={{ color: c.foreground, fontSize: t.fontSize.sm, fontWeight: "500" }}>
          {label}
        </Label>
        {showValue ? <Value style={{ color: c.mutedForeground, fontSize: t.fontSize.sm }} /> : null}
      </View>
      <Track style={{ height: 8, borderRadius: 4, backgroundColor: c.muted, overflow: "hidden" }}>
        <Fill
          style={(s: { percent: number | null }) => ({
            height: 8,
            borderRadius: 4,
            width: `${s.percent ?? 30}%`,
            backgroundColor: c.primary,
          })}
        />
      </Track>
    </Root>
  )
}

export const ProgressBar = (p: BarProps) => <Bar kind="progress" {...p} />
export const MeterBar = (p: BarProps) => <Bar kind="meter" {...p} />

export interface TextFieldProps
  extends ThemeProps,
    Pick<
      TextInputProps,
      | "value"
      | "onChangeText"
      | "placeholder"
      | "secureTextEntry"
      | "keyboardType"
      | "autoCapitalize"
    > {
  label: string
  description?: string
  /** A message makes the field invalid. */
  error?: string
  disabled?: boolean
}

export function TextField({
  label,
  description,
  error,
  disabled,
  theme,
  scheme,
  ...input
}: TextFieldProps) {
  const t = useTheme({ theme, scheme })
  const c = t.colors
  const [focused, setFocused] = React.useState(false)
  return (
    <Field invalid={error ? true : undefined} disabled={disabled} style={{ gap: 6 }}>
      <FieldLabel style={{ color: c.foreground, fontSize: t.fontSize.sm, fontWeight: "500" }}>
        {label}
      </FieldLabel>
      <TextInput
        {...input}
        aria-label={label}
        editable={!disabled}
        placeholderTextColor={c.mutedForeground}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={{
          height: 44,
          paddingHorizontal: 12,
          borderRadius: t.radius.lg,
          borderWidth: 1,
          borderColor: error ? c.destructive : focused ? c.ring : c.input,
          color: c.foreground,
          fontSize: t.fontSize.base,
          opacity: disabled ? 0.5 : 1,
        }}
      />
      {description ? (
        <FieldDescription style={{ color: c.mutedForeground, fontSize: t.fontSize.xs }}>
          {description}
        </FieldDescription>
      ) : null}
      {error ? (
        <FieldError style={{ color: c.destructive, fontSize: t.fontSize.xs }}>{error}</FieldError>
      ) : null}
    </Field>
  )
}

export interface ListRowProps extends ThemeProps {
  title: string
  subtitle?: string
  /** Shown at the right: a value, a Switch, a chevron. */
  trailing?: React.ReactNode
  onPress?: () => unknown
  /** Draw a hairline under the row. */
  divider?: boolean
}

export function ListRow({
  title,
  subtitle,
  trailing,
  onPress,
  divider,
  theme,
  scheme,
}: ListRowProps) {
  const t = useTheme({ theme, scheme })
  const c = t.colors
  return (
    <View>
      <SdkButton
        onPress={onPress ? () => onPress() : undefined}
        style={{
          flexDirection: "row",
          alignItems: "center",
          minHeight: 56,
          paddingVertical: 10,
          gap: 12,
        }}
      >
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ color: c.foreground, fontSize: t.fontSize.base, fontWeight: "500" }}>
            {title}
          </Text>
          {subtitle ? (
            <Text style={{ color: c.mutedForeground, fontSize: t.fontSize.sm }}>{subtitle}</Text>
          ) : null}
        </View>
        {trailing}
      </SdkButton>
      {divider ? <Separator style={{ height: 1, backgroundColor: c.border }} /> : null}
    </View>
  )
}
