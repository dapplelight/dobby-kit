// The states `bun run specimen` reaches by pressing, typing, or asking a fixture for another reply or
// page. Each is pictured as `<item>, <state>` and counts only once `shows` is on the page (and `gone`
// is not), so a shot never passes off the default state as another one.
import type { QaId } from "../../apps/showcase/src/qa-items"
import type { Page } from "../../packages/test/node_modules/@playwright/test"

type Step = (page: Page) => Promise<unknown>

export type State = {
  item: QaId
  state: string
  /** Added to the qa.html URL: `variant=` and `load=` (apps/showcase/src/qa-fixtures/shared.ts). */
  query?: string
  /** A URL pattern that is never answered, for states that last only while it loads. */
  hang?: string
  steps?: Step[]
  /** A Playwright selector for what only this state shows. */
  shows: string
  /** A selector that must have left the page. */
  gone?: string
  /** The default page shows `shows` too, until the presses take it away and bring it back. */
  again?: boolean
  /** The mouse button stays down for the shot, mid-drag. */
  held?: boolean
}

/** Presses the steps, then waits for the state's proof. Throws when the state was not reached. */
export async function reach(page: Page, s: State) {
  const proof = page.locator(`${s.shows} >> visible=true`)
  // Without `gone`, the proof has to be new: one that the default page already shows proves nothing.
  const before = s.steps && !s.gone && !s.again ? await proof.count() : 0
  for (const step of s.steps ?? []) await step(page)
  await proof.nth(before).waitFor()
  if (s.gone) await page.locator(`${s.gone} >> visible=true`).first().waitFor({ state: "hidden" })
}

const button = (name: string) => `role=button[name="${name}"]`
const at = (page: Page, selector: string, nth: number) =>
  page.locator(`${selector} >> visible=true`).nth(nth)
const click =
  (selector: string, nth = 0): Step =>
  (page) =>
    at(page, selector, nth).click()
const press =
  (name: string, nth = 0): Step =>
  (page) =>
    at(page, button(name), nth).click()
/** A click without the pointer, for a control drawn by its label (a radio at one pixel). */
const tap =
  (selector: string, nth = 0): Step =>
  (page) =>
    at(page, selector, nth).dispatchEvent("click")
const fill =
  (label: string, value: string, nth = 0): Step =>
  (page) =>
    page.getByLabel(label, { exact: true }).nth(nth).fill(value)
/** Fills a text box by its accessible name, where a tab or a marker shares the label. */
const box =
  (name: string, value: string, nth = 0): Step =>
  (page) =>
    at(page, `role=textbox[name="${name}"]`, nth).fill(value)
const type =
  (selector: string, value: string, nth = 0): Step =>
  (page) =>
    at(page, selector, nth).pressSequentially(value)
const key =
  (name: string): Step =>
  (page) =>
    page.keyboard.press(name)
/** What fixture actions reply from here on (shared.ts, `answer`). */
const outcome =
  (value: "pending" | "fail" | "refuse"): Step =>
  (page) =>
    page.evaluate((v) => {
      ;(window as { __qaOutcome?: string }).__qaOutcome = v
    }, value)
const drag =
  (selector: string, ...events: string[]): Step =>
  async (page) => {
    const dataTransfer = await page.evaluateHandle(() => new DataTransfer())
    for (const event of events) await at(page, selector, 0).dispatchEvent(event, { dataTransfer })
  }

/** The same presses, once with a reply that never comes and once with a refusal. */
const replies = (
  item: QaId,
  verb: { pending: string; failed: string },
  steps: Step[],
  shows: { pending: string; failed: string },
  query?: string,
): State[] => [
  { item, state: verb.pending, query, steps: [outcome("pending"), ...steps], shows: shows.pending },
  { item, state: verb.failed, query, steps: [outcome("fail"), ...steps], shows: shows.failed },
]

/** Presses on the middle of `selector`, drags by `dx`, `dy`, and does not let go. */
const grab =
  (selector: string, dx: number, dy: number): Step =>
  async (page) => {
    const target = at(page, selector, 0)
    await target.scrollIntoViewIfNeeded()
    const b = await target.boundingBox()
    if (!b) throw new Error(`nothing to drag at ${selector}`)
    // Near the top: a column's resize handle is far taller than the page.
    const [x, y] = [b.x + b.width / 2, b.y + Math.min(b.height / 2, 12)]
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + dx, y + dy, { steps: 8 })
  }

const closed = (item: QaId, trigger: string, popup: string): State => ({
  item,
  state: "closed",
  steps: [key("Escape")],
  shows: trigger,
  gone: popup,
})

const CSV = "Client name,Email\nNorthwind Ltd,accounts@northwind.example"
const paste = (value: string) => box("Or paste CSV", value)
const toReview = [paste(CSV), press("Continue"), press("Continue")]
/** The fixture's own error text, or the line a component writes in its place. */
const FAILED = "text=/the server did not answer|something went wrong|could ?n.t |could not /i"
const COULD_NOT_SAVE = "text=Could not save. Try again."
/** A button waiting on its reply. */
const SPINNING = "button:disabled [role=status]"

