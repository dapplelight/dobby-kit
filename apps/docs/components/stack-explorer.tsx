"use client"

import { Badge } from "@dobbykit/ui/components/badge"
import { Button } from "@dobbykit/ui/components/button"
import { type TraceSpan, TraceWaterfall } from "@dobbykit/ui/domain/trace-waterfall"
import { type RemoteOffering, RemotePaywall } from "@dobbykit/ui/screens/monetisation-screens"
import { ApprovalInboxCard, type WorkflowApprovalView } from "@dobbykit/ui/screens/workflow-screens"
import { DynamicCodeBlock } from "fumadocs-ui/components/dynamic-codeblock"
import { ArrowRightIcon, CheckCircle2Icon, RotateCcwIcon } from "lucide-react"
import { AnimatePresence, motion } from "motion/react"
import Link from "next/link"
import { type ReactNode, useState } from "react"

type TabId = "ui" | "payments" | "workflows" | "mcp"

type FeatureTab = {
  id: TabId
  label: string
  headline: string
  description: string
  href: string
  linkText: string
  filename: string
  code: string
}

const TABS: FeatureTab[] = [
  {
    id: "ui",
    label: "UI & Mobile",
    headline: "One interaction model for Web, React Native, and Desktop.",
    description:
      "Built on Vercel's ui-sdk. Pure behaviors like press-and-hold, reorderable lists, rolling numbers, and trace waterfalls work the same everywhere.",
    href: "/docs/components",
    linkText: "Explore components",
    filename: "web/run-inspector.tsx",
    code: `import { NumberRoll } from "@dobbykit/ui/behaviors"
import {
  TraceWaterfall,
} from "@dobbykit/ui/domain/trace-waterfall"

export function LaunchOverview({ spans, revenue }) {
  return (
    <>
      <NumberRoll value={revenue} />
      <TraceWaterfall spans={spans} now={2800} />
    </>
  )
}`,
  },
  {
    id: "payments",
    label: "Payments",
    headline: "12 gateways in one API, with zero vendor SDKs.",
    description:
      "Route INR through Razorpay or PhonePe and global cards through Stripe or Paddle — plus App Store and Google Play — all posting to one ledger.",
    href: "/docs/guides/payments",
    linkText: "Read payments guide",
    filename: "server/payments.ts",
    code: `import { createPayments } from "@dobbykit/payments"
import { razorpay } from "@dobbykit/payments/razorpay"
import { stripe } from "@dobbykit/payments/stripe"

export const paymentsFor = (env: Env) =>
  createPayments({
    gateways: [razorpay(env), stripe(env)],
    route: (i) => (i.currency === "INR" ? "razorpay" : "stripe"),
    fallback: true,
  })`,
  },
  {
    id: "workflows",
    label: "Workflows & AI",
    headline: "Crash-safe runs with human approvals and AI spend caps.",
    description:
      "Write plain TypeScript workflows that sleep, retry, and pause for a teammate's approval — while keeping every AI call inside daily budgets.",
    href: "/docs/guides/add-workflows",
    linkText: "Read workflows guide",
    filename: "server/payout.ts",
    code: `import { defineWorkflow } from "@dobbykit/db/workflows"

export const payout = defineWorkflow("payout", async (step, input) => {
  const req = await step.run("load", () => loadRequest(input.id))
  const ok = await step.approval({
    approvers: req.approvers,
    summary: \`Approve \${req.amount} for \${req.customer}\`,
  })
  if (!ok.approved) return { status: "declined" }
  return step.run("send", () => sendPayout(req))
})`,
  },
  {
    id: "mcp",
    label: "MCP Ready",
    headline: "One line turns your routes into tools for AI agents.",
    description:
      "Your validated Hono routes automatically become OAuth 2.1 MCP tools with the same permissions and checks — no extra glue code.",
    href: "/docs/guides/mcp-by-default",
    linkText: "Read MCP guide",
    filename: "server/app.ts",
    code: `const app = new Hono()
  .get("/api/notes", zValidator("query", Search), list)
  .post("/api/notes", zValidator("json", Note), save)

mountMcp(app, "/mcp", {
  name: "notes",
  version: "1.0.0",
  tools: appTools(app),
})`,
  },
]

