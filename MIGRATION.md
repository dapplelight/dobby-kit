# Migrating products onto Dobby Kit

## Signet is now Dobby Kit

Only names changed. No component or server module behaves differently. The
sections after this one were written before the rename and use the old names.

| Old | New |
|---|---|
| `@dapplelight/signet-ai` | `@dobbykit/ai` |
| `@dapplelight/signet-cli` (command `signet`) | `@dobbykit/cli` (command `dobby-kit`) |
| `@dapplelight/signet-config` | `@dobbykit/config` |
| `@dapplelight/signet-db` | `@dobbykit/db` |
| `@dapplelight/signet-lib` | `@dobbykit/lib` |
| `@dapplelight/signet-mcp` | `@dobbykit/mcp` |
| `@dapplelight/signet-payments` | `@dobbykit/payments` |
| `@dapplelight/signet-server` | `@dobbykit/server` |
| `@dapplelight/signet-spec` | `@dobbykit/spec` |
| `@dapplelight/signet-test` | `@dobbykit/test` |
| `@dapplelight/signet-tokens` | `@dobbykit/tokens` |
| `@dapplelight/signet-ui` | `@dobbykit/ui` |
| `create-signet-app` | `create-dobby-kit` |
| repository `dapplelight/signet` | `dapplelight/dobby-kit` |

To upgrade an app, run these commands from the app's Git root with a local
checkout of Dobby Kit (run `bun install` in the checkout first; the script
uses its TypeScript parser):

```sh
bun /path/to/dobby-kit/scripts/rename-dobby-kit.ts --app --check
bun /path/to/dobby-kit/scripts/rename-dobby-kit.ts --app
git diff
```

`--check` lists tracked files with rewritable references and exits with code
1 if it finds any. The rewrite updates known package names in dependency
keys, JS and TS module references (including `require.resolve`, `mock.module`
and common Jest and Vitest mock helpers), quoted CSS `@import`s, and Biome and
TypeScript `extends` settings. It keeps the dependency ranges for you to
review, and running it again produces no further edits.

1. Review the diff. Update any remaining package paths by hand, including CSS
   `@source` lines.
2. In `package.json`, set the range of every renamed package to the first
   version published under its new name (`npm view @dobbykit/server
   versions`), then reinstall. An old range such as `^0.6.0` may match nothing
   under `@dobbykit`.
3. Point workflows that call `dapplelight/signet/.github/workflows/ci-bun.yml`
   at `dapplelight/dobby-kit`. GitHub does not redirect `uses:` after a
   repository rename.
4. Optional: re-add the MCP server as
   `claude mcp add dobby-kit -- bunx @dobbykit/mcp`. Tool permissions are
   keyed by that name (`mcp__dobby-kit__...`).

Unchanged, so nobody is signed out and no data is orphaned: storage keys,
cookies, `x-signet-*` headers, `signet:` events, `signet.*` i18n keys and
telemetry names, `signet_*` tables, exported identifiers such as
`SignetDbError`, `signet://` MCP resources and prompt names, `signet.json` and
`.signet/`, the `signet-db` actor id on version rows written by the system, the
codemod ids `dobby-kit upgrade` records in `signet.json`
(`signet-ai@0.4.0/...`, `signet-db@0.1.0/...`, `signet-server@0.4.1/...`; an
app that already ran one does not run it again), the `signet-db-check`,
`signet-doctor` and `signet-mcp` bins, and the `signet.dapplelight.in` domain.

### Hand migration of a sample app

A small catalog app used two client imports, two theme imports, shared
TypeScript and Biome presets, and a reusable workflow. Using local builds
under the old and new names, the hand migration took **24 seconds and 13
edits across six files**. The tool covers nine package-reference edits
across five files. The remaining four edits were three dependency version
ranges and one workflow target.

After changing the dependency names, TS imports, and TS preset, `tsgo
--noEmit` passed with six issues still present. Tailwind failed to resolve
the old theme import, Biome failed to resolve its old preset, three
`^0.6.0` ranges excluded the local `1.0.0` versions, and the workflow still
named the old repository. After the hand edits, TypeScript, Tailwind and
Biome passed and all three ranges matched. The workflow target was checked
against the local checkout. Registry resolution and a hosted workflow run
were outside the offline trial.

Assessed 2026-09-22. **Do app-b first** — it is small, low-risk, and
proves the packages work in a real product before touching the donor.

## Base UI is gone from kit-ui

`Button`, `Input`, `Tabs`, `Slider`, `Combobox` and `Drawer` now run on UI SDK, as `Dialog`
and `Select` already do, so kit-ui no longer imports Base UI and `@base-ui/react` is no
longer a peer dependency. Remove it from your app unless you use it yourself. Exports,
class names and `data-slot` names are the same; props and behaviour differ where UI SDK
(0.1.0-beta.2) cannot match Base UI. The owner accepted each difference below.

`Dialog` and `Select` (earlier change, see CHANGELOG): they take UI SDK's props, so
`handle`, `actionsRef` and `itemToStringValue` are gone; use UI SDK's `controller` and
`itemToValue`. A closed `Select` shows its item's label, not its value.

