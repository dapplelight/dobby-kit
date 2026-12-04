# Behaviour inventory

What in `packages/ui` still gets its behaviour (keyboard, focus, popups, selection, drag) from somewhere other than UI SDK, and whether it should move there. **Move** means replace it with UI SDK without changing how the component looks or behaves. **Keep** means leave it.

Parts that already run on UI SDK are not listed, except where hand-written code remains around them. Ticket #2657 is not in the repository and could not be read when this list was made, so only parts that have visibly moved were left out; strike any row that ticket also covers.

Paths are under `src/`.

## Base UI

| Part | File | Today | Move/Keep | Reason |
|---|---|---|---|---|
| Button | `components/ui/button.tsx` | Base UI `button` | Move | UI SDK has a button. |
| Input | `components/ui/input.tsx` | Base UI `input` | Move | UI SDK has an input. |
| Combobox | `components/ui/combobox.tsx` | Base UI `Combobox`, with chips | Keep | UI SDK's combobox (0.1.0-beta.2) cannot match its keyboard. Base UI's arrows pass through the input, with nothing highlighted, between the last item and the first; UI SDK wraps straight across or, with `loop={false}`, stops, and nothing public clears its highlight. Also different: opening with ArrowDown when there is a value highlights the first item, not the selected one (`autoHighlight="always"` fixes that but then highlights while typing too), a second Escape keeps the value instead of clearing it, and Enter with nothing highlighted leaves the list open. It has no `Collection` part and its list takes a different render function, so `ComboboxCollection`, `ComboboxList` and the Base UI props that `Combobox` passes through would change too. `test/popups-parity.tsx` pins today's keyboard. Move it if apps agree to the new one. |
| Dialog | `components/ui/dialog.tsx` | Base UI `dialog` | Move | UI SDK has a dialog. `CommandDialog`, `ResponsiveSheet`, the shortcuts overlay and several screens sit on this one. |
| Drawer | `components/ui/drawer.tsx` | Base UI `drawer`, swipe to close | Keep | UI SDK's drawer (0.1.0-beta.2) cannot match its looks or pointer behaviour. It moves the sheet and dims the page itself, with a spring set from script, and has no option to leave that to CSS, so the 450ms curve and the exit timed by swipe strength would go. Resting on a first snap point of 0.5 it dims the page behind at full strength, where today it is half. A mouse drag over text in the sheet moves the sheet and drops the selection; its opt-out, `data-drawer-no-drag`, also turns off touch swipe there. Apps that style the sheet would lose `data-swiping`, `--drawer-swipe-*`, `--drawer-height`, `--drawer-frontmost-height` and `--nested-drawers`; for nested sheets it gives a count but not the front sheet's height, which the parent takes today. The phone sidebar and `ResponsiveSheet` sit on this one. Move it if apps agree to the new motion and dimming; swipe then needs a check by hand. |
| Select | `components/ui/select.tsx` | Base UI `select` | Move | UI SDK has a select. |
| Select item tooltip | `components/ui/select.tsx` | Hand-written: a tooltip opens on hover when an item's text is cut off | Keep | Dobby Kit's own rule. It already uses the moved tooltip. |
| Slider | `components/ui/slider.tsx` | Base UI `slider` | Keep | UI SDK's slider cannot match it. Range thumbs: Base UI pushes the neighbour along when one is dragged into it (`thumbCollisionBehavior`, default `push`, also `swap` and `none`), UI SDK's thumb stops at its neighbour and has no option for the other two. A public prop would go with it, and so would the `onValueCommitted` and `minStepsBetweenValues` names. Also different: a range submits one `start/end` value under `name` instead of one per thumb, and the thumb sits centred on its value, so edge alignment needs inline style overrides. Move it if apps agree to stop-at-neighbour. Separate bug, not copied: a plain number `value` or `defaultValue` (or none) draws two stacked thumbs and submits `name` twice, because the component builds `[min, max]` for anything that is not an array. |
| Tabs | `components/ui/tabs.tsx` | Base UI `tabs` | Move | UI SDK has tabs. |

The `@base-ui/react` peer can go only after every row above.

## Radix

None left: no source file imports Radix and it is not a peer dependency.

| Part | File | Today | Move/Keep | Reason |
|---|---|---|---|---|
| `asChild` and `data-state` shape | `lib/sdk-part.tsx`, `components/ui/popover.tsx`, `tooltip.tsx`, `dropdown-menu.tsx` | Hand-written helpers that keep the Radix prop and attribute names on UI SDK | Keep | They are public API: apps pass `asChild` and style `data-state`. |

