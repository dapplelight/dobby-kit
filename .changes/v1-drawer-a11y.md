### ui: harden Drawer focus trap, nested parent state, and trigger accessibility

- Keep `Tab` trapped inside `DrawerContent` when a sheet has no visible tabbable controls or ends with `[hidden]` controls.
- Preserve `data-slot` and `data-nested-drawer-open` when a custom `render` prop is passed to `DrawerContent` or `DrawerOverlay`.
- Add regression tests for empty/hidden focus-trap edge cases, nested drawer parent markers, and `DrawerTrigger` `aria-expanded` / `aria-controls` / `aria-haspopup` state.