`Button`: no change in markup, classes, `data-*`, keyboard or form behaviour. Not matched:
a Base UI `Toolbar` or tab list around a Button no longer changes when Space presses,
`event.preventBaseUIHandler()` does nothing, and Shift, Ctrl, Alt or Meta held with Enter or
Space on a non-native element (`nativeButton={false}`) does not reach the click. Do: use
`render` with a real `<button>` where you need the modifier.

`Input`:
- Inside a Dobby Kit `Field` it joins the field by itself (label, description, error,
  `aria-invalid`), so a bare `<Input />` in a `Field` is now wired where it was not.
  Do: nothing; remove hand-written `aria-describedby`.
- It no longer joins a Base UI `Field` or `Form` around it. Do: use kit-ui's `Field`.
- It also writes `data-filled`, `data-readonly` and `data-required`, and no longer makes up
  an `id` when you give none. Do: pass `id` if a label points at it without `Field`.
- `value` and `defaultValue` are strings. Do: pass `String(n)` for a number.

`Tabs`:
- Values are strings (Base UI took any value, and 0 by default). Do: give each
  `TabsTrigger` and `TabsContent` a string `value`; with none given the first enabled tab
  is selected.
- `TabsList` no longer takes `activateOnFocus` or `loopFocus`; they are on `Tabs` as
  `activation="automatic"` (default `"manual"`, as before: arrows focus, Enter or Space
  select) and `loop` (default true). Do: move them to `Tabs`.
- `onValueChange` gets the value or `null` and UI SDK's details (`reason`, `cancel()`). Tabs also carry
  `data-selected`; `data-active` stays on the selected trigger.

`Slider`:
- A number is one thumb and an array one thumb per number; before, anything but an array drew
  two thumbs and submitted `name` twice. Do: pass `[min, max]` for a range.
- `thumbAlignment` and `thumbCollisionBehavior` are gone: a thumb stops at its neighbour
  (before `push`), and sits centred on its value, not kept inside the track at the ends.
  Do: nothing, or add padding to the track.
- A range submits one `start/end` value under `name`, not one per thumb.
- `onValueCommitted` and `minStepsBetweenValues` keep their names. The thumb is a wrapper with
  a native range input inside; its focus ring shows with `has-focus-visible`.
  `data-slot="slider-control"` is new.

`Combobox`:
- Props are UI SDK's: `inputValue` and `onInputValueChange` are `query` and `onQueryChange`,
  `itemToStringLabel` and `itemToStringValue` are `itemToLabel` and `itemToValue`;
  `openOnInputClick`, `inputRef` and the other Base UI props are gone. Do: rename.
- `ComboboxList` still takes a function of one item, called for each visible entry. Groups
  in `items` are `{ type: "group", label, items }` (before, `{ value, items }`) and
  `ComboboxCollection` takes the group's `items`. Do: change the group objects.
- `ComboboxChip` takes the `value` it stands for. `ComboboxTrigger` is a plain button; the input
  is the `combobox`. Its open state is `data-open` (before `data-pressed`), and
  `ComboboxClear` only shows while there is a value.
- Keyboard: the arrows wrap from the last item to the first (before they passed through the
  input with nothing highlighted); opening highlights the first item, not the selected one; a
  second Escape keeps the value; Enter with nothing highlighted leaves the list open.
- A popup holding its own input: moving focus to it and back to the trigger is yours now
  (`autoFocus`, `onOpenChangeComplete`). Without it focus stays on the trigger.
- The list opens in the top layer, so it shows above a `Dialog` with nothing extra.

`Drawer`:
- `swipeDirection` still names the edge (`"down"` is a bottom sheet). UI SDK moves the sheet
  with its own spring and dims the page itself: the 450ms curve, the exit timed by swipe
  strength, and `data-swiping`, `--drawer-swipe-*`,
  `--drawer-height`, `--drawer-frontmost-height` and `--nested-drawers` are gone. Do: style
  with `data-open`, `data-side`, `--drawer-progress` and `--drawer-dim`.
- Resting on a snap point of 0.5 the page behind dims at full strength, where it was half.
- `DrawerPortal` passes its children through, the sheet portals itself. The swipe handle is a
  decorative bar; for the pressable one use UI SDK's `DrawerHandle`.
- Nested sheets stack with UI SDK's `--drawer-stack`. The parent still gets
  `data-nested-drawer-open` while a nested sheet is open, and now also UI SDK's
  `data-nested-open`; the nested sheet gets `data-nested`.
- The trigger keeps `aria-expanded` and also gets `data-open` / `data-closed`.

## app-b — small, do this first

Local code that Signet now provides: `lib/api.ts`, `auth.ts`. **No local UI
components at all**, so nothing to delete or visually diff.

Already on current versions: `better-auth@^1.7.5`, `biome@latest`,
`typescript@latest`. Nothing to bump.

