/**
 * `render` prop and `data-*` state parity for Badge and the ready-made screens.
 * The expected markup was captured from the Base UI `useRender` and
 * `mergeProps` versions, so the UI SDK helper has to produce the same.
 */
import { GlobalRegistrator } from "@happy-dom/global-registrator"

GlobalRegistrator.register()

const { cleanup, render, screen, waitFor } = await import("@testing-library/react")
const { default: userEvent } = await import("@testing-library/user-event")
const { createRef } = await import("react")
const { renderToStaticMarkup } = await import("react-dom/server")
const { Badge } = await import("../src/components/ui/badge")
const { AccountSection } = await import("../src/components/screens/account-screens")
const { AdminMain, AdminPanel } = await import("../src/components/screens/admin-screens")
const { AuthCard } = await import("../src/components/screens/auth-screens")
const { WalletCard } = await import("../src/components/screens/billing-screens")
const { ActivityFeed } = await import("../src/components/screens/collab-screens")
const { FeedbackForm } = await import("../src/components/screens/growth-screens")
const { InboxItem } = await import("../src/components/screens/notification-screens")
const { OrgSwitcher } = await import("../src/components/screens/org-screens")
const { PrivacySection } = await import("../src/components/screens/privacy-screens")
const { ApprovalInboxCard } = await import("../src/components/screens/workflow-screens")

let pass = 0,
  fail = 0
const ok = (n: string, c: boolean, d: unknown = "") => {
  c ? (pass++, console.log("  PASS", n)) : (fail++, console.log("  FAIL", n, d))
}
async function t(name: string, fn: () => void | Promise<void>) {
  try {
    await fn()
  } catch (e) {
    ok(`${name} (threw: ${(e as Error).message.split("\n")[0]})`, false)
  } finally {
    cleanup()
  }
}
/** The root element's opening tag: everything a part itself decides. */
const root = (node: React.ReactElement) => /<[^>]*>/.exec(renderToStaticMarkup(node))?.[0] ?? ""

const item = { id: "n1", title: "Build finished", body: "", createdAt: "2026-01-01T00:00:00Z" }
const read = { ...item, readAt: "2026-01-02T00:00:00Z" }
const nothing = async () => {}
const adminApi = {
  meta: () => new Promise<never>(() => {}),
} as unknown as React.ComponentProps<typeof AdminPanel>["api"]

const CASES: Record<string, React.ReactElement> = {
  "badge default": <Badge>New</Badge>,
  "badge variant, class and caller data-*": (
    <Badge variant="outline" className="px-4" data-slot="mine" data-variant={undefined}>
      New
    </Badge>
  ),
  "badge variant=null": <Badge variant={null}>New</Badge>,
  "badge render element": (
    <Badge
      className="from-part"
      style={{ color: "red", margin: 1 }}
      id="part"
      title="kept"
      render={<a href="/x" id="el" className="from-element" style={{ color: "blue" }} />}
    >
      New
    </Badge>
  ),
  "account section": <AccountSection className="p-8" />,
  "account section render element": (
    <AccountSection render={<div className="mine" data-slot="other" />} />
  ),
  "account section explicit undefined": <AccountSection data-slot={undefined} />,
  "admin panel": <AdminPanel api={adminApi} className="min-h-0" />,
  "admin main": (
    <AdminPanel api={adminApi} render={(props) => <AdminMain {...props} />}>
      x
    </AdminPanel>
  ),
  "auth card": <AuthCard aria-label="Sign in" />,
  "wallet, state false": <WalletCard balance={100} currency="USD" />,
  "wallet, state true": <WalletCard balance={-100} currency="USD" />,
  "activity feed": <ActivityFeed items={[]} />,
  "feedback form": <FeedbackForm onSubmit={nothing} />,
  "inbox item unread": <InboxItem item={item} />,
  "inbox item read": <InboxItem item={read} />,
  "inbox item type=undefined": <InboxItem item={item} type={undefined} />,
  "inbox item render element": <InboxItem item={item} render={<a href="/n" />} />,
  "org switcher": <OrgSwitcher orgs={[]} currentId="none" onSwitch={nothing} />,
  "privacy section": <PrivacySection />,
  "approval inbox, state true": (
    <ApprovalInboxCard approvals={[]} onApprove={nothing} onReject={nothing} />
  ),
}

