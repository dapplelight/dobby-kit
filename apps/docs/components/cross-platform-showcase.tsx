"use client"

import { NumberRoll } from "@dobbykit/ui/behaviors"
import { Badge } from "@dobbykit/ui/components/badge"
import { Button } from "@dobbykit/ui/components/button"
import { HoldButton } from "@dobbykit/ui/components/hold-button"
import { Switch } from "@dobbykit/ui/components/switch"
import {
  ArrowRightIcon,
  CheckIcon,
  GripVerticalIcon,
  HandIcon,
  HashIcon,
  MonitorIcon,
  PlusIcon,
  SlidersHorizontalIcon,
  SmartphoneIcon,
} from "lucide-react"
import { AnimatePresence, motion } from "motion/react"
import Link from "next/link"
import { useState } from "react"

const BEHAVIORS = [
  { name: "Press & hold", detail: "Radial fill + haptic confirm", icon: HandIcon },
  { name: "FLIP reorder", detail: "Drag & keyboard rows", icon: GripVerticalIcon },
  { name: "NumberRoll", detail: "Odometer digit motion", icon: HashIcon },
  { name: "Swipe & diff", detail: "Touch gestures + inline diffs", icon: SlidersHorizontalIcon },
]

/**
 * Interactive Web + React Native live-synced demo powered by the shared Vercel `ui-sdk` model.
 * Interacting on either device animates both in lockstep with a live signal pulse between them.
 */
