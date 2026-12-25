// LogView for React Native: draws the same `logView` definition the web LogView
// draws (ui behaviors/log-view). LegendList renders the rows with item recycling,
// onScroll feeds api.measure(), and maintainScrollAtEnd sticks to new lines while
// following.
// Search marks every match with a count. Colours, radii and sizes come from
// kit-tokens/native, text is monospace. Reduced motion (AccessibilityInfo) stops
// the live dot's pulse and the jump button's fade and scroll animation.
// Copy-all needs a clipboard, which React Native does not ship: pass `onCopy`
// (for example `Clipboard.setString` from expo-clipboard) to show the button.

import { nativeTheme, type ThemeName } from "@dobbykit/tokens/native"
import {
  countMatches,
  isFollowing,
  joinLines,
  type LogEntry,
  type LogLevel,
  type LogLine,
  logView,
  queryRegex,
  splitMatches,
  toLine,
} from "@dobbykit/ui/behaviors/log-view"
import { LegendList, type LegendListRef } from "@legendapp/list/react-native"
import * as React from "react"
import {
  AccessibilityInfo,
  Animated,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Platform,
  Pressable,
  type StyleProp,
  useColorScheme,
  useWindowDimensions,
  View,
  type ViewStyle,
} from "react-native"
import { Text, TextInput } from "./text"

export type { LogEntry, LogLevel, LogLine }

export interface LogViewProps {
  /** The lines so far. Pass a longer array as more arrive. */
  lines: readonly LogEntry[]
  /** Stay at the bottom as lines arrive, until the reader scrolls up. Default true. */
  follow?: boolean
  /** Shows the copy button; called with every line as text. */
  onCopy?: (text: string) => void
  /** The body's height. Default 320. */
  height?: number
  /** Default "dobby". */
  theme?: ThemeName
  /** Defaults to the OS scheme. */
  scheme?: "light" | "dark"
  style?: StyleProp<ViewStyle>
  /** Extra style for the toolbar (search, Live, copy). */
  headerStyle?: StyleProp<ViewStyle>
  /** Extra style for each default row. */
  rowStyle?: StyleProp<ViewStyle>
  /** Extra style for the body that holds the rows. */
  bodyStyle?: StyleProp<ViewStyle>
  /** Replaces a row. `match` is true when the search finds the line. */
  renderRow?: (line: LogLine, state: LogRowState) => React.ReactNode
  /** Labels, in your language. */
  labels?: Partial<typeof LABELS>
}

export interface LogRowState {
  /** 0-based position in `lines`. */
  index: number
  level?: LogLevel
  /** True when a search is active and this line contains it. */
  match: boolean
  /** The search text split into plain and matched parts (odd indexes match). */
  parts: string[]
}

const LABELS = {
  search: "Search log",
  clear: "Clear search",
  live: "Live",
  paused: "Paused",
  copy: "Copy log",
  copied: "Copied",
  jump: "Jump to latest",
  list: "Log",
  empty: "No lines yet",
  matches: (n: number) => (n === 1 ? "1 match" : n === 0 ? "No matches" : `${n} matches`),
}

const MONO = Platform.select({ ios: "Menlo", default: "monospace" })

