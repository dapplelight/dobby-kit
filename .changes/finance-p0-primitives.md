### lib (minor), ui (minor), native (minor): P0 finance and control-center primitives

- `@dobbykit/lib/format`: added `parseMoney`, `formatMoneyDraft`, and `getCurrencySymbol` for exact decimal/minor-unit parsing, live Indian/standard draft grouping, incomplete editing state preservation, and explicit invalid/precision rejection.
- `@dobbykit/ui`: added `InspectorPanel`, `FieldCompare`, `FilterChipBar`, `SyncStatus`, and `MoneyInput` (with subpath and barrel exports) built on generic `dobby.css` tokens, and extended `Amount` with `"refund"` (`↩` indicator), `"neutral"`, and `smallerDecimals`.
- `@dobbykit/native`: added `MoneyAmount`, `SyncStatus`, and `FilterChipBar` using `@dobbykit/tokens/native` `dobby` tokens.
