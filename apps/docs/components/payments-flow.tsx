"use client"

import { NumberRoll } from "@dobbykit/ui/behaviors"
import { ArrowRightIcon, CheckCircle2Icon, SparklesIcon } from "lucide-react"
import { AnimatePresence, motion } from "motion/react"
import Link from "next/link"
import { useState } from "react"

type RouteOption = {
  id: string
  label: string
  currency: string
  amount: number
  formatted: (v: number) => string
  gateway: string
  method: string
  fee: number
  note: string
}

const ROUTES: RouteOption[] = [
  {
    id: "inr",
    label: "₹ INR · UPI",
    currency: "INR",
    amount: 2499,
    formatted: (v) => `₹${v.toLocaleString("en-IN")}`,
    gateway: "Razorpay",
    method: "UPI AutoPay · 0 SDK bytes",
    fee: 49,
    note: "GST invoice & UPI mandate handled automatically, with PhonePe fallback.",
  },
  {
    id: "usd",
    label: "$ USD · Card",
    currency: "USD",
    amount: 49,
    formatted: (v) => `$${v.toLocaleString("en-US")}`,
    gateway: "Stripe",
    method: "Card / Apple Pay · Web Crypto",
    fee: 2,
    note: "Plain fetch + Web Crypto webhook verification — runs natively on Workers.",
  },
  {
    id: "eur",
    label: "€ EUR · MoR",
    currency: "EUR",
    amount: 39,
    formatted: (v) => `€${v.toLocaleString("en-IE")}`,
    gateway: "Paddle",
    method: "Merchant of Record · EU VAT",
    fee: 2,
    note: "EU VAT collected and remitted automatically, posted to the same ledger.",
  },
  {
    id: "ios",
    label: "iOS · Store",
    currency: "USD",
    amount: 19,
    formatted: (v) => `$${v.toLocaleString("en-US")}`,
    gateway: "App Store",
    method: "StoreKit 2 receipt verification",
    fee: 3,
    note: "Server-verified App Store & Google Play purchases sync to web entitlements.",
  },
]

