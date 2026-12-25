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

## Exports

- **Core controls**: `Button`, `Badge`, `Switch`, `Tabs`, `TextField`, `ListRow`, `EmptyState`, `ProgressBar`, `MeterBar`, `BottomSheet`, `Toast`, `Toaster`, `toast`.
- **Shared-behaviour components**: `HoldButton`, `DiffView`, `LogView`, `CompareSlider`, `PinComment`, `ScreenTile`, `TraceWaterfall`.
- **Primitives (`@dobbykit/native/primitives`)**: low-level React Native bindings and accessibility prop mapping (`toNativeProps`).
