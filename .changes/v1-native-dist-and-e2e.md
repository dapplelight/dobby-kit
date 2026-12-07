### native: add dist build and publish metadata

- Added `tsconfig.build.json`, `build` / `prepublishOnly` scripts, `dist/` exports, and `publishConfig` to `@dobbykit/native` and wired it into `build:all`.

### test: stabilize mobile sheet dialog Playwright test

- Waited for running sheet animations to settle before tapping the combobox inside a sheet dialog in `test/e2e/popups.spec.ts`.

### create-dobby-kit: update @dobbykit/ui dependency range to ^0.14.0

- Kept scaffolded apps aligned with the latest `@dobbykit/ui` release.
