<p align="center"><img src="https://raw.githubusercontent.com/dapplelight/dobby-kit/main/docs/brand/mark-color.svg" width="72" height="72" alt="Dobby Kit"></p>

# @dobbykit/ui

68 React components (62 in `components/ui`, 6 in `domain/`) on Tailwind v4, in the shadcn style, styled only through
[Dobby Kit theme tokens](https://www.npmjs.com/package/@dobbykit/tokens).
Swap the theme file and every component changes; no component is edited.

Part of [Dobby Kit](https://github.com/dapplelight/dobby-kit). Docs:
https://dobbykit.dapplelight.in/

Docs for the installed version ship inside the package: start at
`node_modules/@dobbykit/ui/docs/index.md`.

## Install

```bash
bun add @dobbykit/ui @dobbykit/tokens
```

`src/app.css`:

```css
@import "tailwindcss";
@import "@dobbykit/tokens/dobby.css";
@import "@dobbykit/tokens/base.css";
/* Tailwind does not scan node_modules; the kit's class names must be seen. */
@source "../node_modules/@dobbykit/ui/dist";
```

The `@source` path is relative to the CSS file: `../node_modules` is right for
`src/app.css` at the project root; adjust the `../` count if your CSS lives
elsewhere (in a monorepo, point it at wherever `node_modules` is hoisted).

`src/components/example.tsx`:

```tsx
import { Button, DataTable, EmptyState } from "@dobbykit/ui"
// or one component at a time, to keep the module graph small:
import { Button } from "@dobbykit/ui/components/button"
```

### Peer dependencies

Installed by you, not by Dobby Kit. With bun, `bun add <package>`; with npm,
`npm i <package>`; with pnpm, `pnpm add <package>`. Versions are the
`peerDependencies` ranges in `package.json`.

Required:

| Package | Range |
|---|---|
| `react`, `react-dom` | `>=19.0.0` |
| `@dobbykit/tokens` | `^1.0.0` |
| `@tanstack/react-table` | `>=9.0.0` |
| `class-variance-authority` | `>=0.0.0` |
| `clsx` | `>=2.0.0` |
| `tailwind-merge` | `>=3.0.0` |
| `lucide-react` | `>=1.0.0` |
| `input-otp` | `>=1.4.0` |
| `react-day-picker` | `>=10.0.0` |

Optional (`peerDependenciesMeta`), needed only for the component named:

| Package | Range | Needed by |
|---|---|---|
| `recharts` | `>=3.8.0 <4` | `chart`, `screens/cost-dashboard`, `screens/subscription-charts` |
| `@tanstack/react-hotkeys` | `>=1.0.0 <2.0.0` | `shortcuts` |
| `react-markdown`, `remark-gfm`, `remark-parse`, `unified`, `github-slugger` | `>=10.0.0`, `>=4.0.0`, `>=11.0.0`, `>=11.0.0`, `>=2.0.0` | `markdown`, `fold` |
| `@tiptap/react`, `@tiptap/pm`, `@tiptap/starter-kit`, `@tiptap/extension-mention`, `@tiptap/extension-link` | `>=3.34.0 <4` | `rich-text-editor` |
| `@autoform/react`, `@autoform/zod`, `@tanstack/react-form`, `zod` | `^5.0.0`, `^6.0.0`, `^1.0.0`, `^4.6.7` | `schema-form` |

## What is in it

- The shadcn set: `alert`, `badge`, `button`, `calendar`, `card`, `checkbox`,
  `dialog`, `drawer`, `dropdown-menu`, `input`, `input-group`, `input-otp`,
  `label`, `pagination`, `popover`, `progress`, `select`, `skeleton`, `slider`, `switch`, `table`, `tabs`, `textarea`, `tooltip`.
  There is no `sheet` component: use `drawer`, or `presentation="auto"` on `dialog`, `popover`, `select` and `dropdown-menu` (a bottom sheet on a phone, the usual popup elsewhere).
- App pieces: `empty-state`, `error-state`, `kbd` (a key cap), `pill-group`
  (pick one of a row of pills), `qr-code` (themed, printable QR code with optional standalone SVG download), `search-input`, `skip-link` ("Skip to
  content"), `theme-provider` and `theme-toggle` (dark mode).
- Answers as sentences: `answer-headline`, `metric-headline` (one metric with
  its trend; not in the barrel: import it from
  `@dobbykit/ui/components/metric-headline`) and `privacy-mask` (a
  one-tap "hide values" display setting, not a security boundary).
- Run traces and review rows: `action-row`, `stage-rail`, `decision-callout`,
  `fold`, `log-view` and `logo-stack`, see
  [Run traces and review rows](#run-traces-and-review-rows). `log-view` needs
  `@legendapp/list` (optional peer), so it is not in the barrel: import it from
  `@dobbykit/ui/components/log-view`.
- Extras: a virtualised `data-table`, `combobox`, `stat-strip`,
  `markdown` (safe by default), `emoji-picker`. `markdown`
  and `emoji-picker` are not in the barrel: import them from
  `@dobbykit/ui/components/markdown` and
  `@dobbykit/ui/components/emoji-picker`.
- `chart`: the shadcn chart on recharts (`ChartContainer`, tooltip and legend
  parts, series colours from theme tokens) and `PaceChart`, usage against an
  even pace and a limit. Not in the barrel: import it from
  `@dobbykit/ui/components/chart`.
- `schema-form`: `SchemaForm` draws a form from a zod object schema (or an
  AutoForm `SchemaProvider`) with Dobby Kit's controls; `onSubmitError` gets a
  rejected submit and the form, to put server errors back on fields. Not in the
  barrel: import it from `@dobbykit/ui/components/schema-form`.
- `shortcuts`: on TanStack Hotkeys. `ShortcutsHelp` is the `?` overlay listing
  every described shortcut, `useListNavigation` moves through a list with j/k
  and opens with Enter, and `ShortcutCommands` offers single-key shortcuts as
  command-palette items. Not in the barrel: import it from
  `@dobbykit/ui/components/shortcuts`.
- Basics on UI SDK behaviours (see below): `toast`, `alert-dialog`, `field`,
  `avatar`, `radio-group`, `command` (with a ⌘K `CommandDialog`), `timeline`,
  `stepper`, `sidebar`, `breadcrumb`, `spinner`. `toast` has sonner's API
  (`toast()`, `toast.success()`, `<Toaster position closeButton />`), so the
  `create-dobby-kit` template's sonner Toaster can be swapped for it by
  changing two imports.
- `domain/` components that carry product vocabulary, such as `trend-chip`,
  kept out of the main barrel. `domain/job-runs` is a table of background-job
  runs (status, attempts, error, retry and cancel) on `data-table`; it takes
  plain rows such as kit-server's `jobs.status(id)` and callbacks.
  `domain/upload` is a drag-and-drop uploader with per-file progress (XHR to
  a presigned URL), retry, and size/type hints; `getTarget` and `onUploaded`
  talk to your server.
  `domain/amount` formats money: the locale's grouping (₹12,50,000 in
  en-IN), the currency's own decimals, minor units and bigints exactly,
  compact lakh/crore ("₹12.5L", "₹1.2Cr"), a sign, and `tone` colours from
  the theme's `--money-*` slots (falling back to the status accents), with a
  class per part (`currency`, `integer`, `fraction`…). `domain/kanban` is a
  board whose cards move between columns by pointer drag or keyboard (Space
  picks up, arrows move, Space drops, Escape cancels), announced in a live
  region; the board is a plain `{ column: ids[] }` object.
  `domain/trace-waterfall` is a run timeline: plain spans
  (`{ id, parentId?, name, start, end?, status, meta?, detail? }`) as bars on
  a time axis from 768px up, nested under collapsible parents, and as a list
  with a thin duration bar per row on phones (tap opens the row's detail).
  Arrow keys move and fold, Enter calls `onSelect`.
- Hooks, one subpath each: `hooks/use-media-query`, `hooks/use-debounce`,
  `hooks/use-local-storage` (JSON, SSR-safe, synced across tabs),
  `hooks/use-copy` (clipboard with a `copied` flag) and
  `hooks/use-intersection` (on screen or not, for lazy loading).
- `screens/` ready screens, out of the barrel: `auth-screens` (sign in / up
  by email or phone code, OAuth, verify, session expired), `account-screens`
  (profile, devices, API keys), `notification-screens` (inbox, preferences)
  and `privacy-screens` (DPDP consents, export and erasure requests). Plain
  data in, callbacks out, shaped like kit-server and kit-db; wire them
  through `createRpcClient`. Strings come from `DEFAULT_*_LABELS` and the
  `labels` prop; parts take `className`, composites `classNames`. Demo:
  `screens-user.html` in the showcase (linked from its header).
- `screens/admin-screens`: `AdminScreen`, an admin panel generated from
  kit-db's `defineAdmin` metadata over kit-server's `adminRoutes`
  (`createAdminApi({ baseUrl: "/admin" })`): table list, server sort,
  filters, search and cursor pages, deleted rows, a record form built from the
  column types, create, bulk delete, row actions and the audit trail. Every
  part is exported (`AdminPanel`, `AdminTable`, `AdminRecordSheet`…) with
  `useAdmin()` for your own.
- `screens/billing-screens`: `BillingScreen` and `Paywall` on kit-db
  entitlements and kit-payments: plan picker (web and store plans,
  monthly / yearly), current plan with `currentPeriodEnd` and source, restore
  purchases, usage meters, GST invoice links and a wallet balance.
  `plansFromEntitlements(definePlans(...), display)` builds the plan list.
- `screens/monetisation-screens`: `RemotePaywall` renders the server's
  offering (kit-db `createOfferings`: copy, plans shown, highlighted plan
  and badge, trial text, button text, prices per store) on the `Paywall`
  parts and hands the matching product to your checkout;
  `plansFromOffering(offering, source, display)` is the plan list it uses.
  `CustomerCenter` is the self-serve page on kit-db `createCustomers`:
  plan and renewal date, cancel with the retention offer first, a store
  manage link instead for App Store and Google Play, refund request and
  contact support. `CustomerTimeline` is the admin view of one customer's
  purchases, renewals, refunds, cancellations, billing issues and grace
  periods across stores and web, with ledger totals.
- `screens/experiment-screens`: `ExperimentList` and `ExperimentResults`,
  the admin readout of a kit-db experiment (exposures, conversions, rate,
  lift and p-value per variant against the control) with start, stop and
  roll out a winner, over kit-server's `experimentAdminRoutes`.
  `ExperimentForm` creates and edits one (key, variants with weights, a
  JSON value or, with `offerings`, an offering and version per variant,
  goal event, audience, start and stop). `PricingExperimentResults` is a
  pricing experiment's readout from `GET /pricing/:experiment`: per variant
  the offering, conversion with lift and p-value, trial conversion, revenue
  per exposed user and an LTV marked as an estimate, with one-click rollout.
- `screens/status-screens`: `StatusPage`, the public status page from
  kit-db's `status.summary()`: overall status, a maintenance notice,
  components and recent incidents with their updates. `StatusAdmin` is the
  admin screen over `statusAdminRoutes`: the maintenance switch with message
  and until, component statuses, and incidents opened, updated and resolved
  (updates are append-only); its parts (`MaintenanceForm`,
  `ComponentStatusList`, `IncidentForm`, `IncidentUpdateForm`) are exported.
  periods across stores and web, with ledger totals. `RemotePaywall` shows
  the customer's best offer (free trial, intro or win-back, from
  `customers.withOffers`), passes it to `onPurchase`, and calls
  `onImpression` once per offering version for paywall conversion;
  `PromotionalGrantForm` grants a plan for some days from admin.
- `screens/funnel-screens`: `WebFunnel` walks a web-to-app funnel from
  kit-server's funnel routes (questions, then `RemotePaywall` with the
  URL discount priced in, then email and code) and hands the checkout to
  you; `ExpressCheckout` mounts Stripe's Express Checkout Element (Apple Pay,
  Google Pay) and Payment Element with Stripe.js loaded at runtime (nothing
  bundled); `FunnelRedemption` waits for the webhook, then offers "Open the
  app" and the code to paste. Fetch `GET /sessions/:id` from the same site with
  `credentials: "include"`: only the checkout's browser (HttpOnly cookie) gets the
  link; anyone else sees "paid, we emailed you the link".
- `screens/subscription-charts`: `SubscriptionCharts` on kit-db
  `createCharts`: MRR per currency (and a converted total), active
  subscribers and trials, new versus renewal revenue and refunds, churn and
  trial conversions, paywall views against conversions, with filters by
  store, plan, country and offering, saved audiences and a CSV link. Needs
  recharts (optional peer), so it is its own export path.
- `screens/cost-dashboard`: `CostDashboard` on kit-server's
  `observabilityAdminRoutes`: spend over time with cache savings, spend by
  model, top spenders (hashes as given) and global cap bars; give it `data` or a
  `fetcher(days)`. Needs recharts (optional peer), so it is its own export path.
- `screens/api-screens`: `ApiReference`, an endpoint reference rendered from
  the OpenAPI 3.1 document of kit-server's `openApiSpec`, and
  `WebhookDeliveryLog`, kit-db's webhook deliveries over kit-server's
  `webhookRoutes`, with a status filter, response details and redeliver.
- `screens/growth-screens`: `WaitlistJoin` (with the place in line),
  `InviteAccept`, `ReferralCard`, `OnboardingChecklist`, `FeedbackWidget` /
  `FeedbackForm` and `WhatsNew`, shaped like kit-db's growth results.
- `screens/workflow-screens`: `WorkflowRunTimeline` (run status, who or
  what it is waiting on, every step with retries and decisions, cancel) and
  `ApprovalInboxCard` (approve / reject with a reason), shaped like
  kit-db's `wf.get(id)` and `wf.pendingApprovals(user)`.
  Demo for these four: `screens-ops.html` in the showcase (`?screen=`,
  `?theme=`, `?dark=1`).
- `screens/org-screens`: `OrgSwitcher`, `MembersList` (roles, remove, leave,
  pending invites), `InviteDialog` (one-time link with Copy),
  `AcceptInvitePage` (a page around `InviteAccept`) and `OrgSettings` (name,
  theme, brand colour with a `buildTheme` preview), shaped like
  kit-server's `orgRoutes` responses. Demo: `screens-orgs.html`.
- `screens/collab-screens`: `CommentThreads` (threads, replies, edit with
  an "edited" marker, delete, a composer), `MentionTextarea` (type `@` for a
  member picker; the body stores `@[Name](user:<id>)`, so a rename never
  breaks a mention), `ActivityFeed` ("Asha changed status to Done", comments,
  Load more) and `VersionHistory` (versions, a field diff, Restore, Undo with
  the server's conflict message), shaped like kit-db's `createCollab` and
  kit-server's `collabRoutes`. Demo: `screens-collab.html`.
- `screens/abuse-screens`: `CaptchaWidget` (loads Cloudflare Turnstile or
  hCaptcha and reports the token for kit-server's `requireCaptcha`;
  `provider="test"` reports the test token with no script) and
  `AiSpendAdmin` (spend against caps today and this month, top users and
  orgs, set and remove caps), shaped like kit-server's
  `aiSpendAdminRoutes`.
- Real-time: `hooks/use-channel` and `screens/realtime-screens`, see
  [Real-time](#real-time). Demo: `screens-realtime.html`.
- Data editing: `domain/csv-import`, `components/data-grid` and
  `components/rich-text-editor`, see [Data editing](#data-editing).

### Real-time

On server's realtime hub (`@dobbykit/server/realtime`).
`hooks/use-channel` has `createRealtimeClient` (reconnects with backoff,
rejoins resuming from the last event, pings on the hub's heartbeat, drops
duplicate events, applies shared state by version), `useChannel(client,
channel, { onEvent })` (presence, shared state, `set`, `setTyping`,
`setEditing`, and `stale` / `conflict` flags with `acknowledge`),
`usePresence` and `useRecordChanges`. `screens/realtime-screens` has
`AvatarStack`, `EditingBadge`, `TypingIndicator` (a polite live region) and
`RecordChangedBanner` ("this record changed, reload?"); strings come from
`DEFAULT_REALTIME_LABELS` and the `labels` prop.

```tsx
const live = createRealtimeClient({ url: `/realtime?org=${orgId}` })
function Doc({ id, me }) {
  const ch = useChannel(live, `record:docs:${id}`)
  const { changed, change, dismiss } = useRecordChanges(live, `record:docs:${id}`, { selfId: me })
  return (<>
    <RecordChangedBanner changed={changed} by={change?.data?.name} onReload={() => { refetch(); dismiss() }} />
    <AvatarStack members={ch.members} selfId={me} />
    <EditingBadge members={ch.members} selfId={me} field="title" />
    <input onFocus={() => ch.setEditing("title")} onBlur={() => ch.setEditing(null)} onInput={() => ch.setTyping(true)} />
    <TypingIndicator members={ch.members} selfId={me} />
  </>)
}
```

A user removed from the org or whose session expired is not reconnected
(close codes 4003 and 4001); anything else reconnects with backoff.

### Data editing

Three pieces for editing data in a product, all on theme tokens, with
`DEFAULT_*_LABELS` + `labels` for every string, `className` plus
`classNames` per part, `data-slot` and state attributes on every part, and
copy-in with
`bunx @dobbykit/cli add data-grid` (or
`rich-text-editor`, `csv-import`).

- `domain/csv-import`: `CsvImport` takes a file or pasted text, parses it
  (RFC 4180: quoted fields, `""`, line breaks inside quotes, CRLF, a BOM; the
  separator is detected), matches columns to `fields` by name, key or alias,
  validates every row with your zod schema (or anything with `safeParse`),
  shows errors per cell with a "rows with errors" filter and a download of
  them, and passes the valid rows to `onImport`. Return kit-db's
  `bulkInsert` report and its errors land on the right line and field.
  `parseCsv`, `toCsv`, `autoMatch` and `validateRows` are exported for your
  own flow.
- `components/data-grid`: `DataGrid` is an editable grid on the same
  react-table core and Table parts as `DataTable`: text, number, select, date
  and checkbox cells; one tab stop with arrows, Home/End, PageUp/PageDown,
  Ctrl+arrows, Enter or F2 or typing to edit, Enter/Tab to save and move,
  Escape to cancel; Shift+arrows select a range, Ctrl+C copies it as TSV,
  Ctrl+V pastes a TSV block (or fills the range with one value), Delete
  clears it; Shift+Space or the checkbox column selects rows; header sort
  and keyboard column resize; rows are virtualised (10k+). `onChange` gets
  every edit, paste and clear as a batch; the grid shows the new values at
  once, and a throw (or returned failures) puts them back with the error on
  each cell (`aria-invalid`, `data-error`) and in a live region. It is a
  `role="grid"` with `aria-rowcount`, `aria-rowindex`, `aria-colindex`,
  `aria-selected` and `aria-sort`.
- `components/rich-text-editor`: `RichTextEditor` is built on Tiptap v3
  (optional peers: `bun add @tiptap/react @tiptap/pm @tiptap/starter-kit
  @tiptap/extension-mention @tiptap/extension-link`; like `chart`, it is not
  in the barrel, so apps without Tiptap are unaffected). Bold, italic, inline
  code, links, two heading levels, bulleted and numbered lists
  (Mod+B/I/E/K), a WAI-ARIA toolbar, and `@` mentions through Tiptap's
  suggestion API with `onMentionSearch`, the same people search
  `MentionTextarea` uses. The value is markdown written by walking the
  editor's HTML through an allowlist, and pasted HTML goes through the same
  allowlist, so pasted scripts, handlers, styles and `javascript:` links
  never reach it; mentions are stored as
  `@[Name](user:<id>)`, so kit-db's `createCollab` parses and notifies
  them as it does for comments. `RichTextContent` and `richTextToHtml`
  render stored markdown as HTML that is safe by construction. On the
  server, pass bodies through kit-server's `sanitizeMarkdown`.

```tsx
const schema = z.object({ name: z.string().min(1), email: z.email(), plan: z.enum(["free", "pro"]) })
<CsvImport
  fields={[{ key: "name", required: true }, { key: "email", aliases: ["E-mail"] }, { key: "plan" }]}
  schema={schema}
  onImport={(rows) => api.post("/customers/import", { rows })} // returns bulkInsert's report
/>

<DataGrid
  aria-label="Customers"
  rows={rows}
  getRowId={(r) => r.id}
  selectable
  columns={[
    { id: "name", header: "Name" },
    { id: "seats", header: "Seats", type: "number" },
    { id: "plan", header: "Plan", type: "select", options: [{ value: "free", label: "Free" }, { value: "pro", label: "Pro" }] },
    { id: "renews", header: "Renews", type: "date" },
    { id: "active", header: "Active", type: "checkbox" },
  ]}
  onChange={async (changes) => {
    await api.patch("/customers", { changes }) // a throw reverts and marks the cells
    setRows((all) => applyChanges(all, changes))
  }}
/>

<RichTextEditor aria-label="Note" value={body} onValueChange={setBody} onMentionSearch={(q) => api.get(`/mentions?q=${q}`)} />
<RichTextContent value={body} />
```

Demo: `data-edit.html` in the showcase.

### Run traces and review rows

`stage-rail`, `decision-callout`, `diff-view`, `log-view` and `logo-stack` are in the main
barrel.
`action-row` and `fold` are imported from their own paths; `fold` renders
Markdown, so it needs the optional peers `markdown` needs.

`ActionRow`: one item that waits on the user, with `tone` `neutral`, `ask` or
`warn`.

```tsx
import { Button } from "@dobbykit/ui"
import { ActionRow } from "@dobbykit/ui/components/action-row"

<ActionRow
  tone="ask"
  title="Merge PR #482"
  description="CI passed. Merging adds 3 commits to main."
  actions={<Button>Merge</Button>}
/>
```

`StageRail`: one segment per stage of a run; `current` counts from 0.

```tsx
import { StageRail } from "@dobbykit/ui"

<StageRail aria-label="Run progress" stages={["Plan", "Build", "Verify"]} current={1} />
```

`DiffView`: a unified diff, file by file, with notes (and your buttons) under
any line. Two columns at 834px and up, one on phones.

```tsx
import { DiffView } from "@dobbykit/ui"

<DiffView
  diff={gitDiffText}
  annotations={[{ file: "src/app.ts", line: 12, tone: "info", content: "Renamed here.", actions: <Button size="sm">OK</Button> }]}
/>
```

`LogView`: a live log that follows new lines until the reader scrolls up,
then offers "Jump to latest". Search marks every match; copy takes it all.

```tsx
import { LogView } from "@dobbykit/ui"

<LogView lines={[{ time: "09:00:01", level: "info", text: "Started" }, "plain line"]} />
```

`DecisionCallout`: what was decided and why, inside a `TimelineItem`.

```tsx
import {
  DecisionCallout, DecisionCalloutReason, DecisionCalloutTitle,
  Timeline, TimelineItem, TimelineMarker, TimelineTitle,
} from "@dobbykit/ui"

<Timeline aria-label="Run trace">
  <TimelineItem status="complete">
    <TimelineMarker />
    <TimelineTitle>Build</TimelineTitle>
    <DecisionCallout>
      <DecisionCalloutTitle>Ran only the affected tests</DecisionCalloutTitle>
      <DecisionCalloutReason>3 of 61 packages changed; 18 s instead of 6 min.</DecisionCalloutReason>
    </DecisionCallout>
  </TimelineItem>
</Timeline>
```

`Fold`: long Markdown behind one row with a "Show more" link.

```tsx
import { Fold } from "@dobbykit/ui/components/fold"

<Fold title="Builder notes" detail="12 lines">{notes}</Fold>
```

`LogoStack`: overlapping project marks, then "+N" past `max` (default 4).
`lightTile` puts a light tile behind a dark mark on a dark page.

```tsx
import { LogoStack } from "@dobbykit/ui"

<LogoStack
  max={3}
  marks={[
    { src: "/logos/acme.png", alt: "Acme" },
    { src: "/logos/globex.png", alt: "Globex", lightTile: true },
  ]}
/>
```

## Behaviours and recipes

The basics are built from behaviours: keyboard, focus, selection, dismissal
and the ARIA they need. [UI SDK](https://ui-sdk.dev) (`@ui-sdk/core` and
`@ui-sdk/react`, pinned to an exact beta) implements them inside this package;
nothing from it appears in kit-ui's exports, so it can be replaced here
without an app changing. Each component's source starts with its recipe:

| Component | Recipe |
|---|---|
| `button` | press (a link or any element renders as a button with Space and Enter; `onClick` never holds the button pending) |
| `toast` | live-region + timers + swipe + dismiss + shortcut (F6) |
| `alert-dialog` | popup + focus-trap + dismiss |
| `field` | field-wiring (label names, description and error describe, aria-invalid) |
| `avatar` | image-loading |
| `radio-group` | selection + roving-focus |
| `command` | selection + typeahead + filter; `CommandDialog` adds popup + focus-trap + dismiss + shortcut + controllable-state |
| `timeline` | roving-focus |
| `stepper` | roving-focus + status |
| `sidebar` | disclosure + controllable-state + shortcut; on phones the Drawer's popup + focus-trap + dismiss + swipe |
| `breadcrumb` | landmark |
| `spinner` | live-region |
| `screens/billing-screens` | selection + roving-focus + controllable-state + live-region |
| `screens/monetisation-screens` | selection + roving-focus + controllable-state + live-region |
| `screens/experiment-screens` | selection + live-region + field-wiring |
| `screens/status-screens` | live-region + field-wiring + roving-focus (timeline) |
| `screens/funnel-screens` | selection + controllable-state + live-region |
| `screens/subscription-charts` | field-wiring (labelled filters) + controllable-state (filters) |
| `screens/cost-dashboard` | controllable-state (range) + live-region (loading, error) |
| `screens/growth-screens` | selection + roving-focus + controllable-state + popup + dismiss + live-region + field-wiring |
| `screens/workflow-screens` | roving-focus (timeline) + live-region + field-wiring |
| `screens/org-screens` | popup + dismiss + live-region + field-wiring + controllable-state |
| `screens/collab-screens` | combobox (mention picker: aria-activedescendant, arrows, Enter/Tab, Escape) + live-region |
| `domain/amount` | money-format + tone (colour from the `--money-*` slots) |
| `domain/kanban` | controllable-state + live-region + drag + keyboard-move |
| `domain/trace-waterfall` | roving-focus (tree) + tooltip + reduced-motion |
| `screens/admin-screens` | selection + controllable-state + popup + focus-trap + dismiss + roving-focus (tabs) + field-wiring |

`@dobbykit/ui/behaviors` exports the behaviours a new component
needs directly, with Dobby Kit's own types: `useShortcut(keys, handler)` and
`useShortcutLabel(keys)` ("mod+k" is ⌘ on Apple platforms, Ctrl elsewhere),
`useControllableState({ value, defaultValue, onChange })`, and
`matchScore(text, query)`, the fuzzy score Command ranks by.

`Field` takes a TanStack Form field's `state.meta.errors` as `errors`, the same
shape `@dobbykit/lib/form` reads. `Command` takes `filter={false}`
with your own results, so a `@dobbykit/lib/search` result list can
drive it.

### QR code (`@dobbykit/ui/components/qr-code`)

`QrCode` renders a responsive, themed QR code inside a `Card` with a built-in four-module quiet zone, accessible `role="img"` label, loading `Skeleton`, blank-value `EmptyState`, and capacity-error `Alert`. Set `downloadable` to show the optional outline `Button` that exports a standalone `#000000`-on-`#ffffff` SVG with no CSS variables and no payload text interpolated into the markup (default filename `qr-code.svg`). In `@media print`, the download button is hidden and modules force pure black on pure white.

Error-correction levels (`level`, default `"medium"`) and UTF-8 byte limits (ISO/IEC 18004 Version 40, byte mode):

| Level | Alias | Recovery | Max UTF-8 bytes |
|---|---|---|---|
| `"low"` | `"L"` | ~7% | 2,953 |
| `"medium"` (default) | `"M"` | ~15% | 2,331 |
| `"quartile"` | `"Q"` | ~25% | 1,663 |
| `"high"` | `"H"` | ~30% | 1,273 |

Payloads exceeding the limit for the selected level render a destructive `Alert` (and `encodeQr` throws `QrCapacityError`). Non-ASCII UTF-8 payloads emit a 12-bit UTF-8 ECI header (ECI 26), reducing the Version 40 limit by 1 byte per level. All default copy (`qrCodeLabel`, `qrDownloadSvg`, `qrEmptyTitle`, `qrEmptyDescription`, `qrErrorTitle`, `qrErrorDetail`) lives in `LabelsProvider` and can be overridden per instance via props.

### Media gallery (`@dobbykit/ui/components/media-gallery`)

`MediaGallery` renders a responsive photo grid (2 columns on phones, 3–4 on tablets, 4–5 on desktop) with a full-screen lightbox (`Dialog`), ScreenTile zoom and pan (50%–400%), optional multi-selection (`Checkbox` + floating capsule selection bar), loading `Skeleton`, `EmptyState`, `ErrorState`, and broken-image fallbacks. Tile triggers are siblings of selection checkboxes, caller badges (`item.badges` / `renderBadges`), and item actions (`item.actions` / `renderItemActions`), so interacting with checkboxes or actions never opens the viewer.

Key props:

| Prop | Default | Purpose |
|---|---|---|
| `items` | — | Photos with stable `id`, `src`, `title`, and optional `thumbnailSrc`, `alt`, `caption`, `aspectRatio`, `badges`, `actions` |
| `selectable` | `false` | Enables tile checkboxes and the floating bottom capsule selection bar |
| `selectedIds` / `defaultSelectedIds` / `onSelectedIdsChange` | `[]` | Controlled or uncontrolled selected photo IDs |
| `activeId` / `defaultActiveId` / `onActiveIdChange` | `null` | Controlled or uncontrolled open lightbox photo ID |
| `loading` / `skeletonCount` | `false` / `8` | Renders a matching `aria-busy` skeleton grid |
| `error` / `onRetry` | `false` | Renders `ErrorState` with optional retry |
| `renderSelectionActions` / `renderLightboxActions` | — | Caller action slots inside the floating selection bar and lightbox bar |

Keyboard controls:

| Context | Key | Action |
|---|---|---|
| Grid tile | `Enter` / `Space` | Open photo in lightbox |
| Tile checkbox | `Space` | Toggle selection without opening lightbox |
| Lightbox | `ArrowLeft` / `ArrowRight` | Previous / next photo (stops at first/last, resets zoom and pan) |
| Lightbox | `+` / `=` / `-` / `0` | Zoom in, zoom out, reset to 100% |
| Lightbox | `Escape` | Close viewer and restore focus to the opening photo (or nearest remaining photo / gallery container if removed) |

All default copy (`mediaEmptyTitle`, `mediaEmptyDescription`, `mediaImageUnavailable`, `mediaSelectedCount`, `mediaSelectAll`, `mediaSelectItem`, `mediaOpenItem`, `mediaPrevious`, `mediaNext`, `mediaPosition`) lives in `LabelsProvider`.

## Customising

Every basic follows the same contract, and a new component should too:

- **Tokens only.** Colours, radii and type come from theme utilities
  (`bg-popover`, `text-text-muted`, `border-border`, `rounded-lg`); never a hex
  value or a stock palette colour.
- **`className` on every part**, merged over the defaults with `cn`
  (tailwind-merge), so a later class wins. Composite components take
  `classNames` per part (`Toaster`, `Stepper`) or a named class prop
  (`backdropClassName`, `wrapperClassName`, `contentClassName`).
- **State as `data-*`.** Style any state from CSS: `data-open`,
  `data-highlighted`, `data-checked`, `data-disabled`, `data-invalid`,
  `data-complete` / `data-current` / `data-upcoming`, `data-state`.
- **All text overridable** for translation: `label`, `closeLabel`, `title`,
  `description`, `aria-label` have English defaults and are props.
- **Parts are exported** one by one (`SidebarHeader`, `CommandItem`…), and
  `render` swaps a part's element (`render={<Button variant="destructive" />}`,
  `render={<Link to="/" />}`).
- **Controlled or not.** Stateful parts take `open` / `value` with
  `onOpenChange` / `onValueChange`, or `defaultOpen` / `defaultValue`.

## Build a new component

When kit-ui has no component for a need, build it in this package from
`kit-ui/behaviors` and theme tokens, the way `sidebar` and `stepper` are:

1. Write its recipe first: which behaviours it needs (popup, dismiss,
   focus-trap, selection, roving-focus, typeahead, filter, shortcut,
   controllable-state, live-region). Put it as the `// Recipe:` line at the
   top of the file; kit-mcp's `compose_component` reads it.
2. Reuse a kit-ui part that already has the behaviour (Drawer and Dialog
   for popups, Timeline for roving focus over a list, Command for filtering)
   before reaching for a new one. Take state and shortcuts from
   `kit-ui/behaviors`. Import `@ui-sdk/*` only inside this package, never
   in its exported types.
3. Style with token utilities and the customising contract above.
4. Add keyboard, focus and ARIA tests to `test/basics.tsx`; the tokens package
   test compiles every theme against the new classes. Export it in
   `package.json` and add a demo to `apps/showcase`. The MCP index and
   API.md regenerate on their own (see CONTRIBUTING.md).

The full export list is in
[API.md](https://github.com/dapplelight/dobby-kit/blob/main/API.md).

## License

MIT
