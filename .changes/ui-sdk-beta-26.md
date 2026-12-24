### ui (minor): UI SDK beta.26, and Textarea and SearchInput join a surrounding Field

- `@ui-sdk/core` and `@ui-sdk/react` move from `0.1.0-beta.2` to `0.1.0-beta.26`. The local patch to `@ui-sdk/core` is gone, because the sheet fix it carried is in beta.26.
- `Textarea` and `SearchInput` inside a `Field` now take its `id`, `name`, `disabled` and `aria-*` without a `FieldControl`, as UI SDK's own inputs do. `FieldControl` still works and wires the control once.
- A closing dialog now stays mounted until its exit finishes, so code that checks for it straight after a close should wait for it.
