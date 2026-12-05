"use client"

// A unified diff, file by file: a header row per file (chevron, path, +/-
// counts, copy) that opens and closes in place, rows tinted by kind with a
// strong strip in the gutter, and notes (annotations) under the line they are
// about, with the app's own buttons. One column on phones; split on wide
// screens. Long lines scroll inside the file, never the page.
// Recipe: disclosure (UI SDK collapsible) + parser
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@ui-sdk/react/collapsible"
import { Check, ChevronRight, Copy } from "lucide-react"
import * as React from "react"

import { useCopy } from "../../hooks/use-copy.js"
import { DESKTOP_QUERY, useMediaQuery } from "../../hooks/use-media-query.js"
import { useLabels } from "../../lib/labels.js"
import { cn } from "../../lib/utils.js"

// ---------------------------------------------------------------- parser

type DiffLineKind = "add" | "del" | "context"

interface DiffLine {
  kind: DiffLineKind
  content: string
  /** Line number on the old side; absent for added lines. */
  oldLine?: number
  /** Line number on the new side; absent for removed lines. */
  newLine?: number
  /** The "\ No newline at end of file" marker followed this line. */
  noNewline?: boolean
}

interface DiffHunk {
  /** The whole "@@ -1,4 +1,5 @@ section" line. */
  header: string
  oldStart: number
  newStart: number
  lines: DiffLine[]
}

interface DiffFile {
  /** The new path, or the old one when the file was deleted. */
  path: string
  oldPath: string | null
  newPath: string | null
  status: "added" | "deleted" | "modified" | "renamed"
  additions: number
  deletions: number
  hunks: DiffHunk[]
}

const HUNK_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/

function stripPrefix(p: string): string | null {
  const path = p.split("\t")[0]?.trim() ?? ""
  if (path === "/dev/null") return null
  return path.replace(/^[ab]\//, "")
}

/** Parses `git diff` / `diff -u` output into files, hunks and numbered lines. */
function parseDiff(text: string): DiffFile[] {
  const files: DiffFile[] = []
  let hunk: DiffHunk | undefined
  let oldLeft = 0
  let newLeft = 0
  let oldNo = 0
  let newNo = 0

  const startFile = (): DiffFile => {
    const file: DiffFile = {
      path: "",
      oldPath: null,
      newPath: null,
      status: "modified",
      additions: 0,
      deletions: 0,
      hunks: [],
    }
    files.push(file)
    hunk = undefined
    return file
  }

  for (const raw of text.split("\n")) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw
    const file = files.at(-1)
    // Inside a hunk, its counts decide what a line is ("--- x" can be a removed "-- x").
    if (hunk && file && (oldLeft > 0 || newLeft > 0)) {
      const sign = line[0]
      const content = line.slice(1)
      if (sign === "+") {
        hunk.lines.push({ kind: "add", content, newLine: newNo++ })
        newLeft--
        file.additions++
        continue
      }
      if (sign === "-") {
        hunk.lines.push({ kind: "del", content, oldLine: oldNo++ })
        oldLeft--
        file.deletions++
        continue
      }
      if (sign === " " || line === "") {
        hunk.lines.push({ kind: "context", content, oldLine: oldNo++, newLine: newNo++ })
        oldLeft--
        newLeft--
        continue
      }
    }
    if (line.startsWith("\\")) {
      const last = hunk?.lines.at(-1)
      if (last) last.noNewline = true
    } else if (line.startsWith("diff --git ")) {
      const f = startFile()
      const m = /^diff --git a\/(.+) b\/(.+)$/.exec(line)
      f.oldPath = m?.[1] ?? null
      f.newPath = m?.[2] ?? null
    } else if (line.startsWith("--- ")) {
      const f = file && !file.hunks.length ? file : startFile()
      f.oldPath = stripPrefix(line.slice(4))
    } else if (line.startsWith("+++ ") && file) {
      file.newPath = stripPrefix(line.slice(4))
    } else if (line.startsWith("new file mode") && file) {
      file.oldPath = null
    } else if (line.startsWith("deleted file mode") && file) {
      file.newPath = null
    } else {
      const m = HUNK_RE.exec(line)
      if (!m) continue
      const f = file ?? startFile()
      oldNo = Number(m[1])
      newNo = Number(m[3])
      oldLeft = m[2] === undefined ? 1 : Number(m[2])
      newLeft = m[4] === undefined ? 1 : Number(m[4])
      hunk = { header: line, oldStart: oldNo, newStart: newNo, lines: [] }
      f.hunks.push(hunk)
    }
  }

  for (const f of files) {
    f.path = f.newPath ?? f.oldPath ?? ""
    f.status =
      f.oldPath === null
        ? "added"
        : f.newPath === null
          ? "deleted"
          : f.oldPath !== f.newPath
            ? "renamed"
            : "modified"
  }
  return files
}

