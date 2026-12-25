// The one place kit text gets its font. React Native has no app-wide default font,
// so every part draws its words through these instead of react-native's own.
import * as React from "react"
import { Text as RNText, TextInput as RNTextInput } from "react-native"

const Font = React.createContext<string | undefined>(undefined)

export interface FontProviderProps {
  /** A family the app has loaded. Leave out for the phone's own font. */
  fontFamily?: string
  children?: React.ReactNode
}

/** Sets the font of every kit part inside it. Changing it (a new language) redraws them. */
export function FontProvider({ fontFamily, children }: FontProviderProps) {
  return <Font.Provider value={fontFamily}>{children}</Font.Provider>
}

export const useFont = () => React.useContext(Font)

export function Text({ style, children, ...props }: React.ComponentProps<typeof RNText>) {
  const fontFamily = useFont()
  if (!fontFamily)
    return (
      <RNText {...props} style={style}>
        {children}
      </RNText>
    )
  return (
    <RNText {...props} style={[{ fontFamily }, style]}>
      {/* Text inside text takes its parent's font (code inside a monospace line stays monospace). */}
      <Font.Provider value={undefined}>{children}</Font.Provider>
    </RNText>
  )
}

export function TextInput({ style, ...props }: React.ComponentProps<typeof RNTextInput>) {
  const fontFamily = useFont()
  return <RNTextInput {...props} style={fontFamily ? [{ fontFamily }, style] : style} />
}