export function CrossPlatformShowcase() {
  const [orders, setOrders] = useState(142)
  const [instantPayouts, setInstantPayouts] = useState(true)
  const [deployed, setDeployed] = useState(false)
  const [pulseKey, setPulseKey] = useState(0)

  const triggerSync = () => setPulseKey((k) => k + 1)

  return (
    <section className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-2xl space-y-2">
          <p className="text-sm font-medium text-dobby dark:text-[#3fe08a]">
            Built on Vercel&apos;s ui-sdk
          </p>
          <h2 className="text-2xl font-semibold tracking-[-0.03em] text-balance md:text-4xl">
            Write the interaction once. Ship it on Web, Mobile, and Desktop.
          </h2>
          <p className="text-base leading-relaxed text-pretty text-fd-muted-foreground">
            Click either device below — both run the exact same state machine and motion physics
            across <code className="text-fd-foreground">@dobbykit/ui</code> and{" "}
            <code className="text-fd-foreground">@dobbykit/native</code>.
          </p>
        </div>

        <Link
          href="/docs/guides/build-a-mobile-app"
          className="inline-flex items-center gap-1 text-sm font-medium text-fd-foreground hover:text-dobby dark:hover:text-[#3fe08a]"
        >
          Mobile guide
          <ArrowRightIcon className="size-4" />
        </Link>
      </div>

      {/* Synced Web + Mobile live stage */}
      <motion.div
        initial={{ opacity: 0, y: 18 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, amount: "some" }}
        transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
        className="relative grid items-center gap-6 rounded-3xl border border-fd-border bg-fd-card p-6 shadow-[0_14px_40px_-24px_rgba(24,23,21,0.1)] md:p-8 lg:grid-cols-[1.35fr_auto_0.85fr] dark:shadow-none"
      >
        {/* Web browser window */}
        <div className="overflow-hidden rounded-2xl border border-fd-border bg-bg-base text-foreground">
          <div className="flex items-center justify-between border-b border-border-default bg-bg-surface px-4 py-2.5">
            <div className="flex items-center gap-2 text-xs font-medium text-text-secondary">
              <MonitorIcon className="size-3.5 text-primary" />
              <span>Web · @dobbykit/ui</span>
            </div>
            <span className="rounded-full bg-bg-elevated px-2.5 py-0.5 font-mono text-[11px] text-text-muted">
              app.studio.co
            </span>
          </div>

          <div className="grid gap-4 p-5 sm:grid-cols-2">
            <div className="flex flex-col justify-between gap-3 rounded-xl border border-border-default bg-bg-surface p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-text-muted">Today&apos;s orders</span>
                <Badge>Live</Badge>
              </div>
              <div className="text-3xl font-semibold tracking-tight tabular-nums">
                <NumberRoll value={orders} />
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  setOrders((n) => n + 1)
                  triggerSync()
                }}
              >
                <PlusIcon className="size-3.5" />
                Add order on Web
              </Button>
            </div>

            <div className="flex flex-col justify-between gap-4 rounded-xl border border-border-default bg-bg-surface p-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-medium">Instant payouts</p>
                  <p className="text-xs text-text-muted">Shared toggle state</p>
                </div>
                <Switch
                  checked={instantPayouts}
                  onCheckedChange={(v) => {
                    setInstantPayouts(v)
                    triggerSync()
                  }}
                />
              </div>
              <HoldButton
                tone="default"
                onConfirm={() => {
                  setDeployed((d) => !d)
                  triggerSync()
                }}
                className="w-full"
              >
                {deployed ? "Live! Hold to pause" : "Hold to ship update"}
              </HoldButton>
            </div>
          </div>
        </div>

        {/* Animated sync bridge between Web and React Native */}
        <div className="flex flex-row items-center justify-center py-1 lg:w-28 lg:flex-col">
          <div className="relative flex h-10 w-full items-center justify-center">
            <div className="h-px w-full bg-fd-border" />
            <motion.span
              aria-hidden="true"
              animate={{ left: ["8%", "92%"], opacity: [0, 1, 0] }}
              transition={{ duration: 2.2, repeat: Infinity, ease: "easeInOut" }}
              className="pointer-events-none absolute top-1/2 size-2 -translate-y-1/2 rounded-full bg-dobby dark:bg-[#3fe08a]"
            />
            <AnimatePresence mode="popLayout">
              <motion.span
                key={pulseKey}
                initial={{ scale: 0.7, opacity: 0.85 }}
                animate={{ scale: 2.2, opacity: 0 }}
                transition={{ duration: 0.65, ease: "easeOut" }}
                className="pointer-events-none absolute size-6 rounded-full bg-dobby/35 dark:bg-[#3fe08a]/35"
              />
            </AnimatePresence>
            <motion.div
              animate={{ scale: [1, 1.04, 1] }}
              transition={{ duration: 2.8, repeat: Infinity, ease: "easeInOut" }}
              className="relative z-10 inline-flex items-center gap-1.5 rounded-full border border-fd-border bg-fd-card px-3 py-1 font-mono text-[11px] font-medium whitespace-nowrap text-dobby shadow-xs dark:text-[#3fe08a]"
            >
              <span className="size-1.5 rounded-full bg-dobby dark:bg-[#3fe08a]" />
              ui-sdk
            </motion.div>
          </div>
        </div>

        {/* Mobile phone frame */}
        <div className="mx-auto w-full max-w-[290px] overflow-hidden rounded-[28px] border border-fd-border bg-bg-base text-foreground shadow-[0_14px_30px_-18px_rgba(24,23,21,0.16)] dark:shadow-none">
          <div className="flex items-center justify-between border-b border-border-default bg-bg-surface px-4 py-2.5">
            <div className="flex items-center gap-1.5 text-xs font-medium text-text-secondary">
              <SmartphoneIcon className="size-3.5 text-primary" />
              <span>React Native</span>
            </div>
            <div className="h-1.5 w-10 rounded-full bg-border-default" />
          </div>

          <div className="space-y-3 p-4">
            <div className="rounded-2xl border border-border-default bg-bg-surface p-3.5">
              <div className="flex items-center justify-between">
                <span className="text-xs text-text-muted">Synced orders</span>
                <motion.span
                  key={orders}
                  initial={{ scale: 1.15 }}
                  animate={{ scale: 1 }}
                  className="font-mono text-xs font-medium text-primary"
                >
                  in sync
                </motion.span>
              </div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">
                <NumberRoll value={orders} />
              </div>
              <Button
                type="button"
                size="sm"
                className="mt-3 w-full"
                onClick={() => {
                  setOrders((n) => n + 1)
                  triggerSync()
                }}
              >
                <PlusIcon className="size-3.5" />
                Tap on Mobile
              </Button>
            </div>

            <div className="flex items-center justify-between rounded-2xl border border-border-default bg-bg-surface px-3.5 py-2.5 text-xs">
              <span className="text-text-secondary">Instant payouts</span>
              <span className="inline-flex items-center gap-1 font-medium text-text-primary">
                {instantPayouts ? (
                  <>
                    <CheckIcon className="size-3.5 text-primary" />
                    On
                  </>
                ) : (
                  "Off"
                )}
              </span>
            </div>

            <div className="flex items-center justify-between rounded-2xl border border-border-default bg-bg-surface px-3.5 py-2.5 text-xs">
              <span className="text-text-secondary">Release status</span>
              <Badge variant={deployed ? "default" : "secondary"}>
                {deployed ? "Shipped" : "Ready"}
              </Badge>
            </div>
          </div>
        </div>
      </motion.div>

      {/* Quiet 4-column supporting strip — keeps the Web + Mobile stage as the unmistakable hero */}
      <div className="grid gap-6 border-t border-fd-border/80 pt-7 sm:grid-cols-2 lg:grid-cols-4">
        {BEHAVIORS.map((b, i) => {
          const Icon = b.icon
          return (
            <motion.div
              key={b.name}
              initial={{ opacity: 0, y: 8 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: "some" }}
              transition={{ duration: 0.35, delay: i * 0.05, ease: [0.16, 1, 0.3, 1] }}
              className="flex items-start gap-3"
            >
              <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-dobby/10 text-dobby dark:bg-[#3fe08a]/12 dark:text-[#3fe08a]">
                <Icon className="size-4" />
              </span>
              <div className="space-y-0.5">
                <p className="text-sm font-semibold text-fd-foreground">{b.name}</p>
                <p className="text-xs leading-relaxed text-fd-muted-foreground">{b.detail}</p>
              </div>
            </motion.div>
          )
        })}
      </div>
    </section>
  )
}
