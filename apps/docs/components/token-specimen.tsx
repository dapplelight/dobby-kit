"use client"

import { Badge } from "@dobbykit/ui/components/badge"
import { Button } from "@dobbykit/ui/components/button"
import { Input } from "@dobbykit/ui/components/input"
import { useState } from "react"

const DENSITIES = ["compact", "comfortable", "spacious"] as const
type Density = (typeof DENSITIES)[number]

const SWATCHES = [
  { name: "background", className: "bg-background" },
  { name: "card", className: "bg-card" },
  { name: "muted", className: "bg-muted" },
  { name: "primary", className: "bg-primary" },
  { name: "secondary", className: "bg-secondary" },
  { name: "destructive", className: "bg-destructive" },
] as const

/** Live "In Use" semantic token swatches + composed mini-control strip. */
export function TokenSpecimen() {
  const [density, setDensity] = useState<Density>("comfortable")

  return (
    <div className="not-prose my-6 overflow-hidden rounded-xl border border-fd-border bg-fd-background">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-fd-border bg-fd-secondary/60 px-3 py-1.5">
        <span className="text-xs font-medium text-fd-foreground">Live tokens &amp; density</span>
        <fieldset className="m-0 flex items-center gap-0.5 border-0 p-0">
          <legend className="sr-only">Specimen density</legend>
          {DENSITIES.map((d) => (
            <button
              key={d}
              type="button"
              aria-pressed={density === d}
              onClick={() => setDensity(d)}
              className={`rounded-md px-2 py-1 text-[11px] font-medium capitalize transition-colors ${
                density === d
                  ? "bg-fd-background text-fd-foreground ring-1 ring-fd-border"
                  : "text-fd-muted-foreground hover:text-fd-foreground"
              }`}
            >
              {d}
            </button>
          ))}
        </fieldset>
      </div>

      <div data-density={density} className="grid gap-5 p-5 sm:grid-cols-2">
        <div className="space-y-2.5">
          <p className="text-xs font-medium text-fd-muted-foreground">Semantic tokens</p>
          <div className="grid grid-cols-3 gap-2">
            {SWATCHES.map((s) => (
              <div
                key={s.name}
                className="flex flex-col gap-1.5 rounded-lg border border-fd-border p-2"
              >
                <span className={`h-7 w-full rounded-md border border-border ${s.className}`} />
                <span className="truncate font-mono text-[11px] text-fd-muted-foreground">
                  {s.name}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="flex flex-col justify-between gap-3 rounded-lg border border-border bg-card p-4 text-card-foreground">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-medium">API key</span>
            <Badge variant="secondary">Live</Badge>
          </div>
          <div className="flex items-center gap-2">
            <Input
              aria-label="Key name"
              defaultValue="prod-webhook"
              readOnly
              className="font-mono text-xs"
            />
            <Button size="sm">Create</Button>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge>Default</Badge>
            <Badge variant="outline">Outline</Badge>
            <Badge variant="destructive">Revoked</Badge>
          </div>
        </div>
      </div>
    </div>
  )
}
