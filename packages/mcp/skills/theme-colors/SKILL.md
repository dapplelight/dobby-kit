---
name: theme-colors
description: Set up Dobby Kit web theme imports, derive light and dark colors from a brand hex value, or fix contrast and token issues.
---

# Set up theme colors

1. Find the app's Tailwind entry and call `list_themes` for import order. Use `get_theme` with `include_css: true` to inspect the chosen base.
2. For custom colors, call `build_theme` with the requested hex `brand`, `mode: "both"` and `format: "css"`. Inspect `adjustments` and resolve any `contrast.failed` pairs. The generated CSS imports its own base theme. Replace the app's theme import with this file before `@dobbykit/tokens/base.css`. Keep the UI `@source` in the app stylesheet.
3. Use `get_component` to trace a problem state to its semantic tokens. Run `check_theme` on the full theme CSS. For a hand-edited overlay, merge its overrides into the base theme's corresponding light and dark blocks in a temporary string first. The checker reads the first block for each mode and does not resolve imports.
4. Render light and dark modes. Verify text on surfaces, input borders, and keyboard focus rings. Report adjusted colors and unresolved contrast findings.
