### ui (minor): @tanstack/react-hotkeys 1.x

- The optional peer `@tanstack/react-hotkeys` moves from `>=0.27.0 <0.28.0` to `>=1.0.0 <2.0.0`. Apps that use `components/shortcuts` need to upgrade it too. In your own `useHotkey` calls, write the symbol Shift types (`?`, not `Shift+/`), and type a stored key in `{ key }` as `LogicalKey`.
- `ShortcutsHelp` and `ShortcutCommands` leave out a shortcut whose `enabled` is a function returning false.
- Toasts no longer animate `height`, which made the browser lay out the page on every frame.
