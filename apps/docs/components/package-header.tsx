"use client"

import { CheckIcon, CopyIcon, ExternalLinkIcon } from "lucide-react"
import { useState } from "react"

const MANAGERS = ["bun", "npm", "pnpm"] as const
type Manager = (typeof MANAGERS)[number]

function formatInstallCommand(name: string, manager: Manager): string {
  if (name === "create-dobby-kit") {
    if (manager === "npm") return "npx create-dobby-kit@latest my-app"
    if (manager === "pnpm") return "pnpm create dobby-kit my-app"
    return "bunx create-dobby-kit@latest my-app"
  }
  if (manager === "npm") return `npm i ${name}`
  if (manager === "pnpm") return `pnpm add ${name}`
  return `bun add ${name}`
}

export function PackageHeader({
  name,
  version,
  npmUrl,
  sourceUrl,
}: {
  name: string
  version: string
  npmUrl: string
  sourceUrl: string
}) {
  const [manager, setManager] = useState<Manager>("bun")
  const [copied, setCopied] = useState(false)
  const installCommand = formatInstallCommand(name, manager)

  async function copyInstall() {
    try {
      await navigator.clipboard.writeText(installCommand)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  }

  return (
    <div className="mb-6 flex flex-wrap items-center gap-2 border-y border-fd-border py-3 text-xs">
      <span className="inline-flex items-center gap-1.5 rounded-lg border border-fd-border bg-fd-card px-2.5 py-1 font-mono font-medium text-fd-foreground">
        {name}
        <span className="text-fd-muted-foreground">v{version}</span>
      </span>

      <div className="inline-flex items-center overflow-hidden rounded-lg border border-fd-border bg-fd-card">
        <fieldset className="m-0 inline-flex items-center border-0 border-r border-fd-border bg-fd-secondary/60 p-0.5">
          <legend className="sr-only">Package manager</legend>
          {MANAGERS.map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={manager === m}
              onClick={() => {
                setManager(m)
                setCopied(false)
              }}
              className={`rounded-md px-2 py-0.5 font-mono text-[11px] transition-colors ${
                manager === m
                  ? "bg-fd-background font-medium text-fd-foreground"
                  : "text-fd-muted-foreground hover:text-fd-foreground"
              }`}
            >
              {m}
            </button>
          ))}
        </fieldset>
        <button
          type="button"
          onClick={copyInstall}
          aria-label={copied ? "Copied install command" : `Copy ${installCommand}`}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 font-mono text-fd-muted-foreground transition-colors hover:bg-fd-accent hover:text-fd-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring"
        >
          <span>{installCommand}</span>
          {copied ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
        </button>
      </div>

      <div className="ml-auto flex items-center gap-3 text-fd-muted-foreground">
        <a
          href={npmUrl}
          target="_blank"
          rel="noreferrer noopener"
          className="inline-flex items-center gap-1 transition-colors hover:text-fd-foreground"
        >
          npm
          <ExternalLinkIcon className="size-3" />
        </a>
        <a
          href={sourceUrl}
          target="_blank"
          rel="noreferrer noopener"
          className="inline-flex items-center gap-1 transition-colors hover:text-fd-foreground"
        >
          Source
          <ExternalLinkIcon className="size-3" />
        </a>
      </div>
    </div>
  )
}
