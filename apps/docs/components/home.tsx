"use client"
import { CheckIcon, CopyIcon, XIcon } from "lucide-react"
import { useId, useState } from "react"

const RUNNERS = ["bunx", "npx", "pnpm"] as const
type Runner = (typeof RUNNERS)[number]

const COMMANDS = [
  {
    label: "New app",
    command: (r: Runner) =>
      r === "pnpm"
        ? "pnpm dlx create-dobby-kit@latest my-app"
        : `${r} create-dobby-kit@latest my-app`,
  },
  {
    label: "MCP server",
    command: (r: Runner) =>
      r === "bunx"
        ? "claude mcp add dobby-kit -- bunx @dobbykit/mcp"
        : r === "npx"
          ? "claude mcp add dobby-kit -- npx -y @dobbykit/mcp"
          : "claude mcp add dobby-kit -- pnpm --silent --package=@dobbykit/mcp dlx dobby-kit-mcp",
  },
] as const

/** Copies `text` and shows a check for two seconds. */
function CopyButton({ text }: { text: string }) {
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
            ? "Copy failed, select the command"
            : "Copy command"
      }
      title={state === "failed" ? "Copy failed, select the command" : undefined}
      className="grid size-8 shrink-0 place-items-center rounded-md text-fd-muted-foreground transition-colors hover:bg-fd-accent hover:text-fd-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring"
    >
      {state === "copied" ? (
        <CheckIcon className="size-4" />
      ) : state === "failed" ? (
        <XIcon className="size-4" />
      ) : (
        <CopyIcon className="size-4" />
      )}
    </button>
  )
}

/** The two commands a visitor runs first: the scaffolder, then the MCP server. */
export function Commands() {
  const [tab, setTab] = useState(0)
  const [runner, setRunner] = useState<Runner>("bunx")
  const id = useId()
  const current = COMMANDS[tab] ?? COMMANDS[0]
  const text = current.command(runner)
  return (
    <div className="w-full max-w-xl overflow-hidden rounded-xl border border-fd-border bg-fd-card">
      <div className="flex items-center justify-between gap-2 border-b border-fd-border px-2">
        <div role="tablist" aria-label="Get started" className="flex gap-1">
          {COMMANDS.map((c, i) => (
            <button
              key={c.label}
              type="button"
              role="tab"
              id={`${id}-tab-${i}`}
              aria-selected={tab === i}
              aria-controls={`${id}-panel`}
              onClick={() => setTab(i)}
              className="-mb-px border-b-2 border-transparent px-2.5 py-2.5 text-sm text-fd-muted-foreground transition-colors hover:text-fd-foreground aria-selected:border-fd-foreground aria-selected:text-fd-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-fd-ring"
            >
              {c.label}
            </button>
          ))}
        </div>
        <fieldset
          aria-label="Package runner"
          className="flex items-center gap-0.5 rounded-md border border-fd-border p-0.5"
        >
          {RUNNERS.map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={runner === r}
              onClick={() => setRunner(r)}
              className={`rounded px-1.5 py-0.5 font-mono text-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-fd-ring ${
                runner === r
                  ? "bg-fd-secondary text-fd-foreground"
                  : "text-fd-muted-foreground hover:text-fd-foreground"
              }`}
            >
              {r}
            </button>
          ))}
        </fieldset>
      </div>
      <div
        role="tabpanel"
        id={`${id}-panel`}
        aria-labelledby={`${id}-tab-${tab}`}
        className="flex items-center gap-3 py-2 pr-2 pl-4"
      >
        <code className="min-w-0 flex-1 py-1.5 text-sm break-all sm:overflow-x-auto sm:break-normal sm:whitespace-nowrap">
          <span className="text-fd-muted-foreground select-none">$ </span>
          {text}
        </code>
        <CopyButton text={text} />
      </div>
    </div>
  )
}
