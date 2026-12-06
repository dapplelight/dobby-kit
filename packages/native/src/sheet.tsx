import { nativeTheme } from "@dobbykit/tokens/native"
import * as React from "react"
import {
  AccessibilityInfo,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  type StyleProp,
  useColorScheme,
  View,
  type ViewStyle,
} from "react-native"
import type { ThemeProps } from "./basics"

export interface SheetFrameProps extends ThemeProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  children?: React.ReactNode
  style?: StyleProp<ViewStyle>
  backdropStyle?: StyleProp<ViewStyle>
  handleStyle?: StyleProp<ViewStyle>
  renderHandle?: () => React.ReactNode
  labels?: { close?: string }
}

/** Shared modal, keyboard avoidance and surface for sheets and pin threads. */
export function SheetFrame({
  open,
  onOpenChange,
  children,
  theme = "editorial",
  scheme,
  style,
  backdropStyle,
  handleStyle,
  renderHandle,
  labels,
}: SheetFrameProps) {
  const os = useColorScheme()
  const t = nativeTheme(theme, scheme ?? os)
  const c = t.colors
  const [reduced, setReduced] = React.useState(false)
  React.useEffect(() => {
    let active = true
    AccessibilityInfo.isReduceMotionEnabled().then((value) => {
      if (active) setReduced(value)
    })
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduced)
    return () => {
      active = false
      sub.remove()
    }
  }, [])
  const close = () => onOpenChange(false)
  return (
    <Modal
      visible={open}
      transparent
      animationType={reduced ? "none" : "slide"}
      onRequestClose={close}
      statusBarTranslucent
      navigationBarTranslucent
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        style={{ flex: 1, justifyContent: "flex-end" }}
      >
        <View
          pointerEvents="none"
          style={[
            {
              position: "absolute",
              inset: 0,
              backgroundColor: nativeTheme(theme, "dark").colors.bgBase,
              opacity: 0.45,
            },
            backdropStyle,
          ]}
        />
        <Pressable
          accessibilityLabel={labels?.close ?? "Close"}
          accessibilityRole="button"
          onPress={close}
          style={{ flex: 1 }}
        />
        <View
          accessibilityViewIsModal
          onAccessibilityEscape={close}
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
            style,
          ]}
        >
          {renderHandle ? (
            renderHandle()
          ) : (
            <View
              style={[
                {
                  alignSelf: "center",
                  width: 36,
                  height: 4,
                  borderRadius: 2,
                  backgroundColor: c.borderStrong,
                  marginBottom: 14,
                },
                handleStyle,
              ]}
            />
          )}
          {children}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  )
}
