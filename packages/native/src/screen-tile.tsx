// ScreenTile for React Native: draws the same `screenTile` definition the web
// ScreenTile draws (kit-ui behaviors/screen-tile). A card with the screenshot, a
// device chip and a theme chip in its corner and a caption below. Tap it and the
// shot opens full screen in a Modal with a floating minus / % / plus bar; once
// zoomed in, drag to pan. The card's role and label go through `toNativeProps`.
// Colours, radii and sizes come from kit-tokens/native. Reduced motion
// (AccessibilityInfo) opens the viewer without the fade. Pinch is not wired: the
// bar zooms in 25% steps, like the web one.
import { nativeTheme, type ThemeName } from "@dobbykit/tokens/native"
import {
  MAX_ZOOM,
  MIN_ZOOM,
  type ScreenDevice,
  type ScreenTheme,
  screenTile,
  zoomPercent,
} from "@dobbykit/ui/behaviors/screen-tile"
import * as React from "react"
import {
  AccessibilityInfo,
  Image,
  type ImageSourcePropType,
  Modal,
  PanResponder,
  Pressable,
  type StyleProp,
  useColorScheme,
  View,
  type ViewStyle,
} from "react-native"
import { toNativeProps } from "./native-props"
import { Text } from "./text"

export type { ScreenDevice, ScreenTheme }

export interface ScreenTileProps {
  /** `{ uri }` or a `require`d image. */
  source: ImageSourcePropType
  alt?: string
  title: string
  /** Shown dim under the title, like a route or a build. */
  caption?: string
  device: ScreenDevice
  /** The theme the screenshot was taken in, shown as a chip. */
  theme: ScreenTheme
  /** Width over height of the card image. Default 4 / 3; phones read better at 9 / 16. */
  aspectRatio?: number
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  /** Kit theme. Default "dobby". */
  kitTheme?: ThemeName
  /** Defaults to the OS scheme. */
  scheme?: "light" | "dark"
  style?: StyleProp<ViewStyle>
  /** Extra style for the screenshot card. */
  cardStyle?: StyleProp<ViewStyle>
  /** Extra style for the title and caption block. */
  captionStyle?: StyleProp<ViewStyle>
  /** Extra style for the full screen viewer's zoom bar. */
  controlsStyle?: StyleProp<ViewStyle>
  /** Replaces the title and caption under the card. */
  renderCaption?: (info: { title: string; caption?: string }) => React.ReactNode
  /** Replaces the viewer's minus / % / plus bar. */
  renderViewerControls?: (controls: ScreenViewerControls) => React.ReactNode
  /** Labels, in your language. */
  labels?: Partial<typeof LABELS>
}

export interface ScreenViewerControls {
  /** 1 is fit to screen. */
  zoom: number
  /** Zoom as a whole percent, like 125. */
  percent: number
  canZoomIn: boolean
  canZoomOut: boolean
  zoomIn: () => void
  zoomOut: () => void
  reset: () => void
  close: () => void
}

const LABELS = {
  phone: "Phone",
  tablet: "Tablet",
  desktop: "Desktop",
  light: "Light",
  dark: "Dark",
  open: (title: string) => `Open ${title}`,
  close: "Close",
  zoomIn: "Zoom in",
  zoomOut: "Zoom out",
  zoomReset: (percent: number) => `Zoom ${percent}%, reset to 100%`,
}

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

