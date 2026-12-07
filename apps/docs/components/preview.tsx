"use client"
import { Code2, Eye } from "lucide-react"
import { Children, type ReactNode, useState } from "react"

const DENSITIES = ["compact", "comfortable", "spacious"] as const
type Density = (typeof DENSITIES)[number]

/**
 * Unified Preview | Code card: hairline header with segmented tab toggle and
 * a live density selector on the Preview tab, plus full unclipped code on the
 * Code tab. Children: the live demo, then a fenced code block (last child).
 */
export function Preview({ children }: { children: ReactNode }) {
  const parts = Children.toArray(children)
  const code = parts.pop()
  const [tab, setTab] = useState<"preview" | "code">("preview")
  const [density, setDensity] = useState<Density>("comfortable")

  return (
    <div className="not-prose my-6 overflow-hidden rounded-xl border border-fd-border bg-fd-background">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-fd-border bg-fd-secondary/60 px-3 py-1.5">
        <div role="tablist" aria-label="Component view" className="inline-flex items-center gap-1">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "preview"}
            onClick={() => setTab("preview")}
            className={`inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors ${
              tab === "preview"
                ? "bg-fd-background text-fd-foreground ring-1 ring-fd-border"
                : "text-fd-muted-foreground hover:text-fd-foreground"
            }`}
          >
            <Eye className="size-3.5" />
            Preview
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "code"}
            onClick={() => setTab("code")}
            className={`inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors ${
              tab === "code"
                ? "bg-fd-background text-fd-foreground ring-1 ring-fd-border"
                : "text-fd-muted-foreground hover:text-fd-foreground"
            }`}
          >
            <Code2 className="size-3.5" />
            Code
          </button>
        </div>

        {tab === "preview" && (
          <fieldset className="m-0 flex items-center gap-0.5 border-0 p-0">
            <legend className="sr-only">Preview density</legend>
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
        )}
      </div>

      {tab === "preview" ? (
        <div
          data-density={density}
          className="flex min-h-[16rem] flex-wrap items-center justify-center gap-3 bg-fd-background p-10 text-foreground"
        >
          {parts}
        </div>
      ) : (
        <div className="[&_figure]:my-0 [&_figure]:rounded-none [&_figure]:border-0">{code}</div>
      )}
    </div>
  )
}