/** Interactive currency-to-gateway router with animated payment pulse & live double-entry ledger. */
export function PaymentsFlowSection() {
  const [selectedId, setSelectedId] = useState(ROUTES[0].id)
  const [txCount, setTxCount] = useState(1284)
  const [pulseId, setPulseId] = useState(0)

  const current = ROUTES.find((r) => r.id === selectedId) ?? ROUTES[0]
  const net = current.amount - current.fee

  const pickRoute = (id: string) => {
    setSelectedId(id)
    setTxCount((c) => c + 1)
    setPulseId((p) => p + 1)
  }

  return (
    <section className="space-y-8">
      {/* Centered editorial header for rhythmic contrast against asymmetric bands */}
      <div className="mx-auto flex max-w-2xl flex-col items-center space-y-3 text-center">
        <p className="text-xs font-semibold tracking-wider text-dobby uppercase dark:text-[#3fe08a]">
          @dobbykit/payments
        </p>
        <h2 className="text-3xl font-semibold tracking-[-0.03em] text-balance md:text-[2.65rem] md:leading-[1.1]">
          12 payment gateways. One ledger. Zero vendor SDKs.
        </h2>
        <p className="text-base leading-relaxed text-pretty text-fd-muted-foreground">
          Pick a currency or app store to watch Dobby Kit route the payment, verify webhooks with
          Web Crypto, and balance your double-entry ledger automatically.
        </p>
      </div>

      {/* Centered currency pill switcher */}
      <div className="flex flex-wrap items-center justify-center gap-2">
        {ROUTES.map((r) => {
          const active = r.id === selectedId
          return (
            <button
              key={r.id}
              type="button"
              onClick={() => pickRoute(r.id)}
              className={`relative rounded-full border px-4 py-2 text-sm font-medium transition-colors ${
                active
                  ? "border-dobby/35 text-fd-foreground shadow-xs dark:border-[#3fe08a]/40"
                  : "border-fd-border bg-fd-card/85 text-fd-muted-foreground hover:bg-fd-card hover:text-fd-foreground"
              }`}
            >
              {active ? (
                <motion.span
                  layoutId="pay-route-pill"
                  transition={{ type: "spring", stiffness: 440, damping: 32 }}
                  className="absolute inset-0 rounded-full bg-fd-card"
                />
              ) : null}
              <span className="relative z-10">{r.label}</span>
            </button>
          )
        })}
      </div>

      {/* Animated 3-node payment flow */}
      <motion.div
        initial={{ opacity: 0, y: 18 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, amount: "some" }}
        transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
        className="rounded-3xl border border-fd-border bg-fd-card p-6 shadow-[0_14px_40px_-24px_rgba(24,23,21,0.09)] md:p-8 dark:shadow-none"
      >
        <div className="grid items-center gap-6 lg:grid-cols-[1fr_auto_1fr_auto_1.15fr]">
          {/* Node 1: Checkout call */}
          <div className="rounded-2xl border border-fd-border bg-fd-background p-5">
            <p className="text-xs font-medium text-fd-muted-foreground">1. Your app calls</p>
            <code className="mt-2 block text-sm font-medium text-fd-foreground">
              payments.checkout()
            </code>
            <div className="mt-4 flex items-baseline justify-between border-t border-fd-border pt-3">
              <span className="text-xs text-fd-muted-foreground">Amount</span>
              <span className="text-xl font-semibold tabular-nums">
                <NumberRoll value={current.amount} format={current.formatted} />
              </span>
            </div>
          </div>

          {/* Animated connector 1 */}
          <div className="hidden items-center justify-center lg:flex">
            <div className="relative h-0.5 w-14 overflow-hidden rounded-full bg-fd-border">
              <motion.div
                key={`beam1-${pulseId}`}
                initial={{ x: "-100%" }}
                animate={{ x: "120%" }}
                transition={{ duration: 0.75, ease: [0.16, 1, 0.3, 1] }}
                className="h-full w-1/2 rounded-full bg-dobby dark:bg-[#3fe08a]"
              />
            </div>
          </div>

          {/* Node 2: Dominant focal gateway router */}
          <div className="rounded-2xl border-2 border-dobby/35 bg-fd-card p-6 shadow-[0_18px_40px_-22px_rgba(13,123,67,0.28)] dark:border-[#3fe08a]/35 dark:shadow-none">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-dobby dark:text-[#3fe08a]">
                2. Routed automatically
              </p>
              <SparklesIcon className="size-4 text-dobby dark:text-[#3fe08a]" />
            </div>
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={current.id}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.2 }}
                className="mt-2.5 space-y-1.5"
              >
                <p className="text-2xl font-semibold tracking-tight text-fd-foreground">
                  {current.gateway}
                </p>
                <p className="text-xs font-medium text-fd-muted-foreground">{current.method}</p>
              </motion.div>
            </AnimatePresence>
            <p className="mt-4 border-t border-fd-border/70 pt-3 text-xs leading-relaxed text-fd-muted-foreground">
              {current.note}
            </p>
          </div>

          {/* Animated connector 2 */}
          <div className="hidden items-center justify-center lg:flex">
            <div className="relative h-0.5 w-14 overflow-hidden rounded-full bg-fd-border">
              <motion.div
                key={`beam2-${pulseId}`}
                initial={{ x: "-100%" }}
                animate={{ x: "120%" }}
                transition={{ duration: 0.75, delay: 0.18, ease: [0.16, 1, 0.3, 1] }}
                className="h-full w-1/2 rounded-full bg-dobby dark:bg-[#3fe08a]"
              />
            </div>
          </div>

          {/* Node 3: Double-Entry Ledger */}
          <div className="rounded-2xl border border-fd-border bg-fd-background p-5">
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium text-fd-muted-foreground">3. Double-entry ledger</p>
              <span className="inline-flex items-center gap-1 text-xs font-medium text-dobby dark:text-[#3fe08a]">
                <CheckCircle2Icon className="size-3.5" />
                Balanced
              </span>
            </div>

            <div className="mt-3 space-y-2 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-fd-muted-foreground">Net revenue</span>
                <span className="font-semibold tabular-nums text-fd-foreground">
                  <NumberRoll value={net} format={current.formatted} />
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-fd-muted-foreground">Gateway fee</span>
                <span className="tabular-nums text-fd-muted-foreground">
                  <NumberRoll value={current.fee} format={current.formatted} />
                </span>
              </div>
              <div className="flex items-center justify-between border-t border-fd-border pt-2 text-xs">
                <span className="text-fd-muted-foreground">Ledger entries</span>
                <span className="font-mono text-fd-foreground tabular-nums">
                  #<NumberRoll value={txCount} />
                </span>
              </div>
            </div>
          </div>
        </div>
      </motion.div>

      <div className="flex justify-center">
        <Link
          href="/docs/guides/payments"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-fd-foreground hover:text-dobby dark:hover:text-[#3fe08a]"
        >
          Read the 12-gateway payments guide
          <ArrowRightIcon className="size-4" />
        </Link>
      </div>
    </section>
  )
}