const ui: State[] = [
  closed("alert-dialog", button("Delete vendor"), "role=alertdialog"),
  closed("dialog", button("Open dialog"), "role=dialog"),
  closed("drawer", button("Open drawer"), "role=dialog"),
  closed("dropdown-menu", button("Actions"), "role=menu"),
  closed("popover", "[data-slot=popover-trigger]", "[data-slot=popover-content]"),
  {
    item: "avatar",
    state: "image loading",
    query: "variant=loading",
    hang: "**/qa-slow.png",
    shows: "text=Image still loading",
  },
  {
    item: "combobox",
    state: "no match",
    steps: [type('input[placeholder="Select a vendor"]', "zzz", 2)],
    shows: "text=No vendors found.",
  },
  {
    item: "combobox",
    state: "keyboard highlight",
    steps: [click('input[placeholder="Select a vendor"]', 2), key("ArrowDown")],
    shows: "[data-slot=combobox-item][data-highlighted]",
  },
  {
    item: "data-grid",
    state: "editing",
    steps: [(page) => at(page, 'role=gridcell[name="Contoso Traders"]', 0).dblclick()],
    shows: "[data-editing]",
  },
  {
    item: "data-grid",
    state: "invalid cell",
    steps: [
      (page) => at(page, 'role=gridcell[name="Contoso Traders"]', 0).dblclick(),
      key("ControlOrMeta+a"),
      key("Backspace"),
      key("Enter"),
    ],
    shows: '[aria-invalid="true"]',
  },
  {
    item: "data-grid",
    state: "resizing a column",
    steps: [grab('role=separator[name="Resize column Vendor"]', 40, 0)],
    shows: "[role=separator][data-resizing]",
    held: true,
  },
  {
    item: "data-table",
    state: "resizing a column",
    steps: [grab('role=separator[name="Resize column status"]', 40, 0)],
    shows: "[role=separator].border-dashed",
    held: true,
  },
  {
    item: "drawer",
    state: "swiping shut",
    steps: [grab("[data-slot=drawer-swipe-handle]", 0, 60)],
    shows: "[data-swiping]",
    held: true,
  },
  {
    item: "data-table",
    state: "column menu",
    steps: [press("Columns")],
    shows: 'role=dialog[name="Columns"]',
  },
  {
    item: "input-otp",
    state: "focused",
    steps: [click("[data-input-otp]")],
    shows: "[data-slot=input-otp-slot][data-active=true]",
  },
  { item: "select", state: "empty list", query: "variant=empty", shows: "text=No tax rates" },
  { item: "shortcuts", state: "nothing registered", query: "variant=empty", shows: "role=dialog" },
  {
    item: "schema-form",
    state: "validation error",
    steps: [box("Vendor", ""), press("Save expense")],
    shows: "text=Vendor is required",
  },
  {
    item: "csv-import",
    state: "unreadable",
    steps: [paste("one line only"), press("Continue")],
    shows: "text=There are no rows to import.",
  },
  ...replies(
    "csv-import",
    { pending: "importing", failed: "import failed" },
    [...toReview, press("Import 1 rows")],
    { pending: "text=Importing", failed: "text=The import failed." },
  ),
  {
    item: "kanban",
    state: "dragging",
    steps: [drag("[data-slot=kanban-item]", "dragstart")],
    shows: "[data-slot=kanban-item][data-dragging]",
  },
  {
    item: "upload",
    state: "dragging over",
    steps: [drag("[data-slot=upload] section", "dragenter", "dragover")],
    shows: "[data-slot=upload] section[data-dragging]",
  },
  {
    item: "collab-screens/mention-textarea",
    state: "no matches",
    steps: [type("textarea:not(:disabled)", " @zzz")],
    shows: "text=No one matches",
  },
]

const cap = [press("Save cap")]
const signOut = [press("Sign out Safari on iOS")]
const sendCode = [press("Send code")]
const account: State[] = [
  {
    item: "abuse-screens/ai-spend-admin",
    state: "validation error",
    steps: [fill("Cap in USD (blank: unlimited)", "-1"), ...cap],
    shows: "text=Enter an amount of 0 or more",
  },
  { item: "abuse-screens/ai-spend-admin", state: "saved", steps: cap, shows: "text=Cap saved" },
  ...replies("abuse-screens/ai-spend-admin", { pending: "saving", failed: "save failed" }, cap, {
    pending: "text=Saving…",
    failed: "text=Could not save. Check the values",
  }),
  {
    item: "abuse-screens/captcha-widget",
    state: "loading",
    query: "load=pending",
    hang: "**/qa-hang.js",
    shows: "[data-slot=captcha][data-provider=hcaptcha]:not(:has([role=alert]))",
  },
  ...replies(
    "account-screens/profile-card",
    { pending: "saving", failed: "save failed" },
    [box("Name", "Asha R"), press("Save")],
    { pending: SPINNING, failed: FAILED },
  ),
  ...replies(
    "account-screens/sessions-list",
    { pending: "revoking", failed: "revoke failed" },
    signOut,
    { pending: `${button("Sign out Safari on iOS")} >> css=:scope:disabled`, failed: FAILED },
  ),
  {
    item: "account-screens/sessions-list",
    state: "confirm sign out others",
    steps: [press("Sign out others")],
    shows: "text=Sign out every other device?",
  },
  {
    item: "account-screens/api-keys-manager",
    state: "create form",
    steps: [press("New key")],
    shows: "text=Key name",
  },
  {
    item: "account-screens/api-keys-manager",
    state: "new key",
    steps: [press("New key"), fill("Key name", "CI deploy"), press("Create")],
    shows: "text=Copy your key",
  },
  {
    item: "account-screens/api-keys-manager",
    state: "revoke confirm",
    steps: [press("Revoke CI deploy")],
    shows: "text=Revoke CI deploy?",
  },
  {
    item: "account-screens/api-key-reveal",
    state: "copied",
    steps: [press("Copy")],
    shows: "text=Copied",
  },
]

