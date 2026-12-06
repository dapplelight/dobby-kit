### tokens, test, create-dobby-kit, mcp: ship only `dobby` theme for now

- Removed `./editorial.css`, `./cinematic.css`, and `./finance.css` exports and stylesheets from `@dobbykit/tokens` (keeping `./dobby.css` and `./base.css` until launch themes are added for v1.0).
- Updated `@dobbykit/tokens/native`, `@dobbykit/tokens/theme` (`Base = "dobby"`), `@dobbykit/test/playwright` (`THEMES = ["dobby"]`), `create-dobby-kit` (`--theme dobby`), and `@dobbykit/mcp` (`build_theme`, `check_app`) to ship only `dobby`.
