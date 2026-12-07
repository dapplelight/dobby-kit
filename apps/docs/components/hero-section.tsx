"use client"

import { NumberRoll } from "@dobbykit/ui/behaviors"
import {
  ArrowRightIcon,
  ArrowUpRightIcon,
  CheckCircle2Icon,
  CreditCardIcon,
  ShieldCheckIcon,
  SmartphoneIcon,
  SparklesIcon,
  StarIcon,
} from "lucide-react"
import { motion } from "motion/react"
import Link from "next/link"
import { useEffect, useState } from "react"
import { Commands } from "@/components/home"
import { gitConfig } from "@/lib/shared"

const GITHUB = `https://github.com/${gitConfig.user}/${gitConfig.repo}`
const DOBBY_URL = "https://dobby.dapplelight.in"

const LINE_A = ["Write", "the", "business", "logic."]
const LINE_B = ["Dobby", "Kit", "ships", "the", "rest."]

const TARGETS = ["Web", "React Native", "Desktop", "Workers / Node", "MCP by default"]

export function GitHubMark() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" className="size-4" fill="currentColor">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
    </svg>
  )
}

export function HeroActions({ centered = false }: { centered?: boolean }) {
  return (
    <div className={`flex flex-wrap items-center gap-3 ${centered ? "justify-center" : ""}`}>
      <motion.div whileHover={{ y: -2 }} whileTap={{ scale: 0.98 }}>
        <Link
          href="/docs"
          className="group inline-flex h-11 items-center gap-2 rounded-full bg-dobby px-6 text-sm font-semibold text-white shadow-[0_12px_28px_-10px_rgba(13,123,67,0.65)] transition-colors hover:bg-dobby-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring"
        >
          Read the docs
          <ArrowRightIcon className="size-4 transition-transform duration-150 group-hover:translate-x-0.5" />
        </Link>
      </motion.div>
      <motion.div whileHover={{ y: -2 }} whileTap={{ scale: 0.98 }}>
        <a
          href={GITHUB}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex h-11 items-center gap-2 rounded-full border border-fd-border bg-fd-card px-5 text-sm font-medium text-fd-foreground transition-colors hover:bg-fd-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring"
        >
          <GitHubMark />
          Star on GitHub
          <StarIcon className="size-3.5 text-fd-muted-foreground" />
        </a>
      </motion.div>
    </div>
  )
}

const ease = [0.16, 1, 0.3, 1] as const

const HERO_EVENTS = [
  { label: "Razorpay · UPI AutoPay", amount: 2499, route: "Balanced in ledger" },
  { label: "Stripe · Annual Pro", amount: 4900, route: "Balanced in ledger" },
  { label: "Apple Pay · iOS Store", amount: 1490, route: "Entitlement synced" },
]

/**
 * Sunlit focal visual on the right side of the desktop Hero:
 * one dominant live checkout card with NumberRoll, paired with a quiet secondary capability strip.
 */
