// A live log, written once for every renderer: the web LogView (kit-ui) and the
// React Native one (kit-native) both draw this definition. It owns the search
// query and whether the reader is at the bottom; `isFollowing` says whether the
// view sticks to new lines. The pure helpers turn lines plus a query into rows,
// a match regex, a count and the copy text. A renderer scrolls with its own
// primitives and reports where it is through `api.measure()`.
import { defineComponent } from "./define.js"

export type LogLevel = "debug" | "info" | "warn" | "error"

export interface LogLine {
  text: string
  /** Shown dim before the text, as given ("12:04:31"). */
  time?: string
  /** Draws a coloured bar at the line's edge; "error" also tints the row. */
  level?: LogLevel
}

/** A plain string, or a line with a time and level. */
export type LogEntry = string | LogLine

/** Within this many pixels of the bottom counts as "at the bottom". */
export const NEAR_BOTTOM = 24

export const toLine = (e: LogEntry): LogLine => (typeof e === "string" ? { text: e } : e)

/** The query as a case-insensitive regex with one capture group, or null when empty. */
export function queryRegex(query: string): RegExp | null {
  return query ? new RegExp(`(${query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "gi") : null
}

/** Splits `text` on `re`: odd parts are matches. A null `re` gives the whole text. */
export function splitMatches(text: string, re: RegExp | null): string[] {
  return re ? text.split(re) : [text]
}

/** How many times `re` matches across all rows. */
export function countMatches(rows: readonly LogLine[], re: RegExp | null): number {
  return re ? rows.reduce((n, r) => n + (r.text.split(re).length - 1) / 2, 0) : 0
}

/** Every line as plain text, time first, one per line. What copy-all copies. */
export function joinLines(rows: readonly LogLine[]): string {
  return rows.map((r) => (r.time ? `${r.time} ${r.text}` : r.text)).join("\n")
}

export interface LogViewOptions {
  /** Stay at the bottom as lines arrive, until the reader scrolls up. Default true. */
  follow?: boolean
}

export interface LogViewState {
  query: string
  atBottom: boolean
  follow: boolean
}

/** Whether the view sticks to new lines: `follow` on and the reader at the bottom. */
export const isFollowing = (s: Pick<LogViewState, "atBottom" | "follow">) => s.follow && s.atBottom

export interface LogViewApi {
  setQuery(query: string): void
  clear(): void
  /** Reads a scroll position and updates `atBottom`. */
  measure(scrollHeight: number, scrollTop: number, clientHeight: number): void
}

export const logView = defineComponent<LogViewOptions, LogViewState, LogViewApi>({
  name: "log-view",
  options: { follow: "boolean" },
  state: (o) => ({ query: "", atBottom: true, follow: o.follow ?? true }),
  sync: (o) => ({ follow: o.follow ?? true }),
  api: ({ store }) => ({
    setQuery: (query) => store.set({ query }),
    clear: () => store.set({ query: "" }),
    measure: (scrollHeight, scrollTop, clientHeight) =>
      store.set({ atBottom: scrollHeight - scrollTop - clientHeight <= NEAR_BOTTOM }),
  }),
  slots: (slot) => ({
    root: slot({
      attrs: (s) => ({ "data-following": isFollowing(s) ? "" : undefined }),
    }),
  }),
})
