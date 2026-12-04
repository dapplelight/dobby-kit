### signet-ui (minor): BREAKING, Switch and Progress now run on UI SDK; slider stays on Base UI

`Switch` and `Progress` (with `ProgressTrack`, `ProgressIndicator`, `ProgressLabel` and `ProgressValue`) are built on UI SDK. Exports, `data-slot` values, class strings, sizes, the `data-checked`, `data-unchecked`, `data-disabled`, `data-size` and progress state attributes, form data, `onCheckedChange` and `ProgressValue`'s `(formattedValue, value)` render function are the same, and the parity tests in `test/controls-parity.tsx` pin them. `Slider` stays on Base UI: UI SDK's slider stops a dragged range thumb at its neighbour and has no `thumbCollisionBehavior`, so it cannot match (see `BEHAVIOURS.md`).

**`Switch`**

- `Switch`: delete `inputRef` and `nativeButton`; there is no replacement. Put a ref on `Switch` itself to reach the control.
- `Switch`: delete `onSelect`; listen for `onCheckedChange`.
- `Switch`: `onCheckedChange` is called with the new state only; Base UI's second argument (`eventDetails`) is no longer passed. Drop any use of `eventDetails.reason`, `.event` or `.cancel()`; to refuse a change, keep `checked` as it is.
- `Switch`: `className` is a string; a function of the state is no longer accepted. Style states with `data-checked:` and `data-unchecked:` classes.
- `Switch`: the element is now a `<button type="button" role="switch">`, not a `<span>`, so a `ref` is an `HTMLButtonElement` and a `render` function or element must render a button. `render` functions get `(props, state)` with UI SDK's state (`checked`, `disabled`, `readOnly`, `required`).
- `Switch`: `id` now lands on the button (before, on the hidden input), so `document.getElementById(id)` is the control that takes focus and a `<label htmlFor={id}>` still toggles it. `aria-invalid`, `aria-describedby` and `onBlur` land on the same button.
- `Switch`: the hidden checkbox input has `data-slot="switch-input"` and no `id`; a selector that finds it by `id` stops matching.

**`Progress`**

- `Progress`: `className` on the root and its parts is a string; a function of the state is no longer accepted.
- `Progress`: a `render` function gets `(props, state)` with UI SDK's state (`value`, `percent`, `status`); Base UI's `{ value, status }` object keys differ.
- `ProgressValue`: the render function still gets `(formattedValue, value)`; its first argument is `"indeterminate"` while `value` is `null`, as before.
- `Progress`: a hidden `<span role="presentation">` that Base UI added for `aria-label` is gone; the name comes from `aria-label` on the bar.
- `Progress`: the root gains `--progress-value` (a custom property with the percentage) and the indicator no longer has `height: inherit`; its `h-full` class gives the same height.
- `Progress`: a `value` that is `NaN` or infinite draws an empty, indeterminate bar, as before.

Not a change: a screen reader still hears `aria-valuetext` (`"indeterminate progress"` while `value` is `null`, your `aria-valuetext` or `getAriaValueText` otherwise).