function HeroLiveStack() {
  const [revenue, setRevenue] = useState(48250)
  const [eventIdx, setEventIdx] = useState(0)

  useEffect(() => {
    const id = window.setInterval(() => {
      setEventIdx((prev) => {
        const next = (prev + 1) % HERO_EVENTS.length
        setRevenue((r) => r + HERO_EVENTS[next].amount)
        return next
      })
    }, 3600)
    return () => window.clearInterval(id)
  }, [])

  const ev = HERO_EVENTS[eventIdx] ?? HERO_EVENTS[0]

  return (
    <motion.div
      initial={{ opacity: 0, y: 18, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.55, delay: 0.22, ease }}
      className="relative hidden select-none lg:flex lg:flex-col lg:gap-3.5"
    >
      {/* Primary focal card: elevated white with soft shadow and live ticking NumberRoll */}
      <motion.button
        type="button"
        onClick={() => {
          setEventIdx((prev) => (prev + 1) % HERO_EVENTS.length)
          setRevenue((r) => r + 1490)
        }}
        animate={{ y: [0, -5, 0] }}
        transition={{ duration: 6.5, repeat: Infinity, ease: "easeInOut" }}
        whileHover={{ y: -6, scale: 1.01 }}
        whileTap={{ scale: 0.99 }}
        className="w-full cursor-pointer rounded-3xl border border-fd-border bg-fd-card p-6 text-left shadow-[0_24px_56px_-26px_rgba(24,23,21,0.16)] transition-shadow hover:shadow-[0_28px_64px_-26px_rgba(13,123,67,0.22)] dark:shadow-none"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-fd-muted-foreground">
            <CreditCardIcon className="size-3.5 text-dobby dark:text-[#3fe08a]" />
            <span>Live checkout · 12 gateways</span>
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-dobby/10 px-2.5 py-0.5 text-[11px] font-semibold text-dobby dark:bg-[#3fe08a]/15 dark:text-[#3fe08a]">
            <CheckCircle2Icon className="size-3" />
            Balanced
          </span>
        </div>

        <div className="mt-4 flex items-baseline justify-between gap-2">
          <div className="text-4xl font-semibold tracking-tight tabular-nums text-fd-foreground">
            <NumberRoll value={revenue} format={(v) => `₹${v.toLocaleString("en-IN")}`} />
          </div>
          <span className="text-sm font-semibold text-dobby dark:text-[#3fe08a]">
            +₹{ev.amount.toLocaleString("en-IN")}
          </span>
        </div>

        <div className="mt-4 flex items-center justify-between rounded-xl bg-fd-secondary/80 px-3.5 py-2.5 text-xs">
          <span className="font-semibold text-fd-foreground">{ev.label}</span>
          <span className="text-fd-muted-foreground">{ev.route}</span>
        </div>
      </motion.button>

      {/* Secondary subordinate layer: calmer, lower-contrast companion rows */}
      <div className="rounded-2xl border border-fd-border/80 bg-fd-card/70 p-2 backdrop-blur-sm">
        <div className="divide-y divide-fd-border/70">
          {[
            {
              icon: SmartphoneIcon,
              title: "Web + React Native synced",
              meta: "Vercel ui-sdk",
            },
            {
              icon: ShieldCheckIcon,
              title: "AI spend caps & failover",
              meta: "@dobbykit/ai",
            },
            {
              icon: SparklesIcon,
              title: "MCP tools auto-exposed at /mcp",
              meta: "OAuth 2.1",
            },
          ].map((row) => {
            const Icon = row.icon
            return (
              <div
                key={row.title}
                className="flex items-center justify-between gap-3 px-3 py-2.5 text-xs"
              >
                <span className="inline-flex items-center gap-2.5 font-medium text-fd-foreground">
                  <Icon className="size-3.5 shrink-0 text-dobby dark:text-[#3fe08a]" />
                  <span>{row.title}</span>
                </span>
                <span className="shrink-0 font-mono text-[11px] text-fd-muted-foreground">
                  {row.meta}
                </span>
              </div>
            )
          })}
        </div>
      </div>
    </motion.div>
  )
}

export function HeroSection() {
  return (
    <section className="relative overflow-hidden">
      {/* Gently drifting warm sunlit botanical wash */}
      <motion.div
        aria-hidden="true"
        animate={{ x: [0, 18, 0], y: [0, -10, 0] }}
        transition={{ duration: 14, repeat: Infinity, ease: "easeInOut" }}
        className="pointer-events-none absolute -inset-x-10 top-0 h-[480px] bg-[radial-gradient(55%_65%_at_18%_0%,rgba(13,123,67,0.1),transparent_70%),radial-gradient(45%_60%_at_84%_12%,rgba(245,197,99,0.14),transparent_70%)] dark:bg-[radial-gradient(55%_65%_at_25%_0%,rgba(63,224,138,0.08),transparent_70%)]"
      />

      <div className="relative mx-auto w-full max-w-6xl px-5 pt-14 pb-16 md:px-6 md:pt-20 md:pb-20">
        <div className="grid items-center gap-12 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,0.75fr)]">
          <div>
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.38, ease }}
            >
              <a
                href={DOBBY_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="group inline-flex items-center gap-2 rounded-full border border-fd-border bg-fd-card px-3.5 py-1.5 text-xs font-medium text-fd-muted-foreground shadow-xs transition-colors hover:text-fd-foreground"
              >
                <span className="relative flex size-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-dobby opacity-50 dark:bg-[#3fe08a]" />
                  <span className="relative inline-flex size-2 rounded-full bg-dobby dark:bg-[#3fe08a]" />
                </span>
                <span>Dobby now has Dobby Kit</span>
                <span className="text-fd-border" aria-hidden="true">
                  ·
                </span>
                <span className="inline-flex items-center gap-0.5 text-fd-foreground">
                  Visit Dobby
                  <ArrowUpRightIcon className="size-3.5 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                </span>
              </a>
            </motion.div>

            {/* Crisp 2-line display headline with kinetic spring entrance */}
            <h1 className="mt-6 text-[clamp(2.35rem,3.95vw,3.6rem)] leading-[1.06] font-semibold tracking-[-0.035em] text-fd-foreground">
              <span className="block sm:whitespace-nowrap">
                {LINE_A.map((word, i) => (
                  <motion.span
                    key={`a-${word}`}
                    initial={{ opacity: 0, y: 14 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.4, delay: 0.04 + i * 0.04, ease }}
                    className="mr-[0.23em] inline-block last:mr-0"
                  >
                    {word}
                  </motion.span>
                ))}
              </span>
              <span className="block sm:whitespace-nowrap">
                {LINE_B.map((word, i) => (
                  <motion.span
                    key={`b-${word}`}
                    initial={{ opacity: 0, y: 14 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.42, delay: 0.18 + i * 0.04, ease }}
                    className="mr-[0.23em] inline-block text-dobby last:mr-0 dark:text-[#3fe08a]"
                  >
                    {word}
                  </motion.span>
                ))}
              </span>
            </h1>

            <motion.p
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.42, delay: 0.3, ease }}
              className="mt-5 max-w-xl text-[17px] leading-[1.6] text-pretty text-fd-muted-foreground md:text-lg"
            >
              Open-source UI on Vercel&apos;s{" "}
              <code className="text-[0.9em] text-fd-foreground">ui-sdk</code>, plus auth, 12-gateway
              payments, encrypted database, workflows, AI spend caps, and MCP.
            </motion.p>

            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.42, delay: 0.38, ease }}
              className="mt-8 flex flex-col items-start gap-4"
            >
              <HeroActions />
              <Commands scope="hero" />
            </motion.div>

            {/* Quiet level-3 metadata strip — no competing pill boxes */}
            <motion.p
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.45, delay: 0.48 }}
              className="mt-6 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-medium text-fd-muted-foreground"
            >
              {TARGETS.map((label, idx) => (
                <span key={label} className="inline-flex items-center gap-2.5">
                  {idx > 0 ? (
                    <span className="size-1 rounded-full bg-dobby/45 dark:bg-[#3fe08a]/50" />
                  ) : null}
                  <span>{label}</span>
                </span>
              ))}
            </motion.p>
          </div>

          <HeroLiveStack />
        </div>
      </div>
    </section>
  )
}