const SPANS: TraceSpan[] = [
  { id: "checkout", name: "Checkout", start: 0, end: 1800, status: "done" },
  { id: "session", parentId: "checkout", name: "Session", start: 0, end: 140, status: "done" },
  {
    id: "gateway",
    parentId: "checkout",
    name: "Razorpay",
    start: 140,
    end: 1220,
    status: "done",
    meta: "INR",
  },
  { id: "ledger", parentId: "checkout", name: "Ledger", start: 1220, end: 1800, status: "done" },
  { id: "welcome", name: "Receipt", start: 1900, status: "running", meta: "sending" },
]

const OFFERING: RemoteOffering = {
  key: "main",
  version: 2,
  paywall: {
    title: "Grow with Pro",
    subtitle: "Switch plans or cancel anytime.",
    plans: ["starter", "pro"],
    highlight: "pro",
    badge: "Popular",
    trial: "7-day free trial",
  },
  products: [
    {
      id: "starter-month",
      store: "web",
      plan: "starter",
      interval: "month",
      price: { amount: 900, currency: "USD" },
    },
    {
      id: "pro-month",
      store: "web",
      plan: "pro",
      interval: "month",
      price: { amount: 1900, currency: "USD" },
    },
  ],
}

const APPROVALS: WorkflowApprovalView[] = [
  {
    runId: "run_1",
    stepId: "approve",
    workflow: "team-discount",
    summary: "20% student discount for Maya's Studio",
    approvers: ["asha@studio.co"],
    requestedAt: "2026-11-16T09:01:00Z",
  },
  {
    runId: "run_2",
    stepId: "approve",
    workflow: "partner-payout",
    summary: "Send $240 creator payout for October",
    approvers: ["asha@studio.co"],
    requestedAt: "2026-11-16T10:15:00Z",
  },
]

function LivePreview({ tab }: { tab: TabId }) {
  const [selectedSpan, setSelectedSpan] = useState<string>("gateway")
  const [approvals, setApprovals] = useState<WorkflowApprovalView[]>(APPROVALS)
  const [pickedPlan, setPickedPlan] = useState<string | null>(null)

  const decide = (a: WorkflowApprovalView) =>
    setApprovals((prev) => prev.filter((item) => item.runId !== a.runId))

  let node: ReactNode
  switch (tab) {
    case "ui":
      node = (
        <TraceWaterfall
          spans={SPANS}
          now={2600}
          selectedId={selectedSpan}
          onSelect={(s) => setSelectedSpan(s.id)}
        />
      )
      break
    case "payments":
      node = (
        <div className="space-y-3">
          <RemotePaywall
            offering={OFFERING}
            display={{
              starter: { name: "Starter", features: ["5 projects", "Email support"] },
              pro: {
                name: "Pro",
                features: ["Unlimited projects", "Priority support", "API access"],
              },
            }}
            onPurchase={(p) => setPickedPlan(p.id)}
            onImpression={() => undefined}
          />
          {pickedPlan ? (
            <p className="text-xs text-text-muted">Selected {pickedPlan} — ready for checkout.</p>
          ) : null}
        </div>
      )
      break
    case "workflows":
      node =
        approvals.length > 0 ? (
          <ApprovalInboxCard
            className="w-full"
            approvals={approvals}
            onApprove={decide}
            onReject={decide}
          />
        ) : (
          <div className="flex items-center justify-between rounded-xl border border-border-default bg-bg-surface p-4">
            <span className="text-sm text-text-secondary">All caught up!</span>
            <Button size="sm" variant="outline" onClick={() => setApprovals(APPROVALS)}>
              <RotateCcwIcon className="size-3.5" />
              Reset
            </Button>
          </div>
        )
      break
    case "mcp":
      node = (
        <div className="space-y-3">
          <div className="flex items-center justify-between text-xs text-text-muted">
            <span>Exposed automatically at /mcp</span>
            <Badge variant="secondary">OAuth 2.1</Badge>
          </div>
          {[
            {
              name: "list_notes",
              route: "GET /api/notes",
              desc: "Search notes with validated query params",
            },
            {
              name: "save_note",
              route: "POST /api/notes",
              desc: "Create a note with Zod input checking",
            },
          ].map((tool) => (
            <div
              key={tool.name}
              className="flex items-start justify-between gap-3 rounded-xl border border-border-default bg-bg-surface p-3.5"
            >
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <CheckCircle2Icon className="size-4 text-primary" />
                  <code className="text-sm font-medium text-text-primary">{tool.name}</code>
                </div>
                <p className="text-xs text-text-muted">{tool.desc}</p>
              </div>
              <code className="shrink-0 rounded-md bg-bg-elevated px-2 py-0.5 text-[11px] text-text-secondary">
                {tool.route}
              </code>
            </div>
          ))}
        </div>
      )
      break
  }

  return <div className="text-left text-foreground">{node}</div>
}