## Hand-written

| Part | File | Today | Move/Keep | Reason |
|---|---|---|---|---|
| `render` prop and `data-*` state on Badge and screens | `lib/part.ts`, `components/ui/badge.tsx`, `components/screens/` | Hand-written prop merging on UI SDK's `renderElement` | Keep | UI SDK merges differently: no state attributes, `undefined` is skipped, class names swap order and `preventDefault()` skips a handler. Apps rely on the old way. |
| Dropdown menu disabled items and focus holding | `components/ui/dropdown-menu.tsx` | `DisabledItem` keeps disabled items out of the keyboard order; `KeepMenuFocus` keeps focus in the menu when an item toggles | Keep | Fills gaps in UI SDK's menu so behaviour matches what apps had. |
| Popover initial focus | `components/ui/popover.tsx` | `focusOnMount` focuses the first control and selects a text field's text | Keep | UI SDK does not do this for a popover that mounts open, and never selects. |
| Data grid | `components/ui/data-grid.tsx` | Own cell keys, range selection by mouse and keys, editing, copy and paste, column resize keys, size measuring for virtual rows | Keep | UI SDK has no editable grid. TanStack Table supplies the data model. |
| Data table | `components/ui/data-table.tsx` | Enter and Space on clickable rows, column resize keys, cut-off cell measuring, virtual rows, scrolling the active row into view | Keep | Tied to real table rows and their screen-reader meaning. UI SDK has no data table. |
| Input group click to focus | `components/ui/input-group.tsx` | A click on an addon focuses the input | Keep | A few lines of pointer convenience; nothing to gain from a library. |
| Rich text toolbar | `components/ui/rich-text-editor.tsx` | Own one-tab-stop toolbar with arrow, Home and End keys | Move | UI SDK has a toolbar. The editor selection must survive a button press. |
| Rich text mention list | `components/ui/rich-text-editor.tsx` | Own highlight, arrow, Enter, Tab and Escape handling in a hand-built listbox | Move | UI SDK has a trigger menu. TipTap should still detect the `@`. |
| Comment mention picker | `components/screens/collab-screens.tsx` (`MentionTextarea`) | Own `@` detection, listbox, keys and close on blur | Move | UI SDK's trigger menu works on a text field. |
| Version history list | `components/screens/collab-screens.tsx` (`VersionHistory`) | Buttons marked as a listbox, with no arrow keys | Move | UI SDK has a listbox. It adds the arrow keys the role promises, so agree that change first. |
| Emoji picker grid | `components/ui/emoji-picker.tsx` | Buttons marked as a listbox, with no arrow keys | Move | Same as version history. The six-column grid must stay. |
| Theme toggle | `components/ui/theme-toggle.tsx` | Buttons marked as radios, with no arrow keys | Move | UI SDK has a segmented control. It adds arrow keys, so agree that change first. |
| Pill group and filter chips | `components/ui/pill-group.tsx`, `api-screens`, `funnel-screens`, `notification-screens` | Buttons with `aria-pressed` | Keep | Plain toggle buttons; the browser already gives the behaviour. |
| Fold | `components/ui/fold.tsx` | A button with `aria-expanded` | Keep | Already on Dobby Kit's Button; one open flag. UI SDK's collapsible removes a closed panel from the page and points the button at it (`aria-controls`) only while it is there. Fold keeps the hidden body in place, always points the button at it and sets its own `data-state`. |
| Pagination | `components/ui/pagination.tsx` | Previous and next buttons around the page number | Keep | UI SDK's pagination adds a navigation and list structure, and an end button stays focusable and is marked `aria-disabled` instead of `disabled`. |
| Label | `components/ui/label.tsx` | A native `<label>` | Keep | The native label is enough. UI SDK's also writes `aria-labelledby` onto the control and makes a click activate controls that are not native ones. |
| Sidebar state | `components/ui/sidebar.tsx` | Own collapsed and phone-open state, on Dobby Kit's behaviours | Keep | Its phone drawer is Dobby Kit's Drawer; see that row. |
| Responsive sheet switch | `components/ui/responsive-sheet.tsx` | A media query picks drawer or dialog | Keep | Layout choice; the two popups move on their own rows. |
| List navigation and shortcuts overlay | `components/ui/shortcuts.tsx` | `j`/`k` list keys on TanStack Hotkeys, with a hand-written check for focused controls | Keep | Apps register keys with TanStack's hooks; moving would break them. |
| Kanban drag and keyboard | `components/domain/kanban.tsx` | Native drag and drop, keyboard pick up and move, announcements, focus after a move | Keep | UI SDK has no board or sortable list. |
| Kanban `render` prop | `components/domain/kanban.tsx` (`renderAs`) | Hand-written element cloning | Move | UI SDK's primitive helpers do this. Which handlers win must not change. |
| Upload drop zone | `components/domain/upload.tsx` | Own drag over and drop handling around a file input | Move | UI SDK has a file input with a drop zone. Sending the file stays Dobby Kit's. |
| CSV import | `components/domain/csv-import.tsx` | Native file input, selects and checkboxes; a link click to download | Keep | Native controls. |
| List and detail block | `blocks/list-detail/index.tsx` | Up and down keys between rows; focus returns to the row when the sheet closes | Keep | A block is a page an app copies and edits; a few lines it can read. |
| Onboarding block | `blocks/onboarding/index.tsx` | Focus moves to the heading on each step | Keep | One line. |
| Native form controls | `components/screens/`, `components/ui/data-grid.tsx`, `components/ui/schema-form.tsx` | `select`, date, colour and checkbox inputs, `details` | Keep | The platform's behaviour. Swapping them would change how they look. |
| Focus and select helpers in screens | `account-screens`, `auth-screens`, `collab-screens`, `growth-screens`, `org-screens` | `autoFocus` and select all on focus | Keep | Native attributes and one-line calls. |
| Timers, copy and share | `account-screens`, `admin-screens`, `auth-screens`, `funnel-screens`, `growth-screens`, `org-screens` | Resend countdown, search delay, clipboard and share calls | Keep | App logic over browser APIs, not component behaviour. |
| Third-party script loading | `abuse-screens`, `funnel-screens` | Adds a captcha or checkout script once | Keep | Not a UI behaviour. |
| Theme provider media listener | `components/ui/theme-provider.tsx` | Listens for the system colour scheme | Keep | Dobby Kit's own theme state, including the script that runs before paint. |
| Privacy mask | `components/ui/privacy-mask.tsx` | Remembers the masked choice in local storage | Keep | Dobby Kit's own state. |
| Hooks | `hooks/`: `use-media-query`, `use-debounce`, `use-local-storage`, `use-copy`, `use-intersection`, `use-channel` | Hand-written | Keep | Public import paths over browser APIs; none is a component behaviour. |

