"use client"

import { ArrowRightIcon, CheckIcon, GitMergeIcon, PencilIcon, PlusCircleIcon } from "lucide-react"
import { AnimatePresence, motion } from "motion/react"
import Link from "next/link"
import { useState } from "react"

type Step = {
  id: string
  num: string
  title: string
  command: string
  summary: string
  lines: { text: string; tone: "neutral" | "added" | "local" | "merged" }[]
}

const STEPS: Step[] = [
  {
    id: "add",
    num: "1",
    title: "Copy into your repo",
    command: "npx @dobbykit/cli add button card",
    summary: "Real TypeScript files land in your project so you can read and tweak every line.",
    lines: [
      { text: "export function Button({ variant = 'default', ...props }) {", tone: "neutral" },
      { text: "  return <button className={cx(variant)} {...props} />", tone: "added" },
      { text: "}", tone: "neutral" },
    ],
  },
  {
    id: "edit",
    num: "2",
    title: "Customize freely",
    command: "// Edit src/components/ui/button.tsx directly",
    summary: "Add your own analytics hook, brand radius, or loading state — it's your file.",
    lines: [
      { text: "export function Button({ variant = 'default', track, ...props }) {", tone: "local" },
      { text: "  const onClick = (e) => { track?.(); props.onClick?.(e) }", tone: "local" },
      {
        text: "  return <button onClick={onClick} className={cx(variant)} {...props} />",
        tone: "neutral",
      },
      { text: "}", tone: "neutral" },
    ],
  },
  {
    id: "upgrade",
    num: "3",
    title: "Upgrade without losing edits",
    command: "npx @dobbykit/cli upgrade button",
    summary:
      "3-way merge brings in upstream accessibility and bug fixes while keeping your changes.",
    lines: [
      { text: "export function Button({ variant = 'default', track, ...props }) {", tone: "local" },
      { text: "  const onClick = (e) => { track?.(); props.onClick?.(e) }", tone: "local" },
      {
        text: "  return <button type='button' onClick={onClick} className={cx(variant)} />",
        tone: "merged",
      },
      { text: "}", tone: "neutral" },
    ],
  },
]

const ICONS = [PlusCircleIcon, PencilIcon, GitMergeIcon] as const

/**
 * Centered editorial stepper above one focused 3-way merge diff stage —
 * clean vertical hierarchy that breaks up side-by-side grids.
 */
export function CliUpgradeSection() {
  const [stepIdx, setStepIdx] = useState(2)
  const current = STEPS[stepIdx] ?? STEPS[0]

  return (
    <section className="space-y-8">
      <div className="mx-auto flex max-w-2xl flex-col items-center space-y-3 text-center">
        <p className="text-xs font-semibold tracking-wider text-dobby uppercase dark:text-[#3fe08a]">
          @dobbykit/cli
        </p>
        <h2 className="text-3xl font-semibold tracking-[-0.03em] text-balance md:text-[2.65rem] md:leading-[1.1]">
          Own the component code. Still get every upgrade.
        </h2>
        <p className="text-base leading-relaxed text-pretty text-fd-muted-foreground">
          Copy components into your repo like shadcn/ui, customize them however you like, and pull
          upstream fixes later with a clean 3-way merge.
        </p>
      </div>

      {/* Horizontal 1 → 2 → 3 pill stepper */}
      <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-center gap-2">
        {STEPS.map((s, i) => {
          const active = i === stepIdx
          const Icon = ICONS[i]
          return (
            <button
              key={s.id}
              type="button"
              onClick={() => setStepIdx(i)}
              className={`relative inline-flex items-center gap-2 rounded-full border px-4 py-2 text-sm font-medium transition-colors ${
                active
                  ? "border-dobby/35 text-fd-foreground shadow-xs dark:border-[#3fe08a]/40"
                  : "border-fd-border bg-fd-card/75 text-fd-muted-foreground hover:bg-fd-card hover:text-fd-foreground"
              }`}
            >
              {active ? (
                <motion.span
                  layoutId="cli-step-pill"
                  transition={{ type: "spring", stiffness: 440, damping: 32 }}
                  className="absolute inset-0 rounded-full bg-fd-card"
                />
              ) : null}
              <Icon
                className={`relative z-10 size-4 ${
                  active ? "text-dobby dark:text-[#3fe08a]" : "text-fd-muted-foreground"
                }`}
              />
              <span className="relative z-10">
                {s.num}. {s.title}
              </span>
            </button>
          )
        })}
      </div>

      {/* Single focused full-width diff stage */}
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, amount: "some" }}
        transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
        className="mx-auto max-w-4xl overflow-hidden rounded-3xl border border-fd-border bg-fd-card shadow-[0_20px_50px_-26px_rgba(24,23,21,0.13)] dark:shadow-none"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-fd-border bg-fd-secondary/50 px-5 py-3.5">
          <code className="text-xs font-medium text-fd-foreground md:text-sm">
            <span className="text-fd-muted-foreground">$ </span>
            {current.command}
          </code>
          <span className="inline-flex items-center gap-1 rounded-full bg-dobby/10 px-3 py-1 text-xs font-semibold text-dobby dark:bg-[#3fe08a]/15 dark:text-[#3fe08a]">
            <CheckIcon className="size-3.5" />
            {stepIdx === 2 ? "Merged · 0 conflicts" : stepIdx === 1 ? "Local edit" : "Added"}
          </span>
        </div>

        <div className="p-5 md:p-7">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={current.id}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.2 }}
              className="space-y-2 font-mono text-[13px] leading-relaxed"
            >
              {current.lines.map((line, idx) => (
                <motion.div
                  key={`${current.id}-${idx}`}
                  initial={{ opacity: 0, x: -6 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ duration: 0.22, delay: idx * 0.05 }}
                  className={`overflow-x-auto rounded-xl px-4 py-2 whitespace-pre ${
                    line.tone === "added" || line.tone === "merged"
                      ? "bg-dobby/10 text-dobby dark:bg-[#3fe08a]/15 dark:text-[#7bf0b1]"
                      : line.tone === "local"
                        ? "bg-sky-500/10 text-sky-700 dark:bg-sky-400/15 dark:text-sky-300"
                        : "text-fd-muted-foreground"
                  }`}
                >
                  {line.text}
                </motion.div>
              ))}
            </motion.div>
          </AnimatePresence>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-fd-border px-5 py-3.5 text-xs text-fd-muted-foreground">
          <div className="flex flex-wrap items-center gap-5">
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-sky-500" />
              Your custom edits preserved
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-dobby dark:bg-[#3fe08a]" />
              Upstream fix merged cleanly
            </span>
          </div>
          <Link
            href="/docs/guides/add-component-source"
            className="inline-flex items-center gap-1 font-medium text-fd-foreground hover:text-dobby dark:hover:text-[#3fe08a]"
          >
            CLI guide
            <ArrowRightIcon className="size-3.5" />
          </Link>
        </div>
      </motion.div>
    </section>
  )
}