// ---------------------------------------------------------------- component

type DiffAnnotationTone = "neutral" | "info" | "good" | "warn" | "danger"

interface DiffAnnotation {
  /** The file's path, as the diff names it (new path; old path for a deleted file). */
  file: string
  /** Line number on `side`. */
  line: number
  /** "new" (default) counts lines in the changed file, "old" in the original. */
  side?: "old" | "new"
  tone: DiffAnnotationTone
  content: React.ReactNode
  /** The app's own buttons, shown under the text. */
  actions?: React.ReactNode
}

type DiffViewLayout = "unified" | "split" | "auto"

type DiffViewPart =
  | "summary"
  | "file"
  | "header"
  | "trigger"
  | "path"
  | "copy"
  | "body"
  | "row"
  | "gutter"
  | "code"
  | "hunk"
  | "annotation"

interface DiffViewProps extends Omit<React.ComponentProps<"div">, "children"> {
  /** The unified diff text (`git diff` output). */
  diff: string
  annotations?: readonly DiffAnnotation[]
  /** "auto" (default): split at 834px wide and up. Phones always get one column. */
  layout?: DiffViewLayout
  /** Paths of files that start closed. */
  defaultCollapsed?: readonly string[]
  /** Called when a file opens or closes. */
  onFileToggle?: (path: string, open: boolean) => void
  /** Classes per part, merged over the defaults. */
  classNames?: Partial<Record<DiffViewPart, string>>
}

const SPLIT_QUERY = "(min-width: 834px)"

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

const ROW: Record<DiffLineKind | "empty", string> = {
  add: "bg-accent-green/10 group-hover/row:bg-accent-green/20",
  del: "bg-accent-red/10 group-hover/row:bg-accent-red/20",
  context: "group-hover/row:bg-bg-elevated",
  empty:
    "bg-[repeating-linear-gradient(-45deg,transparent_0_5px,var(--color-border-subtle)_5px_6px)]",
}
const STRIP: Record<DiffLineKind | "empty", string> = {
  add: "bg-accent-green/15 text-accent-green shadow-[inset_3px_0_0_var(--color-accent-green)]",
  del: "bg-accent-red/15 text-accent-red shadow-[inset_3px_0_0_var(--color-accent-red)]",
  context: "text-text-hint group-hover/row:bg-bg-elevated",
  empty: ROW.empty,
}

function DiffView({
  diff,
  annotations = [],
  layout = "auto",
  defaultCollapsed = [],
  onFileToggle,
  classNames = {},
  className,
  ...props
}: DiffViewProps) {
  const l = useLabels()
  const files = React.useMemo(() => parseDiff(diff), [diff])
  const wide = useMediaQuery(SPLIT_QUERY)
  const notPhone = useMediaQuery(DESKTOP_QUERY)
  const split = notPhone && (layout === "split" || (layout === "auto" && wide))
  const adds = files.reduce((n, f) => n + f.additions, 0)
  const dels = files.reduce((n, f) => n + f.deletions, 0)

  return (
    <div
      data-slot="diff-view"
      data-layout={split ? "split" : "unified"}
      className={cn("flex min-w-0 flex-col gap-3", className)}
      {...props}
    >
      <p
        data-slot="diff-view-summary"
        className={cn("text-caption text-text-muted", classNames.summary)}
      >
        {l.diffSummary(files.length, adds, dels)}
      </p>
      {files.map((file, i) => (
        <DiffFileCard
          key={`${file.path}-${i}`}
          file={file}
          split={split}
          wrap={split || !notPhone}
          annotations={annotations.filter((a) => a.file === file.path)}
          defaultOpen={!defaultCollapsed.includes(file.path)}
          onFileToggle={onFileToggle}
          classNames={classNames}
        />
      ))}
    </div>
  )
}

