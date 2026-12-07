"use client"

// A live log: lines arrive and the view stays at the bottom. Scroll up and it
// stops following; a "Jump to latest" button fades in to take you back. One
// toolbar row: search (every match marked, with a count), live status, copy
// all. Optional dim timestamp and a level bar per line. Long lines wrap inside
// the view, never scroll the page. "/" focuses search, Esc clears it.
// Recipe: SearchInput (UI SDK input) + useShortcut (UI SDK shortcuts) + useCopy
import { LegendList, type LegendListRef } from "@legendapp/list/react"
import { ArrowDown, Check, Copy, X } from "lucide-react"
import * as React from "react"

import { useShortcut } from "../../behaviors/index.js"
import {
  countMatches,
  isFollowing,
  joinLines,
  type LogEntry,
  type LogLevel,
  type LogLine,
  logView,
  queryRegex,
  splitMatches,
  toLine,
} from "../../behaviors/log-view.js"
import { usePrefersReducedMotion } from "../../behaviors/motion.js"
import { useCopy } from "../../hooks/use-copy.js"
import { useLabels } from "../../lib/labels.js"
import { cn } from "../../lib/utils.js"
import { Kbd } from "./kbd.js"
import { SearchInput } from "./search-input.js"

type LogViewPart =
  | "toolbar"
  | "search"
  | "count"
  | "status"
  | "copy"
  | "body"
  | "line"
  | "number"
  | "time"
  | "text"
  | "jump"

interface LogViewProps extends Omit<React.ComponentProps<"div">, "children"> {
  /** The lines so far. Pass a longer array as more arrive. */
  lines: readonly LogEntry[]
  /** Stay at the bottom as lines arrive, until the reader scrolls up. Default true. */
  follow?: boolean
  /** Force LegendList virtualization on/off. Defaults to automatic above `virtualizeThreshold`. */
  virtualized?: boolean
  /** Line count at which LegendList virtualization activates automatically. Default 200. */
  virtualizeThreshold?: number
  /** Classes per part, merged over the defaults. The body's height is `classNames.body`. */
  classNames?: Partial<Record<LogViewPart, string>>
}

const BAR: Record<LogLevel, string> = {
  debug: "shadow-[inset_2px_0_0_var(--color-border-strong)]",
  info: "shadow-[inset_2px_0_0_var(--color-accent-blue)]",
  warn: "shadow-[inset_2px_0_0_var(--color-accent-amber)]",
  error: "bg-accent-red/8 shadow-[inset_2px_0_0_var(--color-accent-red)] hover:bg-accent-red/12",
}

/** Splits `text` on `re` (one capture group): odd parts are matches. */
function Highlighted({ text, re }: { text: string; re: RegExp | null }) {
  if (!re) return text
  return splitMatches(text, re).map((part, i) =>
    i % 2 ? (
      <mark key={i} className="rounded-[3px] bg-accent-amber/35 px-px text-text-primary">
        {part}
      </mark>
    ) : (
      part
    ),
  )
}

