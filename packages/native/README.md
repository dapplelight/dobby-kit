# @dobbykit/native

React Native components built on Dobby Kit's shared behaviour definitions (`@dobbykit/ui/behaviors/*`) and native theme tokens (`@dobbykit/tokens/native`).

Part of [Dobby Kit](https://github.com/dapplelight/dobby-kit).

Docs for the installed version ship inside the package: start at
`node_modules/@dobbykit/native/docs/index.md`.

## Install

```bash
bun add @dobbykit/native @dobbykit/tokens @dobbykit/ui
```

Peer dependencies:

| Package | Range |
|---|---|
| `react` | `>=19.0.0` |
| `react-native` | `>=0.86` |

## Usage

```tsx
import { Button, DiffView, HoldButton, PinComment } from "@dobbykit/native"
```

## Your font

Every part draws in the phone's own font until you name one. Load it in the app first (with Expo, the `expo-font` config plugin).

```tsx
import { FontProvider } from "@dobbykit/native"

<FontProvider fontFamily={language === "ta" ? "AnekTamil" : "HankenGrotesk"}>
  <App />
</FontProvider>
```

Code in `LogView`, `DiffView` and `TraceWaterfall` stays monospace.

## Your theme

```tsx
import { defineNativeTheme } from "@dobbykit/tokens/native"

defineNativeTheme("dobby", {
  light: { primary: "#15171b", secondary: "#eeeef1" },
  dark: { primary: "#f3f3f5", secondary: "#25282e" },
})
```

Call it once, before the first render. Whatever you leave out comes from `base` (default `"dobby"`). Registering as `"dobby"`, the default of every part, restyles them all; any other name is used through the `theme` prop.

## Exports

- **Font**: `FontProvider`.

- **Core controls**: `Button`, `Badge`, `Switch`, `Tabs`, `TextField`, `ListRow`, `EmptyState`, `ProgressBar`, `MeterBar`, `BottomSheet`, `Toast`, `Toaster`, `toast`.
- **Shared-behaviour components**: `HoldButton`, `DiffView`, `LogView`, `CompareSlider`, `PinComment`, `ScreenTile`, `TraceWaterfall`.
- **Primitives (`@dobbykit/native/primitives`)**: low-level React Native bindings and accessibility prop mapping (`toNativeProps`).
