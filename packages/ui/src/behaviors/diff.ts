// A unified diff, written once for every renderer: the web DiffView (kit-ui)
// and the React Native one (kit-native) both draw this. It holds the parser
// (`parseDiff`), the split pairing (`pairLines`), the note lookup, and the
// `diffView` definition: which files are open and the `onFileToggle` event.
// A renderer draws files, rows and notes with its own primitives.
import { type ComponentSlotDefinition, defineComponent } from "./define.js"

export type DiffLineKind = "add" | "del" | "context"

export interface DiffLine {
  kind: DiffLineKind
  content: string
  /** Line number on the old side; absent for added lines. */
  oldLine?: number
  /** Line number on the new side; absent for removed lines. */
  newLine?: number
  /** The "\ No newline at end of file" marker followed this line. */
  noNewline?: boolean
}

export interface DiffHunk {
  /** The whole "@@ -1,4 +1,5 @@ section" line. */
  header: string
  oldStart: number
  newStart: number
  lines: DiffLine[]
}

export interface DiffFile {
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

function pushUtf8(bytes: number[], cp: number): void {
  if (cp <= 0x7f) {
    bytes.push(cp)
  } else if (cp <= 0x7ff) {
    bytes.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f))
  } else if (cp <= 0xffff) {
    bytes.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f))
  } else {
    bytes.push(
      0xf0 | (cp >> 18),
      0x80 | ((cp >> 12) & 0x3f),
      0x80 | ((cp >> 6) & 0x3f),
      0x80 | (cp & 0x3f),
    )
  }
}

function decodeUtf8(bytes: readonly number[]): string {
  let out = ""
  for (let i = 0; i < bytes.length; ) {
    const b0 = bytes[i++] as number
    if (b0 < 0x80) {
      out += String.fromCharCode(b0)
    } else if (b0 >= 0xc2 && b0 <= 0xdf && i < bytes.length) {
      const b1 = bytes[i] as number
      if ((b1 & 0xc0) === 0x80) {
        i++
        out += String.fromCharCode(((b0 & 0x1f) << 6) | (b1 & 0x3f))
      } else {
        out += "\ufffd"
      }
    } else if (b0 >= 0xe0 && b0 <= 0xef && i + 1 < bytes.length) {
      const b1 = bytes[i] as number
      const b2 = bytes[i + 1] as number
      const cp = ((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f)
      if (
        (b1 & 0xc0) === 0x80 &&
        (b2 & 0xc0) === 0x80 &&
        cp >= 0x800 &&
        !(cp >= 0xd800 && cp <= 0xdfff)
      ) {
        i += 2
        out += String.fromCharCode(cp)
      } else {
        out += "\ufffd"
      }
    } else if (b0 >= 0xf0 && b0 <= 0xf4 && i + 2 < bytes.length) {
      const b1 = bytes[i] as number
      const b2 = bytes[i + 1] as number
      const b3 = bytes[i + 2] as number
      const cp = ((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f)
      if (
        (b1 & 0xc0) === 0x80 &&
        (b2 & 0xc0) === 0x80 &&
        (b3 & 0xc0) === 0x80 &&
        cp >= 0x10000 &&
        cp <= 0x10ffff
      ) {
        i += 3
        out += String.fromCodePoint(cp)
      } else {
        out += "\ufffd"
      }
    } else {
      out += "\ufffd"
    }
  }
  return out
}

function decodeGitPath(raw: string): string {
  if (!(raw.startsWith('"') && raw.endsWith('"'))) return raw
  const bytes: number[] = []
  const inner = raw.slice(1, -1)
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i]
    if (ch !== "\\") {
      const cp = inner.codePointAt(i) as number
      pushUtf8(bytes, cp)
      if (cp > 0xffff) i++
      continue
    }
    const next = inner[++i]
    if (next === undefined) break
    if (next >= "0" && next <= "7") {
      const oct = inner.slice(i, i + 3)
      if (/^[0-7]{3}$/.test(oct)) {
        bytes.push(Number.parseInt(oct, 8))
        i += 2
        continue
      }
    }
    const esc: Record<string, number> = {
      a: 7,
      b: 8,
      t: 9,
      n: 10,
      v: 11,
      f: 12,
      r: 13,
      '"': 34,
      "\\": 92,
    }
    if (next in esc) bytes.push(esc[next] as number)
    else {
      const cp = inner.codePointAt(i) as number
      pushUtf8(bytes, cp)
      if (cp > 0xffff) i++
    }
  }
  return decodeUtf8(bytes)
}