/** Clean, syntax-highlighted 4-tab feature showcase with spacious side-by-side live previews. */
export function StackExplorer() {
  const [activeId, setActiveId] = useState<TabId>("ui")
  const active = TABS.find((t) => t.id === activeId) ?? TABS[0]

  return (
    <section className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-6">
        <div className="max-w-xl space-y-2">
          <p className="text-xs font-semibold tracking-wider text-dobby uppercase dark:text-[#3fe08a]">
            Full-stack packages
          </p>
          <h2 className="text-3xl font-semibold tracking-[-0.03em] text-balance md:text-4xl">
            Everything behind the UI, already wired.
          </h2>
          <p className="text-base text-pretty text-fd-muted-foreground">
            Use one package on its own, or let them work together out of the box.
          </p>
        </div>

        {/* Clean pill tab switcher — zero focus-outline glitches */}
        <div
          role="tablist"
          aria-label="Explore Dobby Kit features"
          className="inline-flex flex-wrap items-center gap-1 rounded-full border border-fd-border bg-fd-card p-1 shadow-xs"
        >
          {TABS.map((tab) => {
            const selected = tab.id === activeId
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setActiveId(tab.id)}
                className={`relative rounded-full px-4 py-1.5 text-sm font-medium transition-colors ${
                  selected
                    ? "text-fd-foreground"
                    : "text-fd-muted-foreground hover:text-fd-foreground"
                }`}
              >
                {selected ? (
                  <motion.span
                    layoutId="feature-tab-pill"
                    transition={{ type: "spring", stiffness: 450, damping: 34 }}
                    className="absolute inset-0 rounded-full bg-fd-secondary"
                  />
                ) : null}
                <span className="relative z-10">{tab.label}</span>
              </button>
            )
          })}
        </div>
      </div>

      {/* Single clean elevated stage — code on left (real Shiki highlight), live preview on right */}
      <div className="overflow-hidden rounded-2xl border border-fd-border bg-fd-card shadow-[0_12px_36px_-20px_rgba(24,23,21,0.09)] dark:shadow-none">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={active.id}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="grid lg:grid-cols-2"
          >
            {/* Left: friendly explanation + real Shiki syntax-highlighted code */}
            <div className="flex flex-col justify-between gap-6 p-6 md:p-8 lg:border-r lg:border-fd-border">
              <div className="space-y-2.5">
                <h3 className="text-xl font-semibold tracking-[-0.02em] text-fd-foreground">
                  {active.headline}
                </h3>
                <p className="text-sm leading-relaxed text-pretty text-fd-muted-foreground">
                  {active.description}
                </p>
                <Link
                  href={active.href}
                  className="inline-flex items-center gap-1 pt-1 text-sm font-medium text-dobby hover:underline dark:text-[#3fe08a]"
                >
                  {active.linkText}
                  <ArrowRightIcon className="size-3.5" />
                </Link>
              </div>

              <div className="min-w-0 [&_figure]:my-0">
                <DynamicCodeBlock
                  lang="ts"
                  code={active.code}
                  codeblock={{ title: active.filename }}
                  options={{ themes: { light: "github-light", dark: "vesper" } }}
                />
              </div>
            </div>

            {/* Right: spacious, unclipped live Dobby Kit preview on recessed studio mat */}
            <div className="flex flex-col justify-center border-t border-fd-border bg-[#f3f1ea] p-6 md:p-8 lg:border-t-0 dark:bg-[#111316]">
              <LivePreview tab={active.id} />
            </div>
          </motion.div>
        </AnimatePresence>
      </div>
    </section>
  )
}
