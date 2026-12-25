// Phone basics: the UI SDK React Native primitives (unstyled, accessible)
// drawn with Dobby Kit's native tokens. The primitives themselves are in ./ui-sdk.
import { type Mode, nativeTheme, type ThemeName } from "@dobbykit/tokens/native"
import * as React from "react"
import {
  AccessibilityInfo,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  useColorScheme,
  View,
  type ViewStyle,
} from "react-native"
import { SheetFrame, type SheetFrameProps } from "./sheet"
import { Text, TextInput, useFont } from "./text"
import { getToasts, subscribeToasts, type ToastOptions, toast } from "./toast-store"

export { type ToastOptions, toast } from "./toast-store"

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
  /** Default "dobby". */
  theme?: ThemeName
  /** Defaults to the OS scheme. */
  scheme?: Mode
}

function useTheme({ theme = "dobby", scheme }: ThemeProps) {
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
          minHeight: HEIGHT[size],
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
      style={(s: { checked: boolean; disabled: boolean }) => ({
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
        style={(s: { checked: boolean; disabled: boolean }) => ({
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
  const os = useColorScheme()
  const dark = (scheme ?? os) === "dark"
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
            style={(s: { selected: boolean }) => ({
              flex: 1,
              minHeight: 34,
              borderRadius: t.radius.md,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: s.selected ? (dark ? c.primary : c.background) : "transparent",
            })}
          >
            {(s: { selected: boolean }) => (
              <Text
                style={{
                  color: s.selected
                    ? dark
                      ? c.primaryForeground
                      : c.foreground
                    : c.mutedForeground,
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
  const fontFamily = useFont()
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
        <Label
          style={{ fontFamily, color: c.foreground, fontSize: t.fontSize.sm, fontWeight: "500" }}
        >
          {label}
        </Label>
        {showValue ? (
          <Value style={{ fontFamily, color: c.mutedForeground, fontSize: t.fontSize.sm }} />
        ) : null}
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
  const fontFamily = useFont()
  const [focused, setFocused] = React.useState(false)
  return (
    <Field invalid={error ? true : undefined} disabled={disabled} style={{ gap: 6 }}>
      <FieldLabel
        style={{ fontFamily, color: c.foreground, fontSize: t.fontSize.sm, fontWeight: "500" }}
      >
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
          minHeight: 44,
          paddingHorizontal: 12,
          paddingVertical: 8,
          borderRadius: t.radius.lg,
          borderWidth: 1,
          borderColor: error ? c.destructive : focused ? c.ring : c.input,
          color: c.foreground,
          fontSize: t.fontSize.base,
          opacity: disabled ? 0.5 : 1,
        }}
      />
      {description ? (
        <FieldDescription style={{ fontFamily, color: c.mutedForeground, fontSize: t.fontSize.xs }}>
          {description}
        </FieldDescription>
      ) : null}
      {error ? (
        <FieldError style={{ fontFamily, color: c.destructive, fontSize: t.fontSize.xs }}>
          {error}
        </FieldError>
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
  const row = {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 56,
    paddingVertical: 10,
    gap: 12,
  } as const
  const body = (
    <>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ color: c.foreground, fontSize: t.fontSize.base, fontWeight: "500" }}>
          {title}
        </Text>
        {subtitle ? (
          <Text style={{ color: c.mutedForeground, fontSize: t.fontSize.sm }}>{subtitle}</Text>
        ) : null}
      </View>
      {trailing}
    </>
  )
  return (
    <View>
      {/* Only a row that does something is a button to a screen reader. */}
      {onPress ? (
        <SdkButton onPress={() => onPress()} style={row}>
          {body}
        </SdkButton>
      ) : (
        <View style={row}>{body}</View>
      )}
      {divider ? <Separator style={{ height: 1, backgroundColor: c.border }} /> : null}
    </View>
  )
}

export interface BadgeProps extends ThemeProps {
  children?: React.ReactNode
  variant?: "default" | "neutral" | "success" | "warning" | "danger" | "info"
  dot?: boolean
  count?: number
  max?: number
  style?: StyleProp<ViewStyle>
  textStyle?: StyleProp<TextStyle>
  dotStyle?: StyleProp<ViewStyle>
  renderContent?: (state: { text: React.ReactNode; color: string }) => React.ReactNode
  renderDot?: (color: string) => React.ReactNode
  labels?: {
    text?: string
    accessibilityLabel?: string
    count?: (count: number, max: number) => string
  }
}

export function Badge({
  children,
  variant = "default",
  dot,
  count,
  max = 99,
  style,
  textStyle,
  dotStyle,
  renderContent,
  renderDot,
  labels,
  ...theme
}: BadgeProps) {
  const t = useTheme(theme)
  const c = t.colors
  const [bg, fg] = {
    default: [c.primary, c.primaryForeground],
    neutral: [c.bgElevated, c.textPrimary],
    success: [c.accentGreenSubtle, c.accentGreen],
    warning: [c.accentAmberSubtle, c.accentAmber],
    danger: [c.accentRedSubtle, c.accentRed],
    info: [c.accentBlueSubtle, c.accentBlue],
  }[variant]
  const text =
    labels?.text ??
    (count !== undefined
      ? (labels?.count ?? ((n, limit) => (n > limit ? `${limit}+` : String(n))))(count, max)
      : children)
  return (
    <View
      accessible
      accessibilityLabel={
        labels?.accessibilityLabel ?? (typeof text === "string" ? text : undefined)
      }
      style={[
        {
          alignSelf: "flex-start",
          flexDirection: "row",
          alignItems: "center",
          gap: 4,
          borderRadius: t.radius.full,
          paddingHorizontal: 8,
          paddingVertical: 3,
          backgroundColor: bg,
        },
        style,
      ]}
    >
      {dot &&
        (renderDot ? (
          renderDot(fg)
        ) : (
          <View style={[{ width: 6, height: 6, borderRadius: 3, backgroundColor: fg }, dotStyle]} />
        ))}
      {renderContent ? (
        renderContent({ text, color: fg })
      ) : text != null ? (
        <Text style={[{ color: fg, fontSize: t.fontSize.xs, fontWeight: "600" }, textStyle]}>
          {text}
        </Text>
      ) : null}
    </View>
  )
}

export interface EmptyStateProps extends ThemeProps {
  icon?: React.ReactNode
  title?: string
  description?: string
  action?: React.ReactNode
  onAction?: () => unknown
  style?: StyleProp<ViewStyle>
  iconStyle?: StyleProp<ViewStyle>
  titleStyle?: StyleProp<TextStyle>
  descriptionStyle?: StyleProp<TextStyle>
  actionStyle?: StyleProp<ViewStyle>
  renderIcon?: () => React.ReactNode
  renderTitle?: (title: string) => React.ReactNode
  renderDescription?: (description: string) => React.ReactNode
  renderAction?: () => React.ReactNode
  labels?: { title?: string; description?: string; action?: string }
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  onAction,
  style,
  iconStyle,
  titleStyle,
  descriptionStyle,
  actionStyle,
  renderIcon,
  renderTitle,
  renderDescription,
  renderAction,
  labels,
  ...theme
}: EmptyStateProps) {
  const t = useTheme(theme)
  const heading = labels?.title ?? title ?? "Nothing here yet"
  const body = labels?.description ?? description ?? ""
  return (
    <View style={[{ alignItems: "center", gap: 12, padding: 24 }, style]}>
      {(renderIcon || icon) && <View style={iconStyle}>{renderIcon ? renderIcon() : icon}</View>}
      {renderTitle ? (
        renderTitle(heading)
      ) : (
        <Text
          accessibilityRole="header"
          style={[
            {
              color: t.colors.foreground,
              fontSize: t.fontSize.lg,
              fontWeight: "600",
              textAlign: "center",
            },
            titleStyle,
          ]}
        >
          {heading}
        </Text>
      )}
      {renderDescription
        ? renderDescription(body)
        : !!body && (
            <Text
              style={[
                { color: t.colors.mutedForeground, fontSize: t.fontSize.sm, textAlign: "center" },
                descriptionStyle,
              ]}
            >
              {body}
            </Text>
          )}
      <View style={actionStyle}>
        {renderAction
          ? renderAction()
          : (action ??
            (onAction ? (
              <Button {...theme} onPress={onAction}>
                {labels?.action ?? "Get started"}
              </Button>
            ) : null))}
      </View>
    </View>
  )
}

export interface BottomSheetProps extends Omit<SheetFrameProps, "labels"> {
  title?: string
  description?: string
  headerStyle?: StyleProp<ViewStyle>
  contentStyle?: StyleProp<ViewStyle>
  titleStyle?: StyleProp<TextStyle>
  descriptionStyle?: StyleProp<TextStyle>
  closeStyle?: StyleProp<ViewStyle>
  renderHeader?: (state: {
    title: string
    description: string
    close: () => void
  }) => React.ReactNode
  renderContent?: (state: { close: () => void }) => React.ReactNode
  renderClose?: (close: () => void) => React.ReactNode
  labels?: { title?: string; description?: string; close?: string }
}

export function BottomSheet({
  title,
  description,
  headerStyle,
  contentStyle,
  titleStyle,
  descriptionStyle,
  closeStyle,
  renderHeader,
  renderContent,
  renderClose,
  labels,
  children,
  ...props
}: BottomSheetProps) {
  const t = useTheme(props)
  const heading = labels?.title ?? title ?? ""
  const body = labels?.description ?? description ?? ""
  const close = () => props.onOpenChange(false)
  return (
    <SheetFrame {...props} labels={labels}>
      {renderHeader ? (
        renderHeader({ title: heading, description: body, close })
      ) : (
        <View style={[{ gap: 8, marginBottom: 12 }, headerStyle]}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
            <Text
              accessibilityRole="header"
              style={[
                { flex: 1, color: t.colors.foreground, fontWeight: "600", fontSize: t.fontSize.lg },
                titleStyle,
              ]}
            >
              {heading}
            </Text>
            {renderClose ? (
              renderClose(close)
            ) : (
              <Button
                theme={props.theme}
                scheme={props.scheme}
                tone="ghost"
                onPress={close}
                style={closeStyle}
              >
                {labels?.close ?? "Close"}
              </Button>
            )}
          </View>
          {!!body && (
            <Text
              style={[
                { color: t.colors.mutedForeground, fontSize: t.fontSize.sm },
                descriptionStyle,
              ]}
            >
              {body}
            </Text>
          )}
        </View>
      )}
      <View style={contentStyle}>{renderContent ? renderContent({ close }) : children}</View>
    </SheetFrame>
  )
}

export interface ToastProps extends ThemeProps {
  message?: string
  description?: string
  action?: ToastOptions["action"]
  onDismiss?: () => void
  style?: StyleProp<ViewStyle>
  contentStyle?: StyleProp<ViewStyle>
  titleStyle?: StyleProp<TextStyle>
  descriptionStyle?: StyleProp<TextStyle>
  actionStyle?: StyleProp<ViewStyle>
  closeStyle?: StyleProp<ViewStyle>
  renderTitle?: (message: string) => React.ReactNode
  renderDescription?: (description: string) => React.ReactNode
  renderAction?: (state: { label: string; press: () => Promise<void> }) => React.ReactNode
  renderClose?: (dismiss: () => void) => React.ReactNode
  labels?: {
    message?: string
    description?: string
    action?: string
    close?: string
    announcement?: string
  }
}

export function Toast({
  message = "",
  description = "",
  action,
  onDismiss,
  style,
  contentStyle,
  titleStyle,
  descriptionStyle,
  actionStyle,
  closeStyle,
  renderTitle,
  renderDescription,
  renderAction,
  renderClose,
  labels,
  ...theme
}: ToastProps) {
  const t = useTheme(theme)
  const title = labels?.message ?? message
  const body = labels?.description ?? description
  React.useEffect(() => {
    AccessibilityInfo.announceForAccessibility(
      labels?.announcement ?? [title, body].filter(Boolean).join(". "),
    )
  }, [title, body, labels?.announcement])
  const press = async () => {
    await action?.onClick()
    onDismiss?.()
  }
  return (
    <View
      style={[
        {
          backgroundColor: t.colors.popover,
          borderColor: t.colors.border,
          borderWidth: 1,
          borderRadius: t.radius.lg,
          padding: 16,
          gap: 12,
        },
        style,
      ]}
    >
      <View style={contentStyle}>
        {renderTitle ? (
          renderTitle(title)
        ) : (
          <Text
            style={[
              { color: t.colors.popoverForeground, fontWeight: "600", fontSize: t.fontSize.base },
              titleStyle,
            ]}
          >
            {title}
          </Text>
        )}
        {renderDescription
          ? renderDescription(body)
          : !!body && (
              <Text
                style={[
                  { color: t.colors.mutedForeground, fontSize: t.fontSize.sm },
                  descriptionStyle,
                ]}
              >
                {body}
              </Text>
            )}
      </View>
      <View style={{ flexDirection: "row", gap: 8 }}>
        {action &&
          (renderAction ? (
            renderAction({ label: labels?.action ?? action.label, press })
          ) : (
            <Button {...theme} onPress={press} style={actionStyle}>
              {labels?.action ?? action.label}
            </Button>
          ))}
        {onDismiss &&
          (renderClose ? (
            renderClose(onDismiss)
          ) : (
            <Button {...theme} tone="ghost" onPress={onDismiss} style={closeStyle}>
              {labels?.close ?? "Close"}
            </Button>
          ))}
      </View>
    </View>
  )
}

export interface ToasterProps
  extends Omit<ToastProps, "message" | "description" | "action" | "onDismiss"> {
  containerStyle?: StyleProp<ViewStyle>
}
/** Mount once in a full-height root; containerStyle can provide safe-area offsets. */
export function Toaster({ containerStyle, ...props }: ToasterProps) {
  const entries = React.useSyncExternalStore(subscribeToasts, getToasts, getToasts)
  return (
    <View
      pointerEvents="box-none"
      style={[{ position: "absolute", bottom: 24, left: 16, right: 16, gap: 8 }, containerStyle]}
    >
      {entries.map((entry) => (
        <Toast
          key={entry.id}
          {...props}
          message={entry.message}
          description={entry.description}
          action={entry.action}
          onDismiss={() => toast.dismiss(entry.id, entry.version)}
        />
      ))}
    </View>
  )
}
