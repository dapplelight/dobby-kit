import { ArrowRightIcon } from "lucide-react"
import Link from "next/link"
import { AiBudgetsSection } from "@/components/ai-budgets-section"
import { EcosystemRail } from "@/components/brand-logos"
import { CliUpgradeSection } from "@/components/cli-upgrade-section"
import { CrossPlatformShowcase } from "@/components/cross-platform-showcase"
import { HeroActions, HeroSection } from "@/components/hero-section"
import { Commands } from "@/components/home"
import { PaymentsFlowSection } from "@/components/payments-flow"
import { ScrollProgress } from "@/components/scroll-progress"
import { SiteFooter } from "@/components/site-footer"
import { StackExplorer } from "@/components/stack-explorer"
import { ThemeStudio } from "@/components/theme-studio"

const OVERVIEW = [
  {
    name: "UI & Mobile",
    fact: "Components and smooth motion primitives on Vercel's ui-sdk for Web, React Native, and Desktop.",
    href: "/docs/components",
  },
  {
    name: "Themes & Tokens",
    fact: "Swap one CSS file or derive an accessible light & dark palette from your brand color.",
    href: "/docs/guides/add-theme",
  },
  {
    name: "Auth & Sessions",
    fact: "Magic links, OAuth, passkeys, API keys, CSRF, and rate limits on Hono for Workers, Vercel, or Node.",
    href: "/docs/guides/add-auth",
  },
  {
    name: "Payments & Ledger",
    fact: "12 gateways including Stripe, Razorpay, Paddle, UPI, and app stores posting to one balanced ledger.",
    href: "/docs/guides/payments",
  },
  {
    name: "Paywalls & Growth",
    fact: "Remote offerings, waitlists, referrals, feature flags, and onboarding without an app release.",
    href: "/docs/guides/add-monetisation",
  },
  {
    name: "Database & Encryption",
    fact: "User-scoped Drizzle queries on D1, SQLite, or Postgres with field encryption and safe agentTools.",
    href: "/docs/guides/add-db",
  },
  {
    name: "AI & Spend Caps",
    fact: "Streaming chat, grounded citations, semantic caching, failover, and daily spend budgets.",
    href: "/docs/guides/add-ai-chat",
  },
  {
    name: "Crash-Safe Workflows",
    fact: "Multi-step runs that sleep, retry with backoff, wait for events, and pause for teammate approvals.",
    href: "/docs/guides/add-workflows",
  },
  {
    name: "CLI & 3-Way Upgrades",
    fact: "Copy source code directly into your repo, customize freely, and merge upstream fixes cleanly.",
    href: "/docs/guides/add-component-source",
  },
  {
    name: "MCP by Default",
    fact: "Expose validated Hono routes as OAuth 2.1 MCP tools and let coding agents build with real specs.",
    href: "/docs/guides/mcp-by-default",
  },
]

export default function HomePage() {
  return (
    <>
      <ScrollProgress />
      <HeroSection />

      <main className="mx-auto flex w-full max-w-6xl flex-col gap-24 px-5 pt-2 md:gap-28 md:px-6">
        {/* 1. Joyful 3-card interactive theme, density & motion playground */}
        <section aria-label="Interactive playground" className="space-y-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="space-y-1.5">
              <p className="text-sm font-medium text-dobby dark:text-[#3fe08a]">
                @dobbykit/tokens + @dobbykit/ui
              </p>
              <h2 className="text-2xl font-semibold tracking-[-0.03em] text-balance md:text-4xl">
                Make it feel like your app.
              </h2>
              <p className="text-base text-fd-muted-foreground">
                Pick a brand color or spacing density to re-theme every component live, and try the
                built-in motion controls.
              </p>
            </div>
            <Link
              href="/docs/components"
              className="inline-flex items-center gap-1 text-sm font-medium text-fd-foreground hover:text-dobby dark:hover:text-[#3fe08a]"
            >
              Browse all components
              <ArrowRightIcon className="size-4" />
            </Link>
          </div>
          <ThemeStudio />
        </section>

        {/* 2. Calm monochrome ecosystem strip */}
        <EcosystemRail />

        {/* 3. Cross-platform Web + React Native synced ui-sdk showcase */}
        <CrossPlatformShowcase />

        {/* 4. Interactive 12-gateway payments + double-entry ledger router */}
        <PaymentsFlowSection />

        {/* 5. Clean 4-tab full-stack explorer with real Shiki highlighting */}
        <StackExplorer />

        {/* 6. Interactive AI spend budgets, semantic cache & failover */}
        <AiBudgetsSection />

        {/* 7. Interactive CLI add + 3-way upgrade visualizer */}
        <CliUpgradeSection />

        {/* 8. Complete 10-item scannable directory */}
        <section className="space-y-8 border-t border-fd-border pt-16">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="space-y-1.5">
              <h2 className="text-2xl font-semibold tracking-[-0.03em] text-balance md:text-4xl">
                Everything that comes in the box
              </h2>
              <p className="text-base text-fd-muted-foreground">
                Every package shares the same error format, token contract, and test fakes.
              </p>
            </div>
            <Link
              href="/docs/packages"
              className="inline-flex items-center gap-1 text-sm font-medium text-fd-muted-foreground hover:text-fd-foreground"
            >
              All packages
              <ArrowRightIcon className="size-4" />
            </Link>
          </div>

          <ul className="grid md:grid-cols-2 md:gap-x-12">
            {OVERVIEW.map((item) => (
              <li key={item.name} className="border-t border-fd-border">
                <Link
                  href={item.href}
                  className="group flex items-start justify-between gap-4 py-5"
                >
                  <div className="space-y-1">
                    <p className="text-base font-semibold text-fd-foreground">{item.name}</p>
                    <p className="text-sm leading-relaxed text-pretty text-fd-muted-foreground">
                      {item.fact}
                    </p>
                  </div>
                  <ArrowRightIcon className="mt-1 size-4 shrink-0 text-fd-muted-foreground transition-transform duration-150 group-hover:translate-x-1 group-hover:text-fd-foreground" />
                </Link>
              </li>
            ))}
          </ul>
        </section>

        {/* 9. Warm closing CTA */}
        <section className="relative overflow-hidden rounded-3xl border border-fd-border bg-fd-card px-6 py-12 shadow-[0_14px_40px_-24px_rgba(24,23,21,0.09)] md:px-12 md:py-16 dark:shadow-none">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(50%_80%_at_90%_10%,rgba(13,123,67,0.08),transparent_70%),radial-gradient(40%_70%_at_10%_100%,rgba(245,197,99,0.12),transparent_70%)] dark:bg-[radial-gradient(50%_80%_at_90%_10%,rgba(63,224,138,0.08),transparent_70%)]"
          />
          <div className="relative flex flex-col items-start gap-6">
            <div className="space-y-2">
              <h2 className="text-2xl font-semibold tracking-[-0.03em] text-balance md:text-4xl">
                Ready to build something?
              </h2>
              <p className="max-w-xl text-base text-pretty text-fd-muted-foreground">
                Start a fresh Web, mobile, desktop, or API project in one command — or add
                individual packages to an existing app.
              </p>
            </div>
            <Commands scope="closing" />
            <HeroActions />
          </div>
        </section>
      </main>

      <SiteFooter />
    </>
  )
}