const SKELETON = "[class*=animate-pulse]"
const adminLoads = (item: QaId): State[] => [
  { item, state: "loading", query: "load=pending", shows: SKELETON },
  { item, state: "load failed", query: "load=fail", shows: "text=Couldn't load" },
]
// The create form's submit button reads "New", like the button that opens it.
const rowForm = [press("New"), click(`role=dialog >> ${button("New")}`)]
const panelForm = [box("Name", "Aarav S"), press("Save")]
const rowSaves = (item: QaId, steps: Step[]): State[] => [
  {
    item,
    state: "validation errors",
    steps: [outcome("refuse"), ...steps],
    shows: "text=Enter a name.",
  },
  ...replies(item, { pending: "saving", failed: "save failed" }, steps, {
    pending: "text=Saving…",
    failed: FAILED,
  }),
]
const admin: State[] = [
  ...adminLoads("admin-screens/admin-screen"),
  {
    item: "admin-screens/admin-screen",
    state: "empty",
    query: "load=empty",
    shows: "text=Nothing here yet",
  },
  {
    item: "admin-screens/admin-screen",
    state: "starting",
    query: "load=meta-pending",
    shows: SKELETON,
  },
  {
    item: "admin-screens/admin-screen",
    state: "no tables",
    query: "load=meta-fail",
    shows: "text=No tables you can open",
  },
  {
    item: "admin-screens/admin-screen",
    state: "no matches",
    steps: [type("input[type=search]", "zzz")],
    shows: "text=No rows match",
  },
  {
    item: "admin-screens/admin-screen",
    state: "filter open",
    steps: [press("Filter")],
    shows: "[data-slot=popover-content]",
  },
  {
    item: "admin-screens/admin-screen",
    state: "rows selected",
    steps: [click('role=checkbox[name="Select all rows"]')],
    shows: "text=selected",
  },
  {
    item: "admin-screens/admin-screen",
    state: "row menu",
    steps: [press("Row actions")],
    shows: "role=menu",
  },
  {
    item: "admin-screens/admin-screen",
    state: "delete confirm",
    steps: [press("Row actions"), click('role=menuitem[name="Delete"]')],
    shows: "role=alertdialog",
  },
  {
    item: "admin-screens/admin-screen",
    state: "new record",
    steps: [press("New")],
    shows: "role=dialog",
  },
  ...rowSaves("admin-screens/admin-screen", rowForm),
  ...adminLoads("admin-screens/admin-panel"),
  {
    item: "admin-screens/admin-panel",
    state: "history",
    steps: [click('role=tab[name="History"]')],
    shows: 'role=tab[name="History"][selected=true]',
  },
  ...rowSaves("admin-screens/admin-panel", panelForm),
  {
    item: "api-screens/webhook-delivery-log",
    state: "expanded",
    steps: [press("Details for payout.failed")],
    shows: "[data-slot=webhook-delivery-details]",
  },
  {
    item: "api-screens/webhook-delivery-log",
    state: "filtered",
    steps: [press("Failed")],
    shows: `${button("Failed")}[pressed=true]`,
  },
  {
    item: "api-screens/webhook-delivery-log",
    state: "redelivery queued",
    steps: [click("role=button[name=/^Redeliver /]")],
    shows: "text=Redelivery queued",
  },
  ...replies(
    "api-screens/webhook-delivery-log",
    { pending: "redelivering", failed: "redelivery failed" },
    [click("role=button[name=/^Redeliver /]")],
    { pending: "role=button[name=/^Redeliver /][disabled]", failed: FAILED },
  ),
]

const code = [type("[data-input-otp]", "123456")]
const verifying = (item: QaId): State[] => [
  ...replies(item, { pending: "verifying", failed: "wrong code" }, code, {
    pending: SPINNING,
    failed: FAILED,
  }),
  { item, state: "resend countdown", query: "load=countdown", shows: "text=Resend in" },
  ...replies(item, { pending: "resending", failed: "resend failed" }, [press("Resend code")], {
    pending: "[data-slot=resend]:disabled",
    failed: FAILED,
  }),
]
const toCodeStep = [box("Email", "asha@northwind.example"), ...sendCode]
const auth: State[] = [
  {
    item: "auth-screens/auth-screen",
    state: "sign up",
    steps: [press("Create account")],
    shows: "text=Create your account",
  },
  {
    item: "auth-screens/auth-screen",
    state: "phone",
    steps: [click('role=tab[name="Phone"]')],
    shows: "input[type=tel]",
  },
  ...replies(
    "auth-screens/auth-screen",
    { pending: "sending code", failed: "send failed" },
    toCodeStep,
    { pending: SPINNING, failed: FAILED },
  ),
  {
    item: "auth-screens/auth-screen",
    state: "code step",
    steps: toCodeStep,
    shows: "[data-input-otp]",
  },
  {
    item: "auth-screens/auth-screen",
    state: "wrong code",
    steps: [...toCodeStep, outcome("fail"), ...code],
    shows: FAILED,
  },
  ...verifying("auth-screens/verify-code-screen"),
  ...verifying("auth-screens/verify-code-form"),
  ...replies(
    "auth-screens/code-request-form",
    { pending: "sending", failed: "send failed" },
    toCodeStep,
    { pending: SPINNING, failed: FAILED },
  ),
]

