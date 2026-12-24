### ui (minor): UI SDK beta.26, and Textarea and SearchInput join a surrounding Field

- `@ui-sdk/core` and `@ui-sdk/react` move from `0.1.0-beta.2` to `0.1.0-beta.26`. The local patch to `@ui-sdk/core` is gone. Beta.26 decides in the scroll-snap driver whether a script scroll may dismiss a sheet, so the reducer no longer needs the patch's `gesture` flag.
- `Textarea` and `SearchInput` inside a `Field` now take its `id`, `name`, `disabled` and `aria-*` without a `FieldControl`, as UI SDK's own inputs do. `FieldControl` still works and wires the control once.
- A closing dialog now stays mounted until its exit finishes, so code that checks for it straight after a close should wait for it.
- `ComboboxGroup` no longer takes `items`: UI SDK removed it. Put the group's items on `ComboboxCollection` instead (`<ComboboxCollection items={group.items}>`), with groups in the Combobox's `items` as `{ type: "group", label, items }`, as MIGRATION.md says.
