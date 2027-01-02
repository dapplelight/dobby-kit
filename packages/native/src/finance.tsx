// Shared finance & control-center primitives for React Native:
// MoneyAmount, SyncStatus, and FilterChipBar — driven by `@dobbykit/tokens/native`
// using the generic `dobby` token contract.
import { type Mode, nativeTheme, type ThemeName } from "@dobbykit/tokens/native"
import {
  Pressable,
  ScrollView,
  type StyleProp,
  type TextStyle,
  useColorScheme,
  View,
  type ViewStyle,
} from "react-native"
import { Text } from "./text"

export interface NativeFinanceThemeProps {
  /** Default `"dobby"`. */
  theme?: ThemeName
  /** Defaults to the OS colour scheme. */
  scheme?: Mode
}

function useFinanceTheme({ theme = "dobby", scheme }: NativeFinanceThemeProps) {
  const os = useColorScheme()
  return nativeTheme(theme, scheme ?? os)
}

// ---------------------------------------------------------------------------
// MoneyAmount
// ---------------------------------------------------------------------------

export type MoneyAmountValue = number | string | bigint
export type MoneyAmountTone = "credit" | "debit" | "transfer" | "refund" | "neutral"
export type MoneyAmountSize = "hero" | "stat" | "lg" | "md" | "sm"

export interface MoneyAmountProps extends NativeFinanceThemeProps {
  value: MoneyAmountValue
  currency?: string
  /** Default "en-IN". Every Indian language groups by lakh and crore, in 0-9 digits. */
  locale?: string
  minorUnits?: boolean
  notation?: "standard" | "whole" | "compact"
  decimals?: number
  tone?: MoneyAmountTone | "auto"
  signDisplay?: Intl.NumberFormatOptions["signDisplay"]
  size?: MoneyAmountSize
  smallerDecimals?: boolean
  style?: StyleProp<TextStyle>
}

const LAKH_CRORE = /^(en-IN|hi|bn|ta|te|mr|gu|kn|ml|pa|or|as)\b/
const TABULAR_STYLE: TextStyle = { fontVariant: ["tabular-nums"] }
const DECIMAL_SCALE = 0.72
const TOUCH_MIN = 44

function toMajor(v: MoneyAmountValue, digits: number, minor: boolean): number | string {
  if (typeof v === "bigint") {
    if (!minor || digits === 0) return v.toString()
    const neg = v < 0n
    const s = (neg ? -v : v).toString().padStart(digits + 1, "0")
    return `${neg ? "-" : ""}${s.slice(0, -digits)}.${s.slice(-digits)}`
  }
  const n = Number(v)
  if (!Number.isFinite(n)) return 0
  return minor ? n / 10 ** digits : n
}

function formatMoneyParts(
  value: MoneyAmountValue,
  {
    currency = "INR",
    locale: asked = "en-IN",
    minorUnits = false,
    notation = "standard",
    decimals,
    signDisplay = "auto",
  }: Pick<
    MoneyAmountProps,
    "currency" | "locale" | "minorUnits" | "notation" | "decimals" | "signDisplay"
  >,
) {
  // Intl alone gives Kannada 1,234,567 and Bengali and Marathi their own digits. Money in every
  // Indian language reads 12,34,567.
  const locale = LAKH_CRORE.test(asked) ? "en-IN" : asked
  const digits =
    new Intl.NumberFormat(locale, { style: "currency", currency }).resolvedOptions()
      .maximumFractionDigits ?? 2
  const major = toMajor(value, digits, minorUnits)
  const n = Number(major)
  const base = { style: "currency", currency, signDisplay } as const
  let raw: { type: string; value: string }[]
  if (notation === "compact" && LAKH_CRORE.test(locale) && Math.abs(n) >= 1e5) {
    const [scale, suffix] = Math.abs(n) >= 1e7 ? [1e7, "Cr"] : [1e5, "L"]
    raw = [
      ...new Intl.NumberFormat(locale, {
        ...base,
        minimumFractionDigits: 0,
        maximumFractionDigits: decimals ?? 1,
      }).formatToParts(n / scale),
      { type: "compact", value: suffix },
    ]
  } else if (notation === "compact" && !LAKH_CRORE.test(locale)) {
    raw = new Intl.NumberFormat(locale, {
      ...base,
      notation: "compact",
      maximumFractionDigits: decimals ?? 1,
    }).formatToParts(n)
  } else {
    const d = notation === "standard" ? (decimals ?? digits) : 0
    raw = new Intl.NumberFormat(locale, {
      ...base,
      minimumFractionDigits: d,
      maximumFractionDigits: d,
    }).formatToParts(major as number)
  }
  return { raw, sign: Math.sign(n) || 0 }
}

const AMOUNT_SIZES: Record<MoneyAmountSize, number> = {
  hero: 48,
  stat: 28,
  lg: 18,
  md: 14,
  sm: 13,
}