const choose = [press("Continue with Pro")]
const restore = [press("Restore purchases")]
const billing: State[] = [
  {
    item: "billing-screens/plan-picker",
    state: "yearly",
    steps: [tap("role=radio[name=/^Yearly/]")],
    shows: "role=radio[name=/^Yearly/][checked=true]",
  },
  // A failed checkout or purchase is the caller's to show: these have no error state.
  {
    item: "billing-screens/plan-picker",
    state: "opening checkout",
    steps: [outcome("pending"), ...choose],
    shows: "text=Opening checkout…",
  },
  // A refused and a failed restore read the same: "Nothing to restore".
  ...replies(
    "billing-screens/restore-purchases-button",
    { pending: "restoring", failed: "nothing to restore" },
    restore,
    { pending: "text=Restoring…", failed: "text=Nothing to restore" },
  ),
  {
    item: "billing-screens/restore-purchases-button",
    state: "restored",
    steps: restore,
    shows: "text=Purchases restored",
  },
  {
    item: "billing-screens/paywall",
    state: "subscribing",
    steps: [outcome("pending"), ...choose],
    shows: "text=Opening checkout…",
  },
]

const comment = [
  fill("Write a comment. Type @ to mention someone.", "Looks right to me."),
  press("Comment"),
]
const openVersion = click("role=option[name=/^Version 2/]")
const restoreVersion = [openVersion, press("Restore this version")]
const collab: State[] = [
  {
    item: "collab-screens/comment-threads",
    state: "editing",
    steps: [press("Edit")],
    shows: button("Save"),
  },
  {
    item: "collab-screens/comment-threads",
    state: "replying",
    steps: [press("Reply")],
    shows: button("Cancel"),
  },
  ...replies(
    "collab-screens/comment-threads",
    { pending: "posting", failed: "post failed" },
    comment,
    { pending: "text=Sending…", failed: "text=Couldn't save. Try again." },
  ),
  // A failed load is the caller's to show: the feed has no error state.
  {
    item: "collab-screens/activity-feed",
    state: "loading more",
    steps: [outcome("pending"), press("Load more")],
    shows: "text=Loading…",
  },
  {
    item: "collab-screens/version-history",
    state: "version open",
    steps: [openVersion],
    shows: button("Restore this version"),
  },
  {
    item: "collab-screens/version-history",
    state: "restored",
    steps: restoreVersion,
    shows: "text=Restored as version 4",
  },
  {
    item: "collab-screens/version-history",
    state: "undone",
    steps: [...restoreVersion, press("Undo last change")],
    shows: "text=Undone",
  },
  ...replies(
    "collab-screens/version-history",
    { pending: "restoring", failed: "restore failed" },
    restoreVersion,
    { pending: "text=Restoring…", failed: FAILED },
  ),
]

