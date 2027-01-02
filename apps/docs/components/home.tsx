"use client"
import { CheckIcon, CopyIcon, SparklesIcon, XIcon } from "lucide-react"
import { AnimatePresence, motion } from "motion/react"
import { useId, useState } from "react"

const RUNNERS = ["npx", "bunx", "pnpm"] as const
type Runner = (typeof RUNNERS)[number]

const AGENT_PROMPT =
  "Read https://dobbykit.dapplelight.in/llms.txt and set up Dobby Kit in this project."

const COMMANDS = [
  {
    label: "Agent",
    isPrompt: true,
    command: () => AGENT_PROMPT,
  },
  {
    label: "New app",
    isPrompt: false,
    command: (r: Runner) =>
      r === "pnpm"
        ? "pnpm dlx create-dobby-kit@latest my-app"
        : `${r} create-dobby-kit@latest my-app`,
  },
  {
    label: "Add UI",
    isPrompt: false,
    command: (r: Runner) =>
      r === "pnpm"
        ? "pnpm dlx @dobbykit/cli add button card dialog"
        : `${r} @dobbykit/cli add button card dialog`,
  },
  {
    label: "MCP",
    isPrompt: false,
    command: (r: Runner) => (r === "pnpm" ? "pnpm dlx @dobbykit/mcp" : `${r} @dobbykit/mcp`),
  },
] as const

export function CopyButton({ text, label }: { text: string; label?: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle")
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text)
          setState("copied")
        } catch {
          setState("failed")
        }
        setTimeout(() => setState("idle"), 2000)
      }}
      aria-label={
        state === "copied"
          ? "Copied"
          : state === "failed"
            ? "Copy failed"
            : (label ?? "Copy command")
      }
      className="inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-fd-muted-foreground transition-colors hover:bg-fd-secondary hover:text-fd-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring"
    >
      {state === "copied" ? (
        <CheckIcon className="size-3.5 text-dobby dark:text-[#3fe08a]" />
      ) : state === "failed" ? (
        <XIcon className="size-3.5" />
      ) : (
        <CopyIcon className="size-3.5" />
      )}
      {label ? <span>{state === "copied" ? "Copied" : label}</span> : null}
    </button>
  )
}

export function Commands({ scope = "hero" }: { scope?: string }) {
  const [tab, setTab] = useState(0)
  const [runner, setRunner] = useState<Runner>("npx")
  const id = useId()
  const current = COMMANDS[tab] ?? COMMANDS[0]
  const text = current.command(runner)

  return (
    <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-fd-border bg-fd-card text-left shadow-[0_8px_28px_-14px_rgba(24,23,21,0.08)] dark:shadow-none">
      <div className="flex items-center justify-between gap-2 border-b border-fd-border px-2.5 py-2">
        <div role="tablist" aria-label="Install commands" className="flex items-center gap-1">
          {COMMANDS.map((c, i) => {
            const active = tab === i
            return (
              <button
                key={c.label}
                type="button"
                role="tab"
                id={`${id}-tab-${i}`}
                aria-selected={active}
                aria-controls={`${id}-panel`}
                onClick={() => setTab(i)}
                className={`relative rounded-lg px-3 py-1 text-xs font-medium transition-colors ${
                  active
                    ? "text-fd-foreground"
                    : "text-fd-muted-foreground hover:text-fd-foreground"
                }`}
              >
                {active ? (
                  <motion.span
                    layoutId={`cmd-tab-${scope}`}
                    transition={{ type: "spring", stiffness: 450, damping: 34 }}
                    className="absolute inset-0 rounded-lg bg-fd-secondary"
                  />
                ) : null}
                <span className="relative z-10">{c.label}</span>
              </button>
            )
          })}
        </div>

        {current.isPrompt ? (
          <span className="hidden items-center gap-1 pr-1.5 text-[11px] font-medium text-fd-muted-foreground sm:inline-flex">
            <SparklesIcon className="size-3 text-dobby dark:text-[#3fe08a]" />
            Paste into your agent
          </span>
        ) : (
          <fieldset
            aria-label="Package runner"
            className="flex items-center gap-0.5 rounded-lg border border-fd-border p-0.5"
          >
            {RUNNERS.map((r) => (
              <button
                key={r}
                type="button"
                aria-pressed={runner === r}
                onClick={() => setRunner(r)}
                className={`rounded-md px-2 py-0.5 font-mono text-[11px] transition-colors ${
                  runner === r
                    ? "bg-fd-secondary font-medium text-fd-foreground"
                    : "text-fd-muted-foreground hover:text-fd-foreground"
                }`}
              >
                {r}
              </button>
            ))}
          </fieldset>
        )}
      </div>

      <div
        role="tabpanel"
        id={`${id}-panel`}
        aria-labelledby={`${id}-tab-${tab}`}
        className="flex items-center gap-2 py-2.5 pr-2.5 pl-4"
      >
        <div className="min-w-0 flex-1 overflow-x-auto py-0.5">
          <AnimatePresence mode="wait" initial={false}>
            <motion.code
              key={text}
              initial={{ opacity: 0, y: 3 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -3 }}
              transition={{ duration: 0.14 }}
              className={`block text-[13.5px] text-fd-foreground ${
                current.isPrompt
                  ? "whitespace-normal leading-relaxed font-sans"
                  : "whitespace-nowrap"
              }`}
            >
              {current.isPrompt ? null : (
                <span className="text-fd-muted-foreground select-none">$ </span>
              )}
              {text}
            </motion.code>
          </AnimatePresence>
        </div>
        <CopyButton text={text} label="Copy" />
      </div>
    </div>
  )
}
