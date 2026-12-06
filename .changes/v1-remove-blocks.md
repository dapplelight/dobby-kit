### ui (minor), cli, mcp, create-dobby-kit: remove page blocks before v1.0

- **Breaking (`@dobbykit/ui`)**: Removed the 9 page-level block exports: `./blocks/analytics-dashboard`, `./blocks/auth-page`, `./blocks/checkout-summary`, `./blocks/empty-page`, `./blocks/error-page`, `./blocks/list-detail`, `./blocks/onboarding`, `./blocks/pricing`, and `./blocks/settings`. All 63 components and 19 `screens/*` remain unchanged.
- **`@dobbykit/cli`**: Removed `add block` and block registry metadata; component and backend module copy-in are unchanged.
- **`@dobbykit/mcp`**: Removed `blocks` from `SignetIndex` and `PagePlan`; `plan_page` now ranks `@dobbykit/ui` components, screens, recipes, and server modules directly.
- **`create-dobby-kit`**: Updated `--describe` (`PLAN.md` and `AGENTS.md`) to plan routes from matched components and recipes instead of block commands.
