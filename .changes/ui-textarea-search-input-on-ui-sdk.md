### ui: textarea and search input run on UI SDK

- `Textarea` and the field in `SearchInput` now run on UI SDK's textarea and input behaviour. Exports, props and looks are the same, and neither starts taking attributes from a surrounding `Field`: use `FieldControl` for that, as before.
- Both fields gain the state attributes `data-filled`, `data-disabled`, `data-readonly` and `data-required`.
- Both files are now client components (`"use client"`). Server components can still render them.
- Pagination, label, calendar, the code input and fold stay as they are; `BEHAVIOURS.md` says why.
