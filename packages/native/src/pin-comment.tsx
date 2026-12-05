// PinComment for React Native: shares its placement maths with the web PinComment
// (kit-ui behaviors/pin-comment). Numbered pins sit on an image by percentage
// position. Switch on add mode, tap the image, and `onAddPin` hears the spot as
// 0 to 1 fractions. Tap a pin and its thread opens in a bottom sheet (a Modal
// that slides up) with the comments, a text input and Post / Resolve buttons.
// Pins are buttons labelled "Pin N, <first words>", wired through `toNativeProps`.
// Colours, radii and sizes come from kit-tokens/native. Reduced motion
// (AccessibilityInfo) opens the sheet with no slide. Controlled like the web one:
// the app owns `pins`, and `selectedId` / `adding` work controlled or not.
import { nativeTheme, type ThemeName } from "@dobbykit/tokens/native"
import {
  firstWords,
  type PinPoint,
  pinPercent,
  pointToFraction,
} from "@dobbykit/ui/behaviors/pin-comment"
import * as React from "react"
import {
  AccessibilityInfo,
  Image,
  type ImageSourcePropType,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  type StyleProp,
  Text,
  TextInput,
  useColorScheme,
  View,
  type ViewStyle,
} from "react-native"
import { toNativeProps } from "./native-props"

export type { PinPoint }

export interface PinThreadComment {
  id: string
  author: string
  text: string
  /** Shown dim after the author, like "2h ago". */
  time?: string
}

export interface Pin {
  id: string
  /** 0 to 1, from the left edge of the image. */
  x: number
  /** 0 to 1, from the top edge of the image. */
  y: number
  /** One line, used for the pin's label when there is no thread yet. */
  note?: string
  comments?: readonly PinThreadComment[]
  resolved?: boolean
}

export interface PinCommentProps {
  /** `{ uri }` or a `require`d image. */
  source: ImageSourcePropType
  alt?: string
  pins: readonly Pin[]
  /** Heard with the tapped spot while add mode is on. */
  onAddPin: (point: PinPoint) => void
  /** The pin opened, or null once the sheet closes. */
  onSelectPin?: (id: string | null) => void
  /** Controlled open pin. Leave undefined and the component keeps it. */
  selectedId?: string | null
  /** Add mode. Controlled with `onAddingChange`, or leave to the component. */
  adding?: boolean
  defaultAdding?: boolean
  onAddingChange?: (adding: boolean) => void
  /** Heard when the sheet's Post button sends a comment. */
  onPostComment?: (pinId: string, text: string) => void
  /** Heard when the sheet's Resolve (or Reopen) button is pressed. */
  onResolve?: (pinId: string, resolved: boolean) => void
  /** Width over height of the image. Default 16 / 10. */
  aspectRatio?: number
  /** Kit theme. Default "editorial". */
  kitTheme?: ThemeName
  /** Defaults to the OS scheme. */
  scheme?: "light" | "dark"
  style?: StyleProp<ViewStyle>
  /** Hide the hint line under the image (like the web `hideHint`). */
  hideHint?: boolean
  /** Hide the Add pin button; drive `adding` yourself. */
  hideAddButton?: boolean
  /** Marker colour. Default the kit primary. */
  pinColor?: string
  /** Marker diameter. Default 28. */
  pinSize?: number
  /** Shown in the marker instead of its number. */
  pinIcon?: React.ReactNode
  /** Replaces the whole marker. It is placed at the pin's spot and receives its press. */
  renderPin?: (pin: Pin, state: PinState) => React.ReactNode
  /** Replaces the sheet's title row (badge, title, close button). */
  renderSheetHeader?: (pin: Pin, state: PinState & { close: () => void }) => React.ReactNode
  /** Replaces one comment in the sheet's thread. */
  renderComment?: (comment: PinThreadComment, pin: Pin) => React.ReactNode
  /** Extra style for each marker's touch target. */
  pinStyle?: StyleProp<ViewStyle>
  /** Extra style for the sheet. */
  sheetStyle?: StyleProp<ViewStyle>
  /** Labels, in your language. */
  labels?: Partial<typeof LABELS>
}

