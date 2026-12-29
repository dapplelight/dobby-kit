# Dobby Kit upgrade wave

These recipes target the published versions at Dobby Kit `2f52998`
(29 December 2026). Pin `@dobbykit/mcp@1.0.25` in the coding client.
Upgrade only the app dependencies named in each stage, using
`@dobbykit/server@1.2.11`, `@dobbykit/ui@1.5.4` and `@dobbykit/tokens@1.1.1`.

| App and default-branch snapshot | Resolved versions before the upgrade | Stages |
| --- | --- | --- |
| [storee/apps/snap](#storeeappssnap) `775755f` | server 1.1.0, UI 1.3.1, tokens 1.0.0 | Server, then builder and gallery. Keep the photo pipeline. |
| [paisa](#paisa) `0dc7b11c` | server 1.2.0, lib 1.3.0, UI 1.1.2, tokens 1.0.0 | Six server consumers together, then web. Keep the replica format. |
| [qsr-pos](#qsr-pos) `6bfc3c6` | UI 1.1.2, tokens 1.0.0, lib 1.3.2 | Web checkout and offline assets only. No kit server. |
| [solidtext](#solidtext) `748ed75` | server 1.2.6, lib 1.3.2, UI 1.5.3, tokens 1.0.0 | Sync host and relay, then reader controls. |
| [dobby-private](#dobby-private) `abddcbb6` | server 1.1.0, lib 0.4.12, tokens 0.4.5 | Root server only. Keep the docs theme and analytics pins. |
| [cricket-manager](#cricket-manager) `4f061e1` | server 0.7.10, lib 0.4.13, db 0.3.4, mobile tokens 0.4.5, web SDK beta.24 | Cross the pre-1.0 boundary first. Test the direct web SDK separately. |

UI 1.5.4 brings `@ui-sdk/core` and `@ui-sdk/react` **0.1.0-beta.26**.
Snap, Paisa and QSR move from beta.2. SolidText already has beta.26.
Leave these dependencies transitive in wrapper apps. The React adapter
expects React and React DOM 19 or later and `@types/react >=19.2.10` when
installed. [Native 1.3.0](../packages/native/package.json) has its own
`@dobbykit/ui-sdk-core` and `@dobbykit/ui-sdk-react-native` adapters at
`0.1.0-beta.19.dobby.b34349d2`. Keep the web and native pins separate.

## Connect the four MCP skills once

1. Add a separate stdio server named `dobby-kit` in the coding client. On
   Node 20+ use this command, or update the existing entry and reconnect.

   ```sh
   npx --yes --package=@dobbykit/mcp@1.0.25 dobby-kit-mcp
   ```

   For example, in Claude Code use
   `claude mcp add dobby-kit -- npx --yes --package=@dobbykit/mcp@1.0.25 dobby-kit-mcp`.
   Keep app MCP endpoints, credentials and tools separate. The skills
   require no app dependency, copied files or database access.
2. After initialization, call `skills/list`. Expect the four names below.
   `skills/get` takes a URI and returns metadata. Only `resources/read`
   loads a workflow. For example, pass
   `{"uri":"skill://upgrade-server/SKILL.md"}` to `resources/read`. Clients
   without the Skills extension can start with `resources/list`. Both stdio
   and HTTP support these reads. Follow the selected steps in the client.
3. Start each stage from a clean branch. Check the resolved lockfile against
   the table, substituting the actual starting version if it changed. For
   each kit package call `migration` before editing. For example, Snap uses
   `{"package":"server","from":"1.1.0","to":"1.2.11"}`, then the same call
   for `ui` from `1.3.1` to `1.5.4` and `tokens` from `1.0.0` to `1.1.1`.
   Read entry bodies and resolve any coverage warning against the
   [release notes](../CHANGELOG.md).
4. Run `check_app` before and after each stage. Use `path` with an absolute
   app directory over stdio or `files` with a redacted map of relative
   paths to contents over HTTP. Review new findings and the manifest and
   lockfile diff. Commit each passing stage separately.

| Workflow | How to apply it |
| --- | --- |
| [upgrade-server](../packages/mcp/skills/upgrade-server/SKILL.md) | Match imports and peers with `list_exports` and `get_export`. Test the route with a valid caller and a rejected request. Check persisted state before cutover. |
| [theme-colors](../packages/mcp/skills/theme-colors/SKILL.md) | Check import order with `list_themes`. Run `check_theme` on complete light and dark blocks, merging overrides into the base in memory. The checker cannot follow CSS imports. |
| [verify-visuals](../packages/mcp/skills/verify-visuals/SKILL.md) | Use deterministic fixtures and the app's existing browser suite. If using `expectAcrossThemes` from `@dobbykit/test@1.0.2` via `@dobbykit/test/playwright`, reopen transient UI in `apply` on every pass. Review diffs before accepting baselines. |
| [scaffold-app](../packages/mcp/skills/scaffold-app/SKILL.md) | Optional for a minimal reproduction. Request a `web` or `api` template with `scaffold_app`, inspect the returned command and use a new scratch directory. Leave the six existing apps in place. |

## Server compatibility

The [0.7.10 and 1.2.11 source comparison](https://github.com/dapplelight/dobby-kit/compare/5e3b27b...7bbe488)
and the npm manifests show no removed server export paths. The four new ones
are `/mailbox`, `/mailbox/bun`, `/mailbox/cloudflare` and `/net/tailscale`.
The important breaks for a 0.7.10 consumer are names shared between processes
and persisted state. A successful typecheck alone cannot verify them.

### Crossing 0.7.13 and 1.0

Apply this checklist only to features the app uses. Apps already on server
1.1 or 1.2 have crossed this boundary.

| Contract | Change and migration |
| --- | --- |
| Hono and CLI | The optional Hono peer narrowed from `>=4.0.0` to `^4.13.8 \|\| ^5.0.0`. Keep compatible 4.x installs. Use `dobby-kit-doctor` in place of `signet-doctor`. |
| Identity headers | Change `x-signet-anonymous-id`, `x-signet-session-id` and `x-signet-realtime-identity` to the same names with `x-dobbykit-`. Update producers, consumers, proxy allowlists and CORS together. Analytics JSON batch fields are unchanged. |
| KV namespaces | The `signet-` prefix became `dobbykit-` for `key`, `cl`, `otp`, `sess`, `rl`, `rc`, `approval`, `job`, `notify` and `upload`. Retain the former prefix where configurable or copy keys with their TTLs during a write pause. Include upload metadata, usage, reference counts and pending records. Blob object names do not need a blanket rename. |
| Jobs and messages | Drain old work or retain compatible consumers for `signet-notify.deliver`, `signet-uploads-cleanup` and `signet-approval:…` before switching to the `dobbykit-` forms. Migrate idempotency, step and pause records before enabling new producers. |
| Cookies and funnels | `signet_org` and `signet_funnel` became `dobbykit_org` and `dobbykit_funnel`. Coordinate the tenant reader and switch writer. The browser snippet uses `dobbykit-visitor` in place of `signet-visitor`. Let old funnel links and buyer proofs finish or reissue them because the signing purposes changed. An explicitly configured session `cookieName` stays yours. |
| MCP and middleware | Restart in-flight confirmations using `dobbykit_confirm` in place of `signet_confirm`. Update allowlists for the default client name from `signet-mcp-client` to `dobby-kit-mcp-client`. Deploy route, validation, job and MCP helpers together because their shared symbol keys changed from `signet.` to `dobbykit.`. |
| Testing and telemetry | Import `CAPTCHA_TEST_PASS` instead of hard-coding the old test token. Its value is now `dobbykit-captcha-test-pass`. Use `traceContext(c)` for traces. The context key changed from `signetTrace` to `dobbyKitTrace`. |
| DB integration | Server route helpers now recognize `DobbyKitDbError` in place of `SignetDbError`. Upgrade paired DB handlers together or adapt the old error at the boundary. A separate db upgrade across 0.3.7 changes default `signet_*` table names to `dobbykit_*`. Preserve existing names or review rename SQL against a restored copy before rollout. Installing the server does not migrate tables. |

### Changes within 1.x

- **1.0.1** preserves explicit HTTP 200 responses in generated OpenAPI specs
  and handles non-object push errors. Refresh affected API snapshots.
- **1.0.2** added `streamZip` and the optional `BlobStore.getStream`. Authorize every
  key first, bound entry and archive sizes, and handle interrupted downloads.
  Storee already has this API in 1.1.0.
- **1.1.1–1.1.2** recover failed notification payload writes and lost
  acknowledgements on same-key retries. **1.2.8** stores KV inbox items
  separately and converts older inboxes on first use. Snapshot the namespace
  before enabling it. Old readers can miss new per-item writes.
- **1.2.0** added the sealed-message mailbox and Tailscale helpers. **1.2.2**
  adds compact MCP schemas and result helpers, `kvTaskStore`,
  `createInProcessFetch` and `elicitUrl`. Each needs explicit adoption.
- **1.2.3–1.2.6** add local HTTP cookie support, optional phone OTP
  `allowedCallingCodes` and `globalLimit`, and expiry of maintenance mode at
  `until`. Keep secure cookies in deployed environments. Passcode throttling
  in 1.2.4 is an example change and still needs route middleware.
- **1.2.10** can enqueue the latest missed minute within the last hour.
  Keep schedule input functions free of side effects and handlers idempotent.
  Atomic `incr` gives the strongest duplicate protection. **1.2.11** adds
  `defineSchedule({ cron: "0 9 * * *", timeZone: "Asia/Kolkata", … })`
  and `cronMatches(cron, date, timeZone?)`. UTC remains the default. A skipped
  wall-clock time never runs that day and a repeated one can run twice.
  A platform cron expression outside kit jobs does not change on upgrade.

## Web UI and tokens

The wrapper apps already use UI SDK. Keep component subpath imports and
existing Tailwind scans of the installed UI distribution. A separate app
that imports Base UI directly still needs its own dependency.

| Release | What to change or check |
| --- | --- |
| UI 1.2.0 | For `components/shortcuts` upgrade the optional `@tanstack/react-hotkeys` peer from 0.27.x to 1.x. Write `?` for `Shift+/` and use `LogicalKey` for stored keys. Skip this step from 1.3.1. |
| UI 1.3.0–1.3.1 | `MoneyInput`, `SyncStatus`, `FilterChipBar`, `FieldCompare`, `InspectorPanel`, `DatePicker` and `TimePicker` have subpath exports. Pickers return an ISO date or 24-hour `HH:mm`, respectively, or `null`. Keep domain validation in the app. |
| UI 1.4.0 | SDK beta.2 → beta.26. Pass groups as `{ type: "group", label, items }` to the Combobox. Move `ComboboxGroup items={…}` to `<ComboboxCollection items={group.items}>` inside the group. `Textarea` and `SearchInput` inherit Field ID, name, disabled state and ARIA attributes. Check explicit labels and submitted names. Closing dialogs remain mounted during exit. Await dismissal and restored focus in tests. |
| UI 1.5.0 | Move `LogView`, `LogViewProps`, `LogViewPart`, `LogEntry`, `LogLevel` and `LogLine` out of root imports to `@dobbykit/ui/components/log-view`. Install `@legendapp/list@^3.9.3` only for that component. |
| UI 1.5.2–1.5.4 | Copy failure in `FunnelRedemption` is visible. `ExpressCheckout` recovers from an unready or rejected card submission. Match `themeInitScript(storageKey, defaultTheme)` to `ThemeProvider` to prevent a wrong-theme first paint. Custom checkout implementations get no automatic payment fix. |
| Tokens 1.1.0–1.1.1 | Register phone overrides with `defineNativeTheme` from `@dobbykit/tokens/native` before first render. Load `@dobbykit/tokens/base.css` on web for forced-colour outlines and state cues. Preserve product overrides. For pre-0.4.6 users, only `dobby.css` remains among the bundled themes. Move editorial, cinematic or finance customizations into app CSS before upgrading. |

## Rollout by repo

Start at each repository root with its normal development dependencies
installed. Run the commands in order and stop at the first failed check.
Use local test fixtures and disposable storage. Run the skill steps in
the coding client.

### storee/apps/snap

1. Use `upgrade-server` from **1.1.0**. Work in Snap's own Bun project.
   Preserve db 1.0.1, payments 1.0.1 and spec 1.0.0. Save a copy of the
   notification KV data before exercising the 1.2.8 inbox conversion.

   ```sh
   cd apps/snap
   bun add --exact @dobbykit/server@1.2.11
   bun run typecheck
   bun test tests/guest-session.test.ts tests/guest-upload.test.ts \
     tests/notifications.test.ts tests/orders.e2e.test.ts tests/photo-processing.e2e.test.ts
   git diff -- package.json bun.lock
   ```

2. Check session round trips, CSRF rejection, cache headers, delivery and
   retry without double charging. Keep `src/domain/bmff.ts` and the split
   R2 upload path. The published `acceptUpload` strips JPEG metadata.
   Keep testing orientation, GPS removal, malformed HEIC/HEIF/AVIF and
   duplicate uploads. The pending #332 detection work does not sanitize
   those containers.
3. Still in `apps/snap`, use `theme-colors` to check both `web/app.css` and
   `web/gallery/gallery.css`. Preserve their different UI source paths and
   theme-before-base imports.

   ```sh
   bun add --exact @dobbykit/ui@1.5.4 @dobbykit/tokens@1.1.1
   bun install --frozen-lockfile
   bun run typecheck
   bun run test
   bun run build
   ```

4. With `verify-visuals`, capture builder date/time controls, the review
   textarea and an open gallery dialog in both modes. Check keyboard focus
   after dismissal and repeat with forced colours. Commit only Snap's
   manifest and lockfile plus any reviewed app fixes.

### paisa

1. Use `upgrade-server` from **1.2.0**. Pin all six consumers together in
   the hoisted Bun workspace. Preserve the four development dependencies.
   Keep lib 1.3.0. Its 1.3.2 replica format needs a database snapshot
   before a separate trial if rollback is required.

   ```sh
   (
     set -e
     for app in apps/api apps/mailbox; do
       (cd "$app" && bun add --exact @dobbykit/server@1.2.11)
     done
     for app in apps/mobile packages/admin-mcp packages/device-sync packages/mcp; do
       (cd "$app" && bun add --dev --exact @dobbykit/server@1.2.11)
     done
     bun install --frozen-lockfile
     grep -F '"@dobbykit/server@' bun.lock
     git diff --stat
   )
   ```

2. Expect one resolved server at 1.2.11. Keep the API bridge's foreign
   origin rejection, in-process origin mapping and caller header replacement.
   `createInProcessFetch` forwards foreign requests and only fills absent
   headers. Retain OAuth and mailbox guards. If trying schema compaction,
   measure one tool's serialized size and replay the same valid and invalid
   inputs before enabling it elsewhere.

   ```sh
   (
     set -e
     for app in apps/api apps/mailbox packages/admin-mcp packages/mcp packages/device-sync; do
       bun run --cwd "$app" typecheck
     done
     (cd apps/api && bun test src/routes/__tests__/mcp.test.ts)
     bun run --cwd packages/device-sync test
     (cd apps/mobile && bun test --timeout 120000 src/lib/device-sync.e2e.test.ts)
   )
   ```

   Check login, caller identity, foreign request denial and a two-device
   send, acknowledgement and removal.
3. Upgrade only the web app. Leave admin's Base UI and the phone's legacy
   lib dependency alone.

   ```sh
   (cd apps/web && bun add --exact @dobbykit/ui@1.5.4 @dobbykit/tokens@1.1.1)
   (cd apps/web && bun -e 'console.log(import.meta.resolve("@dobbykit/ui/components/privacy-mask"))')
   bun run --cwd apps/web typecheck
   bun run --cwd apps/web test
   bun run --cwd apps/web build
   ```

4. Test masked and unmasked amounts in `use-currency-format.ts` and
   `use-compact-currency-format.ts`. The current hooks use `usePrivacyMask`.
   Before introducing a visible `MoneyInput`, use `theme-colors` to check
   `apps/web/src/index.css` for theme, base and UI source coverage. Bun
   can move the UI to `apps/web/node_modules`. Point Tailwind at the
   resolved distribution relative to the stylesheet. Use
   `verify-visuals` on one form with Indian grouping, partial input and
   refunds. Assert exact minor units independently of screenshots.

### qsr-pos

1. Skip `upgrade-server`. Use `theme-colors` on `packages/theme/pos.css`.
   Keep both hoisted and workspace-local `@source` globs in
   `apps/web/style.css` and keep root lib 1.3.2.

   ```sh
   npm install -w apps/web --save-exact @dobbykit/ui@1.5.4 @dobbykit/tokens@1.1.1
   npm ls @dobbykit/ui @dobbykit/tokens @ui-sdk/core @ui-sdk/react
   git diff -- apps/web/package.json package-lock.json
   ```

2. Confirm SDK beta.26 at the resolved UI location. The trial moved the
   UI package from `apps/web/node_modules` to the root `node_modules`.
   Rebuild the offline asset list before running the Playwright suite
   with its browsers installed.

   ```sh
   npm run check
   node --test packages/theme/theme.test.ts
   npm run build
   npm run test:web
   ```

3. Use `verify-visuals` on PaymentSheet QR contrast, Manage switch state
   and keyboard checkout. Test a cold offline reload. Preserve the POS
   backend and sync protocol. `SyncStatus` only displays state.
4. Leave `apps/mobile` outside this npm change. It separately requests
   native `^1.3.0` and tokens `^1.1.0`. Test theme registration, large
   text and actual native controls on a device before changing those ranges.

### solidtext

1. Use `upgrade-server` from **1.2.6** at the npm workspace root. Keep lib
   1.3.2 and the existing replica data. The Bun host and Cloudflare relay
   share the root server dependency. Use Node 24 for npm and Bun for the
   isolated tests.

   ```sh
   npm install --save-exact @dobbykit/server@1.2.11
   npm run fixtures
   bun test --isolate --timeout 120000 tests/deviceSync.test.ts tests/syncHost.test.ts
   ```

   Verify pairing, encrypted PDF round trips, offline conflicts, live
   events and rejection of removed members by the relay. Stop if an
   untrusted origin can reach loopback control.
2. Use `theme-colors` on the generated Folio theme. Keep
   `apps/web/controls.css` scoped to the selected components. Its
   deliberately limited Tailwind layers omit preflight. Review global
   styles before opting into `base.css` and its forced-colour rules.

   ```sh
   npm install --save-exact @dobbykit/ui@1.5.4 @dobbykit/tokens@1.1.1
   bun test --isolate tests/tokensAndBrand.test.ts
   npm run build
   git diff -- package.json package-lock.json packages/tokens
   npm run e2e
   ```

3. The build regenerates fixtures, brand tokens and offline assets.
   Investigate unexpected token diffs at the generator. With Chromium
   installed, use `verify-visuals` for reader controls, select menus,
   keyboard focus and light/dark document contrast. Check an offline reopen.

### dobby-private

1. Use `upgrade-server` from **1.1.0** at the root. Keep the app's own
   stdio and HTTP MCP servers in place. Use Node 24 and npm as in CI.
   Refresh the second root lockfile without replacing the npm install.

   ```sh
   npm install --save-exact @dobbykit/server@1.2.11
   bun install --lockfile-only --ignore-scripts
   git diff -- package.json package-lock.json bun.lock
   npm ls @dobbykit/server @dobbykit/lib @dobbykit/tokens
   ```

2. Require server 1.2.11 in both locks. Keep root dev dependencies lib
   0.4.12 and tokens 0.4.5 and leave `site/package-lock.json` untouched.
   Use a temporary home for the focused tests. A local usage monitor can
   change the status text between the plain response and the card response,
   causing their equality check to fail.

   ```sh
   npm run typecheck
   test_home=$(mktemp -d)
   HOME="$test_home" CLAUDE_CONFIG_DIR="$test_home/.claude" CODEX_HOME="$test_home/.codex" \
     node --no-warnings --test tests/mcp.test.ts tests/mcp-http.test.ts
   npm run build
   ```

3. Verify tool discovery, confirmation and cancellation, bearer-only
   access, rejected origins and capability restrictions. Keep the full
   macOS CI suite as a release gate. Read the four kit skills from the
   separate developer client connection.
4. Defer the site migration. Both `site/src/styles/site.css` and
   `site/theme/styles/theme.css` import `editorial.css` and the local docs
   theme requires tokens `0.4.x`. Before moving those pins, port the theme
   into app CSS, align the peer, and use `theme-colors` and `verify-visuals`
   on the docs and landing pages. Preserve analytics consent across any
   later lib change.

### cricket-manager

1. Use `upgrade-server` from **0.7.10**. Complete the
   [pre-1.0 checklist](#crossing-0713-and-10) for the features in use
   before deployment. Hono 4.13.18 satisfies the peer. Keep db 0.3.4 and
   lib 0.4.13. The active server uses `registerIngest`, `cleanId`, an
   app-owned D1 batch sink and in-memory rate limits. No kit schema
   conversion is needed for `event_batches`.

   ```sh
   (cd apps/server && bun add --exact @dobbykit/server@1.2.11)
   bun run --cwd apps/server typecheck
   bun run --cwd apps/server test
   git diff -- apps/server/package.json bun.lock
   ```

2. Replay old-client batches to `/api/events` and recordings to
   `/api/replay`. Verify one D1 row per batch, intact play/session IDs,
   removal of supplied user IDs, R2 replay writes and the existing 413 and
   429 responses.
3. Upgrade the two direct web primitives separately. Confirm both SDK
   packages resolve to beta.26 in the root lock.

   ```sh
   (cd packages/ui && bun add --exact @ui-sdk/react@0.1.0-beta.26)
   grep -E '"@ui-sdk/(core|react)@' bun.lock
   bun run --cwd packages/ui typecheck
   bun run --cwd packages/ui test
   ```

   Apply `verify-visuals` to the web build. Exercise keyboard and pointer
   activation of Button and Switch in `ControlTarget.web.tsx`. Leave
   mobile tokens 0.4.5 and the legacy web scaffold unchanged.
4. **Protect opt-outs if lib changes later.** `packages/core/src/analytics.ts`
   sets `storageKey: "cm-analytics"` but inherits the opt-out key. Retain
   `optOutKey: "signet-analytics-optout"` or migrate it to
   `dobbykit-analytics-optout` before creating the first client. Verify an
   opted-out restart sends neither analytics nor a replay.

## Verification on isolated snapshots

All four skill files read over stdio from `@dobbykit/mcp@1.0.25` matched
the kit sources byte for byte. The eight distinct server, UI and token
ranges above returned migration entries without coverage warnings.

The following checks used disposable copies of the listed commits. The
first four rows record trials from the original sweep. No downstream
branch, running service or production database was changed.

| Repo | Trial results |
| --- | --- |
| cricket-manager | Server and UI typechecks passed. 38 server and 31 UI tests passed. The real-socket latency test was skipped. |
| paisa | API, mailbox, MCP, admin MCP, device-sync and web typechecks passed. 25 API MCP bridge tests, four device-sync tests and 12 phone-to-PC tests passed. The last suite used local HTTP, native stubs and longer startup and test timeouts. |
| storee | Snap server and web typechecks passed. 41 tests passed across builder, notifications, orders, guest uploads and photo processing. One purchase test exceeded 20 seconds under load. The rerun used a 150-second timeout for that test. |
| qsr-pos | Typecheck, both theme tests, the Vite production build and offline asset generation passed. The bundler warned about ignored `"use client"` directives. |
| solidtext | Nine device and sync-host tests and nine brand and token tests passed. The typecheck, Vite build and offline asset generation passed. Vite warned about `"use client"` directives and a module imported both statically and dynamically. |
| dobby-private | Both root locks resolved server 1.2.11. Typecheck and CLI build passed. Of 46 MCP tests, 45 passed together. The card comparison passed separately with a temporary home after a live usage reading changed mid-test. |

Browser interaction, physical devices, production data migrations and live
delivery remain rollout checks.

## Release and rollback

Keep the previous manifests, lockfiles and deployable build for each stage.
Canary against a copy of representative data. Stop on changed consent, lost
session continuity, unauthorized requests, duplicated jobs or a failed photo
privacy check. For code-only changes revert the stage's manifest and lockfile
together, run `bun install --frozen-lockfile` or `npm ci` at the lockfile
root and redeploy the previous build.
For namespace changes stop writers first, reconcile writes made since cutover
and restore the matching data snapshot or compatibility reader.

## Release boundary

Use the [server](../packages/server/package.json), [UI](../packages/ui/package.json),
[tokens](../packages/tokens/package.json) and [MCP](../packages/mcp/package.json)
manifests at `2f52998` to reproduce these targets. The [MCP guide](../packages/mcp/README.md#workflow-skills)
describes the catalog shipped in 1.0.25.

The sweep's pending changes include interrupted RPC retry waits (#378),
photo type detection and metadata cleanup on direct confirmation (#332),
and deterministic analytics funnel ordering. Wait for published versions
before relying on them. The brand-to-native generator (#389) and app rename
helper (#343) run from a kit checkout. Browser media (#346) is separate
from this sweep's code. None of the recipes requires an unreleased package.
