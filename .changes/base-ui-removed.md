### signet-ui (minor): BREAKING, Button, Input, Tabs, Slider, Combobox and Drawer run on UI SDK; Base UI is gone

- `Button`, `Input`, `Tabs`, `Slider`, `Combobox` and `Drawer` now run on UI SDK, as `Dialog`
  and `Select` do. kit-ui no longer imports Base UI, and `@base-ui/react` is not a peer
  dependency any more. Exports, class names and `data-slot` names are the same. Every
  difference, and what an app does about it, is in `MIGRATION.md`.
- `Tabs` values are strings. `TabsList` no longer takes `activateOnFocus` or `loopFocus`:
  use `activation="automatic"` and `loop` on `Tabs`.
- `Slider` no longer takes `thumbAlignment` or `thumbCollisionBehavior`; a number is one thumb.
- `Combobox` takes `query`, `onQueryChange`, `itemToLabel` and `itemToValue` in place of
  `inputValue`, `onInputValueChange`, `itemToStringLabel` and `itemToStringValue`; its
  arrows wrap and a second Escape keeps the value.
- `Drawer` is moved and dimmed by UI SDK: `data-swiping` and the `--drawer-swipe-*`
  variables are gone. `data-nested-drawer-open` and the trigger's `aria-expanded` stay.
- `Input` joins a kit-ui `Field` by itself and writes `data-filled`, `data-readonly` and
  `data-required`.
- Removed the `lib/popup-host` helper; a `Combobox` or `Drawer` in a `Dialog` needs nothing extra.