export function MoneyAmount({
  value,
  currency = "INR",
  locale = "en-IN",
  minorUnits = false,
  notation = "standard",
  decimals,
  tone,
  signDisplay,
  size = "md",
  smallerDecimals = false,
  style,
  ...theme
}: MoneyAmountProps) {
  const t = useFinanceTheme(theme)
  const c = t.colors
  const { raw, sign } = formatMoneyParts(value, {
    currency,
    locale,
    minorUnits,
    notation,
    decimals,
    signDisplay: signDisplay ?? (tone === "auto" ? "exceptZero" : "auto"),
  })
  const resolved: MoneyAmountTone | undefined =
    tone === "auto" ? (sign > 0 ? "credit" : sign < 0 ? "debit" : undefined) : tone

  const colorMap: Record<MoneyAmountTone, string> = {
    credit: c.accentGreen,
    debit: c.textPrimary,
    transfer: c.textMuted,
    refund: c.accentBlue,
    neutral: c.textSecondary,
  }
  const color = resolved ? colorMap[resolved] : c.textPrimary
  const fontSize = AMOUNT_SIZES[size]

  const fullText = `${resolved === "refund" ? "↩ " : ""}${raw.map((p) => p.value).join("")}`

  if (!smallerDecimals) {
    return (
      <Text accessibilityLabel={fullText} style={[TABULAR_STYLE, { color, fontSize }, style]}>
        {resolved === "refund" ? "↩" : ""}
        {raw.map((p) => p.value).join("")}
      </Text>
    )
  }

  let mainText = ""
  let fracText = ""
  for (const p of raw) {
    if (p.type === "decimal" || p.type === "fraction") fracText += p.value
    else mainText += p.value
  }

  return (
    <Text accessibilityLabel={fullText} style={[TABULAR_STYLE, { color, fontSize }, style]}>
      {resolved === "refund" ? "↩" : ""}
      {mainText}
      {fracText ? (
        <Text style={{ fontSize: Math.round(fontSize * DECIMAL_SCALE), opacity: 0.8 }}>
          {fracText}
        </Text>
      ) : null}
    </Text>
  )
}

// ---------------------------------------------------------------------------
// SyncStatus
// ---------------------------------------------------------------------------

export type SyncState =
  | "local"
  | "idle"
  | "syncing"
  | "waiting"
  | "conflict"
  | "unreachable"
  | "outdated"
  | "unpaired"

export type SyncTone = "neutral" | "active" | "warn" | "danger"

export interface SyncStatusProps extends NativeFinanceThemeProps {
  state: SyncState
  lastSyncedAt?: string | Date | number | null
  pending?: number
  progress?: number
  onAction?: () => void
  actionLabel?: string
  label?: string
  style?: StyleProp<ViewStyle>
}

const SYNC_META: Record<
  SyncState,
  { tone: SyncTone; glyph: string; label: string; actionLabel: string }
> = {
  local: { tone: "neutral", glyph: "○", label: "Local only", actionLabel: "Set up sync" },
  idle: { tone: "neutral", glyph: "✓", label: "Synced", actionLabel: "Sync now" },
  syncing: { tone: "active", glyph: "↻", label: "Syncing", actionLabel: "Details" },
  waiting: { tone: "warn", glyph: "◷", label: "Waiting to sync", actionLabel: "Sync now" },
  conflict: { tone: "warn", glyph: "⚠", label: "Sync conflict", actionLabel: "Resolve" },
  unreachable: { tone: "neutral", glyph: "◌", label: "Peer offline", actionLabel: "Retry" },
  outdated: { tone: "danger", glyph: "!", label: "Update required", actionLabel: "Update" },
  unpaired: { tone: "neutral", glyph: "⊘", label: "Not paired", actionLabel: "Pair device" },
}