function Counts({ add, del }: { add: number; del: number }) {
  const l = useLabels()
  return (
    <span className="flex shrink-0 items-center gap-1.5 font-mono text-caption tabular-nums">
      <span className="text-accent-green">+{add}</span>
      <span className="text-accent-red">−{del}</span>
      <span className="sr-only">{l.diffLineCounts(add, del)}</span>
    </span>
  )
}

function DiffFileCard({
  file,
  split,
  wrap,
  annotations,
  defaultOpen,
  onFileToggle,
  classNames,
}: {
  file: DiffFile
  split: boolean
  /** Long lines wrap (split and phones) instead of scrolling sideways. */
  wrap: boolean
  annotations: DiffAnnotation[]
  defaultOpen: boolean
  onFileToggle?: (path: string, open: boolean) => void
  classNames: Partial<Record<DiffViewPart, string>>
}) {
  const l = useLabels()
  const { copy, copied } = useCopy()
  const slash = file.path.lastIndexOf("/")
  const dir = slash >= 0 ? file.path.slice(0, slash + 1) : ""
  const name = file.path.slice(slash + 1)

  return (
    <Collapsible
      defaultOpen={defaultOpen}
      onOpenChange={(open: boolean) => onFileToggle?.(file.path, open)}
      render={(p) => (
        <section
          {...p}
          data-slot="diff-view-file"
          data-status={file.status}
          className={cn(
            "group/file min-w-0 overflow-hidden rounded-xl border border-border-default bg-bg-surface",
            classNames.file,
          )}
        />
      )}
    >
      <div
        data-slot="diff-view-header"
        className={cn(
          "flex min-h-11 items-center gap-1 p-1 group-data-open/file:border-b group-data-open/file:border-border-subtle",
          classNames.header,
        )}
      >
        <CollapsibleTrigger
          render={(p) => (
            <button
              type="button"
              {...p}
              data-slot="diff-view-trigger"
              className={cn(
                "flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg py-2 pr-3 pl-3 text-left outline-none transition-colors hover:bg-bg-elevated focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                classNames.trigger,
              )}
            />
          )}
        >
          <ChevronRight
            aria-hidden
            className="size-4 shrink-0 text-text-muted transition-transform duration-200 group-data-open/file:rotate-90 motion-reduce:transition-none"
          />
          <span
            data-slot="diff-view-path"
            className={cn(
              "flex min-w-0 flex-1 items-baseline font-mono text-[13px]",
              classNames.path,
            )}
          >
            <span className="truncate text-text-muted">{dir}</span>
            <span className="shrink-0 font-medium text-text-primary">{name}</span>
          </span>
          {file.status !== "modified" && (
            <span className="hidden shrink-0 rounded-md bg-bg-elevated px-1.5 py-0.5 text-[11px] text-text-muted sm:inline">
              {l.diffStatus[file.status]}
            </span>
          )}
          <Counts add={file.additions} del={file.deletions} />
        </CollapsibleTrigger>
        <button
          type="button"
          data-slot="diff-view-copy"
          aria-label={copied ? l.copied : l.copyPath(file.path)}
          onClick={() => copy(file.path)}
          className={cn(
            "grid size-11 shrink-0 place-items-center rounded-lg text-text-muted outline-none transition-colors hover:bg-bg-elevated hover:text-text-primary focus-visible:ring-3 focus-visible:ring-ring",
            classNames.copy,
          )}
        >
          {copied ? (
            <Check aria-hidden className="size-4 text-accent-green" />
          ) : (
            <Copy aria-hidden className="size-4" />
          )}
        </button>
      </div>
      <CollapsiblePanel
        render={(p) => (
          <div
            {...p}
            data-slot="diff-view-body"
            className={cn(
              "h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-200 ease-[cubic-bezier(.2,.8,.2,1)] data-starting-style:h-0 data-ending-style:h-0 motion-reduce:transition-none",
              classNames.body,
            )}
          />
        )}
      >
        <div className="@container overflow-x-auto overscroll-x-contain">
          <table
            className={cn(
              "w-full min-w-full border-collapse font-mono text-[12.5px] leading-5",
              // Split: two equal halves, long lines wrap so both sides stay in step.
              split && "table-fixed",
              // Split and phones: long lines wrap under the code, past the sign.
              wrap &&
                "[&_[data-slot=diff-view-code]]:whitespace-pre-wrap [&_[data-slot=diff-view-code]]:[overflow-wrap:anywhere]",
            )}
          >
            {split && (
              <colgroup>
                <col className="w-14" />
                <col />
                <col className="w-14" />
                <col />
              </colgroup>
            )}
            <tbody>
              {file.hunks.map((hunk, hi) => (
                <HunkRows
                  key={hi}
                  hunk={hunk}
                  split={split}
                  annotations={annotations}
                  classNames={classNames}
                />
              ))}
            </tbody>
          </table>
        </div>
      </CollapsiblePanel>
    </Collapsible>
  )
}

