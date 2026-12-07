"use client"

import { CheckIcon, CopyIcon, ExternalLinkIcon } from "lucide-react"
import { useState } from "react"

export function PackageHeader({
  name,
  version,
  installCommand,
  npmUrl,
  sourceUrl,
}: {
  name: string
  version: string
  installCommand: string
  npmUrl: string
  sourceUrl: string
}) {
  const [copied, setCopied] = useState(false)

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
      <span className="inline-flex items-center gap-1.5 rounded-md border border-fd-border bg-fd-card px-2 py-1 font-mono font-medium text-fd-foreground">
        {name}
        <span className="text-fd-muted-foreground">v{version}</span>
      </span>

      <button
        type="button"
        onClick={copyInstall}
        aria-label={copied ? "Copied install command" : `Copy ${installCommand}`}
        className="inline-flex items-center gap-1.5 rounded-md border border-fd-border bg-fd-secondary/60 px-2.5 py-1 font-mono text-fd-muted-foreground transition-colors hover:bg-fd-accent hover:text-fd-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring"
      >
        <span>{installCommand}</span>
        {copied ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
      </button>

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