export function SyncStatus({
  state,
  lastSyncedAt,
  pending,
  progress,
  onAction,
  actionLabel,
  label,
  style,
  ...theme
}: SyncStatusProps) {
  const t = useFinanceTheme(theme)
  const c = t.colors
  const meta = SYNC_META[state]

  const palettes: Record<SyncTone, { fg: string; bg: string; border: string }> = {
    neutral: {
      fg: c.textMuted,
      bg: c.bgElevated,
      border: c.borderDefault,
    },
    active: {
      fg: c.accentGreen,
      bg: c.accentGreenSubtle,
      border: c.accentGreen,
    },
    warn: {
      fg: c.accentAmber,
      bg: c.accentAmberSubtle,
      border: c.accentAmber,
    },
    danger: {
      fg: c.accentRed,
      bg: c.accentRedSubtle,
      border: c.accentRed,
    },
  }
  const palette = palettes[meta.tone]

  const details: string[] = []
  if (state === "syncing" && typeof progress === "number" && Number.isFinite(progress)) {
    details.push(`${Math.round(Math.min(100, Math.max(0, progress)))}%`)
  }
  if (typeof pending === "number" && pending > 0) {
    details.push(`${pending} pending`)
  }
  if (lastSyncedAt != null && state !== "local" && state !== "unpaired") {
    const formatted =
      typeof lastSyncedAt === "string"
        ? lastSyncedAt.trim()
        : new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(
            lastSyncedAt instanceof Date ? lastSyncedAt : new Date(lastSyncedAt),
          )
    if (formatted) details.push(formatted)
  }

  const primary = label ?? meta.label
  const fullLabel = details.length > 0 ? `${primary} · ${details.join(" · ")}` : primary

  return (
    <View
      accessibilityRole="text"
      accessibilityLabel={fullLabel}
      style={[
        {
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          paddingHorizontal: 10,
          paddingVertical: 6,
          borderRadius: t.radius.full,
          borderWidth: 1,
          borderColor: palette.border,
          backgroundColor: palette.bg,
        },
        style,
      ]}
    >
      <Text style={{ color: palette.fg, fontSize: t.fontSize.xs, fontWeight: "600" }}>
        {meta.glyph} {primary}
      </Text>
      {details.length > 0 && (
        <Text
          style={[TABULAR_STYLE, { color: palette.fg, fontSize: t.fontSize.xs, opacity: 0.85 }]}
        >
          · {details.join(" · ")}
        </Text>
      )}
      {onAction && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={actionLabel ?? meta.actionLabel}
          onPress={onAction}
          style={{ paddingHorizontal: 6, paddingVertical: 2 }}
        >
          <Text
            style={{
              color: palette.fg,
              fontSize: t.fontSize.xs,
              fontWeight: "600",
              textDecorationLine: "underline",
            }}
          >
            {actionLabel ?? meta.actionLabel}
          </Text>
        </Pressable>
      )}
    </View>
  )
}

// ---------------------------------------------------------------------------
// FilterChipBar
// ---------------------------------------------------------------------------

export interface ActiveFilter {
  id: string
  label: string
  value: string
  removable?: boolean
}

export interface FilterChipBarProps extends NativeFinanceThemeProps {
  filters: ActiveFilter[]
  onRemove: (id: string) => void
  onAdd?: () => void
  onReset?: () => void
  summary?: string
  addLabel?: string
  resetLabel?: string
  style?: StyleProp<ViewStyle>
}

export function FilterChipBar({
  filters,
  onRemove,
  onAdd,
  onReset,
  summary,
  addLabel = "Filter",
  resetLabel = "Reset",
  style,
  ...theme
}: FilterChipBarProps) {
  const t = useFinanceTheme(theme)
  const c = t.colors

  return (
    <View style={[{ gap: 6 }, style]}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ flexDirection: "row", alignItems: "center", gap: 8 }}
      >
        {filters.map((filter) => {
          const removable = filter.removable !== false
          return (
            <View
              key={filter.id}
              style={{
                flexDirection: "row",
                alignItems: "center",
                minHeight: TOUCH_MIN,
                borderRadius: t.radius.md,
                borderWidth: 1,
                borderColor: c.borderDefault,
                backgroundColor: c.bgSurface,
                paddingLeft: 10,
                paddingRight: removable ? 4 : 10,
                gap: 4,
              }}
            >
              <Text style={{ color: c.textMuted, fontSize: t.fontSize.xs }}>{filter.label}:</Text>
              <Text style={{ color: c.textPrimary, fontSize: t.fontSize.xs, fontWeight: "600" }}>
                {filter.value}
              </Text>
              {removable && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${filter.label}: ${filter.value}`}
                  onPress={() => onRemove(filter.id)}
                  style={{
                    minWidth: TOUCH_MIN,
                    minHeight: TOUCH_MIN,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text style={{ color: c.textMuted, fontSize: t.fontSize.sm }}>×</Text>
                </Pressable>
              )}
            </View>
          )
        })}

        {onAdd && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={addLabel}
            onPress={onAdd}
            style={{
              minHeight: TOUCH_MIN,
              paddingHorizontal: 12,
              borderRadius: t.radius.md,
              borderWidth: 1,
              borderStyle: "dashed",
              borderColor: c.borderDefault,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text style={{ color: c.textSecondary, fontSize: t.fontSize.xs, fontWeight: "500" }}>
              + {addLabel}
            </Text>
          </Pressable>
        )}

        {onReset && filters.length > 0 && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={resetLabel}
            onPress={onReset}
            style={{
              minHeight: TOUCH_MIN,
              paddingHorizontal: 10,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text style={{ color: c.textMuted, fontSize: t.fontSize.xs, fontWeight: "500" }}>
              {resetLabel}
            </Text>
          </Pressable>
        )}
      </ScrollView>

      {summary ? (
        <Text
          style={[
            TABULAR_STYLE,
            { color: c.textMuted, fontSize: t.fontSize.xs, textAlign: "right" },
          ]}
        >
          {summary}
        </Text>
      ) : null}
    </View>
  )
}