const EXPECTED: Record<string, string> = {
  "badge default":
    '<span data-slot="badge" data-variant="default" class="group/badge inline-flex h-5 w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-full border border-transparent px-2 py-0.5 text-xs font-medium whitespace-nowrap transition-all focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&amp;&gt;svg]:pointer-events-none [&amp;&gt;svg]:size-3! bg-primary text-primary-foreground [a]:hover:bg-primary/80">',
  "badge variant, class and caller data-*":
    '<span data-slot="mine" class="group/badge inline-flex h-5 w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-full border py-0.5 text-xs font-medium whitespace-nowrap transition-all focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&amp;&gt;svg]:pointer-events-none [&amp;&gt;svg]:size-3! border-border-default text-text-primary [a]:hover:bg-bg-elevated [a]:hover:text-text-muted px-4">',
  "badge variant=null":
    '<span data-slot="badge" class="group/badge inline-flex h-5 w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-full border border-transparent px-2 py-0.5 text-xs font-medium whitespace-nowrap transition-all focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&amp;&gt;svg]:pointer-events-none [&amp;&gt;svg]:size-3!">',
  "badge render element":
    '<a href="/x" id="el" class="from-element group/badge inline-flex h-5 w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-full border border-transparent px-2 py-0.5 text-xs font-medium whitespace-nowrap transition-all focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&amp;&gt;svg]:pointer-events-none [&amp;&gt;svg]:size-3! bg-primary text-primary-foreground [a]:hover:bg-primary/80 from-part" style="color:blue;margin:1px" data-slot="badge" data-variant="default" title="kept">',
  "account section":
    '<section data-slot="account-section" class="flex flex-col gap-4 rounded-xl bg-bg-surface text-sm text-text-primary ring-1 ring-foreground/10 p-8">',
  "account section render element":
    '<div class="mine flex flex-col gap-4 rounded-xl bg-bg-surface p-4 text-sm text-text-primary ring-1 ring-foreground/10" data-slot="other">',
  "account section explicit undefined":
    '<section class="flex flex-col gap-4 rounded-xl bg-bg-surface p-4 text-sm text-text-primary ring-1 ring-foreground/10">',
  "admin panel":
    '<div data-slot="admin-panel" class="grid overflow-hidden rounded-xl bg-bg-base text-sm text-text-primary ring-1 ring-border-default md:grid-cols-[minmax(11rem,14rem)_1fr] min-h-0">',
  "admin main":
    '<div data-slot="admin-panel" class="min-w-0 flex-col gap-3 p-3 md:p-5 grid min-h-128 overflow-hidden rounded-xl bg-bg-base text-sm text-text-primary ring-1 ring-border-default md:grid-cols-[minmax(11rem,14rem)_1fr]">',
  "auth card":
    '<div data-slot="auth-card" class="mx-auto flex w-full max-w-sm flex-col gap-6 rounded-xl bg-bg-surface p-6 text-sm text-text-primary ring-1 ring-foreground/10" aria-label="Sign in">',
  "wallet, state false":
    '<section data-slot="wallet" aria-labelledby="_R_0_" class="flex flex-col gap-3 rounded-xl bg-bg-surface p-5 ring-1 ring-border-default">',
  "wallet, state true":
    '<section data-slot="wallet" data-negative="" aria-labelledby="_R_0_" class="flex flex-col gap-3 rounded-xl bg-bg-surface p-5 ring-1 ring-border-default">',
  "activity feed":
    '<section data-slot="activity-feed" aria-labelledby="_R_0_" class="flex flex-col gap-4 rounded-xl bg-bg-surface p-5 ring-1 ring-border-default">',
  "feedback form":
    '<form data-slot="feedback-form" data-state="idle" noValidate="" aria-label="Send feedback" class="flex flex-col gap-3">',
  "inbox item unread":
    '<button type="button" data-slot="inbox-item" data-unread="" class="group/inbox-item grid w-full grid-cols-[0.5rem_1fr_auto] items-start gap-x-3 gap-y-0.5 rounded-lg px-3 py-3 text-left outline-none transition-colors hover:bg-bg-elevated focus-visible:ring-3 focus-visible:ring-ring">',
  "inbox item read":
    '<button type="button" data-slot="inbox-item" class="group/inbox-item grid w-full grid-cols-[0.5rem_1fr_auto] items-start gap-x-3 gap-y-0.5 rounded-lg px-3 py-3 text-left outline-none transition-colors hover:bg-bg-elevated focus-visible:ring-3 focus-visible:ring-ring">',
  "inbox item type=undefined":
    '<button data-slot="inbox-item" data-unread="" class="group/inbox-item grid w-full grid-cols-[0.5rem_1fr_auto] items-start gap-x-3 gap-y-0.5 rounded-lg px-3 py-3 text-left outline-none transition-colors hover:bg-bg-elevated focus-visible:ring-3 focus-visible:ring-ring">',
  "inbox item render element":
    '<a href="/n" data-slot="inbox-item" data-unread="" class="group/inbox-item grid w-full grid-cols-[0.5rem_1fr_auto] items-start gap-x-3 gap-y-0.5 rounded-lg px-3 py-3 text-left outline-none transition-colors hover:bg-bg-elevated focus-visible:ring-3 focus-visible:ring-ring">',
  "org switcher": '<div data-slot="org-switcher" class="w-full">',
  "privacy section":
    '<section data-slot="privacy-section" class="flex flex-col gap-3 rounded-xl bg-bg-surface p-4 text-sm text-text-primary ring-1 ring-foreground/10">',
  "approval inbox, state true":
    '<section data-slot="approval-inbox" data-empty="" aria-labelledby="_R_0_" class="flex flex-col gap-4 rounded-xl bg-bg-surface p-5 ring-1 ring-border-default">',
}