function parseDiffGitHeader(line: string): [string | null, string | null] {
  const rest = line.slice("diff --git ".length)
  if (rest.startsWith('"')) {
    const m = /^("(?:\\.|[^"])+") (.+)$/.exec(rest)
    if (m) return [stripPrefix(m[1] as string, true), stripPrefix(m[2] as string, true)]
  }
  if (rest.endsWith('"')) {
    const m = /^(.+) ("(?:\\.|[^"])+")$/.exec(rest)
    if (m) return [stripPrefix(m[1] as string, true), stripPrefix(m[2] as string, true)]
  }
  if (rest.startsWith("a/") && rest.length >= 5 && (rest.length - 5) % 2 === 0) {
    const half = (rest.length - 5) / 2
    if (
      rest.slice(2 + half, 5 + half) === " b/" &&
      rest.slice(2, 2 + half) === rest.slice(5 + half)
    ) {
      const path = rest.slice(2, 2 + half)
      return [path, path]
    }
  }
  if (rest.startsWith("a/")) {
    const sep = rest.indexOf(" b/")
    if (sep > 2) return [rest.slice(2, sep), rest.slice(sep + 3)]
  }
  const m = /^(\S+) (\S+)$/.exec(rest)
  return [m?.[1] ? stripPrefix(m[1], true) : null, m?.[2] ? stripPrefix(m[2], true) : null]
}

