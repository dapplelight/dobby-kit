# Dobby Kit upgrade wave

This guide covers the published packages at `7bbe488` on 29 December 2026.
The targets are **@dobbykit/server 1.2.11**, **@dobbykit/ui 1.5.4** and
**@dobbykit/tokens 1.1.1**. The web UI installs `@ui-sdk/core` and
`@ui-sdk/react` at `0.1.0-beta.26` itself. Apps using the wrappers can
leave those two dependencies transitive. The React adapter expects React
and React DOM 19 or later, plus `@types/react >=19.2.10` if installed.
The [native package](../packages/native/package.json) pins its own
`@dobbykit/ui-sdk-core` and `@dobbykit/ui-sdk-react-native` adapters at
`0.1.0-beta.19.dobby.b34349d2`. Keep the web and native pins separate.

## Where the upgrade pays off

These are resolved versions from the default branches, including each app's
own lockfile where applicable. The estimates describe the code in use today.

| Repo and snapshot | Starting point | Return and rollout decision |
| --- | --- | --- |
| cricket-manager `4f061e1` | Server 0.7.10, lib 0.4.13, db 0.3.4, mobile tokens 0.4.5, direct web SDK beta.24 | **High maintenance value, small immediate feature gain.** Pilot the server and two web primitives separately. The event wire format still works. Defer the client storage migration. |
| paisa `0dc7b11c` | Server 1.2.0, lib 1.3.0, UI 1.1.2, tokens 1.0.0, SDK beta.2 | **High potential for MCP, small immediate UI gain.** Update the server first. Measure smaller tool results before changing clients. Keep replica storage on its existing version. |
| storee `775755f` | Snap server 1.1.0, UI 1.3.1, tokens 1.0.0, SDK beta.2 | **Best immediate web coverage.** Exercise the builder and gallery with the updated controls and forced colours. Keep the existing photo pipeline. |
| qsr-pos `6bfc3c6` | Web UI 1.1.2, tokens 1.0.0, SDK beta.2, lib 1.3.2, no kit server | **Targeted web value.** Verify checkout and offline assets. No backend migration is justified by this release. |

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

Both UI baselines already use UI SDK. Keep component subpath imports and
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

Use a separate lockfile change per stage. Run each command from the named
directory. Check the resolved tree for unrelated updates before committing.

### cricket-manager

1. In `apps/server` run `bun add --exact @dobbykit/server@1.2.11`, then
   `bun run typecheck && bun run test`. Hono 4.13.18 satisfies the peer.
   Keep db 0.3.4 and lib 0.4.13 for this step. The active server uses
   `registerIngest`, `cleanId`, an app-owned D1 batch sink and in-memory rate
   limits. No kit schema conversion is needed for `event_batches`.
2. Send old-client batches to `/api/events` and replays to `/api/replay`.
   Verify one D1 row per batch, intact play/session IDs, removal of supplied
   user IDs, R2 replay writes and the existing 413 and 429 responses.
3. In `packages/ui` run `bun add --exact @ui-sdk/react@0.1.0-beta.26`.
   Check the matching core resolution, then run `bun run typecheck && bun run test`.
   Exercise keyboard and pointer activation in `ControlTarget.web.tsx` for
   both Button and Switch. The mobile tokens pin and legacy web scaffold are
   separate projects. No wrapper migration is needed here.
4. **Protect opt-outs if lib changes later.** `packages/core/src/analytics.ts`
   sets `storageKey: "cm-analytics"`, but inherits the opt-out key. Retain
   `optOutKey: "signet-analytics-optout"` or migrate it to
   `dobbykit-analytics-optout` before creating the first client. Verify an
   opted-out restart sends neither analytics nor a replay.

### paisa

1. Refresh only the server resolution to 1.2.11 across `apps/api`,
   `apps/mailbox`, `apps/mobile`, `packages/admin-mcp`, `packages/device-sync`
   and `packages/mcp`. Existing ranges admit it. Use exact versions during
   the trial, run `bun install` at the root and check `bun.lock` for a single
   server version. Keep lib at 1.3.0. Its separate 1.3.2 replica format
   requires a pre-upgrade database snapshot for a downgrade.
2. Keep the local `apps/api/src/routes/mcp-bridge.ts` policy. It rejects
   foreign origins, remaps a special in-process origin and replaces caller
   headers. The kit helper passes foreign origins to network fetch and only
   fills missing headers. A direct swap changes authorization behaviour.
   Try schema compaction on one tool, compare serialized size and validate
   the same inputs. Keep the existing mailbox and OAuth guards.
