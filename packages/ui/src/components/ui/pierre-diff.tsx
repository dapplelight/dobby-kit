"use client"

// High-throughput diff viewer powered by `@pierre/diffs` (syntax highlighting +
// Web Worker pool off the main thread) wrapped in Dobby Kit's `ui-sdk` `diffView`
// behavior (collapsible file cards, copy-path, summary, and line annotations).
import {
  type DiffLineAnnotation,
  PatchDiff,
  type WorkerInitializationRenderOptions,
  WorkerPoolContextProvider,
  type WorkerPoolOptions,
} from "@pierre/diffs/react"
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@ui-sdk/react/collapsible"
import { Check, ChevronRight, Copy } from "lucide-react"
import * as React from "react"

import {
  type DiffAnnotationTone,
  type DiffFile,
  diffView,
  parseDiff,
  splitPath,
} from "../../behaviors/diff.js"
import { useCopy } from "../../hooks/use-copy.js"
import { useMediaQuery } from "../../hooks/use-media-query.js"
import { useLabels } from "../../lib/labels.js"
import { cn } from "../../lib/utils.js"

const SPLIT_QUERY = "(min-width: 834px)"

export interface PierreDiffAnnotation {
  file: string
  line: number
  side?: "old" | "new"
  tone: DiffAnnotationTone
  content: React.ReactNode
  actions?: React.ReactNode
}

export interface PierreDiffViewProps extends Omit<React.ComponentProps<"div">, "children"> {
  /** Unified diff text (`git diff` output). */
  diff: string
  annotations?: readonly PierreDiffAnnotation[]
  /** "auto" (default): split at 834px+. */
  layout?: "unified" | "split" | "auto"
  /** Paths of files that start collapsed. */
  defaultCollapsed?: readonly string[]
  onFileToggle?: (path: string, open: boolean) => void
  /** Theme name or `{ dark, light }` pair forwarded to `@pierre/diffs`. */
  theme?: string | { dark: string; light: string }
  /** Disable worker pool if rendering without `PierreDiffWorkerProvider`. */
  disableWorkerPool?: boolean
}

export interface PierreDiffWorkerProviderProps {
  children: React.ReactNode
  poolOptions: WorkerPoolOptions
  highlighterOptions?: WorkerInitializationRenderOptions
}

const TONE: Record<DiffAnnotationTone, string> = {
  neutral: "before:bg-border-strong",
  info: "before:bg-accent-blue",
  good: "before:bg-accent-green",
  warn: "before:bg-accent-amber",
  danger: "before:bg-accent-red",
}

const TONE_DOT: Record<DiffAnnotationTone, string> = {
  neutral: "bg-text-muted",
  info: "bg-accent-blue",
  good: "bg-accent-green",
  warn: "bg-accent-amber",
  danger: "bg-accent-red",
}

/** Splits a multi-file `git diff` string into one raw patch string per file. */
export function splitUnifiedDiffByFile(diff: string): string[] {
  const trimmed = diff.trim()
  if (!trimmed) return []
  const chunks = trimmed.split(/(?=^diff --git )/m).filter((c) => c.trim().length > 0)
  return chunks.length > 0 ? chunks : [trimmed]
}

function PierreDiffWorkerProvider({
  children,
  poolOptions,
  highlighterOptions,
}: PierreDiffWorkerProviderProps) {
  return (
    <WorkerPoolContextProvider
      poolOptions={poolOptions}
      highlighterOptions={highlighterOptions ?? {}}
    >
      {children}
    </WorkerPoolContextProvider>
  )
}

