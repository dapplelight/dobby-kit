### kit-tokens, create-dobby-kit (minor), kit-test (minor), kit-ui, kit-server, kit-mcp, kit-cli: Dobby is the default theme

- New theme `@dobby-ai/kit-tokens/dobby.css`: warm off-white (`#f6f5f1`), near-black
  in dark (`#0a0a09`), neutral chrome and focus ring, Dobby green (`#0d7b43`,
  `#3fe08a` in dark) as `--primary`. It satisfies the theme contract and is also
  in `./native` and `./ansi`.
- It is now the default: new apps from `create-dobby-kit` (including
  `--describe` and the CLI template's colours), the MCP `scaffold_app` and
  `scaffold_files` tools, `DEFAULT_EMAIL_THEME`, and the first choice in
  `OrgSettings`' theme list.
- `buildTheme`, `dobby-kit theme` and the MCP `build_theme` tool accept `dobby`
  as a base. Their default base is still `editorial`.
- `kit-test`'s `THEMES` has four entries, `dobby` first.

Migration. Existing apps keep their look: they import a theme file, and none of
those changed. To keep an old default:

- `create-dobby-kit my-app --theme editorial`.
- Emails: pass your own `emailTheme`; the previous colours were background
  `#faf9f7`, foreground `#1a1814`, card `#f2f0ec`, primary `#117e3a`, mutedFg
  `#6d665e`, border `#d8d4cc`.
- Screenshot tests: pass `themes: ["editorial", "cinematic", "finance"]` to
  `expectAcrossThemes`, or add baselines for `dobby`.

To switch an app to the new theme, import `dobby.css` in place of its current
theme file.
