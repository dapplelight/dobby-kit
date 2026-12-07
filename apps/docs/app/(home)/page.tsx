import {
  ArrowRightIcon,
  BotIcon,
  CreditCardIcon,
  DatabaseIcon,
  GitBranchIcon,
  KeyRoundIcon,
  PaletteIcon,
  SmartphoneIcon,
  SparklesIcon,
  TerminalIcon,
  TrendingUpIcon,
} from "lucide-react"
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
    pkg: "@dobbykit/ui",
    icon: SmartphoneIcon,
    fact: "Components and smooth motion primitives on Vercel's ui-sdk for Web, React Native, and Desktop.",
    href: "/docs/components",
  },
  {
    name: "Themes & Tokens",
    pkg: "@dobbykit/tokens",
    icon: PaletteIcon,
    fact: "Swap one CSS file or derive an accessible light & dark palette from your brand color.",
    href: "/docs/guides/add-theme",
  },
  {
    name: "Auth & Sessions",
    pkg: "@dobbykit/server",
    icon: KeyRoundIcon,
    fact: "Magic links, OAuth, passkeys, API keys, CSRF, and rate limits on Hono for Workers, Vercel, or Node.",
    href: "/docs/guides/add-auth",
  },
  {
    name: "Payments & Ledger",
    pkg: "@dobbykit/payments",
    icon: CreditCardIcon,
    fact: "12 gateways including Stripe, Razorpay, Paddle, UPI, and app stores posting to one balanced ledger.",
    href: "/docs/guides/payments",
  },
  {
    name: "Paywalls & Growth",
    pkg: "@dobbykit/ui/screens",
    icon: TrendingUpIcon,
    fact: "Remote offerings, waitlists, referrals, feature flags, and onboarding without an app release.",
    href: "/docs/guides/add-monetisation",
  },
  {
    name: "Database & Encryption",
    pkg: "@dobbykit/db",
    icon: DatabaseIcon,
    fact: "User-scoped Drizzle queries on D1, SQLite, or Postgres with field encryption and safe agentTools.",
    href: "/docs/guides/add-db",
  },
  {
    name: "AI & Spend Caps",
    pkg: "@dobbykit/ai",
    icon: BotIcon,
    fact: "Streaming chat, grounded citations, semantic caching, failover, and daily spend budgets.",
    href: "/docs/guides/add-ai-chat",
  },
  {
    name: "Crash-Safe Workflows",
    pkg: "@dobbykit/db/workflows",
    icon: GitBranchIcon,
    fact: "Multi-step runs that sleep, retry with backoff, wait for events, and pause for teammate approvals.",
    href: "/docs/guides/add-workflows",
  },
  {
    name: "CLI & 3-Way Upgrades",
    pkg: "@dobbykit/cli",
    icon: TerminalIcon,
    fact: "Copy source code directly into your repo, customize freely, and merge upstream fixes cleanly.",
    href: "/docs/guides/add-component-source",
  },
  {
    name: "MCP by Default",
    pkg: "@dobbykit/mcp",
    icon: SparklesIcon,
    fact: "Expose validated Hono routes as OAuth 2.1 MCP tools and let coding agents build with real specs.",
    href: "/docs/guides/mcp-by-default",
  },
]

