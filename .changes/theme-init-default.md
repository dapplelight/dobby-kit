### ui: themeInitScript takes the default theme

- `themeInitScript(storageKey?, defaultTheme?)` now applies `defaultTheme` when nothing is saved, so an app with `defaultTheme="light"` no longer flashes dark on a dark-mode device. Pass the same value you give `ThemeProvider`. Unchanged when omitted.