function PierreDiffView({
  diff,
  annotations = [],
  layout = "auto",
  defaultCollapsed = [],
  onFileToggle,
  theme,
  disableWorkerPool,
  className,
  ...props
}: PierreDiffViewProps) {
  const l = useLabels()
  const wide = useMediaQuery(SPLIT_QUERY)
  const diffStyle = layout === "auto" ? (wide ? "split" : "unified") : layout

  const files = React.useMemo(() => parseDiff(diff), [diff])
  const rawPatches = React.useMemo(() => splitUnifiedDiffByFile(diff), [diff])

  const id = React.useId()
  const [view] = React.useState(() => diffView({ id, defaultCollapsed, onFileToggle }))
  React.useLayoutEffect(() => {
    view.setOptions({ id, defaultCollapsed, onFileToggle })
  })
  React.useEffect(() => () => view.destroy(), [view])
  const state = React.useSyncExternalStore(view.subscribe, view.get, view.get)

  const { copy, copied } = useCopy()
  const [copiedPath, setCopiedPath] = React.useState<string | null>(null)
  React.useEffect(() => {
    if (!copied) setCopiedPath(null)
  }, [copied])

  const totalAdded = files.reduce((n, f) => n + f.additions, 0)
  const totalRemoved = files.reduce((n, f) => n + f.deletions, 0)

  const renderAnnotation = React.useCallback((ann: DiffLineAnnotation<PierreDiffAnnotation>) => {
    const meta = ann.metadata
    if (!meta) return null
    return (
      <div
        data-slot="diff-view-annotation"
        data-tone={meta.tone}
        className={cn(
          "relative flex flex-col gap-2 border-y border-border-subtle bg-bg-elevated py-2.5 pr-4 pl-5 font-sans text-body before:absolute before:inset-y-0 before:left-0 before:w-0.5",
          TONE[meta.tone],
        )}
      >
        <div className="flex items-start gap-2">
          <span
            aria-hidden
            className={cn("mt-1.5 size-2 shrink-0 rounded-full", TONE_DOT[meta.tone])}
          />
          <div className="min-w-0 flex-1 text-text-primary">{meta.content}</div>
        </div>
        {meta.actions && (
          <div className="flex flex-wrap items-center gap-2 pl-4">{meta.actions}</div>
        )}
      </div>
    )
  }, [])

  return (
    <div
      data-slot="pierre-diff-view"
      className={cn("flex min-w-0 flex-col gap-3", className)}
      {...props}
    >
      {files.length > 0 && (
        <p data-slot="diff-view-summary" className="text-caption tabular-nums text-text-muted">
          {l.diffSummary(files.length, totalAdded, totalRemoved)}
        </p>
      )}
      {files.map((file: DiffFile, idx: number) => {
        const open = !state.collapsed.includes(file.path)
        const patch = rawPatches[idx] ?? ""
        const { dir, name } = splitPath(file.path)
        const fileAnns: DiffLineAnnotation<PierreDiffAnnotation>[] = annotations
          .filter((a) => a.file === file.path)
          .map((a) => ({
            side: a.side === "old" ? "deletions" : "additions",
            lineNumber: a.line,
            metadata: a,
          }))

        return (
          <Collapsible
            key={file.path}
            open={open}
            onOpenChange={() => view.api.toggle(file.path)}
            className="overflow-hidden rounded-xl border border-border-default bg-bg-surface"
          >
            <div className="flex items-center gap-1 border-b border-border-subtle bg-bg-elevated/60 px-2 py-1">
              <CollapsibleTrigger className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1.5 text-left outline-none hover:bg-bg-elevated focus-visible:ring-2 focus-visible:ring-ring">
                <ChevronRight
                  aria-hidden
                  className={cn(
                    "size-4 shrink-0 text-text-muted transition-transform duration-150",
                    open && "rotate-90",
                  )}
                />
                <span className="min-w-0 flex-1 truncate font-mono text-[12.5px]">
                  {dir && <span className="text-text-muted">{dir}</span>}
                  <span className="font-medium text-text-primary">{name}</span>
                </span>
                <span className="flex shrink-0 items-center gap-1.5 font-mono text-caption tabular-nums">
                  {file.additions > 0 && (
                    <span className="text-accent-green">+{file.additions}</span>
                  )}
                  {file.deletions > 0 && <span className="text-accent-red">-{file.deletions}</span>}
                </span>
              </CollapsibleTrigger>
              <button
                type="button"
                aria-label={copiedPath === file.path ? l.copied : l.copyPath(file.path)}
                onClick={() => {
                  setCopiedPath(file.path)
                  copy(file.path)
                }}
                className="grid size-8 shrink-0 place-items-center rounded-lg text-text-muted hover:bg-bg-elevated hover:text-text-primary"
              >
                {copiedPath === file.path ? (
                  <Check aria-hidden className="size-3.5 text-accent-green" />
                ) : (
                  <Copy aria-hidden className="size-3.5" />
                )}
              </button>
            </div>
            <CollapsiblePanel>
              {open && patch && (
                <PatchDiff
                  patch={patch}
                  disableWorkerPool={disableWorkerPool}
                  options={{
                    diffStyle,
                    disableFileHeader: true,
                    ...(theme ? { theme } : {}),
                  }}
                  lineAnnotations={fileAnns}
                  renderAnnotation={renderAnnotation}
                />
              )}
            </CollapsiblePanel>
          </Collapsible>
        )
      })}
    </div>
  )
}

export { PierreDiffView, PierreDiffWorkerProvider }