/** `#rrggbb` or `rgba(...)` at an alpha. */
function alpha(color: string, a: number) {
  if (/^#[0-9a-f]{6}$/i.test(color)) {
    const n = Number.parseInt(color.slice(1), 16)
    return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${a})`
  }
  return color.replace(/,\s*[\d.]+\)$/, `, ${a})`)
}

function useReducedMotion() {
  const [reduced, setReduced] = React.useState(false)
  React.useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setReduced)
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduced)
    return () => sub.remove()
  }, [])
  return reduced
}

function useFade(visible: boolean, reduced: boolean) {
  const v = React.useRef(new Animated.Value(visible ? 1 : 0)).current
  React.useEffect(() => {
    if (reduced) return v.setValue(visible ? 1 : 0)
    Animated.timing(v, { toValue: visible ? 1 : 0, duration: 200, useNativeDriver: true }).start()
  }, [visible, reduced, v])
  return v
}

function LiveDot({
  on,
  reduced,
  live,
  idle,
}: {
  on: boolean
  reduced: boolean
  live: string
  idle: string
}) {
  const ping = React.useRef(new Animated.Value(0)).current
  React.useEffect(() => {
    if (!on || reduced) return ping.setValue(0)
    const loop = Animated.loop(
      Animated.timing(ping, { toValue: 1, duration: 1400, useNativeDriver: true }),
    )
    loop.start()
    return () => loop.stop()
  }, [on, reduced, ping])
  return (
    <View style={{ width: 8, height: 8 }}>
      {on && !reduced && (
        <Animated.View
          style={{
            position: "absolute",
            inset: 0,
            borderRadius: 4,
            backgroundColor: live,
            opacity: ping.interpolate({ inputRange: [0, 1], outputRange: [0.6, 0] }),
            transform: [{ scale: ping.interpolate({ inputRange: [0, 1], outputRange: [1, 2.4] }) }],
          }}
        />
      )}
      <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: on ? live : idle }} />
    </View>
  )
}

export function LogView({
  lines,
  follow = true,
  onCopy,
  height = 320,
  theme = "dobby",
  scheme,
  style,
  headerStyle,
  rowStyle,
  bodyStyle,
  renderRow,
  labels,
}: LogViewProps) {
  const l = { ...LABELS, ...labels }
  const id = React.useId()
  const [view] = React.useState(() => logView({ id, follow }))
  const state = React.useSyncExternalStore(view.subscribe, view.get, view.get)
  React.useEffect(() => {
    view.setOptions({ id, follow })
  })
  React.useEffect(() => () => view.destroy(), [view])
  const { query, atBottom } = state
  const following = isFollowing({ atBottom, follow })

  const os = useColorScheme()
  const t = nativeTheme(theme, scheme ?? os)
  const c = t.colors
  const reduced = useReducedMotion()
  const { width } = useWindowDimensions()
  const showTime = width >= 640

  const list = React.useRef<LegendListRef>(null)
  const rows = React.useMemo(() => lines.map(toLine), [lines])
  const re = React.useMemo(() => queryRegex(query), [query])
  const matches = React.useMemo(() => countMatches(rows, re), [rows, re])
  const gutter = String(rows.length).length

  const [copied, setCopied] = React.useState(false)
  React.useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1500)
    return () => clearTimeout(timer)
  }, [copied])

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentSize, contentOffset, layoutMeasurement } = e.nativeEvent
    view.api.measure(contentSize.height, contentOffset.y, layoutMeasurement.height)
  }
  const jumpOpacity = useFade(!atBottom, reduced)

  const bar = (level?: LogLevel) =>
    level === "error"
      ? c.accentRed
      : level === "warn"
        ? c.accentAmber
        : level === "info"
          ? c.accentBlue
          : level === "debug"
            ? c.borderStrong
            : "transparent"

  const mono = { fontFamily: MONO, fontSize: 12.5, lineHeight: 20 } as const

  return (
    <View
      style={[
        {
          borderWidth: 1,
          borderColor: c.borderDefault,
          borderRadius: t.radius.xl,
          backgroundColor: c.bgSurface,
          overflow: "hidden",
        },
        style,
      ]}
    >
      <View
        style={[
          {
            flexDirection: "row",
            alignItems: "center",
            gap: 4,
            padding: 4,
            borderBottomWidth: 1,
            borderBottomColor: c.borderSubtle,
          },
          headerStyle,
        ]}
      >
        <View style={{ flex: 1, minWidth: 0, justifyContent: "center" }}>
          <TextInput
            value={query}
            onChangeText={view.api.setQuery}
            placeholder={l.search}
            placeholderTextColor={c.textHint}
            accessibilityLabel={l.search}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            selectionColor={c.primary}
            style={{
              height: 44,
              paddingLeft: 12,
              paddingRight: query ? 112 : 12,
              borderRadius: t.radius.lg,
              fontSize: 14,
              color: c.textPrimary,
              backgroundColor: "transparent",
            }}
          />
          {!!query && (
            <View
              style={{
                position: "absolute",
                right: 0,
                flexDirection: "row",
                alignItems: "center",
                gap: 2,
              }}
            >
              <Text
                accessibilityLiveRegion="polite"
                style={{
                  fontSize: 12,
                  color: matches ? c.textMuted : c.accentRed,
                  fontVariant: ["tabular-nums"],
                }}
              >
                {l.matches(matches)}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={l.clear}
                onPress={view.api.clear}
                hitSlop={4}
                style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}
              >
                <Text style={{ fontSize: 15, color: c.textMuted }}>✕</Text>
              </Pressable>
            </View>
          )}
        </View>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            height: 44,
            paddingHorizontal: 8,
          }}
        >
          <LiveDot on={following} reduced={reduced} live={c.accentGreen} idle={c.borderStrong} />
          <Text style={{ fontSize: 12, color: c.textMuted }}>{following ? l.live : l.paused}</Text>
        </View>
        {onCopy && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={copied ? l.copied : l.copy}
            onPress={async () => {
              try {
                await Promise.resolve(onCopy(joinLines(rows)))
                setCopied(true)
              } catch {
                // Leave copied false when clipboard write rejects.
              }
            }}
            style={({ pressed }) => ({
              width: 44,
              height: 44,
              borderRadius: t.radius.lg,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: pressed ? c.bgElevated : "transparent",
            })}
          >
            <Text style={{ fontSize: 16, color: copied ? c.accentGreen : c.textMuted }}>
              {copied ? "✓" : "⧉"}
            </Text>
          </Pressable>
        )}
      </View>

      <View style={[{ height }, bodyStyle]}>
        <LegendList
          ref={list}
          data={rows as LogLine[]}
          extraData={query}
          keyExtractor={(_, i) => String(i)}
          estimatedItemSize={22}
          estimatedListSize={{ width: Math.max(width, 320), height }}
          showImmediately
          recycleItems
          maintainScrollAtEnd={following}
          maintainScrollAtEndThreshold={0.1}
          accessibilityRole="list"
          accessibilityLabel={l.list}
          onScroll={onScroll}
          scrollEventThrottle={32}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingVertical: 8, flexGrow: 1 }}
          ListEmptyComponent={
            <Text
              style={{ textAlign: "center", paddingVertical: 24, fontSize: 12, color: c.textMuted }}
            >
              {l.empty}
            </Text>
          }
          renderItem={({ item, index }) => {
            const parts = splitMatches(item.text, re)
            if (renderRow)
              return (
                <>{renderRow(item, { index, level: item.level, match: parts.length > 1, parts })}</>
              )
            return (
              <View
                style={[
                  {
                    flexDirection: "row",
                    gap: 12,
                    paddingHorizontal: 12,
                    borderLeftWidth: 2,
                    borderLeftColor: bar(item.level),
                    backgroundColor:
                      item.level === "error" ? alpha(c.accentRed, 0.08) : "transparent",
                  },
                  rowStyle,
                ]}
              >
                <Text
                  style={[mono, { minWidth: gutter * 7.6, textAlign: "right", color: c.textHint }]}
                >
                  {index + 1}
                </Text>
                {showTime && item.time && (
                  <Text style={[mono, { color: c.textMuted }]}>{item.time}</Text>
                )}
                <Text
                  style={[
                    mono,
                    { flex: 1, color: item.level === "error" ? c.accentRed : c.textPrimary },
                  ]}
                >
                  {parts.map((part, i) =>
                    i % 2 ? (
                      <Text
                        key={i}
                        style={{
                          backgroundColor: alpha(c.accentAmber, 0.35),
                          color: c.textPrimary,
                        }}
                      >
                        {part}
                      </Text>
                    ) : (
                      part
                    ),
                  )}
                </Text>
              </View>
            )
          }}
        />
        {/* Fades the lines out under the jump button, like the web one. */}
        <Animated.View
          pointerEvents="none"
          style={{ position: "absolute", left: 0, right: 0, bottom: 0, opacity: jumpOpacity }}
        >
          {Array.from({ length: 8 }, (_, i) => (
            <View
              key={i}
              style={{ height: 8, backgroundColor: alpha(c.bgSurface, (i + 1) / 8 - 0.1) }}
            />
          ))}
        </Animated.View>
        <Animated.View
          pointerEvents={atBottom ? "none" : "auto"}
          style={{
            position: "absolute",
            bottom: 12,
            alignSelf: "center",
            opacity: jumpOpacity,
            transform: [
              { translateY: jumpOpacity.interpolate({ inputRange: [0, 1], outputRange: [4, 0] }) },
            ],
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={l.jump}
            onPress={() => list.current?.scrollToEnd({ animated: !reduced })}
            style={({ pressed }) => ({
              height: 44,
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              paddingLeft: 12,
              paddingRight: 16,
              borderRadius: t.radius.full,
              borderWidth: 1,
              borderColor: c.borderDefault,
              backgroundColor: pressed ? c.bgSurface : c.bgElevated,
              elevation: 4,
              shadowColor: "#000",
              shadowOpacity: 0.15,
              shadowRadius: 8,
              shadowOffset: { width: 0, height: 2 },
            })}
          >
            <Text style={{ fontSize: 15, color: c.textPrimary }}>↓</Text>
            <Text style={{ fontSize: 13, fontWeight: "500", color: c.textPrimary }}>{l.jump}</Text>
          </Pressable>
        </Animated.View>
      </View>
    </View>
  )
}