## Third-party

| Part | File | Today | Move/Keep | Reason |
|---|---|---|---|---|
| Code input | `components/ui/input-otp.tsx` | `input-otp` | Keep | Its public props come from `input-otp`. UI SDK's code input has no match for the `render` prop's shape, `pushPasswordManagerStrategy`, `nonce` or `noScriptCSSFallback`. It checks `pattern` against each character where `input-otp` checks the whole code, and takes only digits unless told otherwise. The `input-otp` peer stays. |
| Calendar | `components/ui/calendar.tsx` | `react-day-picker`, plus focusing the focused day | Keep | Its props are the component's public API; moving would break apps. |
| Hotkeys | `components/ui/shortcuts.tsx` | `@tanstack/react-hotkeys` (optional peer) | Keep | See list navigation above. |
| Tables | `components/ui/data-table.tsx`, `data-grid.tsx`, `components/domain/job-runs.tsx` | `@tanstack/react-table` | Keep | Data model, not interaction. |
| Editor | `components/ui/rich-text-editor.tsx` | TipTap | Keep | A document editor; UI SDK does not replace it. |
| Forms | `components/ui/schema-form.tsx` | AutoForm and TanStack Form | Keep | Form state and validation. |
| Charts | `components/ui/chart.tsx`, `subscription-charts`, `cost-dashboard`, `blocks/analytics-dashboard` | Recharts | Keep | Drawing, not interaction. |
| Markdown | `components/ui/markdown.tsx` | `react-markdown` | Keep | Rendering only. |

## Comparing before and after a move

Capture with `bun run qa --out <dir>` before and after, then `bun run qa:compare <before-run> <after-run>` (see "Visual QA" in CONTRIBUTING.md). Popups that open only on interaction have their own `<item>--open` QA item.

Not pictured open, so check these by hand when their parts move:

- The dialogs inside screens that open from a button: the new API key dialog (`ApiKeysManager`) and the admin record dialog (`AdminPanel`). The `dialog` item covers the Dialog itself.
- The sheet in the list and detail block: blocks are not QA items.
- The tooltip on a cut-off select item, and any other hover, pressed or mid-drag state.
- Motion: screenshots have animations switched off.