export interface PinState {
  /** 0-based position in `pins`. */
  index: number
  open: boolean
  resolved: boolean
}

const LABELS = {
  pin: (n: number, note?: string) => (note ? `Pin ${n}, ${note}` : `Pin ${n}`),
  pinTitle: (n: number) => `Pin ${n}`,
  noNote: "No comments yet",
  addPin: "Add pin",
  done: "Done",
  image: "Image, tap to place a pin",
  addHint: "Tap the image to place a pin",
  hint: "Tap a pin to read its thread",
  placeholder: "Write a comment",
  post: "Post",
  resolve: "Resolve",
  reopen: "Reopen",
  resolved: "Resolved",
  close: "Close",
}

const PIN = 28

function useReducedMotion() {
  const [reduced, setReduced] = React.useState(false)
  React.useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setReduced)
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduced)
    return () => sub.remove()
  }, [])
  return reduced
}

/** Controlled when `value` is given, else kept here; `onChange` hears every change. */
function useControlled<T>(value: T | undefined, initial: T, onChange?: (v: T) => void) {
  const [own, setOwn] = React.useState(initial)
  const set = React.useCallback(
    (next: T) => {
      if (value === undefined) setOwn(next)
      onChange?.(next)
    },
    [value, onChange],
  )
  return [value === undefined ? own : value, set] as const
}