// The form fixtures, in order: a draft whose key is too long to save, a running one (locked), a new one.
const saveExperiment = [
  box("Key", "annual-banner", 2),
  box("Goal event", "checkout_completed", 2),
  press("Save", 2),
]
const toCheckout = [press("Choose plan")]
const pay = [press("Pay ₹999")]
const join = [fill("Email", "asha@northwind.example"), press("Join")]
const accept = [press("Accept")]
const feedback = [
  box("Message", "Exports are quick."),
  tap('role=radio[name="5 stars"]'),
  press("Send"),
]
const growth: State[] = [
  ...replies(
    "experiment-screens/experiment-results",
    { pending: "saving", failed: "save failed" },
    [press("Stop")],
    { pending: "text=Saving…", failed: COULD_NOT_SAVE },
  ),
  ...replies(
    "experiment-screens/pricing-experiment-results",
    { pending: "saving", failed: "save failed" },
    [press("Stop")],
    { pending: "text=Saving…", failed: COULD_NOT_SAVE },
  ),
  {
    item: "experiment-screens/experiment-form",
    state: "validation errors",
    steps: [press("Save")],
    shows: '[aria-invalid="true"]',
  },
  ...replies(
    "experiment-screens/experiment-form",
    { pending: "saving", failed: "save failed" },
    saveExperiment,
    { pending: "button[type=submit]:disabled", failed: COULD_NOT_SAVE },
  ),
  {
    item: "experiment-screens/experiment-form",
    state: "saved",
    steps: saveExperiment,
    shows: "text=Saved.",
  },
  {
    item: "funnel-screens/web-funnel",
    state: "checkout",
    steps: toCheckout,
    shows: button("Go to payment"),
  },
  ...replies(
    "funnel-screens/web-funnel",
    { pending: "starting payment", failed: "payment failed to start" },
    [
      ...toCheckout,
      box("Email for your receipt", "asha@northwind.example"),
      press("Go to payment"),
    ],
    { pending: SPINNING, failed: FAILED },
  ),
  ...replies(
    "funnel-screens/express-checkout",
    { pending: "paying", failed: "payment failed" },
    pay,
    { pending: "button:disabled >> text=Pay", failed: "text=Your card was declined." },
  ),
  {
    item: "funnel-screens/funnel-redemption",
    state: "copied",
    steps: [press("Copy code")],
    shows: "text=Copied",
  },
  {
    item: "growth-screens/waitlist-join",
    state: "validation error",
    steps: [press("Join")],
    shows: "text=Enter a valid email",
  },
  ...replies("growth-screens/waitlist-join", { pending: "joining", failed: "join failed" }, join, {
    pending: "text=Joining…",
    failed: FAILED,
  }),
  {
    item: "growth-screens/invite-accept",
    state: "accepted",
    steps: accept,
    shows: "text=You're in",
  },
  ...replies(
    "growth-screens/invite-accept",
    { pending: "accepting", failed: "accept failed" },
    accept,
    { pending: "text=Accepting…", failed: "text=Couldn't accept. Try again." },
  ),
  {
    item: "growth-screens/referral-card",
    state: "copied",
    steps: [press("Copy link")],
    shows: "text=Copied",
  },
  { item: "growth-screens/feedback-form", state: "sent", steps: feedback, shows: "text=Thanks!" },
  ...replies(
    "growth-screens/feedback-form",
    { pending: "sending", failed: "send failed" },
    feedback,
    { pending: "text=Sending…", failed: "text=Couldn't send. Try again." },
  ),
  closed("growth-screens/feedback-widget", "[data-slot=popover-trigger]", "role=dialog"),
  {
    item: "growth-screens/feedback-widget",
    state: "sent",
    steps: feedback,
    shows: "text=Thanks!",
  },
  closed("growth-screens/whats-new", "[data-slot=popover-trigger]", "role=dialog"),
  {
    item: "growth-screens/whats-new",
    state: "no entries",
    query: "variant=empty",
    shows: "role=dialog",
  },
]

const noThanks = [press("Cancel subscription"), press("No thanks, cancel")]
const grant = [press("Grant")]
const monetisation: State[] = [
  {
    item: "monetisation-screens/remote-paywall",
    state: "buying",
    steps: [
      outcome("pending"),
      click("[data-slot=remote-paywall] button:not([role=radio]):not(:disabled)"),
    ],
    shows: "[data-slot=remote-paywall] button:not([role=radio]):disabled",
  },
  {
    item: "monetisation-screens/customer-center",
    state: "retention offer",
    steps: [press("Cancel subscription")],
    shows: "text=Before you go",
  },
  {
    item: "monetisation-screens/customer-center",
    state: "offer applied",
    steps: [press("Cancel subscription"), press("Accept offer")],
    shows: "text=Offer applied.",
  },
  {
    item: "monetisation-screens/customer-center",
    state: "cancelled",
    steps: noThanks,
    shows: "text=cancelled",
  },
  ...replies(
    "monetisation-screens/customer-center",
    { pending: "cancelling", failed: "cancel failed" },
    noThanks,
    { pending: "text=Cancelling…", failed: "text=Could not cancel." },
  ),
  {
    item: "monetisation-screens/customer-center",
    state: "refund requested",
    steps: [fill("What went wrong?", "Charged twice."), press("Send request")],
    shows: "text=Request sent.",
  },
  {
    item: "monetisation-screens/customer-center",
    state: "sending message",
    steps: [
      outcome("pending"),
      box("How can we help?", "My invoice is wrong."),
      press("Send message"),
    ],
    shows: `${button("Send message")}[disabled]`,
    again: true,
  },
  {
    item: "monetisation-screens/customer-center",
    state: "message failed",
    steps: [
      outcome("fail"),
      box("How can we help?", "My invoice is wrong."),
      press("Send message"),
    ],
    shows: "text=Could not send. Try again.",
  },
  {
    item: "monetisation-screens/promotional-grant-form",
    state: "invalid days",
    steps: [fill("Days", "0")],
    shows: `${button("Grant")}[disabled]`,
  },
  {
    item: "monetisation-screens/promotional-grant-form",
    state: "granted",
    steps: grant,
    shows: "text=Granted.",
  },
  ...replies(
    "monetisation-screens/promotional-grant-form",
    { pending: "granting", failed: "grant failed" },
    grant,
    { pending: `${button("Grant")}[disabled]`, failed: FAILED },
  ),
]

const invite = [press("Create invite")]
const removeMember = [press("Remove Dev Patel")]
const saveOrg = [fill("Name", "Northwind South"), press("Save")]
const TOGGLE = "[role=switch]:not([disabled])"
const toggles = (item: QaId): State[] =>
  replies(item, { pending: "saving", failed: "save failed" }, [click(TOGGLE)], {
    pending: "[role=switch][disabled]",
    failed: FAILED,
  })