type Pair = { left?: DiffLine; right?: DiffLine }

/** Context goes on both sides; a run of removals pairs row by row with the additions after it. */
function pairLines(lines: DiffLine[]): Pair[] {
  const out: Pair[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i] as DiffLine
    if (line.kind === "context") {
      out.push({ left: line, right: line })
      i++
      continue
    }
    const dels: DiffLine[] = []
    const adds: DiffLine[] = []
    while (lines[i]?.kind === "del") dels.push(lines[i++] as DiffLine)
    while (lines[i]?.kind === "add") adds.push(lines[i++] as DiffLine)
    for (let k = 0; k < Math.max(dels.length, adds.length); k++)
      out.push({ left: dels[k], right: adds[k] })
  }
  return out
}

function HunkRows({
  hunk,
  split,
  annotations,
  classNames,
}: {
  hunk: DiffHunk
  split: boolean
  annotations: DiffAnnotation[]
  classNames: Partial<Record<DiffViewPart, string>>
}) {
  const cols = split ? 4 : 3
  const notesFor = (side: "old" | "new", n: number | undefined) =>
    n === undefined ? [] : annotations.filter((a) => (a.side ?? "new") === side && a.line === n)

  const hunkRow = (
    <tr data-slot="diff-view-hunk">
      <td
        colSpan={cols}
        className={cn("bg-accent-blue/8 px-3 py-1 text-text-muted", classNames.hunk)}
      >
        <span className="sticky left-3 block max-w-[calc(100cqw-1.5rem)] truncate whitespace-pre">
          {hunk.header}
        </span>
      </td>
    </tr>
  )

  if (!split) {
    return (
      <>
        {hunkRow}
        {hunk.lines.map((line, i) => {
          const notes = [
            ...(line.kind !== "add" ? notesFor("old", line.oldLine) : []),
            ...(line.kind !== "del" ? notesFor("new", line.newLine) : []),
          ]
          return (
            <React.Fragment key={i}>
              <tr
                data-slot="diff-view-row"
                data-kind={line.kind}
                className={cn("group/row", classNames.row)}
              >
                <Gutter kind={line.kind} n={line.oldLine} className={classNames.gutter} />
                <Gutter
                  kind={line.kind}
                  n={line.newLine}
                  className={classNames.gutter}
                  strip={false}
                />
                <Code line={line} className={classNames.code} />
              </tr>
              {notes.map((a, k) => (
                <NoteRow
                  key={k}
                  annotation={a}
                  colSpan={cols}
                  sticky
                  className={classNames.annotation}
                />
              ))}
            </React.Fragment>
          )
        })}
      </>
    )
  }

  return (
    <>
      {hunkRow}
      {pairLines(hunk.lines).map(({ left, right }, i) => {
        const oldNotes = notesFor("old", left?.oldLine)
        const newNotes = notesFor("new", right?.newLine)
        return (
          <React.Fragment key={i}>
            <tr data-slot="diff-view-row" className={cn("group/row", classNames.row)}>
              <Gutter
                kind={left?.kind ?? "empty"}
                n={left?.oldLine}
                className={classNames.gutter}
              />
              <Code line={left} className={cn("border-r border-border-subtle", classNames.code)} />
              <Gutter
                kind={right?.kind ?? "empty"}
                n={right?.newLine}
                className={classNames.gutter}
              />
              <Code line={right} className={classNames.code} />
            </tr>
            {oldNotes.map((a, k) => (
              <NoteRow
                key={`o${k}`}
                annotation={a}
                colSpan={2}
                side="old"
                className={classNames.annotation}
              />
            ))}
            {newNotes.map((a, k) => (
              <NoteRow
                key={`n${k}`}
                annotation={a}
                colSpan={2}
                side="new"
                className={classNames.annotation}
              />
            ))}
          </React.Fragment>
        )
      })}
    </>
  )
}

