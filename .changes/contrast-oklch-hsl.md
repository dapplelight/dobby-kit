### signet-mcp: `check_theme` no longer skips colours it cannot read

- A theme written in `oklch()`, `hsl()` or `#rgb` passed the contrast check
  without being checked. Those colours are now converted and measured.
- Any other colour that is set on a checked token (`rgb()`, `color-mix()`, a
  named or translucent colour, a `var()` not defined in `:root` or the mode's
  block) is now a `contrast` error naming the token and value. A theme that
  passed before can fail now: write that token as an opaque hex, `oklch()` or
  `hsl()` colour. Optional tokens a theme does not set are still skipped.
- The last declaration of a block is read even without a semicolon.