function LogView({
  lines,
  follow = true,
  virtualized,
  virtualizeThreshold = 200,
  classNames = {},
  className,
  ...props
}: LogViewProps) {
  const l = useLabels()
  const reduced = usePrefersReducedMotion()
  const { copy, copied } = useCopy()
  const body = React.useRef<HTMLDivElement>(null)
  const listRef = React.useRef<LegendListRef | null>(null)
  const search = React.useRef<HTMLInputElement>(null)
  const id = React.useId()
  const [view] = React.useState(() => logView({ id, follow }))
  const state = React.useSyncExternalStore(view.subscribe, view.get, view.get)
  React.useLayoutEffect(() => {
    view.setOptions({ id, follow })
  })
  React.useEffect(() => () => view.destroy(), [view])
  const { query, atBottom } = state
  const setQuery = view.api.setQuery

  const rows = React.useMemo(() => lines.map(toLine), [lines])
  const useVirtual = virtualized ?? rows.length >= virtualizeThreshold
  const re = React.useMemo(() => queryRegex(query), [query])
  const matches = React.useMemo(() => countMatches(rows, re), [rows, re])

  const measure = React.useCallback(() => {
    const el = body.current
    if (el) view.api.measure(el.scrollHeight, el.scrollTop, el.clientHeight)
  }, [view])

  const attachList = React.useCallback(
    (list: LegendListRef | null) => {
      listRef.current = list
      if (!list) return
      const s = list.getState()
      const sync = () => view.api.measure(s.contentLength, s.scroll, s.scrollLength)
      const stops = [s.listen("isAtEnd", sync), s.listen("totalSize", sync)]
      sync()
      return () => {
        for (const stop of stops) stop()
        listRef.current = null
      }
    },
    [view],
  )

  const following = isFollowing({ atBottom, follow })
  // New lines: stick to the bottom while following, then re-measure (a paused
  // view that just grew taller is no longer at the bottom).
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when lines arrive, which `rows` tracks
  React.useLayoutEffect(() => {
    if (useVirtual) return
    const el = body.current
    if (!el) return
    if (following) el.scrollTop = el.scrollHeight
    measure()
  }, [rows, following, measure, useVirtual])

  const jump = () => {
    if (useVirtual) {
      listRef.current?.scrollToEnd({ animated: !reduced })
      return
    }
    const el = body.current
    el?.scrollTo({ top: el.scrollHeight, behavior: reduced ? "auto" : "smooth" })
  }

  useShortcut("/", (e) => {
    e.preventDefault()
    search.current?.focus()
  })

  const all = joinLines(rows)
  const gutter = String(rows.length).length

  return (
    <div
      data-slot="log-view"
      data-following={following || undefined}
      className={cn(
        "flex min-w-0 flex-col overflow-hidden rounded-xl border border-border-default bg-bg-surface",
        className,
      )}
      {...props}
    >
      <div
        data-slot="log-view-toolbar"
        className={cn(
          "flex items-center gap-1 border-b border-border-subtle p-1",
          classNames.toolbar,
        )}
      >
        <div className="relative min-w-0 flex-1">
          <SearchInput
            ref={search}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && query) {
                e.preventDefault()
                setQuery("")
              }
            }}
            placeholder={l.logSearch}
            aria-label={l.logSearch}
            aria-keyshortcuts="/"
            className="h-full min-w-0"
            containerClassName={cn(
              "h-11 border-transparent bg-transparent pr-2 transition-colors focus-within:border-border-default focus-within:bg-bg-elevated hover:bg-bg-elevated motion-reduce:transition-none",
              query && "pr-24",
              classNames.search,
            )}
          />
          <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center gap-1">
            {query ? (
              <>
                <span
                  data-slot="log-view-count"
                  aria-live="polite"
                  className={cn(
                    "whitespace-nowrap text-caption tabular-nums",
                    matches ? "text-text-muted" : "text-accent-red",
                    classNames.count,
                  )}
                >
                  {l.logMatches(matches)}
                </span>
                <button
                  type="button"
                  aria-label={l.clear}
                  onClick={() => {
                    setQuery("")
                    search.current?.focus()
                  }}
                  className="pointer-events-auto grid size-11 place-items-center rounded-lg text-text-muted outline-none transition-colors hover:text-text-primary focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
                >
                  <X aria-hidden className="size-3.5" />
                </button>
              </>
            ) : (
              <Kbd className="mr-3 hidden sm:inline-flex">/</Kbd>
            )}
          </div>
        </div>
        <span
          data-slot="log-view-status"
          className={cn(
            "flex h-11 shrink-0 items-center gap-2 px-2 text-caption text-text-muted sm:px-3",
            classNames.status,
          )}
        >
          <span className="relative flex size-2">
            {following && (
              <span className="absolute inset-0 animate-ping rounded-full bg-accent-green/60 motion-reduce:hidden" />
            )}
            <span
              className={cn(
                "relative size-2 rounded-full transition-colors motion-reduce:transition-none",
                following ? "bg-accent-green" : "bg-border-strong",
              )}
            />
          </span>
          <span>{following ? l.logLive : l.logPaused}</span>
        </span>
        <button
          type="button"
          data-slot="log-view-copy"
          aria-label={copied ? l.logCopied : l.copyLog}
          onClick={() => copy(all)}
          className={cn(
            "grid size-11 shrink-0 place-items-center rounded-lg text-text-muted outline-none transition-colors hover:bg-bg-elevated hover:text-text-primary focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none",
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

      <div className="relative min-h-0 flex-1">
        <div
          ref={body}
          role="log"
          aria-label={l.logLabel}
          // A scrollable region keyboard users can reach and scroll.
          // biome-ignore lint/a11y/noNoninteractiveTabindex: scroll container must be focusable
          tabIndex={0}
          onScroll={measure}
          data-slot="log-view-body"
          className={cn(
            "h-80 overflow-y-auto overflow-x-hidden overscroll-contain py-2 font-mono text-[12.5px] leading-5 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
            classNames.body,
          )}
        >
          {rows.length === 0 ? (
            <p className="px-4 py-6 text-center font-sans text-caption text-text-muted">
              {l.logEmpty}
            </p>
          ) : useVirtual ? (
            <LegendList
              ref={attachList}
              data={rows}
              keyExtractor={(_, i) => String(i)}
              estimatedItemSize={20}
              estimatedListSize={{ width: 640, height: 320 }}
              showImmediately
              recycleItems
              maintainScrollAtEnd={following}
              maintainScrollAtEndThreshold={0.1}
              extraData={re}
              style={{ height: "100%" }}
              renderItem={({ item: r, index: i }) => (
                <div
                  data-slot="log-view-line"
                  data-level={r.level}
                  className={cn(
                    "flex gap-3 px-3 hover:bg-bg-elevated sm:px-4",
                    r.level && BAR[r.level],
                    classNames.line,
                  )}
                >
                  <span
                    data-slot="log-view-number"
                    aria-hidden
                    style={{ minWidth: `${gutter}ch` }}
                    className={cn(
                      "shrink-0 select-none text-right tabular-nums text-text-hint",
                      classNames.number,
                    )}
                  >
                    {i + 1}
                  </span>
                  {r.time && (
                    <span
                      data-slot="log-view-time"
                      className={cn(
                        "hidden shrink-0 tabular-nums text-text-muted sm:inline",
                        classNames.time,
                      )}
                    >
                      {r.time}
                    </span>
                  )}
                  <span
                    data-slot="log-view-text"
                    className={cn(
                      "min-w-0 flex-1 whitespace-pre-wrap text-text-primary [overflow-wrap:anywhere]",
                      r.level === "error" && "text-accent-red",
                      classNames.text,
                    )}
                  >
                    <Highlighted text={r.text} re={re} />
                  </span>
                </div>
              )}
            />
          ) : (
            rows.map((r, i) => (
              <div
                // Lines only ever append, so the index is a stable key.
                key={i}
                data-slot="log-view-line"
                data-level={r.level}
                className={cn(
                  "flex gap-3 px-3 hover:bg-bg-elevated sm:px-4",
                  r.level && BAR[r.level],
                  classNames.line,
                )}
              >
                <span
                  data-slot="log-view-number"
                  aria-hidden
                  style={{ minWidth: `${gutter}ch` }}
                  className={cn(
                    "shrink-0 select-none text-right tabular-nums text-text-hint",
                    classNames.number,
                  )}
                >
                  {i + 1}
                </span>
                {r.time && (
                  <span
                    data-slot="log-view-time"
                    className={cn(
                      "hidden shrink-0 tabular-nums text-text-muted sm:inline",
                      classNames.time,
                    )}
                  >
                    {r.time}
                  </span>
                )}
                <span
                  data-slot="log-view-text"
                  className={cn(
                    "min-w-0 flex-1 whitespace-pre-wrap text-text-primary [overflow-wrap:anywhere]",
                    r.level === "error" && "text-accent-red",
                    classNames.text,
                  )}
                >
                  <Highlighted text={r.text} re={re} />
                </span>
              </div>
            ))
          )}
        </div>
        {/* Fades the lines out under the jump button so it reads as floating. */}
        <div
          aria-hidden
          className={cn(
            "pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-bg-surface to-transparent transition-opacity duration-200 motion-reduce:transition-none",
            atBottom ? "opacity-0" : "opacity-100",
          )}
        />
        <button
          type="button"
          data-slot="log-view-jump"
          data-state={atBottom ? "hidden" : "visible"}
          aria-hidden={atBottom}
          tabIndex={atBottom ? -1 : 0}
          onClick={jump}
          className={cn(
            "absolute bottom-3 left-1/2 flex h-11 -translate-x-1/2 items-center gap-1.5 rounded-full border border-border-default bg-bg-elevated pr-4 pl-3 font-medium text-[13px] text-text-primary shadow-md outline-none transition-[opacity,translate,visibility] duration-200 ease-[cubic-bezier(.2,.8,.2,1)] hover:bg-bg-surface focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none",
            atBottom ? "invisible translate-y-1 opacity-0" : "visible opacity-100",
            classNames.jump,
          )}
        >
          <ArrowDown aria-hidden className="size-4" />
          {l.jumpToLatest}
        </button>
      </div>
    </div>
  )
}

export type { LogEntry, LogLevel, LogLine, LogViewPart, LogViewProps }
export { LogView }
