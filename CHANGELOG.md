# Changelog

Packages are versioned independently (see PUBLISHING.md). Every entry below is
a package at the version it had when the repository was opened to the public.

## Unreleased

### db: deterministic funnel counts

Released in db 1.1.2.

- Analytics funnels now use event ID order when timestamps tie, so a signup written before a view in the same batch no longer counts as a conversion for that view.

### server: jobs report a dead-lettered run through onEvent

Released in server 1.2.17.

`createJobs` takes an optional `onEvent(event, data)`. When a run has used every retry and is dead-lettered, it fires `jobs.dead_lettered` with `{ name, id, attempt, code }` (no input, no error message), so Sentry or an alert can hear about it.

### server: confirmUpload no longer loads a huge file into memory

Released in server 1.2.16.

- `confirmUpload` (and `completeMultipart`) now read the stored file through `getStream` when the store has one and stop once it passes `maxBytes`, then delete it and answer `TOO_LARGE`. Stores without `getStream` still read the whole body.

### server: phone sign-in codes hold their guess limit on Workers KV

Released in server 1.2.15.

On a store with no atomic increment, a parallel burst of wrong guesses could all read the same count and get past the attempt limit. Guesses for one phone now run one at a time within a process, and a one-time warning names the gap. Across separate isolates the count is still approximate: use Upstash or a Durable Object store for exact limits.

### ai: warn when the budget ledger has no store in production

Released in ai 1.0.4.

- `createBudgetLedger` now logs one `console.warn` per process when it is created without a `store` and `NODE_ENV` is `production`: the default in-memory store resets the spending limit on every restart. Pass `kvBudgetStore` or `durableObjectBudgetStore` to silence it.

### ai: budget_refused event

Released in ai 1.0.3.

- `createExtractor` `onEvent` now gets `ai.budget_refused` with `limit` (`global`, `key` or `store`) and `retryAfterSeconds` when the budget refuses a call or the budget store is down (`store` reports 0).

### server, lib: default Sentry client name is dobbykit

Released in server 1.2.14, lib 1.3.5.

- `createSentry` now reports `sentry_client=dobbykit/1.0` by default instead of `signet/1.0`. Migration: none needed; set `clientName` to keep the old value.
- `indexedDbStorage` keeps its default database name `"signet"` on purpose, because renaming it would hide data already saved in users' browsers. Set `db` to your app's name in a new app; the storage docs explain how to choose it.

### server: admin and workflow list routes reject a repeated query key

Released in server 1.2.13.

`GET /admin/:table?limit=1&limit=2` and `GET /runs?status=a&status=b` used to use one value and ignore the rest. They now return 400 `VALIDATION_FAILED`. Migration: send each key once; these routes take no lists.

### server: admin routes document that they need csrfMiddleware

Released in server 1.2.12.

`adminRoutes` parses the body as JSON whatever the Content-Type, so a cross-site `text/plain` form POST is accepted unless `csrfMiddleware` is mounted in front. The doc comment and README now say so, and a test covers both cases.

### mcp: workflow skills over MCP

Released in mcp 1.0.25.

- Serve four built-in skills for scaffolding, theme colors, Playwright visual checks and server upgrades. Clients discover them through the MCP Skills extension and read individual Markdown files on demand.

### tokens: forced-colours support

Released in tokens 1.1.1.

base.css now has a `forced-colors: active` block: system-colour borders, a 2px Highlight focus outline, and cues for checked, selected, invalid, disabled, overlays and skeletons. No effect outside forced colours.

### ui: themeInitScript takes the default theme

Released in ui 1.5.4.

- `themeInitScript(storageKey?, defaultTheme?)` now applies `defaultTheme` when nothing is saved, so an app with `defaultTheme="light"` no longer flashes dark on a dark-mode device. Pass the same value you give `ThemeProvider`. Unchanged when omitted.

### server: schedules accept a timeZone

Released in server 1.2.11.

`defineSchedule({ cron: "0 9 * * *", timeZone: "Asia/Kolkata", ... })` reads the cron fields in that IANA zone instead of UTC; `cronMatches(cron, date, timeZone?)` takes the same option. Omit it for the old UTC behaviour. A wall-clock time skipped by daylight saving does not run that day; a repeated one runs twice.

### ui: ExpressCheckout Pay no longer hangs or sticks on busy

Released in ui 1.5.3.

Clicking Pay before the card form has loaded now shows the failure label. A rejected `submit()` or `confirmPayment()` shows it too and re-enables the button.

### server: scheduled jobs catch up a missed tick

Released in server 1.2.10.

`runDueSchedules` now also runs a schedule whose latest due minute in the last hour has not run, so a daily or weekly job whose exact minute was skipped (restart, deploy, late trigger) still runs. The per-minute enqueue key stops doubles. Runs missed by more than an hour are still skipped. A schedule's `input` function may now be called on ticks that enqueue nothing.

### ui: FunnelRedemption shows a note when copy fails

Released in ui 1.5.2.

- `FunnelRedemption` now shows a "copy failed" note (new label `copyFailed`) when the clipboard write is rejected or unavailable, and the token is select-all text. Before, a rejected write threw unhandled and still showed "Copied".

### lib: plain API client sets x-request-id

Released in lib 1.3.4.

- `request()` and `send()` now send an `x-request-id` when the caller did not, and a thrown `ApiError` carries it as `requestId` when the response has none.

### server: document that errorHandler's onError must return the report

Released in server 1.2.9.

`errorHandler` hands a returned promise to `waitUntil`, but an `onError` with a block body that drops it loses the report on Workers. The `onError` doc comment now says to return it, and a test locks the behaviour.

### lib: a long Retry-After is not retried early

Released in lib 1.3.3.

- A 429 whose `Retry-After` is over 30 seconds is now thrown at once with `ApiError.retryAfter` set, by `queryDefaults` and by `createRpcClient({ retries })`. Before, both waited 30 seconds and hit the server again while it was still refusing. No migration; show the wait from `retryAfter`.

### server: inbox updates no longer erase a new notification

Released in server 1.2.8.

- `kvNotifyStore` keeps each inbox item under its own key, so `markRead`, `markAllRead` and `archive` change only the items they name. Before, they rewrote the whole list and could erase a notification that arrived at the same moment. An inbox saved by an earlier release moves over on first use.
- `NotifyStore` has an optional `updateInbox(userId, ids, field, at)`. A custom store without it still works: the notifier falls back to `saveInbox`.

### server: README says quiet hours drop a send when there is no job queue

Released in server 1.2.7.

The notify README now states that without a queue, a non-urgent send in quiet hours is skipped with `QUIET_HOURS`, not delayed.

### server: maintenance mode ends when its end time passes

Released in server 1.2.6.

`maintenanceMode()` now treats a state that is on with an `until` in the past as off, so a stale stored state no longer keeps returning 503.

### server: phone OTP can limit countries and total codes sent

Released in server 1.2.5.

- `requestPhoneOtp()` takes `allowedCallingCodes` (for example `["91", "1"]`) and answers `INVALID_PHONE` for any other country, before using any rate-limit slot.
- New `globalLimit` caps codes sent across all phones and IPs, so rotating IPs and numbers cannot run up your SMS bill. Both options are off by default.

### server: the passcode sign-in guide limits wrong guesses

Released in server 1.2.4.

The Add Sign-In guide and the passcode examples now put `rateLimit` (5 tries per 15 minutes per client, then 429) in front of the sign-in route. Before, the example let anyone guess a passcode without limit. If you copied it, add the same middleware to your route.

### server: insecureCookie for local Safari sign-in

Released in server 1.2.3.

- `SessionOptions` gains `insecureCookie` (and `appEnv`): omits `Secure` so Safari keeps the cookie on http://localhost. Throws when `appEnv` (else APP_ENV, else NODE_ENV) is production, staging or unset. Ignored with `sameSite: "none"`.

### create-dobby-kit: new web apps show Dobby Kit's labels as words, not keys

Released in create-dobby-kit 1.0.5.

- A new web app showed text such as `dobbykit.close` in place of "Close", and
  its own test failed. The labels in `src/locales/en.json` were still grouped
  under the old name.
- The 62 labels missing from `en.json`, such as the date picker's and the log
  view's, also showed as keys. They now stay in English until you add them.