const erase = click("role=button[name=/^Delete/]")
const exportData = click("role=button[name=/^Export/]", 1)
const orgs: State[] = [
  {
    item: "notification-screens/notification-inbox",
    state: "unread only",
    steps: [press("Unread")],
    shows: `${button("Unread")}[pressed=true]`,
  },
  ...replies(
    "notification-screens/notification-inbox",
    { pending: "loading more", failed: "load failed" },
    [press("Load more")],
    { pending: SPINNING, failed: FAILED },
  ),
  // The switch moves at once, so a save in flight looks like a saved one.
  {
    item: "notification-screens/notification-preferences",
    state: "save failed",
    steps: [outcome("fail"), click(TOGGLE)],
    shows: FAILED,
  },
  closed("org-screens/org-switcher", button("Switch organisation"), "role=dialog"),
  {
    item: "org-screens/org-switcher",
    state: "no organisations",
    query: "variant=empty",
    shows: "role=dialog",
  },
  ...replies(
    "org-screens/members-list",
    { pending: "removing", failed: "remove failed" },
    removeMember,
    { pending: `${button("Remove Dev Patel")}[disabled]`, failed: FAILED },
  ),
  {
    item: "org-screens/invite-dialog",
    state: "invalid email",
    steps: [fill("Email", "asha"), ...invite],
    shows: "text=Enter a valid email",
  },
  {
    item: "org-screens/invite-dialog",
    state: "invite created",
    steps: invite,
    shows: "text=Invite created",
  },
  {
    item: "org-screens/invite-dialog",
    state: "link copied",
    steps: [...invite, press("Copy")],
    shows: button("Copied"),
  },
  {
    item: "org-screens/invite-dialog",
    state: "link only",
    query: "variant=no-email",
    shows: "select",
  },
  ...replies("org-screens/invite-dialog", { pending: "creating", failed: "failed" }, invite, {
    pending: "text=Creating…",
    failed: FAILED,
  }),
  {
    item: "org-screens/accept-invite-page",
    state: "expired",
    query: "variant=expired",
    shows: "text=expired",
  },
  {
    item: "org-screens/accept-invite-page",
    state: "accepted",
    steps: accept,
    shows: "text=You're in",
  },
  ...replies(
    "org-screens/accept-invite-page",
    { pending: "accepting", failed: "accept failed" },
    accept,
    { pending: "text=Accepting…", failed: "text=Couldn't accept. Try again." },
  ),
  {
    item: "org-screens/org-settings",
    state: "invalid colour",
    steps: [fill("Brand colour", "green"), press("Save")],
    shows: "text=Use a colour like #12833c",
  },
  { item: "org-screens/org-settings", state: "saved", steps: saveOrg, shows: "text=Saved" },
  ...replies("org-screens/org-settings", { pending: "saving", failed: "save failed" }, saveOrg, {
    pending: "text=Saving…",
    failed: FAILED,
  }),
  ...toggles("privacy-screens/consent-list"),
  {
    item: "privacy-screens/data-requests",
    state: "erasure confirm",
    steps: [erase],
    shows: "text=Delete all your data?",
  },
  ...replies(
    "privacy-screens/data-requests",
    { pending: "deleting", failed: "delete failed" },
    [erase, press("Delete everything")],
    { pending: SPINNING, failed: FAILED },
  ),
  ...replies(
    "privacy-screens/data-requests",
    { pending: "exporting", failed: "export failed" },
    [exportData],
    { pending: SPINNING, failed: FAILED },
  ),
]

const saveForm = [press("Save")]
const saved = (item: QaId, steps: Step[]): State[] => [
  { item, state: "saved", steps, shows: "text=Saved." },
  ...replies(item, { pending: "saving", failed: "save failed" }, steps, {
    pending: "text=Saving…",
    failed: COULD_NOT_SAVE,
  }),
]
// Both forms keep their button disabled until filled, so the default shot is their invalid state.
const openIncident = [
  box("Title", "Slow reports"),
  box("Message", "We are looking into it."),
  press("Open incident"),
]
const postUpdate = [
  box("Update for Slow UPI confirmations", "Back to normal."),
  press("Post update"),
]
const decide = (verb: "Approve" | "Reject", done: string): State[] => [
  {
    item: "workflow-screens/approval-inbox-card",
    state: done.toLowerCase(),
    steps: [press(verb)],
    shows: `text=${done}`,
  },
]
const status: State[] = [
  {
    item: "status-screens/status-admin",
    state: "nothing configured",
    query: "variant=empty",
    shows: "text=No incidents",
  },
  ...saved("status-screens/incident-form", openIncident),
  ...saved("status-screens/incident-update-form", postUpdate),
  ...saved("status-screens/maintenance-form", saveForm),
  {
    item: "subscription-charts/subscription-charts",
    state: "naming audience",
    steps: [press("Save as audience", 1)],
    shows: "text=Audience name",
  },
  ...replies(
    "workflow-screens/workflow-run-timeline",
    { pending: "cancelling", failed: "cancel failed" },
    [press("Cancel run")],
    { pending: "text=Cancelling…", failed: button("Cancel run") },
  ).slice(0, 1),
  ...decide("Approve", "Approved"),
  ...decide("Reject", "Rejected"),
  ...replies(
    "workflow-screens/approval-inbox-card",
    { pending: "saving", failed: "save failed" },
    [press("Approve")],
    { pending: "text=Saving…", failed: "text=Couldn't save. Try again." },
  ),
]