3. Run typechecks in the API, mailbox, both MCP packages and device-sync.
   Run `bun test src/routes/__tests__/mcp.test.ts` in the API, the device-sync
   tests and `bun test src/lib/device-sync.e2e.test.ts` in `apps/mobile`.
   Check login, caller identity, denial of foreign requests and a two-device
   send, acknowledgement and removal.
4. Upgrade UI and tokens only in `apps/web`. Verify masking in both currency
   hooks before trialling `MoneyInput` on a single form. Test Indian grouping,
   partial input, refunds and exact minor units. Leave admin's Base UI in place.

### storee

1. In **`apps/snap`**, use its own `bun.lock`. Run
   `bun add --exact @dobbykit/server@1.2.11` and verify session round trips,
   CSRF, cache headers and notification delivery. Keep db and payments fixed.
2. Run `bun add --exact @dobbykit/ui@1.5.4 @dobbykit/tokens@1.1.1`.
   Check builder dates and times, the review textarea, gallery dialogs,
   keyboard focus and forced colours. Run `bun run typecheck && bun run test`.
3. **Keep `src/domain/bmff.ts` and the split R2 upload path.** The shipped
   server already strips JPEG metadata in `acceptUpload`. It does not clean
   HEIC, HEIF or AVIF. Even [#332](https://github.com/dapplelight/dobby-kit/pull/332)
   only detects those containers. Its direct-upload cleanup covers JPEG,
   PNG and WebP. Retest orientation, GPS removal, malformed containers and
   duplicate uploads before removing any local processing.

### qsr-pos

1. From the root run
   `npm install -w apps/web --save-exact @dobbykit/ui@1.5.4 @dobbykit/tokens@1.1.1`.
   Review `package-lock.json`, including any change in hoisting. Keep the two
   UI source globs in `apps/web/style.css` and the custom POS theme.
2. Run `npm run check`, `node --test packages/theme/theme.test.ts`,
   `npm run build` and `npm run test:web`. Inspect PaymentSheet QR contrast,
   Manage switch state, keyboard checkout and a cold offline reload after
   regenerating the asset list. `SyncStatus` is an optional view over the
   existing lib sync state. It does not implement reconciliation.
3. Mobile sits outside the root npm workspaces. Its manifest requests native
   `^1.3.0` and tokens `^1.1.0`. Test phone theme registration, large text
   and the real native controls separately. An ambient module declaration
   can mask runtime issues. Keep the existing POS backend and sync protocol.

## Verification on isolated snapshots

These checks used the published target versions on copies of the commits
listed above. No downstream branch, running service or database was changed.

| Repo | Trial results |
| --- | --- |
| cricket-manager | Server and UI typechecks passed. 38 server and 31 UI tests passed. The real-socket latency test was skipped. |
| paisa | API, mailbox, MCP, admin MCP, device-sync and web typechecks passed. 25 API MCP bridge tests, four device-sync tests and 12 phone-to-PC tests passed. The last suite used local HTTP, native stubs and longer startup and test timeouts. |
| storee | Snap server and web typechecks passed. 41 tests passed across builder, notifications, orders, guest uploads and photo processing. One purchase test exceeded 20 seconds under load. The rerun used a 150-second timeout for that test. |
| qsr-pos | Typecheck, both theme tests, the Vite production build and offline asset generation passed. The bundler warned about ignored `"use client"` directives. |

Browser interaction, physical devices, production data migrations and live
delivery remain rollout checks. The tests above do not measure business ROI.

## Release and rollback

Keep the previous manifests, lockfiles and deployable build for each stage.
Canary against a copy of representative data. Stop on changed consent, lost
session continuity, unauthorized requests, duplicated jobs or a failed photo
privacy check. For code-only changes restore the previous lockfile and build.
For namespace changes stop writers first, reconcile writes made since cutover
and restore the matching data snapshot or compatibility reader.

The [release notes](../CHANGELOG.md) and [server](../packages/server/package.json),
[UI](../packages/ui/package.json) and [tokens](../packages/tokens/package.json)
manifests are the version references. Open PRs are excluded from the targets.
In particular the RPC wait fix in #378, browser media in #346 and the brand
generator in #389 are separate changes. The last is a repository script.
