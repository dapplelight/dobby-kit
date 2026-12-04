### signet-ui: the combobox chip's remove button has a name

- The remove button on a `ComboboxChip` had no accessible name, so screen readers announced an unnamed button. It is now called "Remove"; pass `removeLabel` to change or translate it. Nothing looks different.
- `Combobox` and `Drawer` stay on Base UI for now: UI SDK cannot match the combobox's keyboard, or the drawer's motion, dimming and mouse text selection (see `BEHAVIOURS.md`).
