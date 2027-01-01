---
name: verify-visuals
description: Add or diagnose Playwright screenshot checks for a Dobby Kit page across themes and light and dark modes.
---

# Verify a page across themes

1. Read `read_doc({ name: "test", section: "Playwright" })`. Check the app's Playwright config, base URL, and existing snapshot conventions. Confirm the helper signature with `get_export` for `expectAcrossThemes` from `@dobbykit/test/playwright`.
2. Use deterministic fixtures in a test environment. For protected pages, use the project's test sign-in helper. Navigate to the target and assert a meaningful ready state before capturing.
3. Call `await expectAcrossThemes(page, "dashboard")` with a stable, page-specific name. The default switch reloads the page. For a dialog or transient state, provide an `apply` callback that calls `applyTheme(page, theme, mode)`, reopens the UI and waits for it to settle on every pass.
4. Run the focused spec on the baseline browser and OS. Inspect expected, actual and diff images for each failure. Fix unintended changes and rerun. Update only reviewed baselines for intended changes. Report which modes passed and where to find remaining diffs.
