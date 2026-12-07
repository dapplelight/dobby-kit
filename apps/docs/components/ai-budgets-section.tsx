"use client"

import { NumberRoll } from "@dobbykit/ui/behaviors"
import { Button } from "@dobbykit/ui/components/button"
import { DynamicCodeBlock } from "fumadocs-ui/components/dynamic-codeblock"
import { ArrowRightIcon, RefreshCwIcon, SendIcon, ShieldCheckIcon, ZapIcon } from "lucide-react"
import { AnimatePresence, motion } from "motion/react"
import Link from "next/link"
import { useState } from "react"

const AI_CODE = `import { streamChat } from "@dobbykit/ai/chat"

app.post("/api/chat", requireAuth, async (c) => {
  const { messages } = await c.req.json()
  return streamChat({
    model, messages, maxSteps: 5,
    key: c.get("session").sub, // per-user daily cap
    onUsage,
  })
})`

/**
 * Asymmetric editorial split: narrative + compact code on the left,
 * dominant live AI budget simulator card on the right.
 */
export function AiBudgetsSection() {
  const [spendCents, setSpendCents] = useState(142) // $1.42
  const [cacheHits, setCacheHits] = useState(19)
  const [provider, setProvider] = useState<"primary" | "fallback">("primary")
  const [lastEvent, setLastEvent] = useState("Ready · daily cap $5.00 per workspace")

  const capCents = 500
  const pct = Math.min(100, Math.round((spendCents / capCents) * 100))
  const capped = spendCents >= capCents

  const runPrompt = () => {
    if (capped) {
      setLastEvent("Daily cap reached — blocked cleanly before calling the model")
      return
    }
    const next = Math.min(capCents, spendCents + 68)
    setSpendCents(next)
    setLastEvent(
      next >= capCents
        ? "Cap hit at $5.00 — user gets a friendly limit notice"
        : "Streamed answer with 2 citations · $0.68 recorded to ai-spend",
    )
  }

  const runCacheHit = () => {
    setCacheHits((c) => c + 1)
    setLastEvent("Semantic cache hit · 12ms · $0.00 spent")
  }

  const toggleFailover = () => {
    const next = provider === "primary" ? "fallback" : "primary"
    setProvider(next)
    setLastEvent(
      next === "fallback"
        ? "Primary timed out — seamlessly routed to fallback model"
        : "Primary healthy — back on default model",
    )
  }

  return (
    <section>
      <motion.div
        initial={{ opacity: 0, y: 18 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, amount: "some" }}
        transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
        className="grid items-center gap-10 lg:grid-cols-[0.95fr_1.05fr] lg:gap-12"
      >
        {/* Left: editorial story + compact syntax-highlighted route */}
        <div className="space-y-6">
          <div className="space-y-2.5">
            <p className="text-xs font-semibold tracking-wider text-dobby uppercase dark:text-[#3fe08a]">
              @dobbykit/ai
            </p>
            <h2 className="text-3xl font-semibold tracking-[-0.03em] text-balance md:text-4xl">
              Ship AI features without surprise bills.
            </h2>
            <p className="text-base leading-relaxed text-pretty text-fd-muted-foreground">
              Streaming chat, grounded citations, semantic caching, provider failover, and per-user
              daily spend caps wired straight into your database.
            </p>
          </div>

          <div className="min-w-0 [&_figure]:my-0">
            <DynamicCodeBlock
              lang="ts"
              code={AI_CODE}
              codeblock={{ title: "server/chat.ts" }}
              options={{ themes: { light: "github-light", dark: "vesper" } }}
            />
          </div>

          <Link
            href="/docs/guides/add-ai-chat"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-fd-foreground hover:text-dobby dark:hover:text-[#3fe08a]"
          >
            Read the AI chat guide
            <ArrowRightIcon className="size-4" />
          </Link>
        </div>

        {/* Right: dominant elevated live simulator */}
        <div className="flex flex-col justify-between gap-7 rounded-3xl border border-fd-border bg-fd-card p-6 shadow-[0_22px_54px_-26px_rgba(24,23,21,0.14)] md:p-8 dark:shadow-none">
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-sm font-semibold text-fd-foreground">Daily workspace budget</p>
                <p className="text-xs text-fd-muted-foreground">
                  Tracked live in Durable Objects + DB
                </p>
              </div>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${
                  capped
                    ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                    : "bg-dobby/10 text-dobby dark:bg-[#3fe08a]/15 dark:text-[#3fe08a]"
                }`}
              >
                <ShieldCheckIcon className="size-3.5" />
                {capped ? "Cap reached" : "Protected"}
              </span>
            </div>

            <div className="flex items-baseline justify-between gap-2">
              <span className="text-4xl font-semibold tracking-tight tabular-nums text-fd-foreground md:text-5xl">
                <NumberRoll value={spendCents} format={(v) => `$${(v / 100).toFixed(2)}`} />
              </span>
              <span className="text-sm font-medium text-fd-muted-foreground">of $5.00 / day</span>
            </div>

            {/* Smooth spring progress bar */}
            <div className="h-3 w-full overflow-hidden rounded-full bg-fd-secondary">
              <motion.div
                animate={{ width: `${pct}%` }}
                transition={{ type: "spring", stiffness: 260, damping: 28 }}
                className={`h-full rounded-full ${
                  pct >= 90 ? "bg-amber-500" : "bg-dobby dark:bg-[#3fe08a]"
                }`}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-2xl border border-fd-border bg-fd-background p-4">
                <p className="text-xs text-fd-muted-foreground">Semantic cache hits</p>
                <p className="mt-1 text-2xl font-semibold tabular-nums text-fd-foreground">
                  <NumberRoll value={cacheHits} />
                </p>
              </div>
              <div className="rounded-2xl border border-fd-border bg-fd-background p-4">
                <p className="text-xs text-fd-muted-foreground">Active route</p>
                <p className="mt-1 text-base font-semibold text-fd-foreground">
                  {provider === "primary" ? "Primary model" : "Fallback model"}
                </p>
              </div>
            </div>

            <AnimatePresence mode="wait" initial={false}>
              <motion.p
                key={lastEvent}
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.16 }}
                className="rounded-xl bg-fd-secondary/75 px-3.5 py-2.5 text-xs font-medium text-fd-muted-foreground"
              >
                {lastEvent}
              </motion.p>
            </AnimatePresence>
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-fd-border/80 pt-5">
            <Button type="button" size="sm" onClick={runPrompt}>
              <SendIcon className="size-3.5" />
              Run AI call
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={runCacheHit}>
              <ZapIcon className="size-3.5" />
              Cache hit
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={toggleFailover}>
              <RefreshCwIcon className="size-3.5" />
              Test failover
            </Button>
            {spendCents > 142 ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  setSpendCents(142)
                  setLastEvent("Reset daily spend back to $1.42")
                }}
              >
                Reset
              </Button>
            ) : null}
          </div>
        </div>
      </motion.div>
    </section>
  )
}