function Gutter({
  kind,
  n,
  strip = true,
  className,
}: {
  kind: DiffLineKind | "empty"
  n?: number
  strip?: boolean
  className?: string
}) {
  return (
    <td
      data-slot="diff-view-gutter"
      className={cn(
        "w-px min-w-10 select-none px-2 text-right align-top tabular-nums text-text-hint",
        strip
          ? STRIP[kind]
          : kind === "empty"
            ? ROW.empty
            : cn(ROW[kind], kind !== "context" && "opacity-90"),
        kind !== "context" && kind !== "empty" && "text-current",
        className,
      )}
    >
      {n}
    </td>
  )
}

function Code({ line, className }: { line?: DiffLine; className?: string }) {
  const l = useLabels()
  const kind = line?.kind ?? "empty"
  return (
    <td
      data-slot="diff-view-code"
      data-kind={kind}
      className={cn("align-top whitespace-pre pr-6 pl-5 text-text-primary", ROW[kind], className)}
    >
      {line && (
        <>
          <span
            aria-hidden
            className={cn(
              "-ml-5 inline-block w-5 select-none text-center",
              line.kind === "add"
                ? "text-accent-green"
                : line.kind === "del"
                  ? "text-accent-red"
                  : "text-transparent",
            )}
          >
            {line.kind === "add" ? "+" : line.kind === "del" ? "−" : " "}
          </span>
          {line.kind !== "context" && (
            <span className="sr-only">{line.kind === "add" ? l.diffAdded : l.diffRemoved} </span>
          )}
          {line.content}
          {line.noNewline && (
            <span className="ml-2 select-none rounded bg-bg-elevated px-1 text-[11px] text-text-muted">
              {l.diffNoNewline}
            </span>
          )}
        </>
      )}
    </td>
  )
}

function NoteRow({
  annotation,
  colSpan,
  sticky,
  side,
  className,
}: {
  annotation: DiffAnnotation
  colSpan: number
  sticky?: boolean
  side?: "old" | "new"
  className?: string
}) {
  const cell = (
    <td colSpan={colSpan} className="px-2 py-2 font-sans">
      <div
        data-slot="diff-view-annotation"
        data-tone={annotation.tone}
        data-side={annotation.side ?? "new"}
        className={cn(
          "relative flex flex-col gap-2.5 overflow-hidden rounded-lg border border-border-default bg-bg-base py-3 pr-3 pl-4 whitespace-normal shadow-xs before:absolute before:inset-y-0 before:left-0 before:w-[3px]",
          sticky && "sticky left-2 max-w-[calc(100cqw-1rem)]",
          TONE[annotation.tone],
          className,
        )}
      >
        <div className="flex items-start gap-2.5 text-body text-text-primary">
          <span
            aria-hidden
            className={cn("mt-[0.55em] size-1.5 shrink-0 rounded-full", TONE_DOT[annotation.tone])}
          />
          <div className="min-w-0 flex-1">{annotation.content}</div>
        </div>
        {annotation.actions != null && (
          <div className="flex flex-wrap items-center gap-2 pl-4 [&_button]:min-h-11 sm:[&_button]:min-h-9">
            {annotation.actions}
          </div>
        )}
      </div>
    </td>
  )
  return (
    <tr data-slot="diff-view-note-row">
      {side === "new" && <td colSpan={2} className={ROW.empty} />}
      {cell}
      {side === "old" && <td colSpan={2} className={ROW.empty} />}
    </tr>
  )
}

export {
  type DiffAnnotation,
  type DiffAnnotationTone,
  type DiffFile,
  type DiffHunk,
  type DiffLine,
  type DiffLineKind,
  DiffView,
  type DiffViewLayout,
  type DiffViewProps,
  parseDiff,
}