const settingsSave = [fill("Workspace name", "Northwind South"), press("Save changes")]
const toDelete = [press("Delete workspace")]
const blockLoads = (item: QaId): State[] => [
  { item, state: "loading", query: "load=loading", shows: '[data-state="loading"]' },
  { item, state: "load failed", query: "load=error", shows: '[data-state="error"]' },
]
const blocks: State[] = [
  ...blockLoads("blocks/analytics-dashboard"),
  {
    item: "blocks/analytics-dashboard",
    state: "empty",
    query: "variant=empty",
    shows: "text=No data yet",
  },
  {
    item: "blocks/analytics-dashboard",
    state: "range open",
    steps: [click('role=combobox[name="Date range"]')],
    shows: "role=listbox",
  },
  ...blockLoads("blocks/auth-page"),
  {
    item: "blocks/auth-page",
    state: "sign up",
    query: "variant=sign-up",
    shows: "text=Create your account",
  },
  { item: "blocks/auth-page", state: "verify", query: "variant=verify", shows: "[data-input-otp]" },
  ...replies("blocks/auth-page", { pending: "sending code", failed: "send failed" }, toCodeStep, {
    pending: SPINNING,
    failed: FAILED,
  }),
  {
    item: "blocks/auth-page",
    state: "wrong code",
    query: "variant=verify",
    steps: [outcome("fail"), ...code],
    shows: FAILED,
  },
  ...blockLoads("blocks/checkout-summary"),
  {
    item: "blocks/checkout-summary",
    state: "empty",
    query: "variant=empty",
    shows: "text=Your cart is empty",
  },
  ...replies(
    "blocks/checkout-summary",
    { pending: "paying", failed: "payment failed" },
    [click("role=button[name=/^Pay /]")],
    { pending: "role=button[name=/^Pay /][disabled]", failed: FAILED },
  ),
  ...blockLoads("blocks/empty-page"),
  ...blockLoads("blocks/error-page"),
  {
    item: "blocks/error-page",
    state: "server error",
    query: "variant=500",
    shows: "text=Something went wrong",
  },
  ...blockLoads("blocks/list-detail"),
  {
    item: "blocks/list-detail",
    state: "empty",
    query: "variant=empty",
    shows: "text=No projects yet",
  },
  {
    item: "blocks/list-detail",
    state: "no matches",
    steps: [type('[aria-label="Search projects"]', "zzz")],
    shows: "text=No matches",
  },
  {
    item: "blocks/list-detail",
    state: "selected",
    steps: [click("[data-slot=list-detail-list] li button")],
    shows: '[data-slot=list-detail-list] li button[aria-current="true"]',
  },
  {
    item: "blocks/list-detail",
    state: "page 2",
    steps: [click("role=button[name=/next/i]")],
    shows: "text=6–",
  },
  ...blockLoads("blocks/onboarding"),
  {
    item: "blocks/onboarding",
    state: "second step",
    steps: [press("Continue")],
    shows: button("Back"),
  },
  ...replies(
    "blocks/onboarding",
    { pending: "continuing", failed: "continue failed" },
    [press("Continue")],
    { pending: "button:disabled >> text=Continue", failed: FAILED },
  ),
  {
    item: "blocks/onboarding",
    state: "last step",
    steps: [press("Continue"), press("Continue")],
    shows: button("Finish"),
  },
  ...blockLoads("blocks/pricing"),
  { item: "blocks/pricing", state: "empty", query: "variant=empty", shows: "[data-block=pricing]" },
  {
    item: "blocks/pricing",
    state: "yearly",
    steps: [click('role=tab[name="Yearly"]')],
    shows: 'role=tab[name="Yearly"][selected=true]',
  },
  ...replies(
    "blocks/pricing",
    { pending: "choosing", failed: "choice failed" },
    [click("[data-slot=pricing-plan] button")],
    { pending: "[data-slot=pricing-plan] button:disabled", failed: FAILED },
  ),
  ...blockLoads("blocks/settings"),
  {
    item: "blocks/settings",
    state: "unsaved",
    steps: [fill("Workspace name", "Northwind South")],
    shows: `${button("Save changes")}[disabled=false]`,
  },
  { item: "blocks/settings", state: "saved", steps: settingsSave, shows: "text=Changes saved" },
  ...replies("blocks/settings", { pending: "saving", failed: "save failed" }, settingsSave, {
    pending: "button:disabled [class*=animate-spin]",
    failed: FAILED,
  }),
  {
    item: "blocks/settings",
    state: "name required",
    steps: [fill("Workspace name", ""), press("Save changes")],
    shows: "text=Enter a workspace name.",
  },
  { item: "blocks/settings", state: "delete confirm", steps: toDelete, shows: "role=alertdialog" },
]