for (const [name, node] of Object.entries(CASES)) {
  await t(name, () => {
    const html = root(node)
    ok(name, html === EXPECTED[name], `\n    ${JSON.stringify(name)}: ${JSON.stringify(html)},`)
  })
}

// How a render element from a Server Component can reach a client part.
await t("lazy render element", () => {
  const element = <div className="mine" />
  const lazy = {
    $$typeof: Symbol.for("react.lazy"),
    _payload: element,
    _init: (payload: unknown) => payload,
  } as unknown as React.ReactElement
  const html = root(<AccountSection render={lazy} />)
  ok(
    "lazy render element: same as the element",
    html === root(<AccountSection render={element} />),
    html,
  )
})

await t("render function", () => {
  const states: unknown[] = []
  const html = renderToStaticMarkup(
    <>
      <Badge
        variant="secondary"
        render={(props, state) => {
          states.push(state)
          return <em {...props} />
        }}
      />
      <AccountSection
        render={(props, state) => {
          states.push(state)
          return <div {...props} />
        }}
      />
      <InboxItem
        item={read}
        render={(props, state) => {
          states.push(state)
          return <div {...props} />
        }}
      />
    </>,
  )
  ok(
    "render function: receives the state, slot included",
    JSON.stringify(states) ===
      '[{"slot":"badge","variant":"secondary"},{"slot":"account-section"},{"slot":"inbox-item","unread":false}]',
    JSON.stringify(states),
  )
  ok(
    "render function: receives the data-* props",
    html.startsWith('<em data-slot="badge" data-variant="secondary" class="') &&
      html.includes('<div data-slot="account-section" class="') &&
      html.includes('<div data-slot="inbox-item" class="') &&
      !html.includes("data-unread"),
    html,
  )
})

await t("refs", () => {
  const part = createRef<HTMLElement>()
  const element = createRef<HTMLDivElement>()
  const plain = createRef<HTMLSpanElement>()
  render(
    <>
      <AccountSection ref={part} render={<div ref={element} />} />
      <Badge ref={plain} />
    </>,
  )
  ok("refs: part and element refs both set", !!part.current && part.current === element.current)
  ok("refs: set without render", plain.current?.dataset.slot === "badge")
})

await t("InboxItem link: preventDefault does not skip onOpen", async () => {
  const calls: string[] = []
  render(
    <InboxItem
      item={item}
      onOpen={() => calls.push("part")}
      render={
        <a
          href="/n"
          onClick={(e) => {
            e.preventDefault()
            calls.push("element")
          }}
        />
      }
    />,
  )
  await userEvent.click(screen.getByRole("link"))
  ok("InboxItem: element handler first, then onOpen", calls.join() === "element,part", calls)
})

await t("InboxItem button still opens", async () => {
  let opened = 0
  render(<InboxItem item={item} onOpen={() => opened++} />)
  await userEvent.click(screen.getByRole("button"))
  ok("InboxItem: button calls onOpen", opened === 1, opened)
})

await t("FeedbackForm: preventDefault does not skip submit", async () => {
  const calls: string[] = []
  render(
    <FeedbackForm
      onSubmit={async () => {
        calls.push("part")
      }}
      render={
        <form
          onSubmit={(e) => {
            e.preventDefault()
            calls.push("element")
          }}
        />
      }
    />,
  )
  await userEvent.type(screen.getByRole("textbox"), "Nice")
  await userEvent.click(screen.getByRole("button", { name: "Send" }))
  await waitFor(() => {
    if (calls.length < 2) throw new Error(calls.join())
  })
  ok("FeedbackForm: element handler first, then submit", calls.join() === "element,part", calls)
})

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