function stripPrefix(p: string, isGit: boolean): string | null {
  const path = decodeGitPath(p.split("\t")[0]?.trim() ?? "")
  if (path === "/dev/null") return null
  return isGit ? path.replace(/^[ab]\//, "") : path
}

/** Parses `git diff` / `diff -u` output into files, hunks and numbered lines. */
export function parseDiff(text: string): DiffFile[] {
  const files: DiffFile[] = []
  let hunk: DiffHunk | undefined
  let isGit = false
  let oldLeft = 0
  let newLeft = 0
  let oldNo = 0
  let newNo = 0

  const startFile = (git: boolean): DiffFile => {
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
    isGit = git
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
      const f = startFile(true)
      const [oldPath, newPath] = parseDiffGitHeader(line)
      f.oldPath = oldPath
      f.newPath = newPath
    } else if (line.startsWith("rename from ") && file) {
      file.oldPath = decodeGitPath(line.slice(12))
    } else if (line.startsWith("rename to ") && file) {
      file.newPath = decodeGitPath(line.slice(10))
    } else if (line.startsWith("--- ")) {
      const f = file && !file.hunks.length ? file : startFile(false)
      f.oldPath = stripPrefix(line.slice(4), isGit)
    } else if (line.startsWith("+++ ") && file) {
      file.newPath = stripPrefix(line.slice(4), isGit)
    } else if (line.startsWith("new file mode") && file) {
      file.oldPath = null
    } else if (line.startsWith("deleted file mode") && file) {
      file.newPath = null
    } else {
      const m = HUNK_RE.exec(line)
      if (!m) continue
      const f = file ?? startFile(false)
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

export type DiffPair = { left?: DiffLine; right?: DiffLine }

/** Context goes on both sides; a run of removals pairs row by row with the additions after it. */
export function pairLines(lines: DiffLine[]): DiffPair[] {
  const out: DiffPair[] = []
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

export type DiffAnnotationTone = "neutral" | "info" | "good" | "warn" | "danger"

/** A note under a line. `content` and `actions` are whatever the renderer draws. */
export interface DiffNote<Node = unknown> {
  /** The file's path, as the diff names it (new path; old path for a deleted file). */
  file: string
  /** Line number on `side`. */
  line: number
  /** "new" (default) counts lines in the changed file, "old" in the original. */
  side?: "old" | "new"
  tone: DiffAnnotationTone
  content: Node
  /** The app's own buttons, shown under the text. */
  actions?: Node
}

/** The notes about `side` line `n`. */
export function notesAt<N extends { line: number; side?: "old" | "new" }>(
  notes: readonly N[],
  side: "old" | "new",
  n: number | undefined,
): N[] {
  return n === undefined ? [] : notes.filter((a) => (a.side ?? "new") === side && a.line === n)
}

/** Splits a path into its folder (with the trailing slash) and file name. */
export function splitPath(path: string): { dir: string; name: string } {
  const slash = path.lastIndexOf("/")
  return { dir: slash >= 0 ? path.slice(0, slash + 1) : "", name: path.slice(slash + 1) }
}

export interface DiffViewOptions {
  /** Paths of files that start closed. */
  defaultCollapsed?: readonly string[]
  /** Called when a file opens or closes. */
  onFileToggle?: (path: string, open: boolean) => void
}

export interface DiffViewState {
  /** Paths of closed files. */
  collapsed: readonly string[]
}

export interface DiffViewApi {
  isOpen(path: string): boolean
  /** Opens or closes a file; runs `onFileToggle` only when it changes. */
  setOpen(path: string, open: boolean): void
  toggle(path: string): void
}

type Part = ComponentSlotDefinition<DiffViewState, DiffViewApi, never>

export type FlatDiffItem<T = unknown> =
  | { kind: "file-header"; key: string; file: DiffFile; open: boolean }
  | { kind: "hunk"; key: string; file: DiffFile; header: string }
  | { kind: "line"; key: string; file: DiffFile; line: DiffLine; notes: DiffNote<T>[] }

/** Splits a multi-file `git diff` string into one raw patch string per file. */
export function splitUnifiedDiffByFile(diff: string): string[] {
  const trimmed = diff.trim()
  if (!trimmed) return []
  const chunks = trimmed.split(/(?=^diff --git )/m).filter((c) => c.trim().length > 0)
  return chunks.length > 0 ? chunks : [trimmed]
}

/** Flattens visible files, hunks, lines, and annotations into a single list for virtualizers. */
export function flattenDiffItems<T>(
  files: readonly DiffFile[],
  collapsed: readonly string[],
  annotations: readonly DiffNote<T>[],
): FlatDiffItem<T>[] {
  const out: FlatDiffItem<T>[] = []
  for (const file of files) {
    const open = !collapsed.includes(file.path)
    out.push({ kind: "file-header", key: `h:${file.path}`, file, open })
    if (!open) continue
    const fileNotes = annotations.filter((a) => a.file === file.path)
    file.hunks.forEach((hunk, hi) => {
      out.push({ kind: "hunk", key: `k:${file.path}:${hi}`, file, header: hunk.header })
      hunk.lines.forEach((line, li) => {
        const notes = [
          ...(line.kind !== "add" ? notesAt(fileNotes, "old", line.oldLine) : []),
          ...(line.kind !== "del" ? notesAt(fileNotes, "new", line.newLine) : []),
        ]
        out.push({ kind: "line", key: `l:${file.path}:${hi}:${li}`, file, line, notes })
      })
    })
  }
  return out
}

export const diffView = defineComponent<DiffViewOptions, DiffViewState, DiffViewApi>({
  name: "diff-view",
  options: { defaultCollapsed: "list", onFileToggle: "callback" },
  state: (o) => ({ collapsed: [...(o.defaultCollapsed ?? [])] }),
  api: ({ store, options }) => {
    const isOpen = (path: string) => !store.get().collapsed.includes(path)
    const setOpen = (path: string, open: boolean) => {
      if (isOpen(path) === open) return
      const { collapsed } = store.get()
      store.set({ collapsed: open ? collapsed.filter((p) => p !== path) : [...collapsed, path] })
      options().onFileToggle?.(path, open)
    }
    return { isOpen, setOpen, toggle: (path) => setOpen(path, !isOpen(path)) }
  },
  slots: (slot) => ({
    // ponytail: `define` types every slot's props as `never`; these two take a path, so cast.
    file: slot<{ path: string }>({
      props: { path: "id" },
      attrs: (s, { props }) => ({ "data-open": s.collapsed.includes(props.path) ? undefined : "" }),
    }) as unknown as Part,
    trigger: slot<{ path: string }>({
      props: { path: "id" },
      role: "button",
      attrs: (s, { props }) => ({
        "aria-expanded": String(!s.collapsed.includes(props.path)),
      }),
    }) as unknown as Part,
  }),
})
