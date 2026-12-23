### tokens (minor): finance theme and native numeric/density parity

- New `@dobbykit/tokens/finance.css` theme with AA-verified fern light/dark palette, tabular numeric typography scale, scoped ledger density variables, and finance domain slots (`--money-*`, `--status-*`, `--surface-*`, `--border-grid`/`--border-selected`, `--chart-*`, `--heatmap-0..5`).
- Extended `gen-native.ts` and `@dobbykit/tokens/native` with optional `numeric` (`tabular`, `decimalScale`, `sizes`) and `density` (`touch`, `compact`) presets for `finance` (backward-compatible with `dobby`).