Steps:
1. Replace `apps/web/lib/api.ts` with `createApiClient` from `@dapplelight/signet-lib/api`.
2. Adopt the error envelope: `errorHandler` + `parseBody` from
   `@dapplelight/signet-server/http` in `apps/api`.
3. Adopt `socialProviders` from `@dapplelight/signet-server/auth/better-auth`; its
   provider-skip logic came from app-b. `betterAuthDefaults` is optional
   here: it now defaults to Better Auth's own behaviour, but app-b's
   config (BETTER_AUTH_URL, a comma list of origins) may already be all it needs.
   An earlier version of this step said behaviour was unchanged. It was not —
   the defaults were app-a's, including a disabled OAuth state check.
4. Optionally adopt `@dapplelight/signet-server/middleware` for cors and rate-limit.

Risk: low. No UI, no version jumps, and it already shares the conventions.

## app-a — large, do this second

29 local UI components — **exactly the set Signet was extracted from**, so this
is mostly deletion. Plus 16 modules with Signet equivalents: `lib/api.ts`,
`format.ts`, `query-client.ts`, `utils.ts`, `env.ts`, `runtime-env.ts`,
`sentry.ts`, `email.ts`, `notify.ts`, `validate.ts`, `auth.ts`, and the five
middlewares.

### Behaviour changes to expect — this is not a pure refactor

Signet's copies were **deliberately changed** during extraction. Migrating app-a
adopts those changes:

- **Every `<Badge>` changes colour.** The default variant went from
  `bg-accent-green` to `bg-primary`. That was a finance convention leaking into
  a generic component, but app-a is the product where it looked intentional.
  Expect a visible diff; decide whether app-a wants `variant="default"` or an
  explicit green variant at each call site.
- **`trend-chip` moved** out of the barrel to `@dapplelight/signet-ui/domain/trend-chip`.
  Imports must be updated; it is no longer exported from the index.
- **Badges become pills.** `rounded-4xl` referenced an undefined
  `--radius-4xl` and silently produced no radius. Now `rounded-full`.
- **`--color-cat-*` moved** to `@dapplelight/signet-tokens/finance.css`. Import that instead
  of `editorial.css` or the category colours vanish.
- **`getRuntimeEnv()` behaviour changed.** app-a's short-circuited to
  `process.env` whenever Bun was present, discarding injected Workers values.
  Signet's merges both, injected winning. Verify nothing depended on the old
  behaviour.
- **Validation errors move.** app-a stringified `flatten()` into the message
  field; Signet puts it in `details`. Any client code doing `JSON.parse` on an
  error message breaks and should read `ApiError.details.fieldErrors`.

### Version jumps required

app-a is on `typescript@^5.8.3`, `vite@^6.3.2`, `@tanstack/react-table@^8.21.3`,
`react-day-picker@^9.14.0`, `better-auth@1.6.9`, `date-fns@^4.1.0`.

Signet is on TS 7, Vite 8, react-table 9, day-picker 10. Three are breaking:

- **TypeScript 7** removed `baseUrl` — every tsconfig using it needs `paths`.
- **react-table 9** is opt-in features and a renamed API. app-a has its own
  table call sites beyond `data-table.tsx`; each needs the same treatment.
- **react-day-picker 10** renamed the `table` classname slot to `month_grid`.

`date-fns` can be dropped — `@dapplelight/signet-lib/format` uses `Intl`.

### Suggested order

1. Bump app-a to the Signet versions **first, on its own branch**, and get it
   green. Do not mix a version migration with a package migration.
2. Swap `packages/ui` for `@dapplelight/signet-ui`, import `finance.css`, review the Badge
   diff visually.
3. Swap the server modules one at a time, `env` and `middleware` first
   (mechanical), `auth` last (highest risk). `betterAuthDefaults` no longer
   defaults to app-a's settings. Carry over only the two that cost nothing:
   ```ts
   betterAuthDefaults(env, {
     sessionSeconds: 30 * 24 * 60 * 60,
     rateLimit: { window: 60, max: 10 },
   })
   ```
   **Drop `cookieCacheSeconds: 300` and `skipStateCookieCheck: true`** (ticket
   #1378). Neither is a Signet default, and app-a keeps one only with a written
   reason in its own repo:
   - `cookieCacheSeconds`: a deleted account or revoked session stays signed in
     up to 5 minutes. Its only upside is skipping one session DB read per
     request. Keep it only if app-a has measured that read as a real cost and
     accepts the 5-minute revocation delay; otherwise drop it.
   - `skipStateCookieCheck`: turns off the OAuth callback CSRF (login CSRF)
     check. There is no safe reason to keep it. If OAuth sign-in fails without
     the state cookie, fix the cookie (`crossOrigin: true`, `COOKIE_DOMAIN`,
     callback on the same site) instead of disabling the check. Test Google
     sign-in on a staging deploy after dropping it.
4. Delete the local copies only once each swap is green.

### Why not a big-bang migration

app-a has no test suite I have verified. Every change above is individually
recoverable; combined, a regression has too many candidate causes.
