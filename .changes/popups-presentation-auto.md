### signet-ui (minor): Dialog, Popover, Select and Menu open as a bottom sheet on a phone

- `Dialog`, `Popover`, `Select` and `DropdownMenu` take `presentation="auto"`: a bottom
  sheet on a small touch screen (640px wide or narrower with a coarse pointer), the usual
  popup everywhere else, decided each time it opens. `"sheet"` always shows the sheet and
  the default stays the popup. A narrow desktop window keeps the popup. The sheet's
  look follows `data-presentation="sheet"` on the content.
- `Dialog` and `Select` now run on UI SDK instead of Base UI. Their parts, props, classes
  and `data-slot` names are the same. What changes: parts take UI SDK's props, not Base UI's
  (`DialogPortal` renders its children in place; `SelectScrollUpButton` and
  `SelectScrollDownButton` render nothing, the list scrolls on its own), a closed `Select`
  shows its item's label (`Food`) rather than its value (`food`) before it has opened,
  and the content carries `data-open` and `data-ending-style` as UI SDK names them.
  `SelectValue` children as a function still get the value.
- Removed `ResponsiveSheet`, `ResponsiveSheetProps` and the `./components/responsive-sheet`
  export. Migration: use `<Dialog open presentation="auto" onOpenChange={...}>` with
  `DialogContent`, `DialogHeader`, `DialogTitle` and `DialogDescription`. Pass
  `className="max-h-[90dvh] overflow-y-auto sm:max-w-lg"` to `DialogContent` for the same
  size. Mount it only while it should show, as before. `list-detail` does this now.
  The block's registry entry lists `dialog` in place of `responsive-sheet`.
- A `Combobox` or `Drawer` inside `DialogContent` portals into the dialog and opens in the
  top layer above it. Without this it would paint behind the dialog and take no clicks.
  Nothing to change in apps; outside a dialog both portal to `<body>` as before.