export default function HomePage() {
  return (
    <>
      <ScrollProgress />

      {/* Band 1: Sunlit alabaster Hero */}
      <HeroSection />

      {/* Band 2: Slim compatibility & gateway strip */}
      <EcosystemRail />

      <main>
        {/* Band 3: Warm sand full-bleed band — Centered Interactive Theme & Motion Studio */}
        <div className="bg-[#f1efe7] py-20 md:py-24 dark:bg-[#131518]">
          <section
            aria-label="Interactive playground"
            className="mx-auto w-full max-w-6xl space-y-8 px-5 md:px-6"
          >
            <div className="mx-auto flex max-w-2xl flex-col items-center space-y-3 text-center">
              <p className="text-xs font-semibold tracking-wider text-dobby uppercase dark:text-[#3fe08a]">
                @dobbykit/tokens + @dobbykit/ui
              </p>
              <h2 className="text-3xl font-semibold tracking-[-0.03em] text-balance md:text-[2.65rem] md:leading-[1.1]">
                Make it feel like your app.
              </h2>
              <p className="text-base leading-relaxed text-pretty text-fd-muted-foreground">
                Pick a brand color or spacing density to re-theme every component live, and try the
                built-in motion controls.
              </p>
            </div>
            <ThemeStudio />
            <div className="flex justify-center pt-1">
              <Link
                href="/docs/components"
                className="inline-flex items-center gap-1.5 text-sm font-medium text-fd-foreground hover:text-dobby dark:hover:text-[#3fe08a]"
              >
                Browse all components
                <ArrowRightIcon className="size-4" />
              </Link>
            </div>
          </section>
        </div>

        {/* Band 4: Clean alabaster — Cross-Platform Web + React Native synced ui-sdk showcase */}
        <div className="py-20 md:py-24">
          <div className="mx-auto w-full max-w-6xl px-5 md:px-6">
            <CrossPlatformShowcase />
          </div>
        </div>

        {/* Band 5: Cheerful sunlit botanical mint band — Centered 12-Gateway Payments Flow */}
        <div className="border-y border-dobby/10 bg-[#edf5f0] py-20 md:py-24 dark:border-fd-border dark:bg-[#101a14]">
          <div className="mx-auto w-full max-w-6xl px-5 md:px-6">
            <PaymentsFlowSection />
          </div>
        </div>

        {/* Band 6: Clean alabaster — 4-Tab Full-Stack Explorer */}
        <div className="py-20 md:py-24">
          <div className="mx-auto w-full max-w-6xl px-5 md:px-6">
            <StackExplorer />
          </div>
        </div>

        {/* Band 7: Clean alabaster with subtle top rule — Asymmetric AI Budgets split */}
        <div className="border-t border-fd-border/80 py-20 md:py-24">
          <div className="mx-auto w-full max-w-6xl px-5 md:px-6">
            <AiBudgetsSection />
          </div>
        </div>

        {/* Band 8: Warm sand full-bleed band — Centered CLI add + 3-way upgrade stepper */}
        <div className="border-y border-fd-border bg-[#f1efe7] py-20 md:py-24 dark:bg-[#131518]">
          <div className="mx-auto w-full max-w-6xl px-5 md:px-6">
            <CliUpgradeSection />
          </div>
        </div>

        {/* Band 9: Clean alabaster — Scannable 10-Package Directory */}
        <div className="py-20 md:py-24">
          <section className="mx-auto w-full max-w-6xl space-y-10 px-5 md:px-6">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="space-y-2">
                <p className="text-xs font-semibold tracking-wider text-dobby uppercase dark:text-[#3fe08a]">
                  14 modular packages
                </p>
                <h2 className="text-3xl font-semibold tracking-[-0.03em] text-balance md:text-4xl">
                  Everything that comes in the box
                </h2>
                <p className="text-base text-fd-muted-foreground">
                  Every package shares the same error format, token contract, and test fakes.
                </p>
              </div>
              <Link
                href="/docs/packages"
                className="inline-flex items-center gap-1 text-sm font-medium text-fd-foreground hover:text-dobby dark:hover:text-[#3fe08a]"
              >
                All packages
                <ArrowRightIcon className="size-4" />
              </Link>
            </div>

            <ul className="grid md:grid-cols-2 md:gap-x-12">
              {OVERVIEW.map((item) => {
                const Icon = item.icon
                return (
                  <li key={item.name} className="border-t border-fd-border">
                    <Link
                      href={item.href}
                      className="group flex items-start gap-4 py-5 transition-colors"
                    >
                      <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-xl bg-fd-secondary text-dobby transition-colors group-hover:bg-dobby group-hover:text-white dark:text-[#3fe08a] dark:group-hover:bg-[#3fe08a] dark:group-hover:text-black">
                        <Icon className="size-4" />
                      </span>
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-base font-semibold text-fd-foreground">{item.name}</p>
                          <code className="rounded-md bg-fd-secondary/90 px-1.5 py-0.5 text-[11px] font-medium text-fd-muted-foreground">
                            {item.pkg}
                          </code>
                        </div>
                        <p className="text-sm leading-relaxed text-pretty text-fd-muted-foreground">
                          {item.fact}
                        </p>
                      </div>
                      <ArrowRightIcon className="mt-2 size-4 shrink-0 text-fd-muted-foreground transition-transform duration-150 group-hover:translate-x-1 group-hover:text-fd-foreground" />
                    </Link>
                  </li>
                )
              })}
            </ul>
          </section>
        </div>

        {/* Band 10: Centered sunlit Closing CTA */}
        <div className="mx-auto w-full max-w-6xl px-5 pb-20 md:px-6 md:pb-24">
          <section className="relative overflow-hidden rounded-3xl border border-fd-border bg-fd-card px-6 py-14 text-center shadow-[0_20px_54px_-26px_rgba(24,23,21,0.12)] md:px-12 md:py-20 dark:shadow-none">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 bg-[radial-gradient(50%_80%_at_85%_10%,rgba(13,123,67,0.1),transparent_70%),radial-gradient(45%_75%_at_15%_95%,rgba(245,197,99,0.15),transparent_70%)] dark:bg-[radial-gradient(50%_80%_at_85%_10%,rgba(63,224,138,0.08),transparent_70%)]"
            />
            <div className="relative mx-auto flex max-w-2xl flex-col items-center gap-6">
              <div className="space-y-3">
                <h2 className="text-3xl font-semibold tracking-[-0.03em] text-balance md:text-[2.75rem] md:leading-[1.08]">
                  Ready to build something?
                </h2>
                <p className="text-base leading-relaxed text-pretty text-fd-muted-foreground md:text-lg">
                  Start a fresh Web, mobile, desktop, or API project in one command — or add
                  individual packages to an existing app.
                </p>
              </div>
              <Commands scope="closing" />
              <HeroActions centered />
            </div>
          </section>
        </div>
      </main>

      <SiteFooter />
    </>
  )
}