export function PinComment({
  source,
  alt = "",
  pins,
  onAddPin,
  onSelectPin,
  selectedId,
  adding: addingProp,
  defaultAdding = false,
  onAddingChange,
  onPostComment,
  onResolve,
  aspectRatio = 16 / 10,
  kitTheme = "editorial",
  scheme,
  style,
  hideHint,
  hideAddButton,
  pinColor,
  pinSize = PIN,
  pinIcon,
  renderPin,
  renderSheetHeader,
  renderComment,
  pinStyle,
  sheetStyle,
  labels,
}: PinCommentProps) {
  const l = { ...LABELS, ...labels }
  const os = useColorScheme()
  const t = nativeTheme(kitTheme, scheme ?? os)
  const c = t.colors
  const accent = pinColor ?? c.primary
  const reduced = useReducedMotion()
  const [open, setOpen] = useControlled<string | null>(selectedId, null, onSelectPin)
  const [adding, setAdding] = useControlled(addingProp, defaultAdding, onAddingChange)
  const [size, setSize] = React.useState({ w: 0, h: 0 })
  const [draft, setDraft] = React.useState("")

  const index = pins.findIndex((p) => p.id === open)
  const pin = index >= 0 ? pins[index] : undefined
  // Keep the last pin while the sheet slides away.
  const last = React.useRef<{ pin: Pin; n: number } | undefined>(undefined)
  if (pin) last.current = { pin, n: index + 1 }
  const shown = pin ? { pin, n: index + 1 } : last.current

  const label = (p: Pin, n: number) =>
    l.pin(n, firstWords(p.comments?.[0]?.text ?? p.note) || undefined)

  const post = () => {
    const text = draft.trim()
    if (!text || !pin) return
    onPostComment?.(pin.id, text)
    setDraft("")
  }

  const button = (
    text: string,
    onPress: () => void,
    opts: { primary?: boolean; disabled?: boolean } = {},
  ) => (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!opts.disabled }}
      disabled={opts.disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        height: 44,
        paddingHorizontal: 16,
        borderRadius: t.radius.lg,
        borderWidth: opts.primary ? 0 : 1,
        borderColor: c.borderDefault,
        backgroundColor: opts.primary ? accent : "transparent",
        justifyContent: "center",
        alignItems: "center",
        opacity: opts.disabled ? 0.45 : pressed ? 0.75 : 1,
      })}
    >
      <Text
        style={{
          fontSize: 14,
          fontWeight: "600",
          color: opts.primary ? c.primaryForeground : c.textPrimary,
        }}
      >
        {text}
      </Text>
    </Pressable>
  )

  return (
    <View style={style}>
      <View
        style={{
          aspectRatio,
          overflow: "hidden",
          borderRadius: t.radius.xl,
          borderWidth: adding ? 2 : 1,
          borderColor: adding ? c.primary : c.borderDefault,
          backgroundColor: c.bgElevated,
        }}
        onLayout={(e) => setSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
      >
        <Pressable
          disabled={!adding}
          accessibilityLabel={adding ? (alt ? `${alt}. ${l.image}` : l.image) : alt}
          accessibilityRole={adding ? "button" : "image"}
          onPress={(e) => {
            // Pins are siblings above the image, so locationX / Y are the image's own.
            const { locationX, locationY } = e.nativeEvent
            onAddPin(
              pointToFraction(locationX, locationY, {
                left: 0,
                top: 0,
                width: size.w,
                height: size.h,
              }),
            )
          }}
          style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }}
        >
          <Image
            source={source}
            accessibilityIgnoresInvertColors
            resizeMode="cover"
            style={{ width: "100%", height: "100%" }}
          />
        </Pressable>
        {pins.map((p, i) => {
          const selected = p.id === open
          const state = { index: i, open: selected, resolved: !!p.resolved }
          return (
            <Pressable
              key={p.id}
              {...toNativeProps({ role: "button", "aria-label": label(p, i + 1) })}
              accessibilityState={{ selected }}
              onPress={() => setOpen(p.id)}
              hitSlop={10}
              style={[
                {
                  position: "absolute",
                  left: pinPercent(p.x) as `${number}%`,
                  top: pinPercent(p.y) as `${number}%`,
                  width: pinSize,
                  height: pinSize,
                  marginLeft: -pinSize / 2,
                  marginTop: -pinSize / 2,
                  alignItems: "center",
                  justifyContent: "center",
                },
                pinStyle,
              ]}
            >
              {renderPin ? (
                renderPin(p, state)
              ) : (
                <View
                  style={{
                    width: pinSize,
                    height: pinSize,
                    borderRadius: pinSize / 2,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: p.resolved ? c.bgSurface : accent,
                    borderWidth: 2,
                    borderColor: selected ? c.ring : p.resolved ? c.borderStrong : c.bgSurface,
                    elevation: 4,
                    shadowColor: "#000",
                    shadowOpacity: 0.25,
                    shadowRadius: 4,
                    shadowOffset: { width: 0, height: 2 },
                  }}
                >
                  {pinIcon && !p.resolved ? (
                    pinIcon
                  ) : (
                    <Text
                      style={{
                        fontSize: 12,
                        fontWeight: "700",
                        fontVariant: ["tabular-nums"],
                        color: p.resolved ? c.textMuted : c.primaryForeground,
                      }}
                    >
                      {p.resolved ? "✓" : i + 1}
                    </Text>
                  )}
                </View>
              )}
            </Pressable>
          )
        })}
      </View>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          marginTop: 12,
        }}
      >
        {hideHint ? (
          <View style={{ flex: 1 }} />
        ) : (
          <Text style={{ flex: 1, fontSize: 13, color: adding ? c.textPrimary : c.textMuted }}>
            {adding ? l.addHint : l.hint}
          </Text>
        )}
        {!hideAddButton &&
          button(adding ? l.done : l.addPin, () => setAdding(!adding), { primary: !adding })}
      </View>

      <Modal
        visible={!!pin}
        transparent
        animationType={reduced ? "none" : "slide"}
        onRequestClose={() => setOpen(null)}
        statusBarTranslucent
        navigationBarTranslucent
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          style={{ flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.45)" }}
        >
          <Pressable
            accessibilityLabel={l.close}
            accessibilityRole="button"
            onPress={() => setOpen(null)}
            style={{ flex: 1 }}
          />
          {shown && (
            <View
              accessibilityViewIsModal
              style={[
                {
                  maxHeight: "75%",
                  backgroundColor: c.bgSurface,
                  borderTopLeftRadius: t.radius.xl,
                  borderTopRightRadius: t.radius.xl,
                  borderWidth: 1,
                  borderBottomWidth: 0,
                  borderColor: c.borderDefault,
                  paddingHorizontal: 20,
                  paddingTop: 10,
                  paddingBottom: 24,
                },
                sheetStyle,
              ]}
            >
              <View
                style={{
                  alignSelf: "center",
                  width: 36,
                  height: 4,
                  borderRadius: 2,
                  backgroundColor: c.borderStrong,
                  marginBottom: 14,
                }}
              />
              {renderSheetHeader ? (
                renderSheetHeader(shown.pin, {
                  index: shown.n - 1,
                  open: true,
                  resolved: !!shown.pin.resolved,
                  close: () => setOpen(null),
                })
              ) : (
                <View
                  style={{ flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 12 }}
                >
                  <View
                    style={{
                      width: 28,
                      height: 28,
                      borderRadius: 14,
                      backgroundColor: shown.pin.resolved ? c.bgElevated : accent,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 12,
                        fontWeight: "700",
                        color: shown.pin.resolved ? c.textMuted : c.primaryForeground,
                      }}
                    >
                      {shown.pin.resolved ? "✓" : shown.n}
                    </Text>
                  </View>
                  <Text
                    accessibilityRole="header"
                    style={{ flex: 1, fontSize: 16, fontWeight: "600", color: c.textPrimary }}
                  >
                    {l.pinTitle(shown.n)}
                    {shown.pin.resolved ? ` · ${l.resolved}` : ""}
                  </Text>
                  {button(l.close, () => setOpen(null))}
                </View>
              )}
              <ScrollView
                style={{ flexGrow: 0 }}
                contentContainerStyle={{ gap: 14, paddingBottom: 16 }}
                keyboardShouldPersistTaps="handled"
              >
                {shown.pin.comments?.length ? (
                  shown.pin.comments.map((m) =>
                    renderComment ? (
                      <React.Fragment key={m.id}>{renderComment(m, shown.pin)}</React.Fragment>
                    ) : (
                      <View key={m.id} style={{ gap: 2 }}>
                        <Text style={{ fontSize: 12, color: c.textMuted }}>
                          <Text style={{ fontWeight: "600", color: c.textPrimary }}>
                            {m.author}
                          </Text>
                          {m.time ? `  ${m.time}` : ""}
                        </Text>
                        <Text style={{ fontSize: 15, lineHeight: 21, color: c.textPrimary }}>
                          {m.text}
                        </Text>
                      </View>
                    ),
                  )
                ) : (
                  <Text style={{ fontSize: 15, color: c.textMuted }}>
                    {shown.pin.note || l.noNote}
                  </Text>
                )}
              </ScrollView>
              <TextInput
                value={draft}
                onChangeText={setDraft}
                placeholder={l.placeholder}
                placeholderTextColor={c.textMuted}
                accessibilityLabel={l.placeholder}
                multiline
                style={{
                  minHeight: 48,
                  maxHeight: 110,
                  paddingHorizontal: 14,
                  paddingVertical: 12,
                  borderRadius: t.radius.lg,
                  borderWidth: 1,
                  borderColor: c.borderDefault,
                  backgroundColor: c.bgElevated,
                  color: c.textPrimary,
                  fontSize: 15,
                }}
              />
              <View style={{ flexDirection: "row", gap: 10, marginTop: 12 }}>
                <View style={{ flex: 1 }}>
                  {button(shown.pin.resolved ? l.reopen : l.resolve, () =>
                    onResolve?.(shown.pin.id, !shown.pin.resolved),
                  )}
                </View>
                <View style={{ flex: 1 }}>
                  {button(l.post, post, { primary: true, disabled: !draft.trim() })}
                </View>
              </View>
            </View>
          )}
        </KeyboardAvoidingView>
      </Modal>
    </View>
  )
}