- To fix an existing app: in `src/locales/*.json` rename the `"signet"` group to
  `"dobbykit"`, and copy the new
  [`kit-labels.tsx`](https://github.com/dapplelight/dobby-kit/blob/main/packages/create-dobby-kit/template/src/components/kit-labels.tsx).

### payments: a replayed or retried event no longer undoes a later one with the same timestamp

Released in payments 1.0.3.

- When a payment's "failed" and "authorized" events carry the same time,
  applying the earlier one again (`payments.replay`, or `processInbox` retrying
  an `onEvent` that threw) flipped the status back. The event that arrived
  later now keeps the status. Ledger entries were never affected.
- No schema change. Payments that already have the wrong status are not
  corrected; replay the later event to fix one.

### lib: a synced row takes a fifth of the space

Released in lib 1.3.2.

- `./devices`: `createReplica` writes each time in a stored row once and leaves empty fields out. A row with 24 fields goes from about 2 KB to about 400 bytes. Rows stored by earlier versions are still read, and are rewritten when they next change. Messages and backups are unchanged. **An app that has run this version cannot go back to an earlier one with the same database.**

### server: smaller MCP schemas and results, tasks in KV, in-process fetch, URL elicitation

Released in server 1.2.2.

- `./mcp` adds `withCompactJsonSchema` and `compactJsonSchema` (advertise a tool's schema without `$schema`, uuid patterns and, if asked, `additionalProperties: false`; validation is unchanged), `omitNulls`, and `toTabular` for lists.
- `kvTaskStore(kv)`: a `TaskStore` on Workers KV or anything with the same `get` / `put`.
- `createInProcessFetch(app, c)`: a `fetch` that runs calls to the app itself through `app.request` as the caller. Other origins go to the network with no credentials added.
- `elicitUrl(ctx, { message, url })`: ask the person to open a page. `"unsupported"` when the client did not declare `elicitation.url`.

### native (minor), tokens (minor): your own font and theme on the phone

Released in native 1.3.0, tokens 1.1.0.

- native: new `FontProvider`. Every part inside it draws its words in your `fontFamily`; code stays monospace.
- tokens: new `defineNativeTheme(name, { base, light, dark, radius, fontSize })` in `./native`. Register over `"dobby"` to restyle every part at once.
- native: `Button`, `HoldButton`, `Tabs` and `TextField` grow with the phone's text size instead of cutting it off.
- native: a `ListRow` without `onPress` is no longer announced as a button.
- native: `MoneyAmount` shows ₹12,34,567 in every Indian language. Kannada showed ₹1,234,567, and Bengali and Marathi used their own digits.

### all packages: docs ship inside each package

Released in native 1.2.1, create-dobby-kit 1.0.4, config 1.0.1, spec 1.0.1, payments 1.0.2, server 1.2.1, ai 1.0.2, tokens 1.0.2, cli 1.0.4, lib 1.3.1, test 1.0.2, ui 1.5.1, mcp 1.0.4, db 1.1.1.

- Every package now carries its docs as Markdown for the version you installed. Start at `node_modules/@dobbykit/<package>/docs/index.md`. `@dobbykit/ui` includes every component page, and each guide ships in the packages it uses.
- The `AGENTS.md` that `create-dobby-kit` writes points coding agents there.

### ui (minor), create-dobby-kit: apps build again without `@legendapp/list`

Released in ui 1.5.0, create-dobby-kit 1.0.3.

- `LogView` moved out of the main `@dobbykit/ui` entry, with its types `LogViewProps`, `LogViewPart`, `LogEntry`, `LogLevel` and `LogLine`. Import them from `@dobbykit/ui/components/log-view`, and add `@legendapp/list` to the app.
- Since 1.1.0 it needed that optional package, so a Vite app that imported anything from `@dobbykit/ui` without it failed to build with `"LegendList" is not exported`. That included new `--platform web` apps.
- New apps pass their own `lint` again: two generated files were not formatted.

### mcp, cli, tokens: agents get the right upgrade notes and a current copy

Released in mcp 1.0.2, cli 1.0.2, tokens 1.0.1.

- `migration` finds entries again. Since the rename it matched only old package names, so `ui` 1.0.0 to 1.1.2 came back empty. Each CHANGELOG entry now records the versions it shipped in, and past entries were filled in from the release history.
- `migration` returns a `warning` when the target is newer than the server or the package is unknown, instead of an empty list. Without `package`, an entry's `version` names every package it shipped in, e.g. `ui 1.3.0, lib 1.1.0`.
- `@dobbykit/mcp` and `@dobbykit/cli` are released with every release. Both are built from the other packages, so npm had served an index and component source from `ui` 1.1.2.
- The docs, recipes and generated theme files say `bunx @dobbykit/cli` instead of running the CLI from a clone, and links to the old docs domain are fixed.

### ui (minor): UI SDK beta.26, and Textarea and SearchInput join a surrounding Field

Released in ui 1.4.0.

- `@ui-sdk/core` and `@ui-sdk/react` move from `0.1.0-beta.2` to `0.1.0-beta.26`. The local patch to `@ui-sdk/core` is gone. Beta.26 decides in the scroll-snap driver whether a script scroll may dismiss a sheet, so the reducer no longer needs the patch's `gesture` flag.
- `Textarea` and `SearchInput` inside a `Field` now take its `id`, `name`, `disabled` and `aria-*` without a `FieldControl`, as UI SDK's own inputs do. `FieldControl` still works and wires the control once.
- A closing dialog now stays mounted until its exit finishes, so code that checks for it straight after a close should wait for it.
- `ComboboxGroup` no longer takes `items`: UI SDK removed it. Put the group's items on `ComboboxCollection` instead (`<ComboboxCollection items={group.items}>`), with groups in the Combobox's `items` as `{ type: "group", label, items }`, as MIGRATION.md says.

### ui: DatePicker and TimePicker components

Released in ui 1.3.1.

- Added `@dobbykit/ui/components/date-picker` (`DatePicker`, `formatDate`): a field button that shows the date in words and opens a UI SDK month calendar (keyboard grid, min/max, today marker, bottom sheet on small touch screens). Value is an ISO date string or null, like a native date input.
- Added `@dobbykit/ui/components/time-picker` (`TimePicker`, `formatTime`, `timeSlots`): UI SDK hour, minute and AM/PM segments plus a clock button listing times every `step` minutes. Value is a 24-hour `"HH:mm"` string or null.
- Both expose `data-value` and `data-slot` for styling and tests; new `pickDate` and `chooseTime` labels in `LabelsProvider`.

### lib (minor): backups that are safe to keep anywhere

Released in lib 1.3.0.

- `@dobbykit/lib/devices` adds `sealBackup`, `openBackup` and `readBackupInfo`: one encrypted text file,
  made for `replica.snapshot()`. A file that was cut short, edited or mixed with another never opens in
  part; `BackupError` says whether it is the wrong key, damaged, too new or not a backup.
- `packRows` and `unpackRows` shrink a snapshot for the file by writing each edit time once.

### lib (minor) and server (minor): sync a user's devices without accounts or a readable server

Released in lib 1.2.0, server 1.2.0.

- New `@dobbykit/lib/devices`. `createDeviceGroup` joins devices with an invite link and a member's
  approval, then passes sealed messages between them; `createReplica` keeps an app's own tables the
  same on all of them, using the conflict rules in `./sync`.
- New `@dobbykit/server/mailbox`: holds sealed messages until every device has them. Run it as a
  Durable Object (`./mailbox/cloudflare`) or on a computer at home (`./mailbox/bun`).
- New `@dobbykit/server/net/tailscale`: `tailscaleState` says what is missing to reach a home computer
  from outside, and `homeAddresses` lists its addresses on the local network.
- New `bun run test:models`: TLA-ts checks the joining and removal protocols, and must reject broken
  copies of each.

### lib (minor), ui (minor), native (minor): P0 finance and control-center primitives

Released in lib 1.1.0, ui 1.3.0, native 1.2.0.

- `@dobbykit/lib/format`: added `parseMoney`, `formatMoneyDraft`, and `getCurrencySymbol` for exact decimal/minor-unit parsing, live Indian/standard draft grouping, incomplete editing state preservation, and explicit invalid/precision rejection.
- `@dobbykit/ui`: added `InspectorPanel`, `FieldCompare`, `FilterChipBar`, `SyncStatus`, and `MoneyInput` (with subpath and barrel exports) built on generic `dobby.css` tokens, and extended `Amount` with `"refund"` (`↩` indicator), `"neutral"`, and `smallerDecimals`.
- `@dobbykit/native`: added `MoneyAmount`, `SyncStatus`, and `FilterChipBar` using `@dobbykit/tokens/native` `dobby` tokens.

### ui (minor): @tanstack/react-hotkeys 1.x

Released in ui 1.2.0.

- The optional peer `@tanstack/react-hotkeys` moves from `>=0.27.0 <0.28.0` to `>=1.0.0 <2.0.0`. Apps that use `components/shortcuts` need to upgrade it too. In your own `useHotkey` calls, write the symbol Shift types (`?`, not `Shift+/`), and type a stored key in `{ key }` as `LogicalKey`.
- `ShortcutsHelp` and `ShortcutCommands` leave out a shortcut whose `enabled` is a function returning false.
- Toasts no longer animate `height`, which made the browser lay out the page on every frame.

### db (minor): SQLite migrations and busy retries

Released in db 1.1.0.

- Added `migrateSqlite` and `retrySqliteBusy` to `@dobbykit/db/sqlite` for Bun apps that share a database between processes.

### server: recover notification creation after a lost write acknowledgement

Released in server 1.1.2.

- Retrying with the same key can finish an incomplete notification on a KV store without atomic increment.
- Without a queue, a retry takes over a notification whose process stopped before sending, once 60 seconds have passed.
- A retry sends to the address it just checked, not to an older one saved by the first call.

### server: retrying a notification recovers a failed payload write without a queue

Released in server 1.1.1.

On a notifier with no external queue, calling `notify` again with the same
idempotency key now delivers a notification whose payload could not be saved
the first time. Before, the retry was reported as `DUPLICATE` and nothing was
sent. Only that failure is recovered, and only when no send was attempted.

### cli: the payments module retries failed webhooks

Released in cli 1.0.1.

- `add payments` now sets `paymentsCron` as the Worker's `scheduled` handler and adds a one-minute cron trigger to `wrangler.jsonc`. Before, a webhook that failed to apply was never retried.
- If you already added `payments`, run `dobby-kit upgrade` to get the handler and the trigger, then deploy. Lines it cannot place are printed for you to add by hand.

### test: preserve permanent failures from custom notification senders

Released in test 1.0.1.

- With `@dobbykit/server` installed, a permanent failure queued on the outbox ends delivery on the first attempt, even when a custom sender records the message directly.

### ui: MediaGallery component and behavior

Released in ui 1.1.2.

- Added `@dobbykit/ui/components/media-gallery` (`MediaGallery`) and `@dobbykit/ui/behaviors/media-gallery` (`mediaGallery`): responsive photo grid with full-screen UI SDK `Dialog` lightbox, `ScreenTile` zoom and pan, optional multi-selection via `Checkbox` and floating capsule bars, keyboard navigation, focus restoration with removal fallback, and `LabelsProvider` defaults.

### create-dobby-kit: Preserve pending checkouts during webhook replay

Released in create-dobby-kit 1.0.1.

- Replaying an older subscription event leaves a newer checkout available for the customer to finish.

### ui: QrCode component and standalone SVG export

Released in ui 1.1.1.

- Added `@dobbykit/ui/components/qr-code` (`QrCode`, `encodeQr`, `renderQrSvg`, `qrMatrixToPath`, `QrCapacityError`, `QR_CAPACITY_BYTES`, `QR_QUIET_ZONE`) with all four ISO/IEC 18004 error-correction levels (defaulting to `medium`), a built-in four-module quiet zone, responsive mobile/tablet/desktop and `@media print` styling, loading/empty/capacity-error states, `LabelsProvider` copy defaults, and an optional standalone `#000000`-on-`#ffffff` SVG download control.

### server: stream stored files as a ZIP download

Released in server 1.0.2.

- `@dobbykit/server/adapters`: added optional `BlobStore.getStream` (and `StreamingBlobStore`) implemented over native streams in `fsBlobStore`, `r2BlobStore`, `s3BlobStore` and `supabaseBlobStore`.
- `@dobbykit/server/storage`: exported `streamZip(store, entries, opts?)`, `ZipError`, `ZipEntry`, `StreamZipOptions`, and classic ZIP limit constants to stream multiple stored objects as an uncompressed (STORE) UTF-8 ZIP archive with incremental CRC-32 and bounded working memory.

### payments, ai, server: oracle-discovered bug fixes

Released in payments 1.0.1, ai 1.0.1, server 1.0.1.

- `@dobbykit/payments`: reject digitless strings (`""`, `"."`, `"-"`, `"-."`) with `PaymentsError("BAD_INPUT")` in `toMinor()` and normalize `-0` to `0`.
- `@dobbykit/ai`: walk Zod 4 `element`, `options`, `items`, and `keyType`/`valueType` in `fingerprintSchema()` to prevent cache-key collisions, and catch synchronous throws in `analyticsUsage()` and `spendUsage()`.
- `@dobbykit/server`: preserve explicit `200` responses in `openApiSpec()` and guard `isGone()` against nullish/non-object errors so `createPusher.sendTo()` never throws.

### db: harden webhook SSRF host/IPv6 checks and add Wave 2 TanStack Oracles

Released in db 1.0.1.

- **@dobbykit/db**: stripped trailing dots from `u.hostname` in `assertWebhookUrl()` so trailing-dot FQDNs like `https://localhost./hook` and `https://service.internal./hook` cannot bypass SSRF protection; rejected malformed IPv6 addresses containing multiple `::` compressions in `isPrivateAddress()`.
- Added 6 new TanStack Oracle suites (`db-webhooks-ssrf`, `db-migrations`, `mcp-migrations`, `server-doctor`, `native-toast`, `ai-extract-failover`), bringing total local coverage to 24 oracle suites (760 tests).

### all packages: Dobby Kit 1.0.0 (kit-config 1.0.0, kit-tokens 1.0.0, kit-lib 1.0.0, kit-db 1.0.0, kit-payments 1.0.0, kit-ui 1.0.0, kit-native 1.0.0, kit-server 1.0.0, kit-ai 1.0.0, kit-spec 1.0.0, kit-mcp 1.0.0, kit-test 1.0.0, kit-cli 1.0.0, create-dobby-kit 1.0.0)

First stable `1.0.0` release across all 14 public `@dobbykit/*` packages and `create-dobby-kit`:

- **Breaking:** Unified `dobbykit` naming across symbols, HTTP headers, SQL tables, CLI config, and MCP URIs, removed legacy page `blocks/*`, and trimmed built-in themes to `dobby.css`.
- Public `@dobbykit/native` React Native primitives & kit components backed by `@dobbykit/ui-sdk-core` and `@dobbykit/ui-sdk-react-native`, plus public `@dobbykit/cli` and `@dobbykit/test`.
- Real Razorpay and Stripe subscription checkout, live env validation, and webhook inbox retries in `@dobbykit/payments` and `create-dobby-kit`.
- All internal `@dobbykit/*` peer dependencies, dependencies, and `create-dobby-kit` templates updated to `^1.0.0`.

### cli, create-dobby-kit, ui: deep TanStack Oracles and setup bug fixes

Released in cli 1.0.0, create-dobby-kit 0.9.14, ui 0.14.1.

- **@dobbykit/cli**: replaced `Bun.which`/`Bun.spawnSync` in `merge3`/`upgrade` with `node:child_process` `spawnSync` so `npx dobby-kit upgrade` works under Node.js; added `yarn.lock` detection in `packageManager()`; added dependency-cycle detection in `resolve()`; cleared `res.refused` when `add(..., { force: true })` overwrites files; wrapped malformed `dobbykit.json` parse errors in `DobbyKitCliError`; ignored `undefined` keys in `add(..., { config })`.
- **create-dobby-kit**: enforced matching begin/end marker names in `applyBlocks()` and sanitized generated `package.json` `name` to a valid lowercase npm slug.
- **@dobbykit/ui**: guarded `clampZoom`, `clampSplit`, and `clampUnit` against `NaN` inputs.
- Added 7 deep TanStack Oracle suites (`setup-compose`, `setup-scaffolder-cli`, `setup-cli-registry`, `setup-cli-modules`, `server-session`, `ui-behaviors`, `tokens-theme`) bringing total coverage to 18 oracle suites (631 tests).

### native (minor): publish @dobbykit/native publicly using @dobbykit/ui-sdk-react-native

Released in native 1.0.0.

- Removed the vendored UI SDK copy and local `.tgz` tarball in favor of the published `@dobbykit/ui-sdk-core` and `@dobbykit/ui-sdk-react-native` packages.
- Removed `"private": true`, enabled `dist/` compilation and exports, and wired `@dobbykit/native` into CI, `build:all`, `verify:publish`, and `release`.

### native: add dist build and publish metadata

Released in native 1.0.0.

- Added `tsconfig.build.json`, `build` / `prepublishOnly` scripts, `dist/` exports, and `publishConfig` to `@dobbykit/native` and wired it into `build:all`.

### test: stabilize mobile sheet dialog Playwright test

Released in test 1.0.0.

- Waited for running sheet animations to settle before tapping the combobox inside a sheet dialog in `test/e2e/popups.spec.ts`.

### create-dobby-kit: update @dobbykit/ui dependency range to ^0.14.0

Released in create-dobby-kit 1.0.0.

- Kept scaffolded apps aligned with the latest `@dobbykit/ui` release.

### db, server, ai, cli, mcp, lib, ui, test (minor): BREAKING — rename remaining Signet APIs, wire names, tables, and prefixes to DobbyKit

Released in db 0.3.7, server 0.7.13, ai 0.6.11, cli 1.0.0, mcp 0.1.17, lib 0.4.15, ui 0.14.0, test 1.0.0.

- **db:** renamed `SignetDb`, `SignetDbError`, `SignetDbErrorCode`, and `isSignetDbError` to `DobbyKitDb`, `DobbyKitDbError`, `DobbyKitDbErrorCode`, and `isDobbyKitDbError`; renamed `signet_*` SQL tables and `signet-*` prefixes to `dobbykit_*` / `dobbykit-*`; dropped the legacy `signet-db-check` bin alias (use `dobby-kit-db-check`).
- **server:** renamed `x-signet-*` / `X-Signet-*` headers, `Signet-Webhooks`, `signet-*` KV/job/session/upload prefixes, `SignetMcpOptions`/`createSignetMcpServer`/`signetMcpFetch`/`signetTools`/`signetResources`/`signetPrompts`, and `signetTrace` to `dobbykit` / `DobbyKit` equivalents; dropped the legacy `signet-doctor` bin alias (use `dobby-kit-doctor`).
- **ai:** renamed `useSignetChat` / `UseSignetChatOptions` to `useDobbyKitChat` / `UseDobbyKitChatOptions`, `signet-ai-*` store prefixes to `dobbykit-ai-*`, and `signet.*` OpenTelemetry attributes to `dobbykit.*`; fixed a race condition in `packages/ai/test/extract.ts`.
- **cli:** renamed `signet.json` to `dobbykit.json`, `.signet/` to `.dobbykit/`, default component directory `src/components/signet` to `src/components/dobbykit`, and `SignetCliError` to `DobbyKitCliError`.
- **mcp:** renamed `signet://` resource URIs to `dobbykit://`, `SignetIndex` to `DobbyKitIndex`, and dropped the legacy `signet-mcp` bin alias (use `dobby-kit-mcp` or `kit-mcp`).
- **lib:** renamed default storage/cookie/session/analytics/offline keys from `signet-*` / `signet:*` to `dobbykit-*` / `dobbykit:*`.
- **ui:** renamed `SignetMention` to `DobbyKitMention` and default localStorage keys (`signet-theme`, `signet-privacy-mask`, `signet:local-storage`) to `dobbykit-*` / `dobbykit:*`; noted removed page block exports (`./blocks/analytics-dashboard`, `./blocks/list-detail`, `./blocks/settings`, `./blocks/auth-page`, `./blocks/onboarding`, `./blocks/pricing`, `./blocks/checkout-summary`, `./blocks/empty-page`, `./blocks/error-page`).
- **test:** renamed `/__signet/*` dev routes to `/__dobbykit/*`, `SIGNET_DEMO` to `DOBBYKIT_DEMO`, and `data-signet-dev-overlay` to `data-dobbykit-dev-overlay`.

### ui (minor): BREAKING — rename SignetMention and signet-* storage keys to DobbyKit

Released in ui 0.14.0.

- Renamed `SignetMention` to `DobbyKitMention` and default localStorage keys (`signet-theme`, `signet-privacy-mask`, `signet:local-storage`) to `dobbykit-*` / `dobbykit:*`.
- Removed page block exports (`./blocks/analytics-dashboard`, `./blocks/list-detail`, `./blocks/settings`, `./blocks/auth-page`, `./blocks/onboarding`, `./blocks/pricing`, `./blocks/checkout-summary`, `./blocks/empty-page`, `./blocks/error-page`); compose from `@dobbykit/ui/screens/*` and primitives instead.

### ui (minor), cli, mcp, create-dobby-kit: remove page blocks before v1.0

Released in ui 0.13.0, cli 1.0.0, mcp 0.1.16, create-dobby-kit 0.9.13.

- **Breaking (`@dobbykit/ui`)**: Removed the 9 page-level block exports: `./blocks/analytics-dashboard`, `./blocks/auth-page`, `./blocks/checkout-summary`, `./blocks/empty-page`, `./blocks/error-page`, `./blocks/list-detail`, `./blocks/onboarding`, `./blocks/pricing`, and `./blocks/settings`. All 63 components and 19 `screens/*` remain unchanged.
- **`@dobbykit/cli`**: Removed `add block` and block registry metadata; component and backend module copy-in are unchanged.
- **`@dobbykit/mcp`**: Removed `blocks` from `SignetIndex` and `PagePlan`; `plan_page` now ranks `@dobbykit/ui` components, screens, recipes, and server modules directly.
- **`create-dobby-kit`**: Updated `--describe` (`PLAN.md` and `AGENTS.md`) to plan routes from matched components and recipes instead of block commands.

### ui: CompareSlider draws a shared behaviour

Released in ui 0.12.4.

- New `./behaviors/compare-slider`: `compareSlider` (the split position) plus `clampSplit` and `splitForKey`, for renderers that are not the web CompareSlider. `CompareSlider`'s props, classes and markup are unchanged.

### ui: DiffView draws a shared behaviour

Released in ui 0.12.4.

- New `./behaviors/diff`: `parseDiff`, `pairLines`, `notesAt`, `splitPath` and `diffView` (which files are open, plus `onFileToggle`), for renderers that are not the web DiffView. `DiffView`'s props, classes and markup are unchanged.

### ui: DiffView

Released in ui 0.12.4.

New `DiffView` (`@dobby-ai/kit-ui/components/diff-view`, also in the barrel): a unified diff, file by file, parsed in-house (`parseDiff`). Files open and close from their header (Enter and Space work), rows are tinted with a strong gutter strip, long lines scroll inside the file, and `annotations` put a toned note with the app's own buttons under any line. `layout` is `unified`, `split` or `auto` (two columns at 834px and up; phones always one). New labels: `diffSummary`, `diffLineCounts`, `diffStatus`, `diffAdded`, `diffRemoved`, `diffNoNewline`, `copyPath`, `copied`.

### ui: LogView draws a shared behaviour

Released in ui 0.12.4.

- New `./behaviors/log-view`: `logView` (search query, at-bottom and follow state) plus `queryRegex`, `splitMatches`, `countMatches`, `joinLines`, `isFollowing`, for renderers that are not the web LogView. `LogView`'s props, classes and markup are unchanged.

### native: badge, toast, empty state, bottom sheet

Released in native 1.0.0.

Add token-themed Badge, Toast/Toaster with toast show and dismiss helpers, EmptyState and BottomSheet. Each exposes labels, style slots and render props. Share the existing PinComment sheet surface without changing its default appearance. Improve selected tabs in dark mode and require React Native >=0.86.

### native: customise the first five parts

Released in native 1.0.0.

- `HoldButton`, `LogView`, `DiffView`, `TraceWaterfall` and `ScreenTile` take render props for their visual pieces (`renderLabel`, `renderRow`, `renderLine`, `renderFileHeader`, `renderBar`, `renderCaption`, `renderViewerControls`), inner style props (`labelStyle`, `fillStyle`, `headerStyle`, `rowStyle`, `bodyStyle`, `fileStyle`, `lineStyle`, `trackStyle`, `barStyle`, `detailStyle`, `cardStyle`, `captionStyle`, `controlsStyle`) and a `labels` object for the text. Defaults draw exactly as before.

### native: use UI SDK phone primitives

Released in native 1.0.0.

- `@dobbykit/native` now draws `Button`, `Switch`, `Tabs`, `TextField`, `ListRow`, `ProgressBar` and `MeterBar` from the UI SDK React Native primitives, with Dobby Kit native tokens for colour, radius and type. The unstyled primitives are also exported from `@dobbykit/native/primitives`.
- The renderer is vendored unchanged under `src/vendor/ui-sdk` (Apache-2.0, source commit in `SOURCE.md`) because it is not on npm yet. It runs on `@ui-sdk/core` 0.1.0-beta.19; the web components keep their own pin.

### ui: PinComment draws a shared behaviour

Released in ui 0.12.4.

- New `./behaviors/pin-comment`: `pointToFraction`, `pinPercent`, `firstWords` and `clampUnit`, for renderers that are not the web PinComment. `PinComment`'s props, classes and markup are unchanged, and it still exports `pointToFraction`.

### ui: ScreenTile draws a shared behaviour

Released in ui 0.12.4.

- New `./behaviors/screen-tile`: `screenTile` (zoom level and pan) plus `clampZoom`, `zoomPercent` and the zoom limits, for renderers that are not the web ScreenTile. `ScreenTile`'s props, classes and markup are unchanged.

### ui: TraceWaterfall draws a shared behaviour

Released in ui 0.12.4.

- New `./behaviors/trace-waterfall`: `traceWaterfall` (collapsed parents, open step, focus) plus `buildTraceTree`, `visibleRows`, `traceTiming`, `formatTraceDuration`, `descendants`, for renderers that are not the web TraceWaterfall. `TraceWaterfall`'s props, classes and markup are unchanged.

### ui: TraceWaterfall

Released in ui 0.12.4.

New `TraceWaterfall` (`@dobby-ai/kit-ui/domain/trace-waterfall`, not in the barrel): a run's steps on one time axis. Takes plain spans (`{ id, parentId?, name, start, end?, status: "running" | "done" | "failed", meta?, detail? }`). From 768px up it draws bars with fixed status, name and duration columns; nested steps indent under a chevron with a child count, and a collapsed parent is one line whose bar marks each hidden step. Below 768px it is a list with a thin duration bar per row, and tapping a row opens its `detail` inline. Durations under 0.1s read "< 0.1s" and keep a minimum bar width. Running bars grow with `now` and pulse; finished bars draw in once; nothing moves under reduced motion. Keyboard: Up/Down move, Left/Right collapse and expand, Enter calls `onSelect`. Also exports `buildTraceTree` and `formatTraceDuration`. New labels: `traceLabel`, `traceStep`, `traceDuration`, `traceStarted`, `traceMeta`, `traceRunning`, `traceDone`, `traceFailed`, `traceUnderFloor`, `traceHidden`, `traceEmpty`.

### cli, test, create-dobby-kit: prepare `@dobbykit/cli` and `@dobbykit/test` for public npm publishing

Released in cli 1.0.0, test 1.0.0, create-dobby-kit 0.9.12.

- Remove `"private": true` from `@dobbykit/cli` and `@dobbykit/test`.
- Compile `@dobbykit/cli` to `dist/index.js`, point `bin["dobby-kit"]` at `./dist/index.js`, ship `dist/` only, and import `@dobbykit/tokens/theme` instead of a monorepo-relative path.
- Update `create-dobby-kit --describe` plans to emit `npx @dobbykit/cli` commands.

### db, server, mcp, create-dobby-kit: use Dobby Kit command names

Released in db 0.3.6, server 0.7.12, mcp 0.1.15, create-dobby-kit 0.9.11.

Use `dobby-kit-db-check`, `dobby-kit-doctor`, and `dobby-kit-mcp` as the documented commands. Fresh scaffolds use the new database command. Existing installations can still use the previous executable names during migration.

### create-dobby-kit: wire real payment checkout and schedule webhook inbox retries

Released in create-dobby-kit 0.9.10.

- `POST /api/billing/checkout` in the `payments` part now calls `payments.checkout(...)` and returns the gateway checkout session when `BILLING` is `razorpay` or `stripe` (while keeping `BILLING=fake` and free plans switching immediately), exempts `/api/webhooks/*` from CSRF, and wires `subjectOf` for Razorpay and Stripe subscription webhooks (#3117).
- `api/server.ts` now schedules `startPaymentInbox(services.payments)` to run `payments.processInbox()` on startup and every minute so pending or failed webhook inbox events are retried automatically (#3134).

### tokens, test, create-dobby-kit, mcp: ship only `dobby` theme for now

Released in tokens 0.4.6, test 1.0.0, create-dobby-kit 0.9.10, mcp 0.1.14.

- Removed `./editorial.css`, `./cinematic.css`, and `./finance.css` exports and stylesheets from `@dobbykit/tokens` (keeping `./dobby.css` and `./base.css` until launch themes are added for v1.0).
- Updated `@dobbykit/tokens/native`, `@dobbykit/tokens/theme` (`Base = "dobby"`), `@dobbykit/test/playwright` (`THEMES = ["dobby"]`), `create-dobby-kit` (`--theme dobby`), and `@dobbykit/mcp` (`build_theme`, `check_app`) to ship only `dobby`.

### ui: harden Drawer focus trap, nested parent state, and trigger accessibility

Released in ui 0.12.3.

- Keep `Tab` trapped inside `DrawerContent` when a sheet has no visible tabbable controls or ends with `[hidden]` controls.
- Preserve `data-slot` and `data-nested-drawer-open` when a custom `render` prop is passed to `DrawerContent` or `DrawerOverlay`.
- Add regression tests for empty/hidden focus-trap edge cases, nested drawer parent markers, and `DrawerTrigger` `aria-expanded` / `aria-controls` / `aria-haspopup` state.

### server, lib, ai, db, create-dobby-kit: TanStack Oracles suite and v1 stability fixes

Released in server 0.7.11, lib 0.4.14, ai 0.6.10, db 0.3.5, create-dobby-kit 0.9.9.

- Added `@tanstack/oracles` + `fast-check` + `vitest` (`bun run test:oracles`) and CI job with 11 oracle suites (289 tests).
- `server`: rolled back `kvNotifyStore.createDelivery` claim and record on KV write failures (#3015); marked deliveries `failed` (`PAYLOAD_STORE_FAILED`) when `putPayload` fails (#3011).
- `lib`: added leak-free `AbortSignal` fallback when `AbortSignal.any` is absent (#3124); added `NetworkError` (`NETWORK_ERROR`) and offline `errorCopy` so offline failures do not blame the server (#3123).
- `ai`: fixed IEEE-754 float drift in `memoryBudgetStore.reserve` / `canSpend` at exact spend caps; handled legacy boolean `canSpend` ledgers in `createExtractor` (#3068).
- `db` & `create-dobby-kit`: updated scaffolded `@dobbykit/*` dependency ranges to current workspace versions (#3125), added `dobby-kit-db-check` bin, and switched scaffold `db:check` to `dobby-kit-db-check`.

### db: a billing event cannot step back from a newer one at the same time

Released in db 0.3.4.

- Two events with the same time (Stripe counts whole seconds) applied in
  whatever order they arrived, so a retried `incomplete` could replace
  `active` and drop a paying customer to the default plan. At an equal time,
  `pending` no longer replaces any other status, and a live status no longer
  replaces `cancelled` or `expired`. Such an event returns `reason: "stale"`.

### payments: processInbox retries failed webhook events

Released in payments 0.1.3.

- A webhook whose apply failed (an `onEvent` that threw once, say) stayed
  `failed` for good: the gateway had its 200, a redelivery counted as a
  duplicate, and `processInbox` only read pending events. `processInbox` now
  retries failed events too, after the ones tried fewer times.
- Schedule `processInbox` even with `inline` on, and keep `onEvent` safe to
  repeat. The first run after upgrading also retries events that failed
  earlier.
- A custom `PaymentsStore` should return `failed` events from `pendingEvents`,
  fewest attempts first, to get the same retries.

### signet-lib: relative time for plain dates

Released in lib 0.4.13.

- `createRelativeTimeFormatter` counts a date-only "YYYY-MM-DD" string in
  calendar days. At 8pm, yesterday's date showed as "2 days ago" and today's as
  "20 hours ago"; they now show as "yesterday" and "today".

### ui: npm scope is now @dobbykit

Released in ui 0.12.2.

All Dobby Kit packages publish as `@dobbykit/<name>`, for example `@dobbykit/ui` (the `@dobby-ai` scope on npm belongs to another company). Replace `@dobby-ai/kit-` with `@dobbykit/` in imports and package.json.

### create-dobby-kit: new apps typecheck again

Released in create-dobby-kit 0.9.11.

The generated `kit-labels.tsx` no longer fails `tsc` with a type conversion error.

### ui: LogView

Released in ui 0.12.1.

New `LogView` (`@dobby-ai/kit-ui/components/log-view`, also in the barrel): a live log that stays at the bottom as `lines` grow and stops following once the reader scrolls up, with a "Jump to latest" button to go back (`follow`, default true). Search marks every match and shows a count (`/` focuses it, Esc clears), copy takes the whole log, and lines can carry a dim `time` and a `level` bar. Long lines wrap inside the view. New labels: `logLabel`, `logSearch`, `logMatches`, `logLive`, `logPaused`, `logEmpty`, `copyLog`, `logCopied`, `jumpToLatest`.

### signet-ui (minor): BREAKING, Button, Input, Tabs, Slider, Combobox and Drawer run on UI SDK; Base UI is gone

Released in ui 0.12.0.

- `Button`, `Input`, `Tabs`, `Slider`, `Combobox` and `Drawer` now run on UI SDK, as `Dialog`
  and `Select` do. kit-ui no longer imports Base UI, and `@base-ui/react` is not a peer
  dependency any more. Exports, class names and `data-slot` names are the same. Every
  difference, and what an app does about it, is in `MIGRATION.md`.
- `Tabs` values are strings. `TabsList` no longer takes `activateOnFocus` or `loopFocus`:
  use `activation="automatic"` and `loop` on `Tabs`.
- `Slider` no longer takes `thumbAlignment` or `thumbCollisionBehavior`; a number is one thumb.
- `Combobox` takes `query`, `onQueryChange`, `itemToLabel` and `itemToValue` in place of
  `inputValue`, `onInputValueChange`, `itemToStringLabel` and `itemToStringValue`; its
  arrows wrap and a second Escape keeps the value.
- `Drawer` is moved and dimmed by UI SDK: `data-swiping` and the `--drawer-swipe-*`
  variables are gone. `data-nested-drawer-open` and the trigger's `aria-expanded` stay.
- `Input` joins a kit-ui `Field` by itself and writes `data-filled`, `data-readonly` and
  `data-required`.
- Removed the `lib/popup-host` helper; a `Combobox` or `Drawer` in a `Dialog` needs nothing extra.

### kit-ui (minor): HoldButton and motion behaviours

Released in ui 0.11.0.

- New `./components/hold-button`: `HoldButton`, hold to confirm without a dialog. Fills over `holdMs` (default 1200), drains on early release, pops a check when done; Space / Enter hold too. Tones `danger` and `default`, sizes `sm`, `md`, `lg`, an `icon` slot. Reduced motion keeps the fill and turns the pop and drain off.
- `./behaviors` adds `usePrefersReducedMotion`, `useRowSlide` (FLIP), `NumberRoll`, `useReorder` (handle drag, Alt+Up/Down, long press on touch), `useSwipeActions` and `usePresence`, built on UI SDK. All stop moving under reduced motion.

### kit-ui (minor): EmptyState sizes, done tone and filtered bar

Released in ui 0.10.0.

- `EmptyState` takes `size` (`page`, `section`, `inline`), `tone="done"` (a check that draws itself once), `secondaryAction`, `hint` and `filtered` (hidden count + Clear filters). `title` and `description` accept any node.
- New parts: `EmptyStateRoot`, `EmptyStateIcon`, `EmptyStateTitle`, `EmptyStateDescription`, `EmptyStateActions`, `EmptyStateHint`, `EmptyStateFilterBar`.
- Fades in on mount; reduced motion turns the fade and the draw off.

### signet-ai: schema transforms run once with `aiSdkProvider`

Released in ai 0.6.9.

- `aiSdkProvider` (and `workersAiProvider`) now returns the model's JSON as
  written, and `extract` does the only Zod parse. Before, a schema such as
  `z.number().transform((n) => n * 100)` was applied twice, fresh and from cache.
- If you call `provider.generate` yourself, `value` is now unvalidated: parse it
  with your schema.
- An answer that does not fit the schema now fails with `AI_SCHEMA_INVALID`
  instead of the AI SDK's `NoObjectGeneratedError`, and its cost is counted by
  `onUsage` and the budget ledger.
- Answers cached by the previous version keep the doubled value until they expire.

### create-dobby-kit, mcp, tokens, ui, lib: commands you can run while the CLI is not on npm

Released in create-dobby-kit 0.9.7, mcp 0.1.13, tokens 0.4.5, ui 0.9.1, lib 0.4.12.

`PLAN.md` and the `plan_page` tool printed `npx @dobby-ai/kit-cli`, and the `recipe` tool, theme output and docs showed a bare `dobby-kit` command, but the CLI is not on npm, so none of them ran. They now show the run-from-source form, `bun path/to/dobby-kit/packages/cli/src/index.ts`, and say that `path/to/dobby-kit` is your clone of the repo.

### signet-ui (minor): Dialog, Popover, Select and Menu open as a bottom sheet on a phone

Released in ui 0.9.0.

- `Dialog`, `Popover`, `Select` and `DropdownMenu` take `presentation="auto"`: a bottom
  sheet on a small touch screen (640px wide or narrower with a coarse pointer), the usual
  popup everywhere else, decided each time it opens. `"sheet"` always shows the sheet and
  the default stays the popup. A narrow desktop window keeps the popup. The sheet's
  look follows `data-presentation="sheet"` on the content.
- `Dialog` and `Select` now run on UI SDK instead of Base UI. Their parts, props, classes
  and `data-slot` names are the same. What changes: parts take UI SDK's props, not Base UI's
  (`DialogPortal` renders its children in place; `SelectScrollUpButton` and
  `SelectScrollDownButton` render nothing, the list scrolls on its own), a closed `Select`
  shows its item's label (`Food`) rather than its value (`food`) before it has opened,
  and the content carries `data-open` and `data-ending-style` as UI SDK names them.
  `SelectValue` children as a function still get the value.
- Removed `ResponsiveSheet`, `ResponsiveSheetProps` and the `./components/responsive-sheet`
  export. Migration: use `<Dialog open presentation="auto" onOpenChange={...}>` with
  `DialogContent`, `DialogHeader`, `DialogTitle` and `DialogDescription`. Pass
  `className="max-h-[90dvh] overflow-y-auto sm:max-w-lg"` to `DialogContent` for the same
  size. Mount it only while it should show, as before. `list-detail` does this now.
  The block's registry entry lists `dialog` in place of `responsive-sheet`.
- A `Combobox` or `Drawer` inside `DialogContent` portals into the dialog and opens in the
  top layer above it. Without this it would paint behind the dialog and take no clicks.
  Nothing to change in apps; outside a dialog both portal to `<body>` as before.

### ai: a cached answer must still fit the current schema

Released in ai 0.6.8.

- `extract` checks every cached answer, and every answer shared between
  overlapping calls, against the caller's schema. One that no longer passes (a
  changed field inside a list, a tighter number limit) is treated as not cached
  and the model is asked again.
- `CacheEntry` has a new optional `raw`: the answer as the provider returned it,
  so schemas with transforms are still served from cache. An entry without it
  (written earlier, or by a custom cache that drops the field) is served only
  when the schema accepts its `value` and leaves it unchanged, so a value is
  never transformed twice. Otherwise the model is asked again: once for an
  earlier entry, every time for a cache that drops `raw`.

### signet-server: a page on another origin can read the wait time

Released in server 0.7.10.

- `corsMiddleware` now sends `Access-Control-Expose-Headers: Retry-After`. Before,
  a browser hid the header from a website on a different address than its API, so
  `ApiError.retryAfter` was undefined on a 429 or 503.

### kit-server: command-line and extension sign-in behind `csrfMiddleware`

Released in server 0.7.9.

- `csrfMiddleware` no longer refuses form posts to `/token`, `/device/code` and
  `/revoke` of `clientLoginRoutes`. These routes never read a cookie, and a CLI
  or extension has no trusted `Origin` to send. `/device/approve` and your own
  routes are checked as before.

### signet-test: peer range accepts signet-ui 0.8

Released in test 1.0.0.

- The `signet-ui` peer dependency now includes `^0.8.0`, so installing the test
  package next to signet-ui 0.8 no longer reports a peer conflict (ERESOLVE).

### signet-server: a refused hand-off no longer leaves a notification stuck

Released in server 0.7.8.

- `jobs.enqueue(input, { key })` frees the key when `queue.send` throws, so the
  same key can be enqueued again instead of answering `enqueued: false`.
- With a job queue, a repeated `notify` with the same `idempotencyKey` hands over
  again a delivery that is still `queued` and was never attempted, and reports it
  `queued` instead of `DUPLICATE`. `notifyJob` keys the job on the delivery id, so
  one already waiting is not queued twice. A custom `enqueue` should dedupe on
  the id.

### create-dobby-kit: notification settings show only channels that can send

Released in create-dobby-kit 0.9.7.

- A new app's notification settings no longer show Email and SMS switches when
  nothing sends email or SMS. `GET /api/notifications/prefs` now returns
  `offered`, the channels each category has both a sender and a message for, and
  the screen shows only those. To add a channel, give a template that variant
  and add its sender to `senders` in `api/services.ts`.

### kit-server and kit-test: blocked channels can be turned back on

Released in server 0.7.7, test 1.0.0.

- An inbound START now lifts a block that STOP made (Twilio: also YES, UNSTOP and
  `OptOutType=START`; WhatsApp: START). It never lifts a bounce or complaint.
- New `notifier.blockReason(userId, channel)` says why a channel is blocked, and
  `notifier.unblock(userId, channel)` lifts the block.
- `DeliveryEvent` has a new `unsuppress` field. `NotifyStore` has two new
  optional methods, `getSuppression` and `unsuppress`; `kvNotifyStore` and
  `fakeNotifyStore` implement them. Add both to a custom store to use the above.

### kit-tokens, create-dobby-kit (minor), kit-test (minor), kit-ui, kit-server, kit-mcp, kit-cli: Dobby is the default theme

Released in tokens 0.4.4, create-dobby-kit 0.9.7, test 1.0.0, ui 0.8.4, server 0.7.6, mcp 0.1.12, cli 1.0.0.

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

### kit-tokens, kit-ui, kit-lib, kit-server, kit-ai, kit-db, kit-payments, kit-spec, kit-config, kit-mcp, kit-cli, kit-test and create-dobby-kit: Signet is renamed to Dobby Kit

Released in tokens 0.4.3, ui 0.8.3, lib 0.4.11, server 0.7.5, ai 0.6.7, db 0.3.3, payments 0.1.2, spec 1.0.0, config 1.0.0, mcp 0.1.11, cli 1.0.0, test 1.0.0, create-dobby-kit 0.9.7.

- **Breaking:** every package has a new name. `@dapplelight/signet-*` is now
  `@dobby-ai/kit-*` and `create-signet-app` is now `create-dobby-kit`. The
  `signet` command is now `dobby-kit`, and the repository is
  `dapplelight/dobby-kit`.
- Migration: replace `@dapplelight/signet-` with `@dobby-ai/kit-` in your app, set
  each of those ranges to the first version published under the new name, and
  reinstall. See "Signet is now Dobby Kit" in MIGRATION.md.
- Nothing an app has stored or calls changed: storage keys, cookies, headers,
  tables, exported identifiers and the existing bins keep their names.

### create-signet-app and signet-db: CI fails when a migration is missing

Released in create-dobby-kit 0.9.7, db 0.3.2.

- A signet-db update can add a column, such as `experiment` on `placements`.
  An app without the migration could pass its tests and still read that column
  wrong, or fail on the next write. The CI of a new app with a database now
  fails until the migration is committed.
- Already have an app? Add this step to its CI, using your package manager, then
  run `db:generate` and commit `drizzle/` whenever it fails:
  `bun run db:generate 2>&1 | tee db-generate.log && grep "No schema changes" db-generate.log`

### signet-server: jobs no longer lose waits or approvals under load

Released in server 0.7.4.

- Runs that started waiting on the same event, or asked for approval, at the
  same moment could overwrite each other: only one was woken or listed. Those
  lists are now locked: across processes with a store that has `incr`, within
  one store object without it.
- A `concurrency` limit on a store without `incr` now holds among runs sharing
  one store object. Across processes it is still approximate (see the warning
  in the Jobs guide).

### ui: textarea and search input run on UI SDK

Released in ui 0.8.2.

- `Textarea` and the field in `SearchInput` now run on UI SDK's textarea and input behaviour. Exports, props and looks are the same, and neither starts taking attributes from a surrounding `Field`: use `FieldControl` for that, as before.
- Both fields gain the state attributes `data-filled`, `data-disabled`, `data-readonly` and `data-required`.
- Both files are now client components (`"use client"`). Server components can still render them.
- Pagination, label, calendar, the code input and fold stay as they are; `BEHAVIOURS.md` says why.

### signet-ui: the combobox chip's remove button has a name

Released in ui 0.8.1.

- The remove button on a `ComboboxChip` had no accessible name, so screen readers announced an unnamed button. It is now called "Remove"; pass `removeLabel` to change or translate it. Nothing looks different.
- `Combobox` and `Drawer` stay on Base UI for now: UI SDK cannot match the combobox's keyboard, or the drawer's motion, dimming and mouse text selection (see `BEHAVIOURS.md`).

### signet-ui (minor): BREAKING, Switch and Progress now run on UI SDK; slider stays on Base UI

Released in ui 0.8.0.

`Switch` and `Progress` (with `ProgressTrack`, `ProgressIndicator`, `ProgressLabel` and `ProgressValue`) are built on UI SDK. Exports, `data-slot` values, class strings, sizes, the `data-checked`, `data-unchecked`, `data-disabled`, `data-size` and progress state attributes, form data, `onCheckedChange` and `ProgressValue`'s `(formattedValue, value)` render function are the same, and the parity tests in `test/controls-parity.tsx` pin them. `Slider` stays on Base UI: UI SDK's slider stops a dragged range thumb at its neighbour and has no `thumbCollisionBehavior`, so it cannot match (see `BEHAVIOURS.md`).

**`Switch`**

- `Switch`: delete `inputRef` and `nativeButton`; there is no replacement. Put a ref on `Switch` itself to reach the control.
- `Switch`: delete `onSelect`; listen for `onCheckedChange`.
- `Switch`: `onCheckedChange` is called with the new state only; Base UI's second argument (`eventDetails`) is no longer passed. Drop any use of `eventDetails.reason`, `.event` or `.cancel()`; to refuse a change, keep `checked` as it is.
- `Switch`: `className` is a string; a function of the state is no longer accepted. Style states with `data-checked:` and `data-unchecked:` classes.
- `Switch`: the element is now a `<button type="button" role="switch">`, not a `<span>`, so a `ref` is an `HTMLButtonElement` and a `render` function or element must render a button. `render` functions get `(props, state)` with UI SDK's state (`checked`, `disabled`, `readOnly`, `required`).
- `Switch`: `id` now lands on the button (before, on the hidden input), so `document.getElementById(id)` is the control that takes focus and a `<label htmlFor={id}>` still toggles it. `aria-invalid`, `aria-describedby` and `onBlur` land on the same button.
- `Switch`: the hidden checkbox input has `data-slot="switch-input"` and no `id`; a selector that finds it by `id` stops matching.

**`Progress`**

- `Progress`: `className` on the root and its parts is a string; a function of the state is no longer accepted.
- `Progress`: a `render` function gets `(props, state)` with UI SDK's state (`value`, `percent`, `status`); Base UI's `{ value, status }` object keys differ.
- `ProgressValue`: the render function still gets `(formattedValue, value)`; its first argument is `"indeterminate"` while `value` is `null`, as before.
- `Progress`: a hidden `<span role="presentation">` that Base UI added for `aria-label` is gone; the name comes from `aria-label` on the bar.
- `Progress`: the root gains `--progress-value` (a custom property with the percentage) and the indicator no longer has `height: inherit`; its `h-full` class gives the same height.
- `Progress`: a `value` that is `NaN` or infinite draws an empty, indeterminate bar, as before.

Not a change: a screen reader still hears `aria-valuetext` (`"indeterminate progress"` while `value` is `null`, your `aria-valuetext` or `getAriaValueText` otherwise).

### ui: Badge and the ready-made screens no longer use Base UI's render helpers

Released in ui 0.7.1.

`Badge` and the screen parts that take a `render` prop now build on UI SDK.
Exports, props, markup, `data-*` state attributes and handler order are the
same.

One thing goes away: Base UI's `event.preventBaseUIHandler()` is no longer on
the events these parts pass to your handlers. If a handler on a `render`
element called it to stop the part's own action (for example an `InboxItem`
link that should not mark the item read), remove the call, which would now
throw. The part's handler always runs.

### signet-ui (minor): BREAKING, options removed by the move to UI SDK, with upgrade steps

Released in ui 0.7.0.

No code changes in this entry. It corrects the notes for `Checkbox` (0.5.10), `Tooltip` (0.5.11), `Popover` and `DropdownMenu` (up to 0.6.0): comparing their props with 0.5.9, the last version on Radix, shows that more was removed than those notes said, and some of it in patch releases. TypeScript rejects each option below.

**`Checkbox`**

- `Checkbox`: `asChild` has no replacement; style it with `className`.
- `Checkbox`: use `onCheckedChange` instead of `onChange`, and `defaultChecked` instead of `defaultValue`. Delete `onSelect`.

**`Tooltip`**

- `Tooltip` and `TooltipProvider`: delete `disableHoverableContent`; there is no replacement.
- `TooltipProvider`: delete `skipDelayDuration`; the next tooltip still opens at once just after another, but you cannot set how long that lasts.
- `TooltipTrigger`: for `value`, `defaultValue` or `onChange`, use `asChild` and set them on your own element.
- `TooltipContent`: instead of `asChild`, put your element inside it. Delete `forceMount`; a closed tooltip already stays in the page, hidden.
- `TooltipContent`: instead of `onEscapeKeyDown` or `onPointerDownOutside`, use `<Tooltip onOpenChange={(open, details) => …}>`: check `details.reason` (`"escape-key"`, `"outside-press"`) and call `details.cancel()` to stay open.
- `TooltipContent`: delete `avoidCollisions`, `collisionBoundary`, `sticky`, `hideWhenDetached` and `updatePositionStrategy`. It always flips when there is no room; `collisionPadding` sets the gap to the viewport edge.

**`Popover`**

- `PopoverAnchor`: instead of `virtualRef`, pass the point or the object with `getBoundingClientRect` as `anchor` on `PopoverContent`.
- `PopoverAnchor`: instead of `ref`, use `asChild` and put the ref on your own element.
- `PopoverTrigger`: for `value`, `defaultValue` or `onChange`, use `asChild` and set them on your own element.
- `PopoverContent`: instead of `asChild`, put your element inside it. Use `keepMounted` instead of `forceMount`.
- `PopoverContent`: instead of `onOpenAutoFocus`, pass `initialFocus` (a selector or element inside the popover); focus still moves in. Instead of `onCloseAutoFocus`, pass `finalFocus` (`"none"`, a selector or an element).
- `PopoverContent`: instead of `onEscapeKeyDown`, `onPointerDownOutside`, `onFocusOutside` or `onInteractOutside`, use `<Popover onOpenChange={(open, details) => …}>`: check `details.reason` (`"escape-key"`, `"outside-press"`, `"focus-out"`) and call `details.cancel()` to stay open.
- `PopoverContent`: delete `avoidCollisions`, `collisionBoundary`, `sticky`, `hideWhenDetached`, `updatePositionStrategy` and `deferPointerDownOutside`. It always flips when there is no room; `collisionPadding` sets the gap to the viewport edge.

**`DropdownMenu`**

- `DropdownMenu`: instead of `dir`, set the `dir` attribute on an element around the menu.
- `DropdownMenuPortal`: pass `container` to `DropdownMenuContent` instead, and `keepMounted` there instead of `forceMount`.
- `DropdownMenuContent` and `DropdownMenuSubContent`: move `loop` to `DropdownMenu` and `DropdownMenuSub`. Use `keepMounted` instead of `forceMount`. Instead of `asChild`, put your element inside.
- `DropdownMenuContent`: instead of `onCloseAutoFocus`, pass `finalFocus` (`"none"`, a selector or an element).
- `DropdownMenuContent` and `DropdownMenuSubContent`: instead of `onEscapeKeyDown`, `onPointerDownOutside`, `onFocusOutside` or `onInteractOutside`, use `onOpenChange={(open, details) => …}` on `DropdownMenu` or `DropdownMenuSub`: check `details.reason` and call `details.cancel()` to stay open.
- `DropdownMenuContent` and `DropdownMenuSubContent`: delete `avoidCollisions`, `collisionBoundary`, `sticky`, `hideWhenDetached` and `updatePositionStrategy`. They always flip when there is no room; `collisionPadding` sets the gap to the viewport edge.
- `DropdownMenuItem`, `DropdownMenuCheckboxItem` and `DropdownMenuRadioItem`: use `label` instead of `textValue`.
- `DropdownMenuSubTrigger`: delete `textValue`; there is no replacement.
- `DropdownMenuCheckboxItem`: instead of `onSelect`, use `onCheckedChange`, with `closeOnSelect={false}` to keep the menu open.
- `DropdownMenuRadioItem`: instead of `onSelect`, use `onValueChange` on `DropdownMenuRadioGroup`, with `closeOnSelect={false}` on the item to keep the menu open.
- `DropdownMenuCheckboxItem`, `DropdownMenuRadioItem`, `DropdownMenuSubTrigger`, `DropdownMenuGroup`, `DropdownMenuRadioGroup`, `DropdownMenuLabel` and `DropdownMenuSeparator`: instead of `asChild`, drop it and put your element inside (nothing goes inside a separator).
- `DropdownMenuTrigger`: for `value`, `defaultValue`, `defaultChecked`, `onChange` or `onSelect`, use `asChild` and set them on your own element.
- `DropdownMenuSubTrigger`: delete `onSelect`; use `onOpenChange` on `DropdownMenuSub`.
- `DropdownMenuItem`, `DropdownMenuRadioItem` and `DropdownMenuSubTrigger`: delete `defaultChecked`, `defaultValue` and `onChange`.
- `DropdownMenuCheckboxItem`: delete `defaultValue` and `onChange` (`defaultChecked` stays).
- `DropdownMenuRadioGroup`: delete `defaultChecked`, `onChange` and `onSelect` (`defaultValue` and `onValueChange` stay).

### signet-server: key rotation on routes that also accept API tokens

Released in server 0.7.3.

- `requireAuth` now re-sends a cookie signed with one of `previousSecrets`,
  signed with the current secret, as `requireSession` already did. Before, the
  old cookie was accepted but never replaced, so its holder was signed out once
  the old key was dropped.

### signet-server: one-item list filters

Released in server 0.7.2.

- New `./http/query-list`: `queryList(item)` declares a list field in a query
  schema. `?tag=a` and `?tag=a&tag=b` both parse as a list, with `parseQuery`
  and `zValidator`. A bare `z.array` still answers 400 to a one-item filter:
  neither wraps lone values on its own. Needs the `zod` peer.

### signet-ui: Checkbox runs on UI SDK

Released in ui 0.5.10.

- `Checkbox` now uses UI SDK's checkbox behaviour instead of `@radix-ui/react-checkbox`. Props, `data-state` (`checked`, `unchecked`, `indeterminate`), keyboard and form behaviour are unchanged. Not carried over: Radix's `asChild`.

### signet-ui (minor), create-signet-app, signet-test: DropdownMenu runs on UI SDK; Radix peers removed

Released in ui 0.6.0, create-dobby-kit 0.9.6, test 1.0.0.

- The `DropdownMenu` family now uses UI SDK's menu behaviour instead of `@radix-ui/react-dropdown-menu`. Same exports, `asChild` on the trigger and items, `inset`, `onSelect(event)` (call `preventDefault()` to keep it open), `onCheckedChange`, `onValueChange`, `data-state` (`open` / `closed` / `checked` / `unchecked`), `data-side`, `data-highlighted`, `data-disabled`. Same keyboard: arrows, Home/End, type-ahead, Right/Left for submenus, Escape; disabled items are skipped; no wrap-around. Checkbox and radio items close the menu when chosen. Differences: a submenu given `defaultOpen` now shows open; `DropdownMenuPortal` is a pass-through; Radix-only props (`modal`, `dir`, `loop` on the content, `onCloseAutoFocus`, `onEscapeKeyDown`, `onPointerDownOutside`, `onInteractOutside`, `avoidCollisions`, `textValue`, `forceMount`) are not carried over. `DropdownMenuLabel` is plain text. The menu is positioned to a fraction of a pixel.
- With checkbox, popover, dropdown-menu and tooltip all on UI SDK, the four `@radix-ui/react-*` peer dependencies are removed. Apps can uninstall them.
- Scaffolded apps and `signet-test`'s peer range accept `signet-ui` 0.6. To migrate an existing app, set its range to `^0.6.0`.

### signet-ui: Popover runs on UI SDK

Released in ui 0.5.13.

- `Popover`, `PopoverTrigger`, `PopoverContent` and `PopoverAnchor` now use UI SDK's popover behaviour instead of `@radix-ui/react-popover`. Same exports, `asChild` on trigger and anchor, `open`, `defaultOpen`, `onOpenChange`, `align`, `side`, `sideOffset`, `data-state` (`open` / `closed`), `data-side`, and focus goes to the first tabbable thing inside (text fields get selected) like before. Not carried over: Radix-only content props (`onOpenAutoFocus`, `onCloseAutoFocus`, `onEscapeKeyDown`, `onPointerDownOutside`, `onInteractOutside`, `forceMount`, `avoidCollisions`). The popover is positioned to a fraction of a pixel instead of a whole one.

### signet-ui: Tooltip runs on UI SDK

Released in ui 0.5.11.

- `Tooltip`, `TooltipTrigger`, `TooltipContent` and `TooltipProvider` now use UI SDK's tooltip behaviour instead of `@radix-ui/react-tooltip`. Same exports, `asChild`, `delayDuration` (also from `TooltipProvider`), `side`, `align`, `sideOffset`, `open`, `defaultOpen` and `onOpenChange`; `data-state` is `delayed-open` or `closed`, `data-side` and `data-align` are kept. Not carried over: `skipDelayDuration` and `disableHoverableContent` on the provider. The closed tooltip stays in the page, hidden, so it can describe its trigger (query it by role, not by text). The content is positioned to a fraction of a pixel instead of a whole one.

### signet-ui: README covers every component

Released in ui 0.5.14.

- The README has a usage example each for `ActionRow`, `StageRail`,
  `DecisionCallout`, `Fold` and `LogoStack`, names every component file, and
  states the current component count.
- The README's peer table matches `package.json` for `@tanstack/react-hotkeys`
  and `zod`, and says `metric-headline` is imported from its own path.

### signet-mcp: `check_theme` no longer skips colours it cannot read

Released in mcp 0.1.10.

- A theme written in `oklch()`, `hsl()` or `#rgb` passed the contrast check
  without being checked. Those colours are now converted and measured.
- Any other colour that is set on a checked token (`rgb()`, `color-mix()`, a
  named or translucent colour, a `var()` not defined in `:root` or the mode's
  block) is now a `contrast` error naming the token and value. A theme that
  passed before can fail now: write that token as an opaque hex, `oklch()` or
  `hsl()` colour. Optional tokens a theme does not set are still skipped.
- The last declaration of a block is read even without a semicolon.

### signet-server, signet-lib, signet-mcp and create-signet-app: examples no longer hardcode the client IP trust setting

Released in server 0.7.1, lib 0.4.10, mcp 0.1.9, create-dobby-kit 0.9.5.

- The docs, READMEs, doc comments and the MCP rate-limit fix now pass one named `TRUST` value instead of `"cloudflare"`, with a comment on when to pick each option. It starts at `"none"`, which believes no header, so set it for your host. No code behaviour changes.

### signet-ui: defineComponent

Released in ui 0.5.12.

- New `defineComponent` in `./behaviors`: define a component's state, api and parts with Signet's own types (UI SDK runs it underneath). An instance reads a part's presence, attributes and press handler with `part(slot)`, and takes new controlled options with `setOptions(options)`.

### signet-tokens (minor): motion values in the theme contract

Released in tokens 0.4.3.

- The contract now requires `--duration-fast`, `--duration-base`, `--duration-slow`, `--motion-distance` and `--motion-stagger` (83 required variables). Both bundled themes set them; a custom theme must add the two new ones. `./native` returns them as `motion`. The reduced-motion rule in `base.css` zeroes the distance and stagger.

### signet-ai: a call over its `maxCostUsd` cap is cached before it is refused

Released in ai 0.6.6.

- `extract` still throws `BUDGET_EXCEEDED` when a call's real cost passes `budget.maxCostUsd`, but a valid answer is now cached first. Before, the call was paid for and the answer thrown away, so every retry paid again. The repeat is served from the cache (it is a hit, costing 0), including for a caller whose cap is the same. No migration; callers that catch `BUDGET_EXCEEDED` see no change.

### signet-ai: cache key follows enum values

Released in ai 0.6.5.

- `fingerprintSchema` now includes a Zod enum's allowed values, so changing `["a","b"]` to `["a","c"]` is a cache miss instead of serving an old `"b"`. Existing cached entries for schemas with enums are keyed differently and will be re-fetched once. Min/max limits are still not part of the key.

### signet-ai: identical overlapping extract() calls share one provider call

Released in ai 0.6.4.

- `createExtractor().extract()` now runs one call per cache key at a time. Identical calls that overlap (same schema, instructions, input and provider chain, with a cache set) wait for the first and return its result as a cache hit instead of each paying for the model. `cache: false` calls are never shared, and each caller applies its own `fallback`.

### signet-ui: logo stack

Released in ui 0.5.9.

- New `./components/logo-stack`: `LogoStack` shows up to 4 overlapping square project marks (5px corners, a 2px ring in the page colour) and then a "+N" mark. Each mark is `{ src, alt }`; `lightTile` puts a light tile behind a dark mark on a dark page. Built on `Avatar`, so the initials show while an image loads or if it fails. Parts (`LogoStackRoot`, `LogoStackMark`, `LogoStackMore`), `size`, `max`, `classNames` and `data-*` hooks; `signet add logo-stack` copies it in.

### signet-ui: Fold

Released in ui 0.5.8.

- New `./components/fold`: `Fold` shows one row (a title, a muted detail and a Show more / Show less link) that opens long Markdown text in place. Keyboard and screen reader friendly, text capped near 66 characters wide. Parts `FoldRoot`, `FoldHeader`, `FoldTitle`, `FoldDetail`, `FoldToggle` and `FoldBody`; words through `showMoreLabel` / `showLessLabel` or the new `showMore` / `showLess` labels.

### signet-ui: pace chart

Released in ui 0.5.7.

- New `PaceChart` in `./components/chart`: usage against an even pace and a limit, with a dashed on-pace line, the solid used line, a dashed amber projection from Now to the limit, a Now marker, a limit point, a slot in the header for a Day / Week / Month selector, and one screen-reader sentence per part. Label, colour, className and hide per part. `ChartContainer` and the existing charts are unchanged.

### ui: StageRail and DecisionCallout

Released in ui 0.5.6.

- `StageRail` (from `stage-rail`): a row of equal segments, one per stage of a run. Done stages are filled, the current one is filled and pulses (not under reduced motion), later ones are empty. Each segment has screen-reader text ("Verify: in progress"). Takes `stages`, `current`, a required `aria-label` and `classNames` (`segment`, `label`).
- `DecisionCallout`, `DecisionCalloutTitle`, `DecisionCalloutReason` (from `decision-callout`): a tinted box for a timeline step, with one bold line for what was decided and one quieter line for why. A plain div, not an Alert, so it is not announced.
- `defaultLabels` gains `stageDone`, `stageCurrent` and `stageUpcoming`. Nothing existing changes.

### create-signet-app: locale keys for StageRail

Released in create-dobby-kit 0.9.5.

`src/locales/en.json` gains the `signet` keys `stageDone`, `stageCurrent` and `stageUpcoming`. Needs the new `@dapplelight/signet-ui`.

### signet-ui: action row

Released in ui 0.5.5.

- New `./components/action-row`: `ActionRow` shows one item that waits on the user: an icon, a title, one sentence and a button group. On narrow screens the buttons move under the text, full width and at least 44px tall. `tone` is `neutral`, `ask` or `warn` (amber, never red). Parts (`ActionRowRoot`, `ActionRowIcon`, `ActionRowBody`, `ActionRowTitle`, `ActionRowDescription`, `ActionRowActions`), `classNames` and `data-*` hooks; `signet add action-row` copies it in.

### signet-server (minor): trust "cloudflare" is believed only on Cloudflare Workers

Released in server 0.7.0.

- **Breaking for apps that run `trust: "cloudflare"` off Workers.** `clientIp(c, "cloudflare")`, `rateLimit({ trust: "cloudflare" })`, `requireCaptcha` and `clientLoginRoutes` now read `cf-connecting-ip` only when `navigator.userAgent` is `"Cloudflare-Workers"`. On Node, Bun or Deno the origin can be reached directly, where a client sets that header itself and picks its own rate-limit bucket; there the header is ignored and the client has no IP, so `onNoIp` applies (default `"bucket"`: one shared bucket per limiter).
- New `trust: { cloudflare: { originLocked: true } }` reads `cf-connecting-ip` on any runtime. Use it only when the origin accepts connections solely from Cloudflare's IP ranges (firewall, Authenticated Origin Pulls or a tunnel); otherwise it is as spoofable as before.
- **Migration:** on Workers nothing changes. On Node, Bun or Deno behind Cloudflare, lock the origin to Cloudflare's ranges and switch to `{ cloudflare: { originLocked: true } }`, or use `{ forwardedHops: n }` for your own proxies. Tests that run `trust: "cloudflare"` with a `cf-connecting-ip` header under Bun or Node must pose as Workers: `Object.defineProperty(navigator, "userAgent", { value: "Cloudflare-Workers", configurable: true })`.

### create-signet-app: notifications screen shows loading and error states

Released in create-dobby-kit 0.9.4.

- The scaffolded notifications route no longer says "You're all caught up" while loading or after a failed load. It shows skeletons while loading and an error with a retry button when the inbox or the settings fail to load, each section independently.
- Failed mark read, mark all read, archive, load more and preference changes now show a toast with the server's message.

### create-signet-app: Vercel API target shares its rate limit through Upstash

Released in create-dobby-kit 0.9.3.

- The `vercel` API target now uses `upstashRateLimitStore` once `KV_REST_API_URL` and `KV_REST_API_TOKEN` are set (Upstash Redis from the Vercel Marketplace sets them), so the 60/min limit holds across function instances. Without them it falls back to the per-instance `memoryStore`, as before. Existing apps are untouched; to adopt it, copy the `store` function from the new `index.ts`.
- The `bun`, `deno` and `node` entries and the README now say `memoryStore` counts per process, and name `upstashRateLimitStore` for more than one instance.

### signet-tokens: validateTheme lists missing and extra theme variables

Released in tokens 0.4.2.

- New `validateTheme(css)` in `@dapplelight/signet-tokens/theme`. Tailwind drops
  a utility whose variable is undefined without a word, so a theme with a hole
  renders transparent instead of failing. `validateTheme` returns
  `{ ok, missing, extra }`: the contract-required variables the CSS never
  defines, and any `--color-*` name that is not in the contract (usually a typo).
  `ok` is true when nothing required is missing. No migration needed.

### signet-server: Sentry backs off after a 429

Released in server 0.6.9.

- `createSentry().captureException` now stops sending when Sentry answers 429, until the `Retry-After` window (60 s if the header is missing) has passed. The window is kept per isolate, so a client built per request still respects it. During the window `captureException` resolves `false` without a fetch. Before, an error storm kept posting into the rate limit and Sentry dropped more events.

### signet-lib: telemetry only accepts own declared names

Released in lib 0.4.9.

- `./telemetry` no longer treats inherited object keys (`constructor`, `toString`, `__proto__`) as declared events or fields. Before, an event with one of those names was accepted with empty props, and a field with one of those names threw inside `track()` (which caught it). Now both are dropped like any undeclared name.

### signet-lib: telemetry

Released in lib 0.4.8.

- New `./telemetry`: opt-in usage stats for CLIs and desktop apps. The app declares every event, field and allowed value up front, and anything else is dropped before it is written or sent. Off until the person says yes (`optIn()`); `DO_NOT_TRACK`, `<APP>_TELEMETRY=off` and `CI` force it off. Everything that leaves is appended to a local log first, and it never throws, never retries and gives up after `timeoutMs`. Its own import path, so browser bundles never see `node:fs`; web pages use `./analytics`.

### signet-lib: `telemetry` (opt-in usage stats for CLIs and desktop apps)

Released in lib 0.4.8.

- New Node/Bun-only import path `@dapplelight/signet-lib/telemetry` (`createTelemetry`). The app declares every event and field it may send (a list of allowed strings, `"boolean"` or `"int"`); anything else is dropped before it is written or sent. Off until `optIn()`; `DO_NOT_TRACK`, `<APP>_TELEMETRY=off` and `CI` force it off. A random install id, a local sent log written before each send, one try with a timeout, never throws. The body fits `registerIngest`. Nothing changes for existing users.

### signet-server: MCP `maxToolInputElements`

Released in server 0.6.8.

- `createMcpServer`, `resolveMcpServer` and `mountMcp` take an optional `maxToolInputElements`: the most array elements and object members one `tools/call` may carry in its `arguments`, counted together. A bigger call is refused before the tool's schema or handler run, so a huge nested argument cannot burn CPU or memory. Default: no limit, so nothing changes unless you set it.

### signet-server: MCP skills option

Released in server 0.6.8.

- `createMcpServer`, `resolveMcpServer` and `mountMcp` take a `skills` option: a catalog from the SDK's `@modelcontextprotocol/server/ext/skills` (Skills over MCP, SEP-2640), attached to every server they build. Clients then list and read the skills with `skills/list`, `skills/get` and `resources/read`, and the server declares the `io.modelcontextprotocol/skills` extension. The catalog is the same for every caller, and skill reads skip `scopes`, `rateLimit` and `onToolCall`.

### signet-server: MCP Tasks extension

Released in server 0.6.8.

- MCP tools can run as tasks (extension `io.modelcontextprotocol/tasks`, SEP-2663). Pass `tasks: { store }` to `createMcpServer`, `resolveMcpServer` or `mountMcp` and mark a tool `task: true` (or `{ ttlMs, pollIntervalMs }`). A 2026-07-28 client that declares the extension gets a task handle at once and polls `tasks/get` for the result; any other client gets the ordinary result. The server declares the extension and serves `tasks/get`, `tasks/update` and `tasks/cancel`; every task is private to the principal that made it, and a client that did not declare the extension gets -32021. New exports from `./mcp`: `memoryTaskStore`, `TaskStore` (implement it on shared storage for Workers or several instances) and the task types. Tasks never wait on client input, there are no `notifications/tasks`, and `confirm` is not available inside a task tool.

### signet-server: tool `_meta`

Released in server 0.6.7.

- MCP tools take an optional `_meta` (`defineTool` and `PlainTool`), sent with the tool in `tools/list`. Use it to link an MCP Apps view: `_meta: { ui: { resourceUri: "ui://…" } }`.

### signet-ui: Table `scrollX` prop

Released in ui 0.5.4.

- `Table` takes an opt-in `scrollX` prop (default `false`). When true, the wrapper gets `overflow-x-auto` so wide tables scroll sideways on phones. It is off by default because an `overflow` wrapper stops `position: sticky` headers from sticking to the page; default output is unchanged.

### signet-ui: FieldError lists every error

Released in ui 0.5.3.

- `FieldError` without children now lists all of the field's `errors` when there is more than one, so users see every problem at once. A single error renders exactly as before.

### signet-server: MCP tool validation errors name the nested field

Released in server 0.6.6.

- A zod error thrown from an MCP tool handler now keys `details.fieldErrors` by the full dotted path (`address.city`, `guests.2.name`), like `zValidator` does over HTTP. Before, it was keyed by the first segment only (`address`), so an agent could not tell which nested field was wrong. A client that read the first-segment key for a nested field must read the dotted key.

### signet-lib: a server error no longer blocks the form after the field is edited

Released in lib 0.4.7.

- `applyServerErrors` now clears a field's server error the first time that field's value changes. TanStack only dropped it when a validator ran, so a field without validators stayed blocked on "Already taken" even after the user fixed it.
- `clearServerErrors` accepts the server's dotted paths (`guests.2.name`), as `applyServerErrors` already did.

### signet-ui: DataTable loading and error states

Released in ui 0.5.2.

- `DataTable` takes an opt-in `loading` prop (placeholder rows, `aria-busy`) and `error` prop (`true`, or `{ message, onRetry }`, rendered as an `ErrorState` in the body), so a slow or failed fetch no longer reads as "No data". Without them, rendering is unchanged.

### signet-lib, signet-ui: amount strings that are not plain numbers show 0, not their first digits

Released in lib 0.4.6, ui 0.5.1.

A string amount such as `"1,234.50"` or `"12abc"` used to be read up to the first
character that was not part of a number, so it formatted as ₹1 or ₹12. `format`
(`createCurrencyFormatter`, `createCompactCurrencyFormatter`, `formatPercent`) and
`Amount` now read strings with `Number()`: it is invalid and shows 0, like any other
junk. Decimal strings from an API (`"1234.50"`) are unchanged. If you pass
display-formatted strings, strip the separators first.

### signet-lib: createApiClient timeoutMs

Released in lib 0.4.5.

- `createApiClient({ timeoutMs })` aborts a request whose response headers have not arrived in time and throws `TimeoutError` (408, code `TIMEOUT`). Default none: unset, nothing changes. A caller's own `signal` that aborts stays an abort.
- A 2xx JSON response whose body does not parse now throws `ApiError("Response was not valid JSON")` instead of a raw `SyntaxError`.

### signet-lib: compact currency with 0 decimals

Released in lib 0.4.4.

- `createCompactCurrencyFormatter` with `decimals = 0` no longer prints 10 lakh as `₹1L` or 10 crore as `₹1Cr`; trailing zeros are trimmed only after a decimal point.
- Amounts that round up to the next tier now roll over: 99.96 lakh with 0 decimals is `₹1Cr` (not `₹100L`), and 99,999.6 is `₹1L`.

### signet-db: AI spend caps hold the estimate before a call

Released in db 0.3.1.

- `createAiSpend` gains `reserve(subject, units)` and `ledger.reserve(estimateUsd, at, key)`. signet-ai's extractor uses it when a call passes `budget.maxCostUsd`, so parallel calls can no longer all pass a cap that has room for one. Without `maxCostUsd` nothing is held and calls can still overshoot by their own cost.

### create-signet-app: the AI summary route sets maxCostUsd

Released in create-dobby-kit 0.9.3.

- `POST /api/ai/summary` passes `budget.maxCostUsd`, and a test fires 20 parallel calls at a cap with room for one. In an app you already scaffolded, add `maxCostUsd` (the most one call can cost) to your `extract` calls' `budget`, and update signet-db.

### signet-ai: budget Durable Object skips idle writes

Released in ai 0.6.3.

- `BudgetCounter` now writes to Durable Object storage only when a call recorded spend or pruned an expired bucket. A plain budget check (`spent`, `oldestAt`, a refused `reserve`) no longer writes.

### signet-ai: parallel calls near the budget cap no longer all get through

Released in ai 0.6.2.

- Twenty parallel `extract` calls at a ledger one call short of its cap used to all pass the check and run the bill 19 calls' cost over. `extract` now holds `budget.maxCostUsd` with the new `ledger.reserve(estimateUsd, now?, key?)` before calling the model and settles it to the real cost afterwards (a failed call releases its hold). The memory store and the Durable Object store (`BudgetCounter`) let exactly one through; `BudgetStore` gains an optional atomic `reserve`, and `record` accepts a negative amount to release a hold.
- `kvBudgetStore` has no atomic check-and-add, so it stays best-effort and is documented as such.
- A call without `budget.maxCostUsd` holds nothing; set it when parallel calls must not overshoot.
- Migration: none. Redeploy your Worker so the Durable Object class picks up the new `reserve` operation; no migration tag change.

### server: phone OTP no longer locks out every user when the client IP is unknown

Released in server 0.6.5.

- `requestPhoneOtp` used to count every request with a null `ip` in one shared bucket limited to 10 an hour, so a missing client IP (for example a wrong trust setting) blocked all users. Those requests now count against the new `PhoneOtpOptions.perUnknownIp` (`{ max, windowSeconds }`, default 200 per hour). The per-phone limit is unchanged, and requests with a real IP still use `perIp`.

### signet-ai: a full budget window refuses the next call

Released in ai 0.6.1.

- `canSpend` now refuses once spent reaches the cap (global or per key), even with a 0 estimate. Before, a call without `budget.maxCostUsd` got through a window that was exactly full. The cap only holds tightly when calls set `budget.maxCostUsd`; this is now documented.

### signet-server: choose what `rateLimit` does with a request that has no client IP

Released in server 0.6.4.

- New `onNoIp: "allow" | "reject" | "bucket"` on `rateLimit`. The default, `"bucket"`, is the old behaviour: every request without a usable IP shares one `no-ip` bucket, so once it fills (for example a proxy stops sending `cf-connecting-ip`) everyone without an IP gets 429. `"allow"` lets them through unlimited; `"reject"` answers 400 `BAD_REQUEST` without touching the store. Ignored when `keyFor` is given.

### signet-ai (minor) and signet-db (minor): canSpend says which limit fired

Released in ai 0.6.0, db 0.3.0.

- Breaking: `ledger.canSpend` returns `{ ok: true }` or `{ ok: false, limit: "global" | "key", retryAfterSeconds }` instead of a boolean. Migration: replace `if (await ledger.canSpend(...))` with `if ((await ledger.canSpend(...)).ok)`.
- Upgrade signet-ai (0.6.0) and signet-db (0.3.0) together. The new object is always truthy, so signet-ai 0.5.x checking `if (!room)` against the new signet-db ledger would allow every call and caps would never refuse.
- The extractor's `AI_BUDGET_EXCEEDED` error now says whether the global or the per-key limit stopped the call, and carries `retryAfter` (seconds until the oldest spend leaves the window), which `errorHandler` sends as `Retry-After`.
- `BudgetStore` gains an optional `oldestAt(key, windowSeconds, now)`; the memory, KV and Durable Object stores implement it. A custom store without it makes `retryAfterSeconds` a whole window.
- signet-db: `createAiSpend().ledger.canSpend` returns the same shape; `retryAfterSeconds` is the time until the day or month resets.

### signet-ai: invalid model output now counts toward the budget

Released in ai 0.5.1.

- `extract` records cost, `onUsage` and the budget ledger before validating the output. A call whose output fails the schema is still billed by the provider, so it now counts toward the window cap instead of being invisible. No migration needed.

### create-signet-app: the mobile app names itself in the Devices list

Released in create-dobby-kit 0.9.2.

- The mobile starter's API client sends a User-Agent like `my-app/0.1.0 (Android 16; SM-E556B)`, so the Devices tab shows "Android" or "iOS" instead of "okhttp".

### create-signet-app: the mobile starter opens in Expo Go

Released in create-dobby-kit 0.9.1.

- `start`, `android` and `ios` pass `--go`: `expo-dev-client` is installed, so a plain `expo start` stopped with "No development build installed" on a first run. `start:dev` opens the development build.
- The crypto polyfill no longer imports `expo-crypto` at the top: in an Expo Go build without the `ExpoCrypto` native module the app crashed at launch. It falls back to a Math.random id, used only for outbox and analytics ids.

### signet-lib: relative time works without Intl.RelativeTimeFormat

Released in lib 0.4.3.

- `createRelativeTimeFormatter` no longer throws where `Intl.RelativeTimeFormat` is missing (Hermes on Android, which crashed the mobile starter at launch). It falls back to plain English: "3 days ago", "in 2 hours", "now".

### signet-server: Expo push sender and client sign-in

Released in server 0.6.3.

- New `expoPushSender` in `./notify/channels`: a `push` channel sender that
  sends through Expo's push service in batches of 100, with an optional access
  token, and removes tokens Expo reports as `DeviceNotRegistered`. It reads
  tickets, not receipts.
- New `signInClient` in `./auth/client-login`: issues a session and token pair
  for a registered client after your own sign-in (a phone code, for example),
  without the device-code flow.

### create-signet-app (minor): mobile starter

Released in create-dobby-kit 0.9.0.

- New `--starter mobile` (and "Mobile app" in the picker): an Expo Router app
  for iOS and Android in `mobile/` and its Bun API in `server/`. Phone sign-in
  with a token pair in the secure store and refresh, an auth gate that a 401
  signs out of, tabs (Home, a list and detail sample with pull to refresh and
  loading, empty and error states, Settings with theme, sign-out and version),
  an offline outbox flushed on reconnect, Expo push with deep links on tap,
  screen-view analytics, `eas.json` profiles and `expo-updates`. jest-expo and
  Testing Library tests, Biome through `signet-config`, one CI workflow for
  both projects. `--pm` takes `bun` or `npm`.
- New `mobile` part (API only): `?client_id=mobile` on sign-in returns tokens
  instead of a cookie, `/api/mobile/token` and `/api/mobile/revoke`, and the
  phone's Expo push token at `/api/mobile/push/token`.

### signet-tokens: `./native` resolves under require

Released in tokens 0.4.1.

- The `./native` export has a `default` condition, so Jest and other CommonJS
  resolvers find it (React Native test setups failed to resolve it).

### create-signet-app: PNG icons in the PWA part, shorter picker command

Released in create-dobby-kit 0.8.4.

The pwa part now ships 192px, 512px and maskable 512px PNG icons next to the SVG, listed in the manifest and the service worker's precache, so phones that ignore SVG home-screen icons get one. Scaffolding skips PNGs when resolving markers and placeholders, so they are copied byte for byte. The picker's equivalent command lists only the parts you chose, not ones added because another part needs them; it resolves to the same app.

### signet-server: realtime reducers, deadlines and rooms

Released in server 0.6.2.

- `createRealtime({ actions })`: a reducer per channel or prefix (`"room:*"`). Clients send `{ type: "action", channel, action, ref? }`; an accepted action updates the channel's value and broadcasts an `action` event with the usual seq, a rejected one (`throw new ActionRejected(message, code?)`) answers only the sender and changes nothing. `set` is refused on these channels. `joined` carries the channel's `value`.
- Deadlines: `ctx.schedule(name, at, action)` in a reducer, or `hub.schedule` / `hub.unschedule`, dispatch a server action (`who` null) later. New hub methods `act`, `value`, `schedule`, `unschedule`; new options `timers` and `storage`.
- `realtimeRoom` takes the Durable Object state: deadlines live in its storage and fire from `alarm()`, reducer values persist, so both survive eviction and restarts.
- Rooms across orgs: an identity with `room` (set by `authenticate`) joins channels under `roomScope(room)` instead of its org, and `connectRoom` routes it to that room's object. Per-org routing is unchanged.

### signet-payments: ledger posts can carry a balance floor

Released in payments 0.1.1.

`post(store, tx, { floor: { "wallet:u1": 0 } })` writes nothing and throws `INSUFFICIENT_BALANCE` if the post would take that account below its floor. It holds when many posts race, on the memory store, SQLite/D1 and Postgres. On Postgres the SQL client needs the new optional `transaction` hook. A repeated `txId` is still a no-op. New guide: Add In-App Currency.

### create-signet-app: the web header fits on phones

Released in create-dobby-kit 0.8.3.

On narrow screens the top bar of web starters without a sidebar now keeps the name and actions on one row and puts the nav on a row below, wrapping onto more rows when there are many links. Before, the links stacked and "Sign out" wrapped onto its own line, worst with the PWA "Install app" button.

### create-signet-app: the picker keeps --mcp, --no-mcp and --theme

Released in create-dobby-kit 0.8.2.

Given on a terminal, these flags now skip their question instead of being overwritten by the answer.

### create-signet-app: the picker asks in plain steps

Released in create-dobby-kit 0.8.1.

- On a terminal, a missing project name is asked for (default `my-app`)
  instead of being an error. Off a terminal it is still an error.
- "What are you building?" has five plain rows: web app, API only,
  command-line tool, browser extension, desktop app, each explained on its
  own line.
- For a web app or an API, "Start from" lists the ready-made mixes in words
  (just the basics, the starters, everything last), then "Features" lists
  every part with the mix's parts already ticked, to add or remove. Ticks that
  equal a starter scaffold that starter; anything else is `--with` (plus
  `--api` on the API path). The API path offers Sign-in + billing
  (`api-billing`) and everything (`--starter full --api`), and no web-only
  parts.
- A theme question where there is a web UI (Enter keeps editorial), and the
  MCP question now reads "Let AI coding agents work with this app? (adds an
  MCP server)".
- Before creating, a summary shows what will be made and the one-line command
  that builds the same app.
- Every starter in `STARTERS` has a `label`, the picker's row text.
- Off a terminal nothing else changes.

### signet-mcp: scaffold_app's api starter is api-billing

Released in mcp 0.1.8.

- `scaffold_app` lists create-signet-app's `api-billing` starter (formerly `api`).

### create-signet-app (minor): arrow-key picker, api starter renamed api-billing

Released in create-dobby-kit 0.8.0.

- Run with no flags on a terminal for an arrow-key picker (`@clack/prompts`):
  platforms and starters as two labeled groups, web by default, each hint kept
  to one line. Ctrl+C cancels with exit code 130. "Add MCP for agents?" uses the
  same prompt style. Off a terminal nothing changes: same output, same exit codes.
- The `api` starter is now `api-billing`, so it no longer shares a name with the
  `api` platform. `--starter api` still works and scaffolds `api-billing`.

### signet-db: `aiSpend().caps()` returns the same order on every database

Released in db 0.2.3.

It sorted with `ORDER BY id`, and a Postgres server using a locale collation put `user:a:day` before `user:*:day`. It now sorts by plain string order on every backend.

### signet-mcp: dashboard and pwa starters

Released in mcp 0.1.7.

- `scaffold_app` lists and takes the new `dashboard` and `pwa` starters.

### create-signet-app (minor): dashboard and pwa starters

Released in create-dobby-kit 0.7.0.

- New `dashboard` part and starter: the shell's nav moves into signet-ui's `Sidebar`
  (a drawer on phones) and home becomes an overview of stat tiles, a bar chart
  and a recent-activity table on sample data, with loading, empty and error
  states. No chart library: plain bars.
- New `pwa` part and starter: web manifest, a placeholder SVG icon, a
  hand-written service worker that keeps the app shell offline (never caches
  `/api`), and an "Install app" button while the browser offers it. No new
  dependencies.
- Both are web only: `--api` with either is an error. `full` leaves them out.

### signet-db: outbox drains rows enqueued in the same millisecond

Released in db 0.2.2.

- `drainOutbox` on a Postgres server skipped a message enqueued in the same
  millisecond as the drain: `next_attempt_at` defaults to the database's
  `now()`, kept to the microsecond, while the drain compared it with a
  millisecond JS `Date`. The message waited for the next drain. Rows are now
  due up to the end of the drain's millisecond.

### signet-mcp: scaffold_app takes a starter

Released in mcp 0.1.6.

- `scaffold_app` accepts `starter` (saas, launch, api, ...) and returns the `--starter` command. The starter list and descriptions come from create-signet-app at build time.

### create-signet-app (minor): seven new starters and a picker

Released in create-dobby-kit 0.6.0.

- New `--starter` mixes: `saas`, `launch`, `internal-tool`, `api` (API half only), `ai-app`, `paywall`, `automation`. Each is a named set of parts; `--with` and `--without` still adjust it.
- Run with no flags on a terminal to pick a platform or starter from a numbered list. Scripts and CI (no terminal) get the web platform, as before.
- `--help` lists every starter with what it holds.

### signet-ui, signet-test: happy-dom 21

Released in ui 0.5.0, test 1.0.0.

- Dev dependency `@happy-dom/global-registrator` (and `happy-dom`) 20.14 to 21.0.4. Test-only: no runtime or published API change. happy-dom 21 turns off CSS file and iframe page loading by default (SSRF hardening); none of the DOM tests load either.

### signet-ui (minor): @tanstack/react-hotkeys 0.27

Released in ui 0.5.0.

- The optional peer `@tanstack/react-hotkeys` moves from `>=0.12.0 <0.13.0` to `>=0.27.0 <0.28.0`. Apps that use `components/shortcuts` need to upgrade it too, and `useHotkeySequence(["G", "I"], …)` becomes `useHotkey(["G", "I"], …)`: TanStack folded sequences into `useHotkey` in 0.14.
- `useShortcutList`, `ShortcutsHelp` and `ShortcutCommands` read the single registration list that `useHotkeyRegistrations()` now returns. Key labels now come from `useFormatForDisplay()`, so they follow the platform and, where the browser reports it, the user's keyboard layout.

### create-signet-app: `ai`, `paywalls` and `workflows` parts

Released in create-dobby-kit 0.6.0.

Three new parts for composed apps, in the `full` starter too:

- `ai` (needs `auth`, API only): AI spend caps per user and for the app with signet-db's `createAiSpend`, `requireAiSpend` on `/api/ai/*` (429 with `Retry-After` over a cap), a sample `POST /api/ai/summary` on signet-ai's fake provider so it runs with no key, caps from `AI_CAP_USER_DAY` and `AI_CAP_GLOBAL_MONTH`, and with `admin`, `aiSpendAdminRoutes` at `/api/admin/ai-spend`.
- `paywalls` (needs `payments`, API only): versioned offerings and placements with signet-db's `createOfferings`, `GET /api/paywall/:placement` for the caller's audience, and with `admin`, publishing under `/api/admin/paywalls` (the admin panel lists both tables read only).
- `workflows` (needs `auth`): signet-db's durable workflows at `/api/workflows` through signet-server's `workflowRoutes`, a generic approval-request example, the runner polling in `api/server.ts` on Bun, Deno and Node, and an **Approvals** page on signet-ui's `ApprovalInboxCard`.

Their tables come in one new migration. Migration pruning now keeps a table two parts list (`usage_counters`, for `payments` and `ai`) while either is chosen, and when a migration empties out the later ones move up a number and relink their snapshots, so `db:generate` neither reuses a number nor finds a broken chain.

### signet-db: 0.2.1 publishes the AI spend ledger

Released in db 0.2.1.

`aiSpendLedger()` and `createAiSpend`'s `tables.aiSpendLedger` (dated spend per UTC day, model and scope, for `series`, `byModel` and `topSpenders`) landed after 0.2.0 was published without a version bump, so they were never on npm. 0.2.1 ships them.

### create-signet-app: apps install the current Signet releases

Released in create-dobby-kit 0.5.0.

Scaffolded apps asked for `@dapplelight/signet-server` `^0.5.0` and `@dapplelight/signet-ui` `^0.3.5`; on 0.x a caret keeps the minor, so they installed the old releases and failed to typecheck against the 0.6 server modules the API imports. They now ask for `^0.6.1` and `^0.4.0`, and the scaffold test fails when a range misses the current release.

### create-signet-app: compose apps from parts

Released in create-dobby-kit 0.5.0.

- A web app and its API are now composed from parts: `auth`, `account`,
  `orgs`, `admin`, `notifications`, `privacy`, `payments`, `growth` (waitlist,
  invites, referrals, feedback and marks) and `mcp`. `--with`
  adds parts, `--without` leaves them out, and the parts they need come along
  (the output says which). `--ui` writes the web half only (its client calls
  an API at `VITE_API_URL`), `--api` the API half only (no web files, no Vite);
  both by default.
- `--starter full` is every part on both halves, the app `--template full`
  made; `--template full` still works and means the same. `--starter blank` is
  the shell, API and database with no parts.
- `--platform web|api|cli|extension|desktop` names the single-app platforms;
  `--template` stays as its alias.
- Each part's migration pieces compose: an app's `drizzle/` holds only its
  parts' tables, `db:check` passes and `db:generate` finds nothing to do.
- The full app's API tests are split into one file per part, sharing
  `test/helpers.ts`; `account` gains an API key test and `notifications` an
  inbox test.
- `--pm` also takes `yarn` (modern Yarn through corepack) and `deno` (Deno 2,
  `package.json` scripts through `deno task`), and the default follows
  `npm_config_user_agent` for all five. `--platform cli` is refused with deno.
- `--platform api --target deno`: a Deno.serve entry and a Dockerfile, like
  the bun target.
- A composed app takes `--target bun|deno|node` for its API (default bun, as
  before): deno and node run it on node:sqlite and node:http.

### all packages: dependencies on their latest minor and patch versions

Released in ui 0.5.0, lib 0.4.3, server 0.6.1, native 1.0.0, db 0.2.1, mcp 0.1.6, create-dobby-kit 0.4.8, cli 1.0.0, test 1.0.0, ai 0.5.1, payments 0.1.1, config 1.0.0, spec 1.0.0, tokens 0.4.1.

- React 19.3.1, the AI SDK (`ai` 7.0.176, `@ai-sdk/react` 4.0.180), the MCP SDK 2.4.0, OpenTelemetry API 1.10, Radix (checkbox, dropdown menu, popover, tooltip), TanStack Query 5.108 and Table 9.3, Tailwind 4.3.5, lucide-react 1.74, react-day-picker 10.0.2, Fumadocs 16.19.4 and dev tooling. Scaffolded apps get the same versions.
- Held back because they broke here: recharts 3.11 (chart types), Biome 2.6 (reformats code, new rule), Hono 4.13.19 (server declaration types too large to emit). Majors (postgres 4, happy-dom 21, @tanstack/react-hotkeys 0.27, @ui-sdk beta.6) are separate.

### all packages: one zod 4 range

Released in ui 0.5.0, lib 0.4.3, server 0.6.1, native 1.0.0, db 0.2.1, mcp 0.1.6, create-dobby-kit 0.4.8, cli 1.0.0, test 1.0.0, ai 0.5.1, payments 0.1.1, config 1.0.0, spec 1.0.0, tokens 0.4.1.

- Every package's zod peer and dev range is now `^4.6.7` (was a mix of `>=4.0.0`, `>=4.2.0`, `^4.0.0` and `^4.6.5`), and scaffolded apps ask for the same. `>=4` no longer admits a future zod 5. A test in `signet-config` fails if any range drifts or the lockfile resolves more than one zod.

### create-signet-app: quieter first install and lint

Released in create-dobby-kit 0.4.8.

- Generated `biome.json` points `$schema` at the installed Biome's own schema, so `lint` no longer asks you to run `biome migrate` when a newer Biome 2.x installs.
- With `--pm npm`, the generated `package.json` allows esbuild's install script (`allowScripts`), so npm 11 no longer warns about it, and a future npm that blocks unreviewed scripts still builds.

### signet-server: `./mcp` loads without hono

Released in server 0.6.1.

- `@dapplelight/signet-server/mcp` no longer imports `./http/validate` at runtime, so it loads when the optional `hono` peer is absent. This fixes `npx @dapplelight/signet-mcp` and `bunx @dapplelight/signet-mcp`, which crashed on start with "Cannot find package 'hono'".

### create-signet-app: one quickstart

Released in create-dobby-kit 0.4.8.

- The README and the docs now use one quickstart everywhere: `create-signet-app my-app --template full`, then install and `run dev`, at `http://localhost:5173`. The docs gain a Getting started path (Installation, Project structure, First component, First API route, Deploy).

### signet-ai: 0.5.0 publishes ./otel

Released in ai 0.5.0.

- `./otel` (AI usage to OpenTelemetry spans) was added without a version bump, so npm did not have it. 0.5.0 publishes it. No breaking change.

### signet-server: 0.6.0 publishes the observability exports

Released in server 0.6.0.

- `./http/observability`, `./observability/trace`, `./observability/request-log` and `./observability/health` were added without a version bump, so npm did not have them. 0.6.0 publishes them. No breaking change; `@dapplelight/signet-mcp` now depends on `^0.6.0`.

### signet-ui: 0.4.0 publishes blocks and the cost dashboard

Released in ui 0.4.0.

- `./blocks/*` (nine page-level blocks, copied in with `signet add block <name>`) and `./screens/cost-dashboard` were added without a version bump, so npm did not have them. 0.4.0 publishes them. No breaking change.

### create-signet-app: --describe, a whole-app plan from one sentence

Released in create-dobby-kit 0.4.8.

- New `--describe "<sentence>"`: picks the template (`web`, `api` or `full`) and theme from the sentence, scaffolds, then writes `PLAN.md` (pages with their block commands, components, modules and data; data models; recipes; build order; the `signet check` to run after each page) and `AGENTS.md` (follow the plan one page at a time). No LLM call: the same sentence gives the same files. An explicit `--template` or `--theme` wins. Without `--describe` nothing changes.
- create-signet-app now depends on `@dapplelight/signet-mcp`, for `plan_page` and the blocks index.
- signet-mcp: no longer private, and exports `./plan` (`planPage`) and `./generated` (`INDEX`).

### signet-cli: signet check

Released in cli 1.0.0.

- New `signet check`: the verify loop for agent-written code. It runs `tsc --noEmit`, Biome and Signet's conventions (`env-module-scope`, `error-handler`, `raw-colour`), then the conformance suite with `--api <url>` and screenshots plus axe at 390 and 1280 px with `--pages <path...>`. It prints a summary or, with `--json`, a findings list (`file`, `line`, `rule`, `level`, `message`, `fix`) and exits 1 on any error.

### mcp: plan_page tool

Released in mcp 0.1.5.

- New `plan_page({ description, target? })`: describe a page in words and get a file plan. It returns the block to add (with its `signet add block` command), the components it uses, server modules, the matching recipe, the data the page needs and the files to create, each with a one-line purpose. `target` is `web` (default), `api` or `full`. It ranks the blocks, recipes and server exports by words only: no LLM call, and the same description gives the same plan.

### create-signet-app: observability in the full template

Released in create-dobby-kit 0.4.8.

- The full template can turn on request logs, a span per request and `/health/live` and `/health/ready` with `OBSERVABILITY=on` (`traceMiddleware`, `requestLog`, `healthRoutes` and the logger `mixin`, wired through `createApp`'s new `observability` option). It is off by default: with the variable unset, the routes and log output are unchanged and there is no `/health`.
- New guide "Trace a Request Across Logs, Sentry and Spans", linking logs, Sentry and spans by `traceId`, Workers tracing (otel-cf-workers and Cloudflare native), AI cost, health and what is never recorded. The observability package pages now point to it, and the `skipPaths` examples use `/health/live` and `/health/ready`.

### server: observability/health routes

Released in server 0.6.0.

- New `./observability/health` with `healthRoutes({ checks, timeoutMs? })`, a Hono app for load balancer probes. `GET /live` always returns 200. `GET /ready` runs every check in parallel with a per-check timeout (default 2000 ms) and returns 503 when any check returns false, throws or times out. The body holds only `ok` and one boolean per check, never error text. Takes config and never reads env. Nothing existing changes.

### signet-cli: conformance command

Released in cli 1.0.0.

- New `signet conformance <baseUrl>` runs the Signet wire-contract cases against a live backend, prints one `pass` or `fail` line per case and exits 1 when any fails. Flags: `--auth-prefix`, `--ingest`, `--sessions`, `--json-path`, `--json`.
- signet-spec: `/spec/v1/index.json` lists every file under `/spec/v1/` with its URL and description. `bun run gen` writes it.

### signet-ui: CostDashboard screen

Released in ui 0.4.0.

- New `./screens/cost-dashboard` with `CostDashboard`, `DEFAULT_COST_LABELS` and types, for the data of signet-server's `observabilityAdminRoutes` cost endpoints: a spend-over-time chart with cache savings, spend by model, top spenders (hashes as given), global cap usage bars (primary under 80%, amber from 80%, red at 100%) and tiles for spend, cache saved and top model. Give it `data` or a `fetcher(days)` (which also drives Retry); text comes from `labels`, and rows carry `data-slot` plus `data-model`, `data-subject` or `data-period`. Needs the optional peer `recharts`, so it is not in the barrel. Nothing existing changes.

### signet-ui: auth, onboarding, pricing, checkout and error page blocks

Released in ui 0.4.0.

- New `./blocks/auth-page`, `./blocks/onboarding`, `./blocks/pricing`, `./blocks/checkout-summary`, `./blocks/empty-page` and `./blocks/error-page`: whole pages with `labels`, `classNames`, `data-block` / `data-slot` hooks and `ready` / `loading` / `error` states. Back-end calls come in as callbacks (`onRequestCode`, `onVerify`, `onPay`), so a block holds no provider logic. `signet add block <name>` copies them.

### spec: conformance cases and runner

Released in spec 0.1.0.

- New `conformance/cases.json` (also served at `/spec/v1/conformance-cases.json`): language-neutral request and expected-response cases for the error envelope, analytics ingest, client login and session routes.
- New `./conformance` export: `runConformance({ baseUrl, authPrefix, ingestPath, jsonPath, fetch? })` runs them with `fetch` alone and returns `{ passed, failed, results }`.

### signet-db and signet-server: AI spend ledger and cost admin routes

Released in db 0.2.1, server 0.6.0.

- signet-db `./ai-spend`: `createAiSpend` keeps an optional dated ledger. New `aiSpendLedger()` table (SQLite and Postgres) with one row per UTC day, model, scope and subject (`units`, `calls`, `cacheSavedUnits`), passed as `tables.aiSpendLedger`. `record(subject, units, at?, { model?, cacheSavedUnits? })` upserts the day rows, and `onUsage` keeps the report's `model` and `savedUsd`. New `series`, `byModel`, `topSpenders` and `prune`; `retentionDays` (default 400) prunes old rows. Raw user and org ids are never stored: the subject is `hashSubject(id)`, SHA-256 hex by default. Migration: create the new table only; past spend is not backfilled. The caps API is unchanged, and the ledger is off without the table.
- signet-server: new `./http/observability` with `observabilityAdminRoutes({ spend, authorize, actor? })`: admin-only `GET /cost/series`, `/cost/by-model`, `/cost/top` and `/cost/cache-savings`, in the same error envelope as `aiSpendAdminRoutes`. Subjects appear only as their hash.

### signet-spec: machine-readable theme contract

Released in spec 0.1.0.

- New `schemas/contract.json` (also at `/spec/v1/contract.json`): the 78 required and 16 optional theme CSS variables from `signet-tokens`' CONTRACT.md as `{ version, required, optional }`, each entry `{ name, group }`. Generated by `bun run gen`; a test fails when it drifts from CONTRACT.md.

### spec: OpenAPI document for the auth routes

Released in spec 0.1.0.

- New `@dapplelight/signet-spec/openapi/auth.openapi.json` (also served at `/spec/v1/auth.openapi.json`): OpenAPI 3.1 for `sessionRoutes` and `clientLoginRoutes`, including the PKCE, token, device-flow and revoke routes and their OAuth error shape. A test checks every response of the real routes against it.

### signet-ai: usage to spans and spend

Released in ai 0.5.0.

- New `./otel`: `otelUsage()` puts `gen_ai.*` token attributes, `signet.cost_usd`, `signet.cache_hit` and `signet.saved_usd` on the active OpenTelemetry span (the budget key only with `includeKey`). `onUsageAll(...hooks)` runs several `onUsage` hooks, each isolated. `spendUsage({ spend, subject })` records each call's cost per user or org in the spend ledger.
- `@opentelemetry/api` is an optional peer; without an SDK registered `otelUsage` does nothing. No exporter is included. If you bundle `./otel` (esbuild, wrangler, Vite), install `@opentelemetry/api` or mark it external, since the bundler resolves it at build time.

### signet-ui: page blocks

Released in ui 0.4.0.

- New `./blocks/analytics-dashboard`, `./blocks/list-detail` and `./blocks/settings`: whole pages built from signet-ui components, with `labels`, `classNames`, `data-block` / `data-slot` hooks and `ready` / `loading` / `error` states. Each folder has a `block.json` (name, description, files, deps).
- `signet add block <name>` (signet-cli) copies a block and the components it uses into an app. The registry build fails when a `block.json` does not match what the block imports.

### spec: analytics ingest and webhook delivery schemas

Released in spec 0.1.0.

- New `./analytics`: `analyticsIngestRequestSchema`, `analyticsIngestResponseSchema`, `analyticsIngestErrorSchema` and `trackedEventSchema`, with the limits of the ingest route (50 events, 64-character names, 20 props, id pattern `^[A-Za-z0-9_.:-]{1,64}$`).
- New `./webhooks`: `webhookBodySchema`, `webhookHeadersSchema`, `webhookOutboxMessageSchema` and `webhookDeliverySchema`.
- New generated files under `schemas/` and `/spec/v1/`: `analytics-ingest-request.schema.json`, `analytics-ingest-response.schema.json`, `tracked-event.schema.json` and `webhook-delivery.schema.json`. Existing files are unchanged.

### signet-spec: new package with the error envelope and error-code schemas

Released in spec 0.1.0.

- New `@dapplelight/signet-spec` (peer: `zod`). `./error` has `errorEnvelopeSchema`, `ERROR_CODE_STATUS` (every `ERROR_CODES` entry from signet-lib mapped to its default HTTP status), `ErrorCode` and `errorCodeSchema`. `./schemas/*.json` ships `error-envelope.schema.json` (JSON Schema 2020-12) and `error-codes.json`, both generated from the Zod source with `"specVersion": "v1"` and served at `/spec/v1/` on the docs site.
- signet-server's `ERROR_ENVELOPE_SCHEMA` is unchanged; a test now fails if it disagrees with the spec package's schema.

### server: request tracing and request logs

Released in server 0.6.0.

- New `./observability/trace`: `traceMiddleware` starts one OpenTelemetry server span per request (method, route pattern, status, errors recorded and rethrown, incoming `traceparent` honoured), with `withSpan` and `traceContext`. It uses only `@opentelemetry/api`, now an optional peer, and is a no-op without it or without an SDK.
- New `./observability/request-log`: `requestLog` logs `request.started`, `request.completed` and `request.failed` with method, route, status, `durationMs`, `reqId` and `traceId`, and marks slow requests with `slow: true`.
- `createLogger` takes a `mixin` function whose fields are added to every line. Default off; output is unchanged without it.
- `SentryScope.traceId` is sent as the `trace_id` tag.

### signet-mcp: recipes install signet-db

Released in mcp 0.1.5.

- Recipes that use `@dapplelight/signet-db` (collaboration, webhooks, monetisation, AI spend, experiments, store admin, checkout funnels) now list it in their install line; it is published, the old comments saying it was private were stale.

### mcp: component examples are no longer cut off

Released in mcp 0.1.5.

`get_component` examples stopped after 16 lines, so longer ones (Chart, Alert Dialog and others) ended mid-component. They now run to the closing tag.

### ui: SkipLink

Released in ui 0.3.5.

- `SkipLink` (from `skip-link`): a "Skip to content" link, hidden until focused with Tab, that jumps to `#main` (or `target`). Label comes from `useLabels().skipToContent`.

### create-signet-app: skip link in the web template, missing label keys

Released in create-dobby-kit 0.4.7.

The root layout renders `SkipLink` first and gives `<main>` `id="main"`. `src/locales/en.json` gains the `signet` keys SchemaForm and SkipLink use (`submit`, `addItem`, `removeItem`, `chooseOption`, `skipToContent`). Needs `@dapplelight/signet-ui` ^0.3.5.

### mcp: scaffold_files includes the template's skip link

Released in mcp 0.1.5.

### ui: SchemaForm, a form drawn from a zod schema

Released in ui 0.3.5.

`@dapplelight/signet-ui/components/schema-form`: `<SchemaForm schema={Expense} onSubmit={save} />` renders every field with Signet's own controls (text, textarea, number, date, switch, select, nested objects and lists), wires labels, descriptions and errors through `Field`, and validates with the schema. Built on AutoForm's TanStack Form adapter.

- Customise a field in the schema with `fieldConfig` from `@autoform/zod` (label, description, control type, order, input props), or replace a control type for the whole form with `formComponents`; every part has a `data-slot`.
- `onSubmitError={(error, form) => applyServerErrors(form, error)}` puts signet-server's 422 field errors under their fields.
- Submit / add / remove text comes from `LabelsProvider` (`submit`, `addItem`, `removeItem`, `chooseOption`).
- Optional peers, only for apps that use it: `@autoform/react` ^5, `@autoform/zod` ^6, `@tanstack/react-form` ^1, `zod` ^4.

### ui: shortcuts in the command palette, and a phone sheet for CommandDialog

Released in ui 0.3.3.

- `ShortcutCommands` (from `shortcuts`): every described single-key shortcut becomes a palette item, one group per `meta.group`, with its keys shown; choosing one runs it. Drop it inside a `CommandList`. Sequences ("G then I") stay in the `?` overlay.
- Shortcuts registered with `enabled: false` are no longer listed in the `?` overlay.
- `CommandDialog` opens as a bottom sheet on phones (85% height, list fills it). Desktop is unchanged.

### create-signet-app: Signet's built-in component text goes through i18n

Released in create-dobby-kit 0.4.6.

The web template wraps the app in `SignetLabels` (`src/components/signet-labels.tsx`), which feeds ui's `LabelsProvider` from `t()`. Every word Signet's components say by themselves ("Close", "Search…", table headers, aria labels) is now in `src/locales/en.json` under `signet`, next to the app's own text. Needs `@dapplelight/signet-ui` ^0.3.2.

### mcp: scaffold_files includes the template's SignetLabels

Released in mcp 0.1.5.

### mcp: scaffold_files includes the web template's PWA and i18n dependencies

Released in mcp 0.1.5.

`scaffold_files` for the web template now lists the same dependencies as `create-signet-app`, so its `package.json` matches a real scaffold again.

### create-signet-app: web template ships i18n (i18next)

Released in create-dobby-kit 0.4.5.

New web apps keep every string in `src/locales/en.json` and read it with `useTranslation()` (`i18next` + `react-i18next`, app dependencies; Signet's own packages stay library-free). The browser language picks the file, English is the fallback, and `?pseudo=1` in dev shows accented, padded text so missed strings and cut-off text stand out in review screenshots. A new language is a new JSON file plus one line in `src/lib/i18n.ts`.

### create-signet-app: PWA update applies only when every tab is hidden

Released in create-dobby-kit 0.4.5.

Activating a new service worker reloads every open tab, so a background tab applying the update reloaded the one in use. A hidden tab now asks the worker, which applies the update only when no window of the app is visible; the last tab to go to the background applies it.

### ui: LabelsProvider, so apps can translate the words components say by themselves

Released in ui 0.3.2.

Text that Signet's components show without being passed it ("Close", "Something went wrong", "Search…", table headers, aria labels…) now comes from `useLabels()`, English by default. Wrap the app once to swap them with any i18n library:

```tsx
<LabelsProvider labels={{ close: t("close"), somethingWentWrong: t("error.title") }}>
```

Unset keys stay English, nested providers merge, and a component prop for the same text (for example `DataTable`'s `emptyMessage`) still wins. Nothing changes for apps that don't use it. Exports: `LabelsProvider`, `useLabels`, `defaultLabels`, `Labels`.

### lib: offline outbox, sync conflict rules, IndexedDB storage

Released in lib 0.4.2.

- `@dapplelight/signet-lib/offline`: `createOutbox<T>({ storage })` saves work done offline and `flush(send)` sends it on reconnect, keeping failures. Runs on any `StorageAdapter`. Where `navigator.locks` exists, tabs and the service worker sharing a key take turns, so an item is sent once per flush; `send` should still be safe to repeat for the same `id`.
- `@dapplelight/signet-lib/sync`: hybrid logical clock (`tick`, `receive`, `compareHlc`) and `apply(row, change, { guarded })`: per-field last-write-wins, guarded fields (amounts, dates) keep every edit on the row and `conflictOf(row, field)` gives the same open `Conflict` (`shown` plus `others`) in any arrival order. A person's pick is a `set` with `resolve` listing the values they saw (an older edit they never saw stays in the conflict). Retries, however late, change nothing. Edit-after-delete is flagged (`deletedButEdited`). Tested over 2000 random two-device sessions and every order of three.
- `indexedDbStorage()` in `/storage`: larger than localStorage and reachable from a service worker. Adds its store to an existing database (if another open connection blocks that upgrade it rejects with a clear error rather than hanging, and the next call retries), and writes resolve only once the transaction commits (a full disk rejects). No new dependency.

### create-signet-app: web template is an installable PWA

Released in create-dobby-kit 0.4.5.

The web template now builds a service worker with `vite-plugin-pwa` (injectManifest) and Workbox, added as template dev dependencies only:

- precaches the built app and serves `public/offline.html` when a page load has no network; `/api/*` always goes to the network, so nothing private is cached
- checks for a new deploy when the app returns to the foreground and every 30 minutes, shows a "Reload" toast, and applies the update by itself the next time the app is in the background
- handles web push (`{ title, message, url, tag }`) and opens the URL on click
- `manifest.webmanifest` with the app name; add icons under `public/` and list them in `vite.config.ts`

Nothing runs under `bun run dev`; only built or previewed apps register the worker.

### tokens: finance theme drops product category colours

Released in tokens 0.4.0.

`finance.css` no longer defines `--cat-needs`, `--cat-wants`, `--cat-investments`, `--cat-income`, `--cat-transfer` or their `--color-cat-*` utilities. Those are an app's budgeting vocabulary, and Signet carries no business logic: define them in your app's CSS. The theme keeps the optional money slots (`--money-credit`, `--money-debit`, `--money-transfer`). Breaking for apps that used `bg-cat-*` / `text-cat-*`, hence 0.4.0.

### create-signet-app: desktop template (Tauri v2)

Released in create-dobby-kit 0.4.2.

- New `--template desktop`: a Tauri v2 desktop and menu-bar app. React + Vite webview with Signet's UI and tokens (`--theme`, dark mode), a tray icon that toggles a small window, and a main window that hides to the tray.
- Sign-in is authorization code + PKCE (S256) through the system browser and a one-shot loopback listener in Rust, against signet-server's `clientLoginRoutes`. Tokens go through `createSession` with `tauriStorage` over the official store plugin; the API client is bearer-only (`credentials: "omit"`) with `tokenEndpointRefresh`.
- Official Tauri plugins only (opener, store). The window capability is least privilege, and the identifier is a placeholder (`com.example.<app>`) to replace before shipping.
- The template ships its own CI workflow that lints, typechecks and tests, then builds installers on macOS, Windows and Linux. The Rust is verified there; Signet's tests cover the webview, config and capabilities, not cargo.

### create-signet-app: `--template extension` scaffolds a Chrome MV3 extension

Released in create-dobby-kit 0.4.2.

`create-signet-app my-ext --template extension` writes a Manifest V3 extension:
a popup, an options page (React, `signet-ui`, a `signet-tokens` theme with dark
mode) and a background service worker, built by plain Vite with no extension
plugin. Sign-in is authorization code + PKCE through `chrome.identity.launchWebAuthFlow`
against `clientLoginRoutes`; tokens are kept with `createSession` and
`chromeStorage()`, and API calls go through `createApiClient` with bearer tokens
and `tokenEndpointRefresh`. The README covers loading it unpacked and registering
the client id and `https://<extension-id>.chromiumapp.org/` redirect URI on the server.

### signet-lib: `StorageAdapter.watch`, so a session follows other windows and workers

Released in lib 0.4.2.

- `StorageAdapter` gains an optional `watch(key, cb)` returning an unsubscribe. `chromeStorage` implements it with `chrome.storage` `onChanged`, `webStorage` with the window `storage` event (other tabs), and `tauriStorage` with the injected store's `onKeyChange` when it has one. Memory and file storage have none.
- `createSession` uses it: a sign-in, refresh or sign-out in another context (an extension's service worker, a second window) updates `get()`, `token()` and `subscribe()` listeners. Echoes of its own writes are ignored.

### signet-lib: storage adapters, bearer sessions, platform-free imports

Released in lib 0.4.2.

- New `./storage`: `StorageAdapter` (async `get`/`set`/`remove` of strings) with `memoryStorage()`, `webStorage()` (localStorage), `chromeStorage()` (MV3 `chrome.storage.local`, typed by shape) and `tauriStorage(store)` (an injected plugin-store `Store`). No backend is looked up until first use.
- New `./storage/file`: `fileStorage(path)`, a 0600 JSON file for Node/Bun CLIs, on its own path so browser bundles never pull in `fs`.
- New `./session`: `createSession({ storage, refresh })` keeps access and refresh tokens with `get`/`set`/`clear`/`subscribe`, and exposes `token` and `refresh` for the api client. `tokenEndpointRefresh(url, clientId)` and `fromTokenResponse()` talk to an OAuth token endpoint such as signet-server's `clientLoginRoutes`.
- `createApiClient` and `createRpcClient` take `token` (sent as `Authorization: Bearer`) and `refresh` (one refresh-and-retry on a 401). Without them nothing changes, so cookie auth works as before.
- Every export path is tested to import with no `window`, `document`, `localStorage`, `navigator` or `chrome`, so the package loads in a service worker, a Tauri webview, a Bun CLI and React Native.

### server: publish Phase 2 and 3 exports

Released in server 0.6.0.

signet-server 0.5.0, signet-ui 0.3.0, signet-lib 0.4.0, signet-tokens 0.3.0, signet-ai 0.4.1 and signet-db 0.2.0 (needs signet-lib 0.4 for ./webhooks) publish the export paths that landed on main without a version bump. create-signet-app 0.4.1 points its templates at these versions; 0.4.0 scaffolded apps that imported `signet-server/auth/otp` and other paths missing from npm. CI now fails when a package's export paths differ from npm for the same version.

### signet-server: bearer sign-in for extensions, desktop apps and CLIs

Released in server 0.6.0.

- New `./auth/client-login`: authorization code with PKCE (S256 only) for extensions and desktop apps, and the RFC 8628 device code flow (`authorization_pending`, `slow_down`, `expired_token`) for CLIs. Both issue a short-lived access token (a stored-session token, 15 minutes by default) and an opaque refresh token that is single use, rotated on every refresh, and revokes the session when a used one comes back. Each sign-in is a stored session, so it shows in "your devices" and can be revoked there. Codes are hashed at rest, single use, short-lived and compared in constant time; device starts are rate-limited per IP and approvals per user. Redirect URIs are matched exactly, except that a portless loopback entry matches any port (RFC 8252).
- `./auth/hono`: `clientLoginRoutes({ trust, ... })` (which proxy to believe for client IPs, as in `rateLimit`; it throws at setup without one, and `"none"` makes every caller share one device-start limit) mounts `GET /authorize`, `POST /token`, `POST /device/code`, `POST /device/approve` and `POST /revoke`. `requireStoredSession({ bearer: true })` also accepts `Authorization: Bearer <access token>`, so one route serves the web cookie and every other client.

### create-signet-app: `--template cli`

Released in create-dobby-kit 0.4.2.

- New `cli` template: a Bun CLI that signs in through signet-server's device code flow (`login`, `logout`, `whoami`), keeps tokens in a 0600 file under the OS config dir via `createSession` and `fileStorage`, and compiles to one binary with `bun build --compile`. Ships a CI matrix that builds a binary per OS on tags, and a unit-tested poll loop that honours `interval`, `slow_down`, `authorization_pending` and `expired_token`. Colour comes from `@dapplelight/signet-tokens/ansi` and respects `NO_COLOR` and pipes. No CLI framework: `node:util` `parseArgs` only.

### signet-tokens: React Native guide, `nativeTheme` takes `useColorScheme()` as is

Released in tokens 0.4.0.

- `nativeTheme(name, scheme)` now accepts `null` and `"unspecified"` (anything but `"dark"` is light), so `nativeTheme("editorial", useColorScheme())` typechecks. The README has an Expo / React Native section.

### signet-tokens: `./native` and `./ansi`

Released in tokens 0.4.0.

- New `./native`: every theme's tokens as plain JS for React Native (`nativeTheme(name, mode)`, `NATIVE_THEMES`, `THEME_NAMES`), with colours as `#rrggbb` or `rgba()` strings and radii, spacing and font sizes as numbers. Generated from the theme CSS by `bun run gen:native`; the test fails when the committed data drifts from the stylesheets or a theme leaves a CONTRACT.md colour unresolved.
- New `./ansi`: `ansi(name, { mode, depth })` gives `fg`/`bg` painters per token in truecolor or the nearest xterm 256 colour, with translucent tokens flattened onto the background. `nearest256`, `ansiCode` and `RESET` are exported too.

### release: signet-db and signet-payments publish from CI

Both packages now have a Trusted Publisher and are in the release order, so
the release workflow publishes signet-db 0.1.0 and signet-payments 0.1.0, then
create-signet-app 0.4.0 (npm has 0.3.0 from before the full template existed),
whose full template installs them. PUBLISHING.md's first-release steps use
`npm trust` before the first version instead of a hand publish.

### signet-db: pricing experiments on placements

Released in db 0.1.0.

- `createOfferings(db, { ..., experiments })`: a placement can run a pricing
  experiment (`setPlacement(p, { ..., experiment })`) whose variants serve
  offerings or pinned versions (`value: { offering, version? }`; no value is
  the placement's own). `current(placement, audience, subjectId)` assigns
  sticky through `createExperiments`, records the exposure, and returns
  `experiment: { key, variant, reason }`.
- New `./pricing`: `createPricing(db, { tables, offerings, experiments })`
  with `readout(key)` (per variant: conversion with lift and z-test, trial
  conversion, revenue and revenue per exposed user from the customer
  timeline, followed through identity merges, and an LTV estimate from
  observed churn) and `rollout(key, variant)` (the winner's offering becomes
  the placement's offering and the experiment stops). `pricingReadout` is the
  same math as a pure function.
- Migration: `placements` has a new nullable `experiment` column. On an
  existing database run `ALTER TABLE placements ADD COLUMN experiment text`.

### signet-server: pricing experiment routes

Released in server 0.5.0.

- `monetisationRoutes`: `GET /offerings/:placement` (and the impression and
  redeem routes) pass the subject so a placement's pricing experiment assigns
  and records the exposure.
- `monetisationAdminRoutes({ pricing })`: `GET /pricing/:experiment` (the
  readout) and `POST /pricing/:experiment/rollout` `{ variant }`, deny by
  default; `PUT /placements/:placement` takes `experiment`.

### signet-ui: experiment form, pricing readout and status admin

Released in ui 0.3.0.

- `screens/experiment-screens`: `ExperimentForm` (key, variants and weights,
  JSON value or offering picker, goal event, audience, start and stop) and
  `PricingExperimentResults` (per-variant offering, conversion, trial
  conversion, revenue per exposed user and an LTV estimate, one-click
  rollout).
- `screens/status-screens`: `StatusAdmin` with exported parts
  `MaintenanceForm`, `ComponentStatusList`, `IncidentForm` and
  `IncidentUpdateForm`: the maintenance switch with message and until,
  component statuses, and incidents opened, updated and resolved
  (append-only updates).

### signet-ui: RichTextEditor on Tiptap

Released in ui 0.3.0.

- `./components/rich-text-editor` is now built on Tiptap v3 instead of `document.execCommand`. New optional peer dependencies (all MIT): `@tiptap/react`, `@tiptap/pm`, `@tiptap/starter-kit`, `@tiptap/extension-mention`, `@tiptap/extension-link` (`>=3.34.0 <4`). Install them to use the editor.
- The props, the markdown value, the `@[Name](user:<id>)` mention tokens, the toolbar's ARIA, `labels`, `icons`, `className`/`classNames` and the `data-slot` parts are unchanged. Mentions now use Tiptap's suggestion API; pasted HTML is cleaned by the same allowlist as the value.
- `RichTextEditor` and its helpers leave the main barrel (like `chart`, an optional-peer component): import them from `@dapplelight/signet-ui/components/rich-text-editor`.

### signet-ui, signet-db, signet-server: data editing

Released in ui 0.3.0, db 0.1.0, server 0.5.0.

- signet-ui `./domain/csv-import`: `CsvImport`, a CSV import flow (file or paste, RFC 4180 parsing with quotes, escaped quotes, CRLF and BOM, column mapping with auto-match, zod validation per row, errors per cell, import of the valid rows, server errors per row from the import report). Exports `parseCsv`, `toCsv`, `autoMatch` and `validateRows`.
- signet-ui `./components/data-grid`: `DataGrid`, an editable grid on react-table and the Table parts: text, number, select, date and checkbox cells, keyboard navigation with one tab stop, range copy and paste as TSV, row selection, sort and resize, optimistic saves with an error per cell, virtualised rows. Also in the barrel.
- signet-ui `./components/rich-text-editor`: `RichTextEditor`, a contenteditable editor with no editor library (bold, italic, code, links, headings, lists, @mentions stored as signet-db mention tokens), whose value is allowlisted markdown; `RichTextContent` and `richTextToHtml` render it safely. Also in the barrel.
- signet-db `./import`: `bulkInsert(ops, table, rows, { key })`, chunked and idempotent bulk insert through a scope, with a per-row error report.
- signet-server `./http/sanitize`: `sanitizeMarkdown` and `isSafeLinkTarget`, a server-side sanitiser for stored rich text (raw HTML escaped, unsafe link targets removed).
- signet-mcp: an `add-data-editing` recipe.

### signet-db, signet-server, signet-ui: experiments, status page and maintenance mode

Released in db 0.1.0, server 0.5.0, ui 0.3.0.

- signet-db `./experiments`: `createExperiments` runs A/B/n tests on top of
  feature flags. Weighted variants with sticky assignment from the flags'
  `bucket` (no storage needed), exposure logging once per subject, conversions
  from `analyticsEvents()` goal events after exposure, and `results` with
  per-variant rates, lift and a two-proportion z-test against the control.
  Lifecycle `create` / `update` (draft) / `start` / `stop` / `rollout`. A
  variant's `value` is free JSON, so a placement can later serve an offering
  by variant. Tables: `experimentTables()`.
- signet-db `./status`: `createStatus` for a status page: components,
  incidents with appended updates, the maintenance switch and `summary()`.
  Tables: `statusTables()`.
- signet-server `./http/experiments`: `experimentRoutes` (assignment and
  exposure) and `experimentAdminRoutes` (create, edit, start, stop, results,
  roll out; deny by default).
- signet-server `./http/status`: public `statusRoutes` and
  `statusAdminRoutes` for components, incidents and maintenance.
- signet-server `./middleware/maintenance`: `maintenanceMode` answers 503
  with `Retry-After` and the envelope (`code: "MAINTENANCE"`), with a path
  allowlist and an `allow` callback for admins.
- signet-lib: new error code `MAINTENANCE` with default copy.
- signet-ui `screens/experiment-screens` (`ExperimentList`,
  `ExperimentResults`) and `screens/status-screens` (`StatusPage`).
- signet-mcp: recipe `add-experiments`.

### signet-db: web-to-app funnels

Released in db 0.1.0.

- New `./funnels`: `createFunnels(db, { tables, funnels, discounts, offerings, customers, entitlements, checkout, track?, grant?, onPaid? })`. A funnel is optional questions, a plan picker from an offering placement's priced web products, and the gateway's checkout. `start` prices the product and any discount on the server, creates a new anonymous customer and asks the gateway for exactly that amount under the session id. `applyEvent` grants the plan only on a verified `payment.captured` for the priced amount and currency, once; `refund.processed` ends the access. `redeem(sessionId, userId)` claims the session for one account (race-safe, idempotent for the same account) and merges the buyer in with `customers.merge`. URL discounts (`percentOff` or `amountOff`, `expiresAt`, `maxRedemptions` held atomically and given back for checkouts abandoned longer than `discountHoldMs`, default 1 hour, `plans`) are charged as a price override and recorded on the customer timeline as kind `discount`. Step views, purchase and redemption are analytics events `funnel:<key>:<step>`; `funnelSteps(def)` gives the drop-off steps.
- `funnelTables()` in `./columns/sqlite` and `./columns/pg`. `TimelineKind` gains `discount`.

### signet-server: funnel routes and redemption tokens

Released in server 0.5.0.

- New `./http/funnels`: `funnelRoutes` serves the hosted checkout page (questions, plan picker, Stripe Express Checkout for Apple Pay and Google Pay plus the Payment Element with Stripe.js loaded at runtime, Razorpay Checkout, redirect or form gateways; nonce'd script and strict CSP), its config, step events and checkout API, the session status with a redemption link once paid (only to the browser that started the checkout, by an HttpOnly cookie), and `POST /redeem` for the signed-in app user. `redemptionToken`, `readRedemptionToken` and `redemptionLink` sign expiring, purpose-bound tokens with key rotation.

### signet-lib: funnel error codes

Released in lib 0.4.0.

- `ERROR_CODES` and `DEFAULT_ERROR_COPY` gain `BAD_TOKEN` and `REDEEM_REFUSED`.

### signet-ui: funnel screens

Released in ui 0.3.0.

- New `./screens/funnel-screens`: `WebFunnel` (questions, `RemotePaywall` with the URL discount priced in, email and code), `ExpressCheckout` (Stripe's Express Checkout and Payment Elements, Stripe.js loaded at runtime), `FunnelRedemption` (waits for payment, then the app link and the code), `discountedOffering` and `loadScript`.

### signet-mcp: add-funnels recipe

Released in mcp 0.1.5.

- New `add-funnels` recipe: funnels and checkout, URL discounts, redemption, funnel analytics and routes, cut from the db and server READMEs.

### signet-db: subscription charts, offers, promotional entitlements, Apple refund requests

Released in db 0.1.0.

- New `./charts`: `createCharts(db, { tables: { customerEvents, chartAudiences?, offerings? }, products?, fx?, trialDays?, attributionDays? })`. `metrics({ from, to, store?, plan?, country?, offering?, audience? })` gives per UTC day and in total: MRR per currency (normalised to a month; a total in `fx.base` only with a rate for every currency), active subscribers and trials, new versus renewal revenue, refunds, new subscriptions, trials started and converted, churn, paywall impressions and conversions, plus `trialConversion`, `churnRate` and `paywallConversion`. One GROUP BY on SQLite, D1 or Postgres buckets the timeline by day; results with App Store prices say `approximate`. Saved filters: `saveAudience`, `audiences`, `removeAudience`. CSV: `csv(query)` or `chartsCsv(result)`.
- `monetisationTables()` adds `chartAudiences`, and `customerEvents` gains nullable `country` and `offering` columns and an `occurred_at` index. Add them in your next migration.
- Offers: `OfferingProduct.offers` takes free trials, intro and win-back offers (`{ id, type, days?, price?, eligibility?: { neverSubscribed?, lapsedDays?, once? } }`), validated on `publish`. `offerEligible(offer, history)` is the rule: never while subscribed, never-subscribed by default for trials and intro, lapsed at least `lapsedDays` for win-back, once per customer. `customers.withOffers(subject, offering)` cuts an offering to what that customer may see; `customers.redeemOffer(subject, offering, offerId)` claims one once (concurrent claims have one winner). Requests gain the `offer` kind.
- Promotional entitlements: `ent.grantPromotional(subject, plan, { actor, expiresAt })` and `ent.endPromotional`, a `promotional` source that lapses exactly at its expiry. `customers.grantPromotional(subject, { plan, days | expiresAt, note? }, { actor })` and `customers.endPromotional` also put it on the timeline (`promotional`, then `expiration`). The Customer Center treats it like a manual plan.
- Timeline: zero-amount or App Store FREE_TRIAL purchases are `trial`; App Store `CONSUMPTION_REQUEST` is `refund_request` (`isTrial` is exported). `record(e, { country })` stores the customer's country. `customers.logImpression(subject, { offering, version?, placement?, country? })` logs a paywall view, once per customer, offering and day, kept off the timeline.
- `customers.consumptionInfo(event)` builds the answer to a CONSUMPTION_REQUEST from the customer's data (delivery status, share of the paid period used, whether they had a trial), with hooks for each field. With no consent (`consumption.consented`) it returns `respond: false` and nothing is sent, as Apple requires.

### signet-payments: answer App Store CONSUMPTION_REQUEST

Released in payments 0.1.0.

- `appstore(...).sendConsumptionInfo(transactionId, body)` PUTs Send Consumption Information v2 (`/inApps/v2/transactions/consumption/{id}`). `checkConsumptionRequest` refuses a body Apple would reject: `customerConsented` other than true, an unknown `deliveryStatus`, a percentage outside 0 to 100000, a non-zero percentage when not delivered, or a percentage with `GRANT_PRORATED`. New types `ConsumptionRequest` and `ConsumptionDeliveryStatus`.

### signet-server: charts, offers and promotional grants in the monetisation routes

Released in server 0.5.0.

- `monetisationRoutes`: `GET /offerings/:placement` returns only the offers this customer may see (`customers.withOffers`); new `POST /offerings/:placement/impression` (204) and `POST /offerings/:placement/redeem` (`{ offerId }`, 409 `OFFER_REFUSED` with the reason).
- `monetisationAdminRoutes({ charts })`, deny by default like the rest: `GET /charts` and `GET /charts/csv` (`?from=&to=&store=&plan=&country=&offering=&audience=`, default the last 30 days), `GET/POST /audiences`, `DELETE /audiences/:id`, `POST /customers/:subject/promotional` and `DELETE /customers/:subject/promotional/:id`. `GET /requests?kind=offer` is accepted. New type `ChartStore`.

### signet-ui: subscription charts screen, offers on the paywall

Released in ui 0.3.0.

- New `./screens/subscription-charts`: `SubscriptionCharts` draws signet-db's chart result on the recharts chart parts. It shows summary tiles, then MRR per currency with the converted total, subscribers and trials, new and renewal revenue with refunds, churn and trial conversions, and paywall views against conversions. Filters for store, plan, country and offering, the audience picker, save as audience and the CSV link go out as callbacks. recharts is an optional peer, so the screen is not in the barrel.
- `RemotePaywall` shows the customer's first offer (`RemoteOffer`) in place of the static trial text and passes it to `onPurchase` as a fourth argument. New `onImpression` is called once per offering version. New `PromotionalGrantForm`. The timeline labels `trial`, `promotional` and `refund_request`.

### signet-mcp: add-subscription-charts recipe

Released in mcp 0.1.5.

- New recipe covering charts, offers, promotional entitlements and CONSUMPTION_REQUEST, cut from the db and server READMEs, with end-to-end checks.

### signet-lib: OFFER_REFUSED error code

Released in lib 0.4.0.

- `ERROR_CODES` and `DEFAULT_ERROR_COPY` gain `OFFER_REFUSED` (signet-server's offer claim, 409, with the reason in `details`).

### signet-server: abuse kit (bot checks, disposable email, AI spend routes)

Released in server 0.5.0.

- New `./abuse/captcha`: `captchaVerifier` for Cloudflare Turnstile and hCaptcha (plain `fetch` to siteverify, optional hostname and action checks) with a test mode that passes `CAPTCHA_TEST_PASS`, and `requireCaptcha` middleware for chosen routes. Refusals are 400 `CAPTCHA_REQUIRED`, 403 `CAPTCHA_FAILED`, 503 `CAPTCHA_UNAVAILABLE` (fails closed).
- New `./abuse/email`: `isDisposableEmail`, `disposableEmailChecker({ add, allow })`, `normalizeEmail` (plus-address and Gmail dots) and `blockDisposableEmail` middleware (400 `DISPOSABLE_EMAIL`). Subdomains of listed domains are blocked. Bundles a CC0 list of about 10,000 domains, regenerated by `scripts/disposable-domains.ts`.
- `errorHandler` turns signet-ai's `AI_BUDGET_EXCEEDED` into 429 `AI_SPEND_CAP_EXCEEDED` (with `Retry-After` when the error carries one) and `AI_BUDGET_STORE_FAILED` into 503 `AI_SPEND_UNAVAILABLE`, instead of a 500. This covers concurrent calls that all passed `requireAiSpend` before the ledger refused them.
- New `./http/ai-spend`: `requireAiSpend` (429 `AI_SPEND_CAP_EXCEEDED` naming the cap, with `Retry-After`) and `aiSpendAdminRoutes` (usage, top spenders, set and remove caps; deny by default).

### signet-db: AI spend caps

Released in db 0.1.0.

- New `./ai-spend`: `createAiSpend` with per-user, per-org and global caps per UTC day and month in cost units (micro-USD), counted in `usageCounters`. `spend.ledger` plugs into signet-ai's `createExtractor`; `spend.onUsage` records stream and chat spend. Admin caps live in the new `aiSpendCaps()` table (SQLite and Postgres) and win over the defaults.

### signet-ui: abuse screens

Released in ui 0.3.0.

- New `./screens/abuse-screens`: `CaptchaWidget` (loads Turnstile or hCaptcha, reports the token; test mode loads nothing) and `AiSpendAdmin` (spend against caps, top users and orgs, set and remove caps).

### signet-mcp: add-abuse-protection recipe

Released in mcp 0.1.5.

- New recipe covering bot checks, disposable-email blocking and AI spend caps.

### signet-lib: error codes for the abuse kit

Released in lib 0.4.0.

- `ERROR_CODES` and `DEFAULT_ERROR_COPY` add `CAPTCHA_REQUIRED`, `CAPTCHA_FAILED`, `CAPTCHA_UNAVAILABLE`, `DISPOSABLE_EMAIL`, `AI_SPEND_CAP_EXCEEDED` and `AI_SPEND_UNAVAILABLE`.

### Release: signet-db is public, ready for its first manual publish

`@dapplelight/signet-db` is no longer private, so it is at the same step as `signet-payments` in PUBLISHING.md ("A new package's first release"): CI builds and tests both, but does not publish them. The owner publishes 0.1.0 of each by hand and adds the npm Trusted Publisher, and a later change then adds both, together with `create-signet-app` (whose full template depends on them), to the release order, release-status and publish verification.

### signet-db: comments, mentions, activity timeline and version history

Released in db 0.1.0.

- New `./collab`: `createCollab(db, { tables: { comments }, records, orgs, people?, notify?, access?, describe? })` with `collabTables()` (`comments`, `recordVersions`) in `./columns/sqlite` and `./columns/pg`. Comment threads on any org record with replies, edit (`editedAt` marker) and soft delete; `@[Name](user:<id>)` mentions (`parseMentions`, `mentionToken`) kept only for org members and notified once per person per comment, however often it is edited; `mentionable(who, query)` for a picker; `timeline(who, ref)` merges the audit log and comments, newest first and cursor-paginated, each item with field `changes` and a `summary` ("Asha changed status to Done", `describeItem`); `versions`, `diff`, `restore` (a new version plus a `restore` audit entry) and `undo` (409 when `expected` is stale or the record changed outside its history). Deny by default: only tables in `records`, another org's record or a non-member is 404; restore and undo need `<record>:write`.
- `DbConfig.versions: { table, track }` turns on version snapshots per table: every `scoped`/`audited` insert, update and delete on a tracked table writes the next version of the row.

### signet-server: collab routes

Released in server 0.5.0.

- New `./http/collab`: `collabRoutes({ collab, userId })` mounts comments, the mention picker, the timeline, versions, diff, restore and undo in the request's tenant; 401 signed out, 404 across orgs. `mentionTemplates({ url })` is a `comment.mention` template (email and in-app, `mentions` category for preferences) and `notifyMentions(notifier)` sends it keyed by the mention, so nobody is told twice.

### signet-ui: collab screens

Released in ui 0.3.0.

- New `./screens/collab-screens`: `CommentThreads`, `MentionTextarea` (an `@` member picker that stores mentions by id), `ActivityFeed` with Load more, and `VersionHistory` with `VersionDiff`, Restore and Undo. Showcase page `screens-collab.html`.

### signet-mcp: add-collab recipe

Released in mcp 0.1.5.

- `recipe("add-collab")`: comments, mentions, timeline and version history from the db and server READMEs.

### signet-server: real-time channels

Released in server 0.5.0.

- New `./realtime`: `createRealtime({ authorize, limits, heartbeatMs, timeoutMs, typingMs, idleMs })`, one hub for every runtime. Channels per resource live under the connection's org (from `authenticate`, never the client), so one org never receives another's events; `authorize` denies by default. Presence (one entry per user with a tab count, `joined` / `left`, `typing` that clears itself, `editing`), heartbeat timeouts, resume after reconnect from a per-channel history (`since` with epoch and seq, `reset` when the gap is too old), a last-writer-wins shared state per channel with versions and a `conflict` notice to a writer that replaced a newer write, inbound size and rate limits and a slow-consumer close for backpressure. `hub.publish`, `hub.disconnect`, `hub.sweep`, `hub.presence`, `hub.state`.
- `realtimeOutbox(publisher)` delivers signet-db outbox rows on `REALTIME_TOPIC` as change events, with the row id as the event id. `sessionAuth({ verify, cookieName, orgs })` authenticates from the session cookie plus org membership; `admit` checks the handshake's `Origin` (same host unless listed in `origins`).
- New `./realtime/bun` (`bunRealtime`, on `Bun.serve` WebSockets), `./realtime/node` (`attachRealtime`: a small RFC 6455 server on `http.Server`'s upgrade event, no dependency, since Node ships only a WebSocket client) and `./realtime/cloudflare` (`realtimeRoom` Durable Object class, one object per org; `connectRoom`, `roomPublisher`).

### signet-ui: real-time hooks and components

Released in ui 0.3.0.

- New `./hooks/use-channel`: `createRealtimeClient` (reconnect with backoff and resume, heartbeat, duplicate-event drop, versioned state), `useChannel`, `usePresence`, `useRecordChanges`.
- New `./screens/realtime-screens`: `AvatarStack`, `EditingBadge`, `TypingIndicator` and `RecordChangedBanner`, with `DEFAULT_REALTIME_LABELS`. Showcase page `screens-realtime.html`.

### signet-mcp: add-realtime recipe

Released in mcp 0.1.5.

- New `add-realtime` recipe: transports, tenancy, outbox live updates, presence, shared state and the React hooks, cut from the server and ui READMEs.

### signet-db: offerings, customer timeline, identity merge and Customer Center

Released in db 0.1.0.

- New `./offerings`: `createOfferings(db, { tables, plans })`. Offerings are store and web products mapped to plans plus a remote paywall (title, subtitle, plans shown, highlighted plan, badge, trial text, button text); `publish` writes an immutable version (`key@version`, safe under concurrent publishes). Placements (`setPlacement`) serve an offering's latest or a pinned version, with audience overrides on country, platform and attributes (first match wins); `current(placement, audience)` resolves it. `plansFromProducts` builds entitlements' `billing.plans` from the products.
- New `./customers`: `createCustomers(db, { tables, entitlements, payments?, notify?, cancel?, retention? })`. `record(event)` puts signet-payments events on a per-customer timeline once (purchase, renewal, refund, cancellation, billing issue, grace period, expiration...); `timeline(subject)` adds the customer's payments and ledger totals. `anonymousId()` and `merge({ anonymousId, userId, orgId })` move an anonymous buyer's subscriptions, grants, payments, timeline and requests to the account once, refusing repeats into another account, other orgs, non-anonymous ids and non-members; `resolve(id)` follows merges. Customer Center: `overview` (plan, renewal date, manage link, retention offer), `cancel` (web gateways directly, stores by deep link), `acceptRetention` (once per customer), `requestRefund` (own payments only, once per payment) and `contactSupport`, both sent to the team through `notify`; `requests` and `setRequestStatus` for admins.
- `monetisationTables()` in `./columns/sqlite` and `./columns/pg`. `matchesRule` is exported from `./flags`.

### signet-payments: reassign a user's payments

Released in payments 0.1.0.

- `PaymentsStore.reassignUser(from, to)` (optional on the type; implemented by `memoryStore` and `sqlStore`) moves every payment of one user to another, for identity merges.

### signet-server: monetisation routes

Released in server 0.5.0.

- New `./http/monetisation`: `monetisationRoutes` (offering per placement and audience, anonymous ids, merge into the signed-in user, Customer Center: overview, timeline, cancel, retention, refund request, support) and `monetisationAdminRoutes` (publish offerings, set placements, any customer's overview and timeline, list and close requests; deny by default).

### signet-ui: monetisation screens

Released in ui 0.3.0.

- New `./screens/monetisation-screens`: `RemotePaywall` renders a server offering on the `Paywall` parts and hands the matching store or web product to your checkout (`plansFromOffering`); `CustomerCenter` (plan and renewal date, retention offer before cancel, store manage links, refund request, contact support); `CustomerTimeline` (admin history across App Store, Google Play and web, with ledger totals).

### signet-mcp: add-monetisation recipe

Released in mcp 0.1.5.

- New `add-monetisation` recipe: offerings and remote paywalls, customer timeline, identity merge, Customer Center and routes, cut from the db and server READMEs.

### signet-server: public API toolkit

Released in server 0.5.0.

- New `./http/openapi`: `openApiSpec(app, options)` builds OpenAPI 3.1 from the app's routes and their `zValidator` schemas (zod's `toJSONSchema`), with the error envelope as `#/components/responses/Error` on 400/401/default and `sessionCookie` / `apiKey` security schemes. `apiDoc({ summary, tags, response, responses, security })` adds per-route detail, `apiDoc(false)` hides a route. `serveOpenApi(app, options)` adds `GET /openapi.json` and `GET /docs` (`apiDocsHtml`: plain HTML, escaped, no script, no dependency).
- New `./http/cache`: `httpCache({ maxAge, private, vary, ... })` sets Cache-Control and Vary, adds an ETag and answers If-None-Match with a 304 that keeps the cache headers; `cachedResponse(c, { kv, freshSeconds, staleSeconds, varyBy }, render)` is a stale-while-revalidate response cache on any `KeyValue`; `cacheControlValue`, `mergeVary`, `etagMatches`.
- New `./http/webhooks`: `webhookRoutes({ webhooks, owner })`, admin routes for signet-db's outbound webhooks (endpoints, rotate secret, delivery log, redeliver).

### signet-db: outbound webhooks

Released in db 0.1.0.

- New `./webhooks`: `createWebhooks(db, { endpoints, deliveries })` with `webhookTables()` in `./columns/sqlite` and `./columns/pg`. Endpoints per user or org with their own secret (encrypted at rest with a db cipher), Standard Webhooks signatures, one outbox row per delivery so `drainOutbox` retries with backoff, a delivery log (status, attempts, response), `redeliver` with the same event id, and endpoints switched off after `disableAfter` failed attempts in a row. Endpoint urls must be https on a public host unless `allowPrivateUrls`; before each attempt the host is resolved (`node:dns/promises`, or a `resolveHost` override) and private, loopback, link-local, CGNAT, unique-local and IPv4-mapped addresses are refused. Redirects are never followed. `isPrivateAddress` is exported.

### signet-lib: webhook signatures

Released in lib 0.4.0.

- New `./webhooks`: `signWebhook`, `verifyWebhook` and `generateWebhookSecret` for Standard Webhooks (`webhook-id`, `webhook-timestamp`, `webhook-signature`), Web Crypto only; secret rotation and Svix headers supported.

### signet-ui: API screens

Released in ui 0.3.0.

- New `./screens/api-screens`: `ApiReference` renders an OpenAPI document's endpoints on Signet tokens; `WebhookDeliveryLog` shows deliveries with status filter, response details and redeliver.

### signet-mcp: publish-an-api recipe

Released in mcp 0.1.5.

- New `publish-an-api` recipe: OpenAPI and docs, outbound webhooks, signatures and HTTP caching, cut from the server, db and lib READMEs.

### signet-server: org settings no longer take a custom domain

Released in server 0.5.0.

- `PATCH /current` in `orgRoutes` now answers 400 when the body has `domain`, instead of dropping it and returning 200. `tenant()` matches the custom domain first, so a member who could set any host would decide the tenant for every request to it. Set it with `orgs.update` from an operator or verified-DNS flow.
- signet-ui `OrgSettings`: the custom domain field is gone, along with `domain` in `OrgSettingsValue` and the `domain`, `domainHint` and `invalidDomain` labels. Migration: stop passing those labels and stop sending `domain` from `onSave`.

### signet-db: audit trail for org writes

Released in db 0.1.0.

- `createOrgs` writes an `auditLog()` entry for org create and settings changes, member add, role change, remove and leave, custom role create, change and delete, and invite create, accept and revoke: actor, action, and before/after snapshots carrying the `orgId`. Never the invite token or its hash. Skipped when the db has no audit table.

### signet-db: organisations and tenant scope

Released in db 0.1.0.

- New `./orgs`: `createOrgs` for organisations (slug, custom domain, theme, brand colour), memberships with roles, role → permission sets with per-org custom roles, invites with expiring single-use tokens, and no-escalation and last-owner checks. `DEFAULT_ORG_ROLES`, `ORG_PERMISSIONS`, `defineRoles`, `hasPermission`, `canGrant`, `OrgError`.
- `orgTables()` in `./columns/sqlite` and `./columns/pg`: `organizations`, `memberships`, `invitations`, `orgRoles`.
- `scoped(db, { orgId })` and `scoped(db, { userId, orgId })`: org-scoped reads and writes, deny-by-default for tables without `orgId` (`NOT_TENANT_TABLE`, `CROSS_ORG_WRITE`).
- `defineAdmin`: `ctx.orgId` limits the admin API to one org; `tenant: true` requires it.

### signet-server: organisations and tenants

Released in server 0.5.0.

- New `./http/orgs`: `tenant()` middleware resolves the org from the custom domain, subdomain, route param, `x-org` header or switch cookie; `orgGuards()` gives `requireMember`, `requireRole` and `requirePermission` (401 / 404 for outsiders / 403); `orgRoutes()` mounts org switching, settings, members and invites on signet-db's `createOrgs`. `currentTenant`, `currentMembership`, `grants`, `orgCookie`.

### create-signet-app: organisations in the full template

Released in create-dobby-kit 0.4.0.

- Sign-up creates a personal org (owner). `tenant()` resolves the org from the switch cookie or `x-org` header, and from a custom domain or `<slug>.ORG_ROOT_DOMAIN` (new optional env). An org switcher in the app shell; `/org` settings and `/org/members` with roles and invite links; `/invite/$token` to accept (signed-out visitors sign in and come back). `/admin` stays the platform operator's view. Migration `0001_orgs`. API and browser tests cover a second org, an accepted invite, and 404 for another org.

### signet-ui: org screens

Released in ui 0.3.0.

- New `./screens/org-screens`: `OrgSwitcher`, `MembersList`, `InviteDialog`, `AcceptInvitePage` and `OrgSettings` (name, custom domain, theme, brand colour with a live `buildTheme` preview), shaped like signet-server's `orgRoutes`. Showcase demo: `screens-orgs.html`.
- `InviteDialog` takes `askEmail={false}` for apps with no verified email to bind an invite to.

### signet-db: durable workflows

Released in db 0.1.0.

- New `./workflows`: `defineWorkflow(name, async (step, input) => ...)` and `createWorkflows(db, { tables, workflows })`. Steps: `step.run` (memoised, retries with backoff), `step.sleep` / `step.sleepUntil`, `step.waitForEvent(name, { timeout })`, `step.approval({ approvers, timeout })`. Engine: `start`, `tick` (lease-claimed, safe across concurrent runners), `poll`, `get`, `list`, `sendEvent`, `approve` / `reject`, `pendingApprovals`, `cancel`, `prune`. Runs resume from the database after a restart.
- New `workflowTables()` in `./columns/sqlite` and `./columns/pg`.
- New error codes `STEP_FAILED` and `NONDETERMINISTIC`.

### signet-server: workflow routes

Released in server 0.5.0.

- New `./http/workflows`: `workflowRoutes({ workflows, subject, isAdmin?, canStart? })` for signet-db's durable workflows: start, run status and step history, send event, approve/reject an approval step, cancel, an admin list of runs and the caller's approval inbox. Takes the engine structurally; no signet-db dependency.

### signet-ui: workflow screens

Released in ui 0.3.0.

- New `./screens/workflow-screens`: `WorkflowRunTimeline` (status, what the run waits on, steps in order with retries and approval decisions, cancel) and `ApprovalInboxCard` (approve or reject with an optional reason), shaped like signet-db's workflow results. Demo: `screens-ops.html?screen=workflows` in the showcase.

### signet-mcp: workflows recipe

Released in mcp 0.1.5.

- New `add-workflows` recipe, cut from signet-db's "Workflows" and signet-server's "Workflow routes" sections.

### create-signet-app: full template uses the real admin and billing screens

Released in create-dobby-kit 0.4.0.

The full-stack template's Admin page is now signet-ui's `AdminPanel` (nav, toolbar with search and filters, server-driven table, pager, record sheet) over the template's `/api/admin`, and its Billing page is `BillingScreen` with `plansFromEntitlements(plans, PLAN_DISPLAY)`. Plans move to `api/plans.ts`, shared by the API and the page; `GET /api/billing` now returns `{ subscription, usage }`. The Playwright smoke test checks that the admin table loads and that the plan picker marks the current plan before and after checkout.

### signet-ui: admin screen from the schema

Released in ui 0.3.0.

- New `@dapplelight/signet-ui/screens/admin-screens`: `AdminScreen`, an admin
  panel generated from signet-db's `defineAdmin` metadata, served by
  signet-server's `adminRoutes`. Table list; server-side sort, typed filters
  (`{ column: { op: value } }` chips), text search and cursor pages; a
  soft-deleted toggle; a record panel whose form is built from the column
  types (enum, boolean, number, money, date, JSON, text) with server field
  errors on the fields; create, bulk delete, row actions with confirmation,
  and the audit trail from an `auditLog()` table.
- `createAdminApi({ baseUrl, fetch, headers })` implements `AdminApi` over
  fetch; failures become `AdminApiError` with `fieldErrors`.
- Parts are exported (`AdminPanel`, `AdminNav`, `AdminHeader`,
  `AdminToolbar`, `AdminFilterButton`, `AdminTable`, `AdminRowActions`,
  `AdminPager`, `AdminRecordSheet`, `AdminRecordForm`, `AdminAuditTrail`)
  with `useAdmin()`; every string is in `DEFAULT_ADMIN_LABELS` and the
  `labels` prop; `className` on every part, `classNames` on the screen,
  `render` swaps part elements, `renderCell` / `renderField` replace cells and
  fields; the open table and record are controlled or uncontrolled.
- signet-mcp indexes `screens/` exports for `compose_component`.

### signet-ui: billing and growth screens

Released in ui 0.3.0.

- New `@dapplelight/signet-ui/screens/billing-screens`: `BillingScreen` and
  `Paywall`, plus `PlanPicker` (plan cards as one radio group, monthly /
  yearly with the saving, store builds hide web-only plans), `CurrentPlanCard`
  (status, `currentPeriodEnd`, source: App Store, Google Play or web),
  `RestorePurchasesButton`, `UsageMeters` (signet-db `Usage`, amber at 75%,
  red at 90%), `InvoiceList` (links to the GST HTML invoice) and `WalletCard`.
  `plansFromEntitlements` turns a `definePlans` object plus names and prices
  into the plan list; `formatMoney` formats minor units.
- New `@dapplelight/signet-ui/screens/growth-screens`: `WaitlistJoin` (place
  in line), `InviteAccept` (`acceptInvite` reasons in plain words),
  `ReferralCard` (code, copy, Web Share, stats), `OnboardingChecklist`
  (progress ring, next step), `FeedbackWidget` / `FeedbackForm` (kinds,
  optional stars) and `WhatsNew` (unseen count; opening marks seen).
- Same contract as the admin screen: theme tokens only, every string in
  `DEFAULT_BILLING_LABELS` / `DEFAULT_GROWTH_LABELS`, `className` on every
  part and `classNames` on composites, state as `data-*`, `render` to swap
  a part's element, controlled or uncontrolled selection and open state.
- Showcase: `screens-ops.html` demos every screen in every theme, with a bar
  to switch screen, theme and dark mode.

### create-signet-app: full-stack template, `--pm`, finance theme

Released in create-dobby-kit 0.4.0.

- `--template full`: a web app and its Bun + Hono API in one project. Typed
  client (`createRpcClient(hc<AppType>)`), SQLite through signet-db with
  drizzle-kit migrations (users and roles, audit log, entitlements, growth,
  privacy, and a kv table for sessions, codes, API keys, inbox and rate
  limits), phone one-time-code sign-in with stored sessions, and pages wired
  to signet-ui's auth, account, notification and privacy screens, plus billing
  (plans, fake checkout in development, Razorpay webhooks to entitlements) and
  admin (`defineAdmin` over the schema, by role). Ships API tests, a Playwright
  smoke test (sign-in → admin → billing) and a first-day README.
- `--pm bun|npm|pnpm` (default: the one that ran it, else bun) sets CI's
  install and run commands, the printed next steps and the README; pnpm apps
  get a `pnpm-workspace.yaml` approving esbuild's and workerd's build scripts.
- `--theme finance`.

### signet-ui: chart on recharts 3

Released in ui 0.3.0.

- `./components/chart` now targets recharts 3 (peer `>=3.8 <4`, the release that added the `useXAxisScale` / `useYAxisScale` hooks the bar shape uses), matching shadcn's current chart. Tooltip and legend content props are typed from recharts 3's `DefaultTooltipContentProps` and `DefaultLegendContentProps`; `ChartContainer` passes an `initialDimension` to `ResponsiveContainer`.
- Charts look exactly as on recharts 2 (before/after screenshots identical to the pixel in every theme, light and dark). `ChartContainer` gives each plain `<Bar>` a shape that keeps recharts 2's whole-pixel bar widths (recharts 3 rounds where 2 floored) and its full-precision corners, and styles recharts 3's axis tick labels with the theme's muted ink. Bars with their own `shape`, and charts with `barSize` / `maxBarSize`, are left to recharts.
- Migrating: upgrade the app's `recharts` to 3. Custom tooltip content that read `payload` or `label` from `TooltipProps` should take `TooltipContentProps`.

### signet-test: new package (private until published)

Released in test 1.0.0.

- New `@dapplelight/signet-test`: fake providers with the real interfaces,
  each recording its calls. Nothing reaches the network.
- `fakeGateway("razorpay" | "stripe" | "payu")`: the real signet-payments
  adapter over an in-memory server in each gateway's own formats. Covers
  checkout, capture, refunds, customers, subscriptions (renewals, failed
  charges, cancels), payouts and settlements, with signed lifecycle webhooks.
  `UNSUPPORTED` only where the gateway has no such API (PayU subscriptions
  and payouts). Failure injection (`fail("decline" | "unavailable" |
  "timeout")`), idempotency keys that replay like the gateways' (scoped per
  endpoint, safe under concurrency, rejected on a different body), `reset()`.
- `fakeAppStore` / `fakeGooglePlay`: signed transactions and notifications
  from test-generated keys for the real `appstore()` / `googleplay()`, with
  lifecycle helpers (subscribe, renew, grace period, billing retry / account
  hold, cancel, expire, refund, revoke) that keep the store APIs in step.
- Tests drive the real ledger and entitlements through every failure:
  duplicate and concurrent webhooks, out-of-order and stale events, timeouts,
  5xx retries, declines. Grants and bookings happen once.
- `fakeSenders` with an outbox for `createNotifier` (failures are real
  `NotifyError`s, permanent or transient); `fakeNotifyStore`, an in-memory
  `NotifyStore` on the fake clock; `fakeModel` on the AI SDK mock;
  `fakeClock`; `fakeFetch`.
- `./playwright`: `signInAs`, `seed`, and `expectAcrossThemes(page, name)`,
  which compares screenshots across the 3 themes × light/dark against stored
  baselines. `@playwright/test` is an optional peer.
- `./overlay`: `DevOverlay`, a dev-only panel (user, plan, entitlements,
  flags, theme switcher, outbox). Production builds resolve a stub through
  the `production` export condition; it also loads without a bundler and
  takes an explicit `enabled`.
- `./demo`: `createDemo` wires every fake (gateways, payments, senders,
  notify store, model) on a fake clock with seed data and `/__signet/*`
  routes, so an app runs fully offline; `reset` restores all of it.
- CI: a separate job runs the Playwright suite in Chromium against stored
  Linux baselines.
- signet-mcp: new `add-tests` recipe.

### signet-tokens: green, amber and primary text reach 4.5:1 on cards

Released in tokens 0.3.0.

- Light `--accent-green` is a shade darker: editorial (and finance) `#12833c` → `#117e3a`, cinematic `#0c847a` → `#0b7e75`. Green text on cards (`stat-strip` deltas, `trend-chip`, `amount`'s credit tone through `--money-credit`) measured 4.19–4.25:1 on `--bg-surface`; it is now 4.53:1. Dark themes are unchanged.
- The contrast test now checks `--accent-green` on `--bg-surface` and `--card`, so it fails if green text drops below 4.5:1 again.
- Light `--accent-amber` is a shade darker too: editorial `#986908` → `#926508`, cinematic `#b16105` → `#aa5d05` (4.21–4.23 → 4.51:1). Editorial `--primary` and `--ring` go from `#12833c` to `#117e3a`, so `text-primary` on cards passes (4.53:1); buttons and the focus ring shift by the same shade, and white on primary is 5.16:1. The contrast test checks amber and primary on `--bg-surface` and `--card` as well.

### signet-ui: amount, kanban and four hooks

Released in ui 0.3.0.

- New `./domain/amount`: `Amount` and `formatAmount`. Money in the locale's grouping (lakh/crore in Indian locales), the currency's own decimals, `minorUnits` (bigint-exact), `notation` "standard" | "whole" | "compact" (₹12.5L, ₹1.2Cr, $1.3M), Intl `signDisplay`, and `tone` "credit" | "debit" | "transfer" | "auto" from the theme's `--money-*` slots with status-accent fallbacks. A span with `data-part` and a `classNames` entry per part; `data-tone`, `data-sign`; `render` swaps the `<data>` element.
- New `./domain/kanban`: `Kanban`, `KanbanColumn`, `KanbanColumnHeader`, `KanbanColumnTitle`, `KanbanList`, `KanbanItem`, plus `moveItem` and `findItem`. Cards move between columns by native drag and drop or by keyboard (Space or Enter picks up, arrows move, Space or Enter drops, Escape cancels), each step announced in a live region with overridable `messages`. Controlled (`value` + `onValueChange`) or uncontrolled (`defaultValue`, children as a function of the board); `onItemMove` reports the single move. `data-over`, `data-lifted`, `data-dragging` for styling.
- New hooks, one subpath each: `./hooks/use-debounce`, `./hooks/use-local-storage` (JSON, SSR-safe via useSyncExternalStore, synced across tabs and components), `./hooks/use-copy`, `./hooks/use-intersection`.

### signet-tokens: theme builder and per-component density

Released in tokens 0.3.0.

- New `./theme` export: `buildTheme({ brand, base?, mode?, density? })` derives every colour token (primary, surfaces, text, borders, status accents, charts, focus, and money on `finance`) for light and dark from one brand colour, in OKLCH. Text tokens are guaranteed WCAG 4.5:1 on the surfaces they sit on (focus and charts 3:1); any token moved to get there is listed in `adjustments`.
- `toCss(theme)` writes a theme file that imports its base and overrides its colours; `toDesignTokens` / `fromDesignTokens` write and read W3C Design Tokens (DTCG 2025.10) JSON; `toFigmaVariables` gives the Figma Variables API body.
- Density: `data-density="compact" | "comfortable" | "spacious"` on any element, and `--density-<slot>` tokens (button, input, textarea, select-trigger, badge, card, tabs-list, dialog-content, sidebar) for one component everywhere. The themes' `--spacing` now carries two multipliers that default to 1, so every shipped theme looks exactly as before.

### signet-mcp: build_theme

Released in mcp 0.1.5.

- New `build_theme` tool: a theme from a brand colour as CSS, Design Tokens or Figma Variables, with its adjustments and a contrast re-check.

### signet-cli: signet theme

Released in cli 1.0.0.

- `signet theme <hex> [--base] [--mode] [--density] [--format css|tokens|figma] [--out]`, and `--import tokens.json` to turn a token file back into CSS.

### signet-cli: backend modules and codemods

Released in cli 1.0.0.

- `signet add auth | db | payments | notify | admin` copies a backend module into `src/server/` of an app made with `create-signet-app --template api`, adds its import and `.route(...)` to `src/app.ts`, its keys to `envSchema` in `src/env.ts` and to `.env.example` (once; lines without an anchor are printed), and installs its npm packages with the app's package manager (from the lockfile; `--no-install` prints the command). Module files upgrade and diff like any item.
- `signet upgrade` runs versioned codemods once per app: signet-ai 0.4 rewrites `generateObject` to `generateText` with `Output.object` and bumps `ai` to 7; signet-db `setPlan` and signet-server `registerIngest` call sites are listed with what changed. `--dry-run` prints the diffs. Needs `typescript` in the app.
- signet-mcp: new `add-backend-module` recipe.

### signet-lib, signet-server, signet-db, signet-ui: analytics sessions, identify, stored events, queries and answers

Released in lib 0.4.0, server 0.5.0, db 0.1.0, ui 0.3.0.

- signet-lib `./analytics`: events carry a random `anonymousId` and a `sessionId` (new after 30 minutes idle, `sessionTimeoutMs`). New `identify(userId, traits)` (sends only `traitKeys`, default none), `reset()`, `context`, `headers()`, `requireConsent` (nothing tracked before `optIn()`), `continueSession`, `ANALYTICS_HEADERS`. `optOut()` also forgets the ids; `optIn()` now stores "0".
- signet-server `./analytics`: `TrackedEvent` gains `anonymousId`, `sessionId`, `userId`. `registerIngest` keeps the visit ids, drops a client-sent `userId` unless given a `userId` resolver (or `trustClientUserId`). New `./analytics/session`: `analyticsContext(headers)`, `serverTracker(sink, ctx)` with `track` and `identify`. The Analytics Engine writer puts the ids first as `aid`/`sid`/`uid` blob pairs.
- signet-db: new `./analytics` with `createAnalyticsStore` (an `AnalyticsSink` on any dialect) and `analyticsEvents()` tables in `./columns/sqlite` and `./columns/pg`. Links anonymous events on `$identify`, keeps userIds only with DPDP consent when given `privacy`, `retentionDays` (default 395) with `prune()`. Typed, injection-safe queries: `count`, `uniques`, `series`, `breakdown`, `funnel`, `retention`, `trend`, `events`. Read-only `analyticsTools` (`list_events`, `query_analytics`).
- signet-ui: new `./components/metric-headline`: `MetricHeadline` turns `{ current, previous }` into one sentence, number and trend ("Signups up 18% this week"), with `copy`, `classNames`, `data-direction`/`data-tone`, exported parts, `goodWhen`/`flatWithin`/`format`, `metricTrend` and `metricSentence`, and privacy-mask support.
- signet-mcp: the `add-analytics` recipe covers sessions, stored events, queries and the headline.

### signet-server: MCP on by default — routes as tools, per-user tools, pending approvals

Released in server 0.5.0.

- `appTools(app)` (`./mcp`): every route validated with `zValidator` becomes an
  MCP tool — name from the method and path, description from `asTool` or the
  schema's `.describe()`, input from the json/query/param validators. GET is
  read-only; any other method asks first through `requireApproval`.
  `asTool({ ... })` names, describes or opts a route in; `asTool(false)` leaves
  it out; `appTools(app, { optIn: true })` takes only marked routes. A GET
  or DELETE with a json validator is skipped (its arguments go in the query).
- `routesAsTools` routes take `approval`, `query` and `visible`, and forward
  `cf-connecting-ip` / `x-forwarded-for` so route tools share the caller's
  rate-limit bucket.
- Tools take `visible(caller)`: a tool for some roles or plans is neither
  listed nor callable for anyone else. `createMcpServer` throws on one (it has
  no caller); serve through `resolveMcpServer` / `mcpHandler`.
- Pending approvals: `kvApprovals(kv, { ttlSeconds, onEvent })` on
  `createMcpServer({ approvals })`. A client that cannot ask gets
  `APPROVAL_PENDING` with the record's id; the person approves or denies it
  through `approvalRoutes` (`./http/routes`); the same call (tool, principal,
  arguments) then runs once. Records expire; requests, decisions and uses are
  events for an audit log, elicited answers included. A call with no
  principal opens no record (no one could decide it) and gets
  `APPROVAL_REQUIRED`. Without a store, behaviour is unchanged.
- `approvalGate`: `requireApproval` in the `approve` shape signet-db's and
  signet-payments' tool factories take, so their writes use the same step.

### signet-lib: `APPROVAL_PENDING` error code

Released in lib 0.4.0.

- New code in `ERROR_CODES`, with default copy.

### create-signet-app: MCP for agents, chosen at scaffold time

Released in create-dobby-kit 0.4.0.

- The api template asks "Add MCP for agents?" (default yes); `--mcp` /
  `--no-mcp` decide without a terminal (default `--mcp`). With MCP, `/mcp`
  serves every `zValidator` route as a tool (`appTools`), writes ask first,
  `MCP=off` turns it off, and `@modelcontextprotocol/server` is added. With
  `--no-mcp` there is no dependency, file or mention of it. Needs the
  signet-server release with `appTools`.

### signet-lib: typed client timeouts and streaming

Released in lib 0.4.0.

- `createRpcClient` takes `timeoutMs`: each attempt's wait for response headers is bounded, and the request is aborted through its `AbortSignal` (raced too, so a custom `fetch` that ignores the signal still times out). `timeout(ms, init?)` passed as hc's `init` replaces it for one call; `timeout(0)` turns it off.
- New `TimeoutError` (and `isTimeoutError`): an `ApiError` with status 408 and code `TIMEOUT`, carrying `timeoutMs` and the request id. A timed-out GET or HEAD counts toward `retries`; other methods are never retried. A caller's own abort stays an abort.
- `ApiError.name` is now typed `string` rather than the literal `"ApiError"`, so subclasses can name themselves.
- New streaming readers in `./api`: `readText`, `readNdjson<T>`, `readSse` and `readSseJson<T>`, async iterators over any `Response`. `readSseJson` stops at `[DONE]` and reads signet-ai's `streamChat` response directly. Breaking out of a loop cancels the body.

### signet-ai: persistent caches and cost saved

Released in ai 0.4.1.

- The cache key now covers the model: `createExtractor` adds its provider chain (`name/model` of each provider, in order) to the schema, instructions and input. `cacheKey` takes an optional fourth `model` argument; without it the key is unchanged. Existing cached entries miss once after upgrading.
- `kvCache` also takes a Cloudflare Workers KV namespace directly (`kvCache(env.AI_CACHE)`), writing with `expirationTtl` floored at KV's 60-second minimum; expiry is still checked on read.
- A cache hit is reported to `onUsage` with `cacheHit: true`, `costUsd: 0` and `savedUsd`, the original call's cost. `UsageReport` gains both optional fields, and `analyticsUsage` writes them as props.
- A cache that throws no longer fails the call: a failed read is a miss and a failed write is dropped, each emitting `ai.cache_error` to `onEvent`. Before, a failed write after a paid answer could fail over and pay again.

### signet-db: AI answer cache

Released in db 0.1.0.

- New `aiCache()` table in `./columns/sqlite` and `./columns/pg`, and `dbCache(db, table)` plus `pruneAiCache(db, table)` in the core: a persistent `Cache` for signet-ai's `createExtractor` on SQLite, D1 or Postgres. Expired or unreadable rows are misses; with a cipher on the db the entry is stored encrypted.

### signet-mcp: recipes

Released in mcp 0.1.5.

- The `add-api-client` recipe is found by "timeout", "streaming", "sse" and "ndjson"; `add-ai-extraction` includes signet-ai's "Persistent caches" section and `add-db` the "AI answer cache" section.

### signet-ui: user-facing screens (auth, account, notifications, privacy)

Released in ui 0.3.0.

Ready screens under `@dapplelight/signet-ui/screens/*`, kept out of the main
barrel. Each takes plain data and callbacks shaped like the backend modules,
so an app wires them through `createRpcClient`:

- `screens/auth-screens`: `AuthScreen` (sign in / sign up with an email or
  phone one-time code, OAuth buttons), `VerifyCodeScreen`,
  `SessionExpiredScreen`, and their parts (`AuthCard`, `OAuthButtons`,
  `CodeRequestForm`, `VerifyCodeForm`…).
- `screens/account-screens`: `ProfileCard`, `SessionsList` (rows from
  signet-server's `sessionRoutes`, sign out one device or every other, with a
  confirm), `ApiKeysManager` (create shows the key once, then drops it;
  revoke confirms).
- `screens/notification-screens`: `NotificationInbox` (all / unread, mark
  read on open, mark all read, archive, load more, an all-caught-up state;
  `renderItem` turns rows into links) and `NotificationPreferences` (a switch
  per category and channel, required categories locked on, a failed save
  rolls back). Shapes match the notifier's `InboxItem` and `Prefs`.
- `screens/privacy-screens` (DPDP): `ConsentList` (one switch per purpose;
  withdrawing is as easy as giving, no confirm; shows the notice version and
  date) and `DataRequests` (export and erasure requests with status, erasure
  confirms, a pending request blocks a duplicate, completed exports
  download). Shapes match signet-db's `Consent` and `DataRequest`.

Every string is a prop (`labels`, spread from `DEFAULT_*_LABELS`), every part
takes `className` (composites also `classNames`) with state as `data-*`,
stateful parts are controlled or uncontrolled, and each file's `// Recipe:`
line lists its behaviours for signet-mcp's `compose_component` (which now
indexes `./screens/*`). Files import only signet-ui parts, so they copy in.

### signet-ui, signet-tokens: inactive tabs and destructive tints reach 4.5:1

Released in ui 0.3.0, tokens 0.3.0.

- `TabsTrigger`: inactive text is `text-text-primary/65` (was `/60`) in light
  and `text-text-primary/55` (was `text-text-muted`) in dark. It measured
  4.3:1 on the tab list in editorial and finance light, editorial dark and
  cinematic dark.
- `cinematic.css` light: `--accent-red` is `#be123c` (was `#e11d48`). Red
  text on its own 10% tint (destructive `Badge`, `Button` and `Alert`)
  measured 3.7:1. `--destructive` and `--accent-red-subtle` are unchanged.
- The tokens contrast test now also checks text painted with an opacity
  modifier, reading the alphas from the component source, so a class or a
  token change that drops these below 4.5:1 fails.

### signet-cli: `signet add` and `signet upgrade` (own the code)

Released in cli 1.0.0.

- New private package `@dapplelight/signet-cli` with a `signet` bin. `signet add <name>` copies a signet-ui item and the items it imports into the app as editable source (default `src/components/signet`), rewrites relative imports to the app's alias, records each copy's base hash in `signet.json` and prints the npm packages it still needs.
- `signet upgrade [name]` merges upstream changes into the copies: unedited files are replaced, edited ones get a 3-way `git merge-file`, and clashing lines keep conflict markers. `--dry-run` writes nothing. `signet diff <name>` shows what changed upstream since the copy; `signet list` shows every item and what is added, edited or out of date.
- `add` refuses to overwrite a file you edited when signet-ui also changed it, unless `--force`.
- The registry (files, internal deps, npm peers, content hashes) is generated from packages/ui by the package's `build`; nothing generated is committed.
- signet-mcp: new `add-component-source` recipe.

### signet-server, signet-lib: typed client

Released in server 0.5.0, lib 0.4.0.

- signet-server `./http/validate`: `zValidator(target, schema)` for `json`,
  `query`, `param`, `header`, `cookie` and `form`. Hono's own validator on a Zod
  schema, so `c.req.valid()` and `hc` see the types; failures are the same 400
  `VALIDATION_FAILED` envelope as `parseBody`. No new dependency.
- signet-server: `SessionRoutes` type from `./auth/hono`; new `./http/routes`
  with `entitlementRoutes` (`GET /`, `GET /usage`) and `flagRoutes` (`GET /`),
  which take signet-db's stores structurally, plus their `EntitlementRoutes` and
  `FlagRoutes` types.
- signet-lib `./api`: `createRpcClient(hc<AppType>, options)`. The same options
  as `createApiClient` plus `retries` (GET/HEAD only, default 0) and `fetch`.
  Sends `x-request-id`, throws `AuthError` on 401 and `ApiError` from the
  envelope on any other failure, so `.json()` is the success type.
### signet-server: notifications

Released in server 0.5.0.

- New `./notify/notifier`: `createNotifier` with `notify(userId, event, data)`
  over zod-typed, per-locale, per-channel templates (`defineTemplates`);
  preferences per user × category × channel with required categories
  (security, otp, billing); timezone-aware quiet hours (default
  Asia/Kolkata, urgent bypasses); signed one-click unsubscribe (RFC 8058
  headers); in-app inbox (cursor list, unread count, mark read, archive);
  delivery records; suppression; WhatsApp opt-in; per-user per-channel rate
  limit; idempotent deliveries; `notifyJob` to send through `createJobs`;
  `exportUser` / `deleteUser`; `kvNotifyStore`; themed `emailLayout` with a
  plain-text fallback.
- New `./notify/channels`: fetch-only senders for Resend, Postmark, Twilio SMS,
  MSG91 SMS, the WhatsApp Cloud API, web push and Telegram; `devSender` (refuses
  production and staging); DLT refusal for `+91` SMS; `smsSenderFor` gives
  auth's OTP a real SMS sender.
- New `./notify/webhooks`: signature-verified handlers for Resend (Svix),
  Twilio and Meta, normalised into delivery events; hard bounce, complaint and
  STOP suppress the address; `unsubscribeRoute`.
- New `./notify/tools`: `list_my_notifications`, `notification_prefs`,
  `update_prefs`, and staff-only `send_notification` behind `requireApproval`.

### signet-ui (unreleased)

Released in ui 0.3.0.

- New components on UI SDK behaviours, styled with theme tokens: `toast`
  (`<Toaster />` and a sonner-compatible `toast()`), `alert-dialog`, `field`
  (takes TanStack Form `errors`), `avatar` (with `initials()`), `radio-group`,
  `command` (with a ⌘K `CommandDialog`), `timeline`, `stepper`, `sidebar`
  (collapsible, a drawer on phones, ⌘B), `breadcrumb`, `spinner`.
- New `@dapplelight/signet-ui/behaviors`: `useShortcut`, `useShortcutLabel`,
  `useControllableState`, `matchScore`, with Signet's own types.
- New dependencies `@ui-sdk/core` and `@ui-sdk/react`, pinned to
  0.1.0-beta.2. They are internal: no UI SDK type or function is re-exported.
- Existing components are unchanged.

### signet-mcp (unreleased)

Released in mcp 0.1.5.

- New `compose_component` tool: from a need in words, the matching components
  with their behaviour recipe (each component's `// Recipe:` line), parts,
  token classes and example, plus the behaviours and the build guide.
  `get_component` now returns `summary` and `recipe`.

### Store purchases to plans (signet-db, signet-payments)

Released in db 0.1.0, payments 0.1.0.

- signet-db `/entitlements`: `subject_plans` now holds one row per source
  (id `${gateway}|${subscriptionId}`; `manual` for `setPlan`), with a new
  `current_period_end` column. App Store, Google Play and web gateway
  subscriptions of one subject roll up into one entitlement per plan, active
  while any source is; `currentPeriodEnd` is the latest among active sources.
  `get` adds `currentPeriodEnd`, `source` and `entitlements`. Plans are
  declared lowest first; the last declared active plan wins, so `setPlan`
  no longer overrides a live subscription on a later plan.
- `billing.plans` keys may be prefixed with the gateway
  (`"appstore:pro.monthly"`); `planIdOf` falls back to the event's
  `productId`; new `billing.periodEndOf` (Stripe, Razorpay, Paddle defaults).
- `storeStateOf` reads App Store (`data.status`, `expiresDate`,
  `gracePeriodExpiresDate`) and Google Play (`subscriptionState`, `expiryTime`)
  state: renewals, expiry, refund or revoke, grace period, billing retry and
  account hold. App Store refunds of a subscription now apply.
- `applySubscription(sub, { subject })`: the restore path for a subscription
  read live. A subscription owned by another subject is refused
  (`reason: "other_subject"`, replacing `other_subscription`). Google Play
  tokens linked by `linkedPurchaseToken` keep their subject.
- `get_plan` shows entitlements and sources; `set_plan` sets the manual plan.
- signet-payments: `restorePurchases({ userId, purchases })` re-verifies App
  Store signed transactions and Google Play purchase tokens against the store
  and claims them under `verifyPurchase`'s rule; `paymentTools` takes
  `entitlements` to add `refresh_entitlement`.

### signet-payments: UPI intents and GST invoices

Released in payments 0.1.0.

- New `./upi`: `upiIntent` builds `upi://pay` links from NPCI's linking
  parameters (amounts in paise), `isVpa`. No QR encoder ships.
- New `./gst`: `isValidGstin`/`parseGstin` (check character), `gstInvoice`
  (rule 46 checks, CGST + SGST or UTGST within a state, IGST across states
  or to an SEZ, per-line half-up rounding in integers), `renderGstInvoiceHtml`,
  `financialYear`, `invoiceNumber`, `amountInWords`, `formatInr`,
  `GST_STATES`. Reverse charge, exports, cess, place of supply 97 and
  e-invoicing are unsupported.

### signet-db: DPDP consent and data requests, sequences

Released in db 0.1.0.

- New `./privacy`: `createPrivacy` on `privacyTables()` (both dialects):
  append-only consent records per purpose and notice version, withdrawal,
  export and erasure requests fulfilled with `exportUser`/`deleteUser`,
  optional due dates, `overdue()`. `privacyTools` for an agent acting for
  one person; writes gated on `approve`.
- `nextSequence(db, sequences(), key)`: concurrent-safe named counters.

### signet-db: growth basics (waitlist, invites, referrals, onboarding, changelog, feedback)

Released in db 0.1.0.

- New `./growth`: `createGrowth(db, { tables })` on `growthTables()` (both
  dialects). Waitlist with idempotent join and position; invites whose token
  is returned once and stored as SHA-256, accepted once by a conditional
  update, with expiry, revocation and an optional email lock; referral codes,
  one referrer per person, convert and reward once; onboarding steps and
  changelog "last seen" on a `marks` table; feedback with kinds, rating and
  status.
- `growthTools(...)`: operator agent tools; writes gated on `approve`.
- Internal: the plain tool shape and approval gate moved to `tool-kit.ts`;
  `entitlementTools` is unchanged.
### signet-ai 0.4.0: AI SDK 7, usage hook, tool loops, streaming, embeddings, grounding

- **Breaking peer:** `ai` is now `>=7.0.0` (was `>=5`). `aiSdkProvider` calls
  `generateText` with `output: Output.object({ schema })` instead of the
  deprecated `generateObject`; its behaviour and `meta` are unchanged.
- `onUsage` on `createExtractor`: tokens and cost of every provider call that
  returned, with the budget key for per-user cost. `analyticsUsage(sink)` turns
  any `AnalyticsSink` into an `onUsage`. A throwing hook or rejecting sink is
  ignored. `UsageReport`, `OnUsage` and `reportUsage` are on the barrel.
- New `./chat`: `runTools` (multi-step tool calling with `maxSteps`, default 5,
  and a `capped` flag) and `streamChat` (UI message stream `Response` from
  `useChat` messages, usage sent as message metadata).
- New `./react`: `useSignetChat`, `useChat` from `@ai-sdk/react` pointed at a
  `streamChat` route, plus the conversation's summed `usage`; `sumUsage`.
  `@ai-sdk/react` is a new optional peer.
- New `./ground`: `embedDocuments`, `searchDocuments` (cosine similarity, `topK`,
  `minScore`) and `groundedAnswer`, which answers from app-provided documents
  and keeps only citations whose quote appears verbatim in the cited document.
- Tests drive every helper through the SDK's mock models (`ai/test`).

### signet-server: auth backend (sessions, key rotation, phone OTP, API keys)

Released in server 0.5.0.

- New `./auth/sessions`: opt-in stored sessions. `SessionStore` (create, get,
  touch, list by user, revoke, revoke all with an optional exception) and
  `kvSessionStore` over any `KeyValue` (memory, Workers KV, Upstash).
  `startSession` always mints a new id and revokes the incoming one (no
  fixation); `rotateSession` for privilege changes; `validateSession` checks the
  store; `cachedSessionStore` is an opt-in read cache; `deviceLabel` parses a
  user agent without a dependency.
- Signing-key rotation: `SessionOptions.previousSecrets`. `checkSession` returns
  the payload and a copy re-signed with the current key; `requireSession` sends
  it back. `issueSession` takes an optional `sid`; `sessionCookie` an optional
  max age; `hmacSha256` is exported. `verifySession` now refuses tokens that
  carry `sid` (stored sessions), and tokens with extra `.` segments.
- `./auth/hono`: `requireStoredSession`, `sessionRoutes` (list my sessions,
  revoke one, sign out everywhere else) and `requireApiKey`.
- New `./auth/otp`: `requestPhoneOtp` / `verifyPhoneOtp` with hashed codes,
  expiry, an attempt cap, single use and per-phone and per-IP limits through a
  `RateLimitStore`, plus a per-IP cap on verifies (`verifyFailuresPerIp`);
  `SmsSender` with `devSmsSender` only; `normalizePhone`
  (Indian national forms and E.164).
- New `./auth/api-keys`: `createApiKey` (secret shown once), `listApiKeys`,
  `revokeApiKey`, `verifyApiKey`, `kvApiKeyStore`; scopes, optional expiry,
  hash-only storage, cheap `lastUsedAt`.
- New `./auth/mcp`: `authTools` with `list_my_sessions`, `revoke_session`,
  `list_api_keys`, `revoke_api_key`; revokes go through `requireApproval`.

### signet-lib: error codes for phone codes

Released in lib 0.4.0.

- `ERROR_CODES` and `DEFAULT_ERROR_COPY` gain `INVALID_PHONE`, `INVALID_CODE`,
  `CODE_EXPIRED` and `TOO_MANY_ATTEMPTS`.

### signet-db: plans, entitlements and feature flags

Released in db 0.1.0.

- New `@dapplelight/signet-db/entitlements`: `definePlans` (plans in code;
  `can`, `limit`, `consume` and `setPlan` only accept declared keys) and
  `createEntitlements(db, { plans, default, tables })`. Per subject (a user
  or org id): stored plan, overrides that grant or revoke a feature or set a
  limit, optionally until `expiresAt` (newest unexpired per key wins), all
  written through `audited`.
- `applyBillingEvent(event)` applies signet-payments `subscription.*` events
  to the subject's plan: gateway plan or price ids map to plan keys through
  `billing.plans`; idempotent per event via `withIdempotency`; an event older
  than the stored state is ignored (the guard is in the UPDATE's WHERE);
  `past_due` keeps the plan for `graceMs` (3 days). `created`/`updated` read
  the status from the payload (`statusOf`; Stripe, Paddle, Razorpay shapes by
  default), and each subscription is tracked as its own source. The event type is a local
  structural one, so signet-db does not depend on signet-payments.
- `consume(subject, key, n)`: per-period (month, day or total) usage with the
  check and the increment in one UPDATE, so concurrent requests cannot
  overspend.
- New `@dapplelight/signet-db/flags`: `defineFlags`, `evaluateFlag` and
  `createFlags`. Order: subject override, everyone override, targeting rules
  (plan, attributes), percentage rollout by a stable FNV-1a bucket, default.
  Results carry the reason.
- `entitlementTools(...)`: `get_plan`, `check_entitlement`, `usage`,
  `list_flags` for one subject, and with `allowWrites` `grant_feature`,
  `set_plan`, `set_flag`, which always go through `approve` (signet-server's
  `requireApproval`) and are audited as the agent.
- Column helpers `entitlementTables()` and `flagOverrides()` in
  `./columns/sqlite` and `./columns/pg`.

### signet-server: Phase 1 portability

Released in server 0.5.0.

- `cloudflareQueue(binding)` in `./adapters/cloudflare`: a Queues producer as a
  `Queue<T>`, delays rounded up to whole seconds, plus `sendBatch` split into
  Cloudflare's 100-message calls. `cloudflareConsumer` in `./jobs` is the other
  end. A raw binding still passes as a `Queue<T>`.
- `AnalyticsSink` in `./analytics/sinks` (also re-exported from `./analytics`):
  `createAnalyticsEngine` is one implementation; new `httpSink` (batched JSON
  POSTs, flushed through a `Defer`, failures reported to `onEvent` and never
  thrown), `memorySink` and `consoleSink`. `registerIngest`'s `engine` now
  accepts any sink; existing callers are unchanged.
- New `./adapters/vercel`: `vercelDefer(waitUntil)`, taking `waitUntil` from
  `@vercel/functions` so Signet does not depend on it. KV on Vercel is Upstash
  (use `./adapters/upstash`). No Vercel Blob adapter: Vercel documents Blob only
  through its SDKs, not as an HTTP API.
- `test/node-smoke.mjs`: the built dist under plain Node; CI runs it on Node 22
  and 24.

### create-signet-app: `--target`

Released in create-dobby-kit 0.4.0.

- `--template api --target cloudflare|bun|node|vercel` (default `cloudflare`).
  Shared `src/app.ts`, env, tests and CI; only the chosen target's entry and
  config are written: Worker + `wrangler.jsonc`, `Bun.serve` + `Dockerfile`, a
  `node:http` bridge run by Node 22.18+ type stripping, or a Vercel `index.ts` +
  `vercel.json`. A cloudflare scaffold no longer includes `src/server.ts` and
  the `Dockerfile`; use `--target bun` for those. Relative imports in the
  template now carry `.ts`.
- signet-mcp's scaffold index mirrors the default (cloudflare) target, and its
  env-at-module-scope check treats a `node:http` entry as a process entry.

### Admin API from the schema

- signet-db: new `./admin` subpath. `defineAdmin(schema, { authorize })`
  gives list (cursor pages, allow-listed sort and typed filters, text search),
  get, create, update, delete (soft where the table has `deletedAt`), bulk
  delete, per-row actions and a `meta` description for admin UIs and agents.
  Deny by default (`roles()` for admin/staff/readonly); encrypted and
  secret-looking columns hidden; inputs validated with `toZod`; every write
  through `audited()` with the caller as actor; the audit table is read-only
  and its snapshots redacted. `handle()` serves it over HTTP, framework-free.
- signet-db: `adminTools(admin, { db, ctx, approve })`, admin MCP tools from
  the same definition; writes only after `approve` (signet-server's
  `requireApproval`) says yes, audited as the agent.
- signet-db: new error codes `FORBIDDEN`, `VALIDATION_FAILED`,
  `METHOD_NOT_ALLOWED`, `BAD_CONFIG`; `AdminError` carries an HTTP status.
- signet-server: new `./http/admin`, `adminRoutes(admin, { db, ctx })`, mounting
  it on Hono with the standard error envelope.

### signet-payments 0.1.0 (new, public; first publish is manual, see PUBLISHING.md)

- New `@dapplelight/signet-payments`: one canonical model (`Payment`, `Refund`,
  `Customer`, `PaymentMethod`, `Subscription`, `Payout`, `Settlement`, `Event`)
  in integer minor units, over ten fetch-only adapters, each a subpath:
  `./razorpay`, `./stripe`, `./cashfree`, `./phonepe`, `./payu`, `./paddle`,
  `./lemonsqueezy`, `./paypal`, `./hyperswitch`, `./dodo`. No SDKs, no runtime
  dependencies.
- Per gateway, beyond checkout/refunds: Razorpay manual capture per order;
  Cashfree subscriptions, Payouts v2 (optional 2FA signature) and settlement
  recon; PhonePe webhooks and Autopay subscriptions; PayU manual capture;
  Paddle and Lemon Squeezy partial refunds; PayPal saved methods (Vault v3);
  Hyperswitch saved methods, payouts, subscriptions and safe refund retries;
  Dodo Payments (merchant of record) with Standard Webhooks.
- PayU settlements use the Settlement Detail Range API (the old
  `get_settlement_details` command is no longer documented); capture, refund
  and adjustment (chargeback, `ADJ_*`) lines are mapped, and PayU's zone-less
  timestamps are read as IST. New `settlementUrl` option. PayU payouts remain
  unsupported: the payout reference contradicts itself on body format, `pid`
  placement and test versus production URLs.
- Apple Pay and Google Pay as canonical methods `applepay` and `googlepay`
  (device wallets; Google Pay's UPI app stays `upi`). Declared where each
  gateway documents them; Cashfree, Hyperswitch and Dodo limit the checkout to
  the wallet when it is passed as `method`. New `applePayDomainAssociation`
  serves the domain-association file Razorpay, PayPal and Dodo give you.
- App store billing: `./appstore` (App Store Server API and App Store Server
  Notifications V2, ES256 JWT auth, every JWS verified up to Apple Root CA -
  G3) and `./googleplay` (Play Developer API through a service account,
  Real-time Developer Notifications over authenticated Pub/Sub push, state read
  back from subscriptionsv2 and orders). Fetch and Web Crypto only.
  `createPayments().verifyPurchase` records a store purchase as a user's, and
  later renewals link to it. `Subscription` gains `productId`, `autoRenew`,
  `inGracePeriod` and `environment`; `Payment` and `Event` gain `productId` and
  `environment`. The inbox treats `subscription.created` / `subscription.charged`
  events that carry an amount as the capture. New agent tool:
  `find_subscription`. `refund_payment` rejects UNSUPPORTED up front for
  gateways that cannot refund.
- App Store amounts (Apple's configured price, not settled revenue) are
  flagged: `Payment.approximate` and `Event.approximate`, and their ledger
  postings use kind `capture:approximate` / `refund:approximate`
  (`Transaction.approximate` in the ledger API; no schema change).
- `capabilities` per adapter; an unsupported call rejects with `UNSUPPORTED`
  before any network call. Features the gateways' docs did not pin down are
  unsupported rather than guessed (see the README matrix).
- `verifyWebhook(request)` per gateway with that gateway's scheme (Web Crypto,
  constant-time compare, timestamp tolerance), normalised to `payment.*`,
  `refund.*`, `subscription.*`, `payout.*` and `dispute.*` events.
- `createPayments`: routing by currency, country or method, failover on outages
  only, an idempotency key on every charge and refund (structural hook for
  signet-db's `withIdempotency`), and a webhook inbox with dedupe, per-payment
  ordering and replay.
- Stores: `memoryStore()` and `sqlStore(client, { dialect })` for SQLite, D1 and
  Postgres, with `paymentsSchema(dialect)`.
- A double-entry ledger (balanced transactions enforced, keyed postings for
  capture, fee, refund and payout) and `reconcile` / `reconcileJob` against
  gateway settlement reports.
- `./agent`: `paymentTools` (`find_payment`, `list_payments`,
  `payment_timeline`, `refund_payment`) as plain MCP tools; refunds always go
  through an approval hook and record the actor. `refund_payment` takes a
  required `idempotencyKey`: retry with the same key and it refunds once.

### signet-server: jobs and storage

Released in server 0.5.0.

- New `@dapplelight/signet-server/jobs`: `defineJob({ name, input, retry, timeoutSeconds, run })`
  with `job.enqueue(input, { delaySeconds, key, actor })` (zod-checked at
  enqueue), and `createJobs({ jobs, queue, store })` whose `handle(message)`
  dispatches by name, aborts on timeout, retries with exponential or fixed
  backoff by re-sending, and dead-letters after the last attempt
  (`listDead`, `retryDead`). Idempotent keys over the `KeyValue`, or an
  `idempotency` hook for signet-db's `withIdempotency`; `outboxMessage` and
  `outboxQueue` for signet-db's outbox. `pause`/`resume`, `onJobRun`.
- Schedules: `defineSchedule` with a 5-field UTC cron matcher (`parseCron`,
  `cronMatches`), `jobs.runDueSchedules(now)`, `cloudflareScheduled`, `startScheduler`.
- Runtimes: `cloudflareConsumer` (Queues batch, ack/retry), `qstashReceiver`
  and `verifyQstashSignature` (Web Crypto HS256, current and next key),
  `inProcessJobs` (memoryQueue) and `startWorker` (polling).
- `jobTools(jobs)`: plain MCP tools `list_failed_jobs`, `retry_job` (behind
  `requireApproval`), `pause_job`, `resume_job`.
- Durable steps: `ctx.step.run` (memoised in the `KeyValue`), `step.sleep`
  (re-enqueues in 12 h legs), `step.waitFor({ event, timeoutSeconds })` and
  `step.waitForApproval`, answered by `jobs.emit`/`jobs.send` and
  `jobs.approve` or the new `list_pending_approvals` / `decide_job_approval`
  tools. Per-key `concurrency` and `rateLimit` (re-enqueue with delay). Event
  triggers: `jobs.on(event, jobs)`, `triggers`, `jobs.emit`, `outboxEvent`.
  `createTestJobs` with `runAll({ advanceTime })` and a virtual clock.
  `jobTools`' `retryWithoutApproval` option is now `withoutApproval`.
- Progress (`ctx.progress`, `jobs.status(id)`, `trackStatus`), cancel
  (`jobs.cancel(id)`: honoured before start, between steps and via
  `ctx.signal` in-process), and per-key AI budgets (`budget`, `budgetStore`
  in signet-ai's shape, `ctx.recordCost`, `costUsd` in `onJobRun`,
  `BUDGET_EXCEEDED`).
- signet-ui: new `@dapplelight/signet-ui/domain/job-runs` (`JobRuns`), a
  data-table of job runs with retry and cancel callbacks; not in the barrel.
- New `@dapplelight/signet-server/storage`: `createUploads({ store, maxBytes, allowedTypes })`
  with `presignUpload` (checks before signing), `presignDownload`,
  `confirmUpload` (re-checks what landed, deletes a bad file, runs
  `afterUpload`), `acceptUpload` (streams through the server, stops at the
  limit, sniffs PNG/JPEG/GIF/WebP/PDF magic bytes) and `remove`. Per-user key
  prefixes by default; `sniffType`, `UploadError`.
- Storage extras: `stripMetadata` (EXIF/XMP/IPTC out of JPEG, PNG, WebP,
  keeping only the Orientation tag when present; on by default in `acceptUpload`), per-user `quota`, abandoned-upload tracking
  with `cleanupAbandoned` and `abandonedUploadsJob`, `dedupe` by SHA-256
  with reference counts, `startResumable` / `completeMultipart`, `read`,
  and `resize` with a `Resizer` (`cloudflareImagesResizer`).
- signet-lib: `ERROR_CODES` and `DEFAULT_ERROR_COPY` gain the codes jobs
  and uploads emit: `BAD_INPUT`, `JOB_FAILED`, `UNKNOWN_JOB`, `CANCELLED`,
  `BUDGET_EXCEEDED`, `TOO_LARGE`, `EMPTY`, `TYPE_NOT_ALLOWED`,
  `TYPE_MISMATCH`, `BAD_KEY`, `QUOTA_EXCEEDED`, `PRESIGN_UNSUPPORTED`,
  `RESUMABLE_UNSUPPORTED`, and the start-up errors `JOBS_NOT_CREATED`,
  `DUPLICATE_JOB`, `NO_BUDGET_STORE` (generic copy). A copy table that spreads `DEFAULT_ERROR_COPY` needs no change.
- New `@dapplelight/signet-server/adapters/s3`: `s3BlobStore` (SigV4 over
  Web Crypto; presigned GET/PUT, multipart). `supabaseBlobStore` gains
  `resumable(key)` (TUS target) and a `publishableKey` option.
- signet-ui: new `@dapplelight/signet-ui/domain/upload` (`Upload`).

### signet-db 0.1.0 (new, private: not published yet)

- New `@dapplelight/signet-db`: Drizzle helpers with a driver-free core and
  thin `createDb` entry points for Cloudflare D1 (`./d1`), bun:sqlite
  (`./sqlite`) and postgres-js (`./postgres`); `fromDrizzle` for any other driver.
- Columns for SQLite and Postgres (`./columns/sqlite`, `./columns/pg`): `id()`
  (sortable, time-ordered), `timestamps()`, `softDelete()`, `money()`
  (integer minor units + currency), `encrypted()`, and an `auditLog()` table.
- `scoped(db, { userId })`: every read, update and delete filtered to the
  user, inserts owned by them, soft-deleted rows hidden unless `withDeleted`.
- `audited()`: who (`{ type: "user" | "agent" | "system", id }`), what, when,
  before and after for each changed row.
- `createCipher`: AES-GCM field encryption with key ids, rotation and
  fail-closed reads (reuses `@dapplelight/signet-lib/crypto`).
- Money helpers that refuse floats and mixed currencies, with exact formatting.
- `exportUser` / `deleteUser` (atomic, audited), `seed()` (deterministic,
  Indian names, +91 numbers, PIN codes), `describeSchema()`, `defineQuery()`.
- `signet-db-check` CLI and `checkMigrationSql`: flags table/column drops,
  renames and NOT NULL without a default; exits non-zero for CI.
- Errors are `SignetDbError` with a stable `code`.
- `./zod`: `toZod(table, { mode: "insert" | "update" | "select" })`, Zod
  schemas generated from the columns (no drizzle-zod), usable with
  signet-server's `parseBody`.
- Transactional outbox: `outbox()` table, `enqueue` inside `db.batch` or a
  transaction, `drainOutbox(db, queue)` with leases, attempt counts, backoff
  and dead rows; `pruneOutbox`.
- Idempotency keys: `idempotencyKeys()` table, `withIdempotency(db, key,
  scope, fn)` that replays stored results and rejects in-flight duplicates;
  `pruneIdempotency`.
- `./agent`: `agentTools(db, { tables, userId, allowWrites, maxRows })`,
  list/get/search (and opt-in insert/update with `dryRun`) tools for AI
  agents, always user-scoped, soft-deleted rows hidden, encrypted fields
  excluded unless opted in, row cap enforced; shaped for signet-server's MCP
  server. `describeSchema(tables, { format: "json" })` adds a JSON form with
  relations. `packages/db/AGENTS.md` is the guide for agents.
- Tests run on bun:sqlite, a D1 stand-in and PGlite always, and on a real
  Postgres server when `SIGNET_TEST_PG_URL` is set.

### signet-server: MCP for apps inside agents

Released in server 0.5.0.

All additive; existing `createMcpServer` / `mountMcp` calls behave as before.

- **Per-user lists.** `tools`, `resources` and `prompts` may be
  `(caller) => list` (caller: Hono `c` and verified `token`), resolved per
  request by the new `resolveMcpServer` (which `mcpHandler` now uses). A
  function list advertises `listChanged: true`; static lists keep `false`.
- **list_changed.** `createMcpChanges()` plus `mountMcp({ changes })` delivers
  `notifications/{tools,prompts,resources}/list_changed` to 2026-07-28
  `subscriptions/listen` streams, to every listener or one principal. In-process;
  `McpChanges` is a four-method interface for your own pub/sub.
- **Plain tool objects.** `tools` accepts `{ name, description, inputSchema, run }`
  (`PlainTool`), where `inputSchema` is JSON Schema (validated by the SDK's
  `fromJsonSchema`) or a zod object. `toMcpTool` converts one.
- **Routes as tools.** `routesAsTools(app, routes)` exposes listed Hono routes
  as tools, called in-process through `app.request` with the caller's
  `authorization` and `cookie` headers. GET/PUT/DELETE get annotation defaults.
- **Approval.** `requireApproval(ctx, { summary, details, args })` returns
  undefined when approved, else a result to return: the pending elicitation,
  `APPROVAL_DECLINED`, or `APPROVAL_REQUIRED` (structured, nothing done) for a
  client without elicitation.
- **Guardrails.** Per-tool `rateLimit` (any `RateLimitStore`, per principal),
  `timeoutMs` (answers `TIMEOUT`, aborts `ctx.signal`), and `onToolCall` with
  name, principal, actor (`client_id`/`azp`, RFC 8693 `act`), duration and
  ok / error code. `principal(caller)` overrides the default (`token.claims.sub`).
- **Client.** New `@dapplelight/signet-server/mcp/client`: `createMcpClient({ url, token })`
  lists and calls a remote server's tools over streamable HTTP, 2025-11-25 or
  2026-07-28, fetch only.
- **signet-lib.** `ERROR_CODES` and `DEFAULT_ERROR_COPY` gain `TIMEOUT`,
  `APPROVAL_REQUIRED` and `APPROVAL_DECLINED`, the codes these tools emit. A
  copy table that spreads `DEFAULT_ERROR_COPY` needs no change.
### signet-mcp 0.1.0 (new, not published yet)

- New `@dapplelight/signet-mcp`: an MCP server for agents, built on
  `@dapplelight/signet-server/mcp`. The `signet-mcp` bin serves stdio
  (`claude mcp add signet -- bunx @dapplelight/signet-mcp`); `signetMcpFetch()`
  and `signetMcpOptions()` host it over HTTP.
- Tools: `search_docs`, `read_doc`, `list_exports`, `get_export`,
  `list_components`, `get_component`, `list_themes`, `get_theme`,
  `list_tokens`, `check_theme`, `scaffold_app`, `scaffold_files`, `check_app`,
  `recipe`, `migration`. Every doc is a resource at `signet://docs/<name>`.
  Prompts: `build-signet-app`, `review-against-signet`, `add-signet-feature`.
- Its content is an index generated from the repo (`bun run gen` in
  `packages/mcp`) and shipped in the package; its test fails when the index is
  stale. `check_app` runs `signet-doctor`'s checks and `check_theme` the tokens
  contrast test, both copied verbatim into the index.
- `private: true` until npm Trusted Publishing is set up for it.

### signet-tokens

Released in tokens 0.3.0.

- `test/contrast.ts` exports `block`, `resolve` and `PAIRS` beside `ratio`, so
  signet-mcp's `check_theme` reuses them. No change to the package.

### signet-server: portability adapters

Released in server 0.5.0.

- New `@dapplelight/signet-server/adapters` with `KeyValue`, `Queue<T>`,
  `BlobStore` and `Defer` interfaces, plus `memoryKv`, `memoryQueue`,
  `processDefer`, `waitUntilDefer` and `kvRateLimitStore` (exact over a store
  with atomic `incr`, approximate without).
- `./adapters/node`: `fsBlobStore(dir)`, path-traversal safe.
- `./adapters/cloudflare`: `cloudflareKv`, `r2BlobStore`.
- `./adapters/upstash`: `upstashKv` (atomic `incr` via MULTI/EXEC),
  `upstashRateLimitStore`, `qstashQueue`.
- `./adapters/supabase`: `supabaseBlobStore` with signed download and upload URLs.
- No Netlify Blobs adapter: Netlify documents Blobs only through its SDK, not as
  an HTTP API. `waitUntilDefer(context)` covers Netlify background work.
- No new dependencies; every adapter is fetch or a structural binding type.

### signet-ai

Released in ai 0.4.0.

- `kvCache(kv)`: the `Cache` interface over a shared key-value store.
- `kvBudgetStore` also accepts a `KeyValueLike` (`set` with `ttlSeconds`), so an
  Upstash store fits as well as a raw Workers KV namespace.

### create-signet-app

Released in create-dobby-kit 0.4.0.

- The api template runs off Cloudflare too: `src/server.ts` serves the same app
  with `Bun.serve` (`bun run start`), and a `Dockerfile` on `oven/bun` runs it.
  The app moved to `src/app.ts`; `src/index.ts` is the Worker entry.

### signet-server 0.4.0

- **Breaking:** `clientIp(c, trust)` and `rateLimit({ trust })` take a trust
  setting: `"cloudflare"`, `{ forwardedHops: n }` or `"none"`. The old
  `clientIp` read `cf-connecting-ip` first and fell back to `x-forwarded-for`,
  so off Cloudflare a client could set `cf-connecting-ip` and pick its own
  bucket. Now `cf-connecting-ip` is read only under `"cloudflare"`;
  `forwardedHops: n` takes the n-th `x-forwarded-for` entry from the right.
  **Migration:** on Cloudflare pass `trust: "cloudflare"`; behind `n` proxies
  of your own pass `trust: { forwardedHops: n }`. `rateLimit` throws at
  construction when neither `trust` nor `keyFor` is given, rather than quietly
  putting all clients in one bucket; `trust: "none"` is the explicit opt-in to
  that. Custom `keyFor` is unaffected.
- **Breaking:** `clientIp` returns `string | null`, never `"unknown"`. A missing
  IP gets the key `no-ip` inside the limiter's own scope instead of a bucket
  shared by every limiter.
- IPv6 clients are keyed by their /64 (`2001:db8:0:1::/64`); IPv4-mapped addresses (`::ffff:1.2.3.4`) are keyed as the plain IPv4.
- The `memoryStore` doc said sliding window; it is a fixed window.

### signet-server 0.4.0

- New `csrfMiddleware` at `@dapplelight/signet-server/middleware/csrf`: Hono's
  `csrf()` (Origin + Sec-Fetch-Site) with origins from the same env keys as
  `corsMiddleware`, bearer-token requests skipped, and a 403 `FORBIDDEN` envelope.
  `corsMiddleware` now shares `allowedOrigins()` with it. The create-signet-app
  API template enables it on `/api/*`; existing apps need no migration, and apps
  with `sameSite: "none"` cookies should add it.

### signet-server 0.4.0 (web push)

- New `webCryptoPushSender` at `@dapplelight/signet-server/notify/push`: a
  `PushSender` for Workers that signs VAPID (ES256 JWT, RFC 8292) and encrypts
  the payload with aes128gcm (RFC 8291) on Web Crypto only, with no Node APIs
  and no new dependency. Pass it as `createPusher({ send })`. Also exported:
  `encryptAes128gcm`, `vapidJwt`. Tested against the RFC 8291 test vector.
  Not breaking: injecting your own sender (for example `web-push` on Node)
  still works.

### signet-server 0.4.0

- `createSentry` posts to the envelope endpoint (`/api/<project>/envelope/`),
  not the deprecated Store API, so it keeps working when Sentry retires it.
  **Breaking for `beforeSend` and tests:** the stack is no longer
  `event.extra.stacktrace` (a string); it is `exception.values[0].stacktrace.frames`
  (parsed, oldest first). Read frames there, and parse the request body as an
  envelope (three newline-separated JSON lines) if you stub `fetch`.
- `captureException(err, context, scope)`: `scope` carries `tags`, `request`
  (headers named like `key|token|secret|auth|cookie|session|password` dropped,
  other header values scrubbed) and `user`; `createSentry({ tags })` adds tags to
  every event. `parseStack` is exported.

### signet-lib 0.3.0

- create-signet-app 0.3.0: new apps depend on signet-server ^0.4.0 and signet-lib ^0.3.0; the API template turns on `csrfMiddleware` and passes `trust: "cloudflare"` to `rateLimit`.

- The date formatters take `{ timeZone }`. Date-only strings are not shifted.
- Currency formatters use each currency's own fraction digits when `exact`:
  JPY 0, KWD and BHD 3. **Behaviour change:** `exact` was always 2 decimals, so
  JPY and KWD output differs; USD and INR are unchanged.
- `Amount` accepts `bigint`; `{ minorUnits: true }` reads integer minor units
  (exact for a bigint). Migration: none for existing calls.
- Compact currency treats `or` (Odia) and `as` (Assamese) locales as lakh/crore.

### signet-ai 0.3.1

- Accepts signet-lib 0.3 as a peer (`^0.2.0 || ^0.3.0`).

### signet-ai 0.3.0

- **Breaking:** the budget ledger is async and takes a `BudgetStore`:
  `createBudgetLedger(windowUsd, windowSeconds, { store, perKeyUsd })`. Await
  `spentUsd`, `remainingUsd`, `canSpend` and `record`. `reset()` is gone.
- New stores: `durableObjectBudgetStore` + `BudgetCounter` at
  `@dapplelight/signet-ai/budget-do` (exact, global) and `kvBudgetStore`
  (approximate). The default `memoryBudgetStore` is per isolate, as before.
- **Breaking:** with a ledger, `createExtractor` throws `AI_UNPRICED_PROVIDER`
  when a provider has no `pricing`; pass `allowUnpriced: true` to opt out.
  Unpriced providers used to count as $0, so the cap never filled.
- **Breaking:** the ledger is checked on every call. It used to be checked only
  when the call passed `budget.windowUsd`; `windowUsd` and `windowSeconds` are
  removed from `BudgetOptions` (the ledger owns the window).
- `budget.key` charges a call to a per-user or per-key cap (`perKeyUsd`).
- `Pricing` fields are optional and add `perCallUsd`, for flat-rate providers.
  `workersAiProvider` takes an optional `pricing`.

- Open-source preparation: MIT license, package metadata, README,
  CONTRIBUTING, and the move to the `@dapplelight` npm scope (was `@nimit9`).
- **Breaking (server):** `betterAuthDefaults` now defaults `crossOrigin` to false
  (SameSite=Lax). Apps whose frontend and API are on different origins pass
  `crossOrigin: true`.
- **Breaking (server):** `corsMiddleware` allows the localhost dev origins only
  when `APP_ENV` (or `NODE_ENV`) is `local`, `development` or `test`.
- **Breaking (ui):** `Markdown` and `markdownToc` prefix heading ids with
  `user-content-` by default. Pass `idPrefix=""` for the old ids.
- **Breaking (server):** session secrets shorter than 32 characters now throw.
- `hashPasscode` stores `iterations:salt:hash`; old `salt:hash` values still verify.
- `timingSafeEqual` no longer reveals the expected value's length.
- `secureHeaders`: `relaxedPaths` cover sub-paths; adds COOP `same-origin` and
  CORP `same-site`.
- **Breaking (lib):** the API client throws `ApiError` on a 2xx with a non-empty,
  non-JSON body (use `raw()` for binaries); `+json` types such as
  `application/problem+json` are parsed. `Headers` objects passed as headers are
  kept. A 401 keeps the server's message and code on `AuthError`, and
  `onAuthError` receives the error.
- oauth-rs: P-384 keys without `alg` work; stale keys are kept when a JWKS
  refresh fails; JWKS fetch times out after 5 s; the header `alg` must match the
  selected key; bad base64 signatures are `TokenError`; `requireAtJwt` option.
- `parseQuery`: a repeated key becomes an array. Validation errors no longer use
  the deprecated `flatten()`.
- tokens: text, status and button colours meet WCAG AA (4.5:1) in editorial and
  cinematic, light and dark; input borders are visible; focus ring at full
  strength; 8px scrollbars; `tw-animate-css` ships so the overlay animations
  run; motion is off under `prefers-reduced-motion`. `test/contrast.ts` checks
  every theme.

### signet-lib 0.3.0 and signet-server 0.4.0: Content-Type, `qs` arrays, nested validation paths

- lib: the API client sends `Content-Type: application/json` only when a body is
  sent. A GET or body-less DELETE no longer makes a cross-origin preflight.
  Headers you set still win.
- lib: `qs({ tag: ["a", "b"] })` gives `?tag=a&tag=b`, which `parseQuery` reads
  back as an array. Null, undefined and empty items are skipped; an empty array
  adds nothing. A one-item array gives `?tag=a`, which `parseQuery` reads as the
  string `"a"`, because a URL cannot tell the two apart. A route whose schema is
  a bare `z.array(z.string())` then answers 400 VALIDATION_FAILED. Migration:
  wrap a lone string in the schema,
  `z.preprocess((v) => (typeof v === "string" ? [v] : v), z.array(z.string()))`.
- **Breaking (server):** `parseBody`, `parseQuery` and `parseParams` key
  `fieldErrors` by the full dotted path (`address.city`, `guests.2.name`), not
  by the first segment. Top-level keys (`email`) are unchanged. Migration: a
  client that read `fieldErrors.address` for a nested object now reads
  `fieldErrors["address.city"]`. `signet-lib/form` `applyServerErrors` already
  matches the new keys, turning `guests.2.name` into TanStack's `guests[2].name`.

- npm pages: every package lists homepage, repository, issues and keywords; `ui` and
  `tokens` get their own README; `create-signet-app` runs from npm (`bunx`).
- Docs site at https://signet.dapplelight.in; package homepages point there.