const choosing =
  (selector: string, value: string): Step =>
  (page) =>
    at(page, selector, 0).selectOption(value)
/** The button that agrees, in an open confirmation. */
const agree = click("role=alertdialog >> button >> nth=-1")
const both = (item: QaId, action: string, steps: Step[], pending = SPINNING, failed = FAILED) =>
  replies(item, { pending: `${action} pending`, failed: `${action} failed` }, steps, {
    pending,
    failed,
  })
const typedName: Step[] = [
  ...toDelete,
  (page) => page.getByRole("alertdialog").getByRole("textbox").fill("Acme Studio"),
]
/** The confirmation's own delete button, enabled once the name matches. */
const ARMED = "role=alertdialog >> role=button[name=/^Delete/][disabled=false]"

const pending = (item: QaId, action: string, steps: Step[], shows: string): State => ({
  item,
  state: `${action} pending`,
  steps: [outcome("pending"), ...steps],
  shows,
})
const failed = (item: QaId, action: string, steps: Step[], shows = FAILED): State => ({
  item,
  state: `${action} failed`,
  steps: [outcome("fail"), ...steps],
  shows,
})
const BUSY_CONFIRM = "role=alertdialog >> button[data-disabled], button[aria-disabled=true]"

// The other buttons: a reply that never comes, and a refusal. One of the two is left out where the
// component draws nothing for it.
const others: State[] = [
  ...both(
    "account-screens/sessions-list",
    "sign out others",
    [press("Sign out others"), agree],
    BUSY_CONFIRM,
  ),
  ...both("account-screens/api-keys-manager", "create", [
    press("New key"),
    fill("Key name", "CI deploy"),
    press("Create"),
  ]),
  ...both(
    "account-screens/api-keys-manager",
    "revoke",
    [press("Revoke CI deploy"), agree],
    BUSY_CONFIRM,
  ),
  pending(
    "admin-screens/admin-screen",
    "delete",
    [press("Row actions"), click('role=menuitem[name="Delete"]'), agree],
    BUSY_CONFIRM,
  ),
  ...both("auth-screens/auth-screen", "provider", [press("Continue with Google")]),
  ...both("experiment-screens/experiment-results", "start", [press("Start")], "text=Saving…"),
  ...both(
    "experiment-screens/experiment-results",
    "roll out",
    [press("Roll out annual")],
    "text=Saving…",
  ),
  ...both("experiment-screens/experiment-form", "stop", [press("Stop")], "text=Saving…"),
  failed("collab-screens/comment-threads", "delete", [press("Delete")]),
  ...both(
    "collab-screens/version-history",
    "undo",
    [press("Undo last change")],
    `${button("Undo last change")}[disabled]`,
  ),
  ...both(
    "monetisation-screens/customer-center",
    "accept offer",
    [press("Cancel subscription"), press("Accept offer")],
    `${button("Accept offer")}[disabled]`,
  ),
  ...both(
    "monetisation-screens/customer-center",
    "restore",
    [press("Restore purchases")],
    "text=Restoring…",
    "text=Nothing to restore",
  ),
  {
    item: "monetisation-screens/customer-center",
    state: "refund pending",
    steps: [outcome("pending"), box("What went wrong?", "Charged twice."), press("Send request")],
    shows: `${button("Send request")}[disabled]`,
    again: true,
  },
  failed("monetisation-screens/customer-center", "refund", [
    box("What went wrong?", "Charged twice."),
    press("Send request"),
  ]),
  failed("notification-screens/notification-inbox", "mark all read", [press("Mark all read")]),
  failed("notification-screens/notification-inbox", "archive", [
    click("role=button[name=/^Archive /]"),
  ]),
  ...both(
    "org-screens/members-list",
    "role change",
    [choosing('role=combobox[name="Role for Dev Patel"]', "viewer")],
    'role=combobox[name="Role for Dev Patel"][disabled]',
  ),
  ...both(
    "org-screens/members-list",
    "revoke invite",
    [press("Revoke invite for kabir@kestrel.example")],
    `${button("Revoke invite for kabir@kestrel.example")}[disabled]`,
  ),
  ...both(
    "status-screens/component-status-list",
    "status change",
    [choosing('role=combobox[name="API status"]', "degraded")],
    "text=Saving…",
  ),
  ...both("blocks/onboarding", "skip", [press("Skip for now")]),
  {
    item: "admin-screens/admin-screen",
    state: "bulk delete confirm",
    steps: [click('role=checkbox[name="Select all rows"]'), press("Delete")],
    shows: "role=alertdialog",
  },
  ...both(
    "blocks/settings",
    "notifications save",
    [click('role=switch[name="Weekly summary"]'), press("Save changes", 1)],
    "button:disabled [class*=animate-spin]",
  ),
  { item: "blocks/settings", state: "delete name typed", steps: typedName, shows: ARMED },
  pending("blocks/settings", "delete", [...typedName, agree], BUSY_CONFIRM),
]

export const STATES: readonly State[] = [
  ...ui,
  ...account,
  ...admin,
  ...auth,
  ...billing,
  ...collab,
  ...growth,
  ...monetisation,
  ...orgs,
  ...status,
  ...blocks,
  ...others,
]