export function ScreenTile({
  source,
  alt,
  title,
  caption,
  device,
  theme,
  aspectRatio = 4 / 3,
  open: openProp,
  defaultOpen = false,
  onOpenChange,
  kitTheme = "dobby",
  scheme,
  style,
  cardStyle,
  captionStyle,
  controlsStyle,
  renderCaption,
  renderViewerControls,
  labels,
}: ScreenTileProps) {
  const l = { ...LABELS, ...labels }
  const id = React.useId()
  const [view] = React.useState(() => screenTile({ id }))
  const { zoom, pan } = React.useSyncExternalStore(view.subscribe, view.get, view.get)
  React.useEffect(() => () => view.destroy(), [view])
  const known = Image.resolveAssetSource(source as never)
  const [ratio, setRatio] = React.useState(
    known?.width && known?.height ? known.width / known.height : 0,
  )
  const [cardW, setCardW] = React.useState(0)
  const [own, setOwn] = React.useState(defaultOpen)
  const open = openProp ?? own
  const setOpen = (o: boolean) => {
    if (!o) view.api.reset()
    setOwn(o)
    onOpenChange?.(o)
  }

  const os = useColorScheme()
  const t = nativeTheme(kitTheme, scheme ?? os)
  const c = t.colors
  const reduced = useReducedMotion()

  // Drag to pan, from where the picture was when the finger went down.
  const start = React.useRef({ x: 0, y: 0 })
  const zoomRef = React.useRef(zoom)
  zoomRef.current = zoom
  const panRef = React.useRef(pan)
  panRef.current = pan
  const responder = React.useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => zoomRef.current > 1,
        onMoveShouldSetPanResponder: () => zoomRef.current > 1,
        onPanResponderGrant: () => {
          start.current = panRef.current
        },
        onPanResponderMove: (_, g) =>
          view.api.panTo(start.current.x + g.dx, start.current.y + g.dy),
      }),
    [view],
  )

  const chip = (text: string) => (
    <View
      style={{
        height: 24,
        paddingHorizontal: 6,
        justifyContent: "center",
        borderRadius: t.radius.md,
        borderWidth: 1,
        borderColor: c.borderDefault,
        backgroundColor: alpha(c.bgSurface, 0.85),
      }}
    >
      <Text style={{ fontSize: 12, fontWeight: "500", color: c.textPrimary }}>{text}</Text>
    </View>
  )
  const glass = {
    borderWidth: 1,
    borderColor: c.borderDefault,
    backgroundColor: alpha(c.bgSurface, 0.92),
  } as const
  const barBtn = (label: string, text: string, onPress: () => void, disabled = false) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minWidth: 44,
        height: 44,
        paddingHorizontal: text.length > 1 ? 8 : 0,
        borderRadius: 22,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: pressed ? c.bgElevated : "transparent",
      })}
    >
      <Text
        style={{
          fontSize: text.length > 1 ? 14 : 20,
          fontVariant: ["tabular-nums"],
          color: disabled ? c.textMuted : c.textPrimary,
        }}
      >
        {text}
      </Text>
    </Pressable>
  )

  return (
    <View style={style}>
      <Pressable
        {...toNativeProps({ role: "button", "aria-label": l.open(title) })}
        onPress={() => setOpen(true)}
        onLayout={(e) => setCardW(e.nativeEvent.layout.width)}
        style={({ pressed }) => [
          {
            aspectRatio,
            overflow: "hidden",
            borderRadius: t.radius.xl,
            borderWidth: 1,
            borderColor: pressed ? c.borderStrong : c.borderDefault,
            backgroundColor: c.bgElevated,
          },
          cardStyle,
        ]}
      >
        {/* Top-aligned and as wide as the card, like the web one: the bottom is what gets cropped. */}
        <View style={{ position: "absolute", top: 0, left: 0, right: 0 }}>
          <Image
            source={source}
            accessibilityIgnoresInvertColors
            onLoad={(e) => {
              const { width, height } = e.nativeEvent.source
              if (width && height) setRatio(width / height)
            }}
            style={{ width: cardW, height: cardW / (ratio || aspectRatio) }}
            resizeMode="cover"
          />
        </View>
        <View style={{ position: "absolute", top: 8, left: 8, flexDirection: "row", gap: 4 }}>
          {chip(l[device])}
          {chip(`${theme === "dark" ? "☾" : "☀︎"} ${theme === "dark" ? l.dark : l.light}`)}
        </View>
      </Pressable>
      {renderCaption ? (
        renderCaption({ title, caption })
      ) : (
        <View style={[{ marginTop: 8, paddingHorizontal: 2 }, captionStyle]}>
          <Text numberOfLines={1} style={{ fontSize: 14, fontWeight: "500", color: c.textPrimary }}>
            {title}
          </Text>
          {caption != null && (
            <Text numberOfLines={1} style={{ fontSize: 12, color: c.textMuted }}>
              {caption}
            </Text>
          )}
        </View>
      )}

      <Modal
        visible={open}
        animationType={reduced ? "none" : "fade"}
        onRequestClose={() => setOpen(false)}
        statusBarTranslucent
      >
        <View style={{ flex: 1, backgroundColor: c.bgBase }}>
          <View
            {...responder.panHandlers}
            accessibilityLabel={alt ?? title}
            accessibilityIgnoresInvertColors
            style={{ flex: 1 }}
          >
            <View
              style={{
                flex: 1,
                marginHorizontal: 16,
                marginTop: 104,
                marginBottom: 104,
                overflow: "hidden",
              }}
            >
              <Image
                source={source}
                resizeMode="contain"
                style={{
                  flex: 1,
                  width: "100%",
                  borderRadius: t.radius.lg,
                  transform: [{ translateX: pan.x }, { translateY: pan.y }, { scale: zoom }],
                }}
              />
            </View>
          </View>
          <View
            style={{
              position: "absolute",
              top: 56,
              left: 12,
              right: 12,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
            }}
          >
            <View
              style={[
                glass,
                {
                  flexShrink: 1,
                  minHeight: 44,
                  justifyContent: "center",
                  paddingHorizontal: 12,
                  borderRadius: t.radius.lg,
                },
              ]}
            >
              <Text
                numberOfLines={1}
                accessibilityRole="header"
                style={{ fontSize: 14, fontWeight: "500", color: c.textPrimary }}
              >
                {title}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={l.close}
              onPress={() => setOpen(false)}
              style={[
                glass,
                {
                  width: 44,
                  height: 44,
                  borderRadius: 22,
                  alignItems: "center",
                  justifyContent: "center",
                },
              ]}
            >
              <Text style={{ fontSize: 16, color: c.textPrimary }}>✕</Text>
            </Pressable>
          </View>
          {renderViewerControls ? (
            renderViewerControls({
              zoom,
              percent: zoomPercent(zoom),
              canZoomIn: zoom < MAX_ZOOM,
              canZoomOut: zoom > MIN_ZOOM,
              zoomIn: view.api.zoomIn,
              zoomOut: view.api.zoomOut,
              reset: view.api.reset,
              close: () => setOpen(false),
            })
          ) : (
            <View
              style={[
                glass,
                {
                  position: "absolute",
                  bottom: 32,
                  alignSelf: "center",
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                  padding: 4,
                  borderRadius: 30,
                  elevation: 4,
                  shadowColor: "#000",
                  shadowOpacity: 0.15,
                  shadowRadius: 8,
                  shadowOffset: { width: 0, height: 2 },
                },
                controlsStyle,
              ]}
            >
              {barBtn(l.zoomOut, "−", view.api.zoomOut, zoom <= MIN_ZOOM)}
              {barBtn(l.zoomReset(zoomPercent(zoom)), `${zoomPercent(zoom)}%`, view.api.reset)}
              {barBtn(l.zoomIn, "+", view.api.zoomIn, zoom >= MAX_ZOOM)}
            </View>
          )}
        </View>
      </Modal>
    </View>
  )
}
