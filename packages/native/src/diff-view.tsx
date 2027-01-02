// DiffView for React Native: draws the same parser and `diffView` definition the
// web DiffView draws (kit-ui behaviors/diff). One card per file with a header
// that opens and closes it, numbered rows tinted by kind with a strong strip in
// the gutter, and notes under the line they are about. Phones get one column,
// long lines wrap. Colours, radii and sizes come from kit-tokens/native, code is
// monospace. The header's role and aria state go through the UI SDK's
// `toNativeProps` mapper. Reduced motion (AccessibilityInfo) turns off the
// chevron's turn. It does not scroll by itself: put it in a ScrollView.
// Copy-path needs a clipboard React Native does not ship: pass `onCopyPath`.

import { nativeTheme, type ThemeName } from "@dobbykit/tokens/native"
import {
  type DiffAnnotationTone,
  type DiffFile,
  type DiffLine,
  type DiffNote,
  diffView,
  notesAt,
  parseDiff,
  splitPath,
} from "@dobbykit/ui/behaviors/diff"
import { LegendList } from "@legendapp/list/react-native"
import * as React from "react"
import {
  AccessibilityInfo,
  Animated,
  Platform,
  Pressable,
  type StyleProp,
  useColorScheme,
  View,
  type ViewStyle,
} from "react-native"
import { toNativeProps } from "./native-props"
import { Text } from "./text"

export type DiffAnnotation = DiffNote<React.ReactNode>
export type { DiffAnnotationTone, DiffFile, DiffLine }

export interface DiffViewProps {
  /** The unified diff text (`git diff` output). */
  diff: string
  annotations?: readonly DiffAnnotation[]
  /** Paths of files that start closed. */
  defaultCollapsed?: readonly string[]
  /** Called when a file opens or closes. */
  onFileToggle?: (path: string, open: boolean) => void
  /** Shows a copy button on each file header; called with the file's path. */
  onCopyPath?: (path: string) => void | Promise<void>
  /** Default "dobby". */
  theme?: ThemeName
  /** Defaults to the OS scheme. */
  scheme?: "light" | "dark"
  style?: StyleProp<ViewStyle>
  /** Extra style for each file card. */
  fileStyle?: StyleProp<ViewStyle>
  /** Extra style for each file header row. */
  headerStyle?: StyleProp<ViewStyle>
  /** Extra style for each default code row. */
  lineStyle?: StyleProp<ViewStyle>
  /** Replaces a code row. Notes for the line still draw under it. */
  renderLine?: (line: DiffLine, state: DiffLineState) => React.ReactNode
  /** Replaces a file's header row (chevron, path, counts, copy). */
  renderFileHeader?: (file: DiffFile, state: DiffFileState) => React.ReactNode
  /** Labels, in your language. */
  labels?: Partial<typeof LABELS>
  /** Virtualize rows with LegendList for large diffs. Enabled automatically when `height` is set. */
  virtualized?: boolean
  /** Fixed viewport height when `virtualized` is enabled. */
  height?: number
}

export type FlatDiffItem =
  | { kind: "file-header"; key: string; file: DiffFile; open: boolean }
  | { kind: "hunk"; key: string; file: DiffFile; header: string }
  | { kind: "line"; key: string; file: DiffFile; line: DiffLine; notes: DiffAnnotation[] }

/** Flattens visible files, hunks, lines, and annotations into a single list for LegendList. */
export function flattenDiffItems(
  files: readonly DiffFile[],
  collapsed: readonly string[],
  annotations: readonly DiffAnnotation[],
): FlatDiffItem[] {
  const out: FlatDiffItem[] = []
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

export interface DiffLineState {
  kind: DiffLine["kind"]
  /** Which file's line numbers the row shows: "old" for a removal, else "new". */
  side: "old" | "new"
  file: DiffFile
}

export interface DiffFileState {
  open: boolean
  toggle: () => void
}

const LABELS = {
  summary: (files: number, added: number, removed: number) =>
    `${files} ${files === 1 ? "file" : "files"} changed, ${added} ${added === 1 ? "addition" : "additions"} and ${removed} ${removed === 1 ? "deletion" : "deletions"}`,
  status: { added: "New", deleted: "Deleted", renamed: "Renamed", modified: "Changed" },
  added: "Added:",
  removed: "Removed:",
  noNewline: "No newline at end of file",
  copyPath: (path: string) => `Copy ${path}`,
  copied: "Copied",
  counts: (added: number, removed: number) => `${added} added, ${removed} removed`,
}

const MONO = Platform.select({ ios: "Menlo", default: "monospace" })

/** `#rrggbb` or `rgba(...)` at an alpha. */
function alpha(color: string, a: number) {
  if (/^#[0-9a-f]{6}$/i.test(color)) {
    const n = Number.parseInt(color.slice(1), 16)
    return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${a})`
  }
  return color.replace(/,\s*[\d.]+\)$/, `, ${a})`)
}

function useReducedMotion() {
  const [reduced, setReduced] = React.useState(false)
  React.useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setReduced)
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduced)
    return () => sub.remove()
  }, [])
  return reduced
}

function Chevron({ open, reduced, color }: { open: boolean; reduced: boolean; color: string }) {
  const turn = React.useRef(new Animated.Value(open ? 1 : 0)).current
  React.useEffect(() => {
    if (reduced) return turn.setValue(open ? 1 : 0)
    Animated.timing(turn, { toValue: open ? 1 : 0, duration: 200, useNativeDriver: true }).start()
  }, [open, reduced, turn])
  return (
    <Animated.Text
      style={{
        width: 16,
        textAlign: "center",
        fontSize: 18,
        lineHeight: 20,
        color,
        transform: [
          { rotate: turn.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "90deg"] }) },
        ],
      }}
    >
      ›
    </Animated.Text>
  )
}

export function DiffView({
  diff,
  annotations = [],
  defaultCollapsed,
  onFileToggle,
  onCopyPath,
  theme = "dobby",
  scheme,
  style,
  fileStyle,
  headerStyle,
  lineStyle,
  renderLine,
  renderFileHeader,
  labels,
  virtualized,
  height,
}: DiffViewProps) {
  const l = { ...LABELS, ...labels }
  const id = React.useId()
  const [view] = React.useState(() => diffView({ id, defaultCollapsed, onFileToggle }))
  React.useEffect(() => {
    view.setOptions({ id, defaultCollapsed, onFileToggle })
  })
  React.useEffect(() => () => view.destroy(), [view])
  const { collapsed } = React.useSyncExternalStore(view.subscribe, view.get, view.get)

  const os = useColorScheme()
  const t = nativeTheme(theme, scheme ?? os)
  const c = t.colors
  const reduced = useReducedMotion()
  const files = React.useMemo(() => parseDiff(diff), [diff])
  const adds = files.reduce((n, f) => n + f.additions, 0)
  const dels = files.reduce((n, f) => n + f.deletions, 0)

  const [copiedPath, setCopiedPath] = React.useState<string | null>(null)
  React.useEffect(() => {
    if (!copiedPath) return
    const timer = setTimeout(() => setCopiedPath(null), 1500)
    return () => clearTimeout(timer)
  }, [copiedPath])

  const mono = { fontFamily: MONO, fontSize: 12.5, lineHeight: 20 } as const
  const tone: Record<DiffAnnotationTone, string> = {
    neutral: c.borderStrong,
    info: c.accentBlue,
    good: c.accentGreen,
    warn: c.accentAmber,
    danger: c.accentRed,
  }
  const kindColor = { add: c.accentGreen, del: c.accentRed, context: c.textHint } as const
  const rowBg = (k: DiffLine["kind"]) =>
    k === "add" ? alpha(c.accentGreen, 0.1) : k === "del" ? alpha(c.accentRed, 0.1) : "transparent"
  const gutterBg = (k: DiffLine["kind"]) =>
    k === "add"
      ? alpha(c.accentGreen, 0.15)
      : k === "del"
        ? alpha(c.accentRed, 0.15)
        : "transparent"

  const gutterWidth = (file: DiffFile) => {
    let max = 1
    for (const h of file.hunks)
      for (const ln of h.lines) max = Math.max(max, ln.oldLine ?? 0, ln.newLine ?? 0)
    return String(max).length * 8.4 + 16 + 3
  }

  const note = (a: DiffAnnotation, key: string) => (
    <View key={key} style={{ paddingHorizontal: 8, paddingVertical: 8 }}>
      <View
        style={{
          overflow: "hidden",
          gap: 10,
          paddingVertical: 12,
          paddingRight: 12,
          paddingLeft: 16,
          borderRadius: t.radius.lg,
          borderWidth: 1,
          borderColor: c.borderDefault,
          backgroundColor: c.bgBase,
        }}
      >
        <View
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            left: 0,
            width: 3,
            backgroundColor: tone[a.tone],
          }}
        />
        <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 10 }}>
          <View
            style={{
              width: 6,
              height: 6,
              borderRadius: 3,
              marginTop: 8,
              backgroundColor: tone[a.tone],
            }}
          />
          <View style={{ flex: 1, minWidth: 0 }}>
            {typeof a.content === "string" || typeof a.content === "number" ? (
              <Text style={{ fontSize: 15, lineHeight: 22, color: c.textPrimary }}>
                {a.content}
              </Text>
            ) : (
              a.content
            )}
          </View>
        </View>
        {a.actions != null && (
          <View
            style={{
              flexDirection: "row",
              flexWrap: "wrap",
              alignItems: "center",
              gap: 8,
              paddingLeft: 16,
            }}
          >
            {typeof a.actions === "string" || typeof a.actions === "number" ? (
              <Text style={{ fontSize: 13, color: c.textSecondary }}>{a.actions}</Text>
            ) : (
              a.actions
            )}
          </View>
        )}
      </View>
    </View>
  )

  const useVirtual = virtualized ?? height !== undefined
  const flatItems = React.useMemo(
    () => (useVirtual ? flattenDiffItems(files, collapsed, annotations) : []),
    [useVirtual, files, collapsed, annotations],
  )

  if (useVirtual) {
    return (
      <View style={[{ gap: 12, height: height ?? 480 }, style]}>
        <Text style={{ fontSize: 12, color: c.textMuted }}>
          {l.summary(files.length, adds, dels)}
        </Text>
        <LegendList
          data={flatItems}
          keyExtractor={(item) => item.key}
          estimatedItemSize={24}
          estimatedListSize={{ width: 390, height: height ?? 480 }}
          showImmediately
          recycleItems
          extraData={copiedPath}
          style={{ flex: 1 }}
          renderItem={({ item }) => {
            if (item.kind === "file-header") {
              const { file, open } = item
              const { dir, name } = splitPath(file.path)
              if (renderFileHeader) {
                return (
                  <>{renderFileHeader(file, { open, toggle: () => view.api.toggle(file.path) })}</>
                )
              }
              return (
                <View
                  style={[
                    {
                      flexDirection: "row",
                      alignItems: "center",
                      borderWidth: 1,
                      borderColor: c.borderDefault,
                      borderRadius: t.radius.lg,
                      backgroundColor: c.bgElevated,
                      paddingHorizontal: 12,
                      paddingVertical: 10,
                      marginTop: 8,
                    },
                    headerStyle,
                  ]}
                >
                  <Pressable
                    onPress={() => view.api.toggle(file.path)}
                    {...toNativeProps(view.part("trigger", { path: file.path }).attrs)}
                    style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 8 }}
                  >
                    <Chevron open={open} reduced={reduced} color={c.textMuted} />
                    <Text numberOfLines={1} style={[mono, { flex: 1, color: c.textPrimary }]}>
                      {dir ? <Text style={{ color: c.textMuted }}>{dir}</Text> : null}
                      {name}
                    </Text>
                    <Text style={{ fontSize: 12, color: c.accentGreen }}>+{file.additions}</Text>
                    <Text style={{ fontSize: 12, color: c.accentRed }}>-{file.deletions}</Text>
                  </Pressable>
                </View>
              )
            }
            if (item.kind === "hunk") {
              return (
                <View
                  style={{
                    paddingHorizontal: 12,
                    paddingVertical: 4,
                    backgroundColor: alpha(c.accentBlue, 0.08),
                  }}
                >
                  <Text numberOfLines={1} style={{ ...mono, fontSize: 12, color: c.textMuted }}>
                    {item.header}
                  </Text>
                </View>
              )
            }
            const { file, line, notes } = item
            const gw = gutterWidth(file)
            const strip = line.kind !== "context"
            return (
              <View>
                {renderLine ? (
                  renderLine(line, {
                    kind: line.kind,
                    side: line.kind === "del" ? "old" : "new",
                    file,
                  })
                ) : (
                  <View
                    accessible
                    accessibilityLabel={`${line.kind === "add" ? `${l.added} ` : line.kind === "del" ? `${l.removed} ` : ""}${line.content}`}
                    style={[{ flexDirection: "row", backgroundColor: rowBg(line.kind) }, lineStyle]}
                  >
                    {[line.oldLine, line.newLine].map((n, gi) => (
                      <Text
                        key={gi}
                        numberOfLines={1}
                        style={{
                          ...mono,
                          width: gw,
                          flexShrink: 0,
                          paddingHorizontal: 8,
                          textAlign: "right",
                          fontVariant: ["tabular-nums"],
                          color: strip ? kindColor[line.kind] : c.textHint,
                          backgroundColor: gutterBg(line.kind),
                          borderLeftWidth: gi === 0 && strip ? 3 : 0,
                          borderLeftColor: kindColor[line.kind],
                        }}
                      >
                        {n}
                      </Text>
                    ))}
                    <Text
                      style={{
                        ...mono,
                        width: 20,
                        flexShrink: 0,
                        textAlign: "center",
                        color: line.kind === "add" ? c.accentGreen : c.accentRed,
                      }}
                    >
                      {line.kind === "add" ? "+" : line.kind === "del" ? "−" : ""}
                    </Text>
                    <Text
                      style={{
                        ...mono,
                        flex: 1,
                        minWidth: 0,
                        paddingRight: 12,
                        color: c.textPrimary,
                      }}
                    >
                      {line.content}
                      {line.noNewline ? `  ${l.noNewline}` : ""}
                    </Text>
                  </View>
                )}
                {notes.map((a, k) => note(a, `${item.key}-n${k}`))}
              </View>
            )
          }}
        />
      </View>
    )
  }

  return (
    <View style={[{ gap: 12 }, style]}>
      <Text style={{ fontSize: 12, color: c.textMuted }}>
        {l.summary(files.length, adds, dels)}
      </Text>
      {files.map((file, fi) => {
        const open = !collapsed.includes(file.path)
        const { dir, name } = splitPath(file.path)
        const fileNotes = annotations.filter((a) => a.file === file.path)
        const gw = gutterWidth(file)
        const copied = copiedPath === file.path
        return (
          <View
            key={`${file.path}-${fi}`}
            style={[
              {
                overflow: "hidden",
                borderWidth: 1,
                borderColor: c.borderDefault,
                borderRadius: t.radius.xl,
                backgroundColor: c.bgSurface,
              },
              fileStyle,
            ]}
          >
            {renderFileHeader ? (
              renderFileHeader(file, { open, toggle: () => view.api.toggle(file.path) })
            ) : (
              <View
                style={[
                  {
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 4,
                    padding: 4,
                    borderBottomWidth: open ? 1 : 0,
                    borderBottomColor: c.borderSubtle,
                  },
                  headerStyle,
                ]}
              >
                <Pressable
                  {...toNativeProps(view.part("trigger", { path: file.path }).attrs)}
                  onPress={() => view.api.toggle(file.path)}
                  style={({ pressed }) => ({
                    flex: 1,
                    minWidth: 0,
                    minHeight: 44,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                    paddingVertical: 8,
                    paddingHorizontal: 12,
                    borderRadius: t.radius.lg,
                    backgroundColor: pressed ? c.bgElevated : "transparent",
                  })}
                >
                  <Chevron open={open} reduced={reduced} color={c.textMuted} />
                  <Text
                    numberOfLines={1}
                    ellipsizeMode="head"
                    style={{ flex: 1, fontFamily: MONO, fontSize: 13 }}
                  >
                    <Text style={{ color: c.textMuted }}>{dir}</Text>
                    <Text style={{ color: c.textPrimary, fontWeight: "600" }}>{name}</Text>
                  </Text>
                  {file.status !== "modified" && (
                    <Text
                      style={{
                        overflow: "hidden",
                        borderRadius: t.radius.md,
                        backgroundColor: c.bgElevated,
                        paddingHorizontal: 6,
                        paddingVertical: 2,
                        fontSize: 11,
                        color: c.textMuted,
                      }}
                    >
                      {l.status[file.status]}
                    </Text>
                  )}
                  <Text
                    accessibilityLabel={l.counts(file.additions, file.deletions)}
                    style={{ fontFamily: MONO, fontSize: 12, fontVariant: ["tabular-nums"] }}
                  >
                    <Text style={{ color: c.accentGreen }}>+{file.additions}</Text>
                    <Text style={{ color: c.accentRed }}> −{file.deletions}</Text>
                  </Text>
                </Pressable>
                {onCopyPath && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={copied ? l.copied : l.copyPath(file.path)}
                    onPress={async () => {
                      try {
                        await Promise.resolve(onCopyPath(file.path))
                        setCopiedPath(file.path)
                      } catch {
                        // Leave copy state unchanged when copying fails.
                      }
                    }}
                    style={({ pressed }) => ({
                      width: 44,
                      height: 44,
                      borderRadius: t.radius.lg,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: pressed ? c.bgElevated : "transparent",
                    })}
                  >
                    <Text style={{ fontSize: 16, color: copied ? c.accentGreen : c.textMuted }}>
                      {copied ? "✓" : "⧉"}
                    </Text>
                  </Pressable>
                )}
              </View>
            )}
            {open &&
              file.hunks.map((hunk, hi) => (
                <View key={hi}>
                  <View
                    style={{
                      paddingHorizontal: 12,
                      paddingVertical: 4,
                      backgroundColor: alpha(c.accentBlue, 0.08),
                    }}
                  >
                    <Text numberOfLines={1} style={{ ...mono, fontSize: 12, color: c.textMuted }}>
                      {hunk.header}
                    </Text>
                  </View>
                  {hunk.lines.map((line, li) => {
                    const notes = [
                      ...(line.kind !== "add" ? notesAt(fileNotes, "old", line.oldLine) : []),
                      ...(line.kind !== "del" ? notesAt(fileNotes, "new", line.newLine) : []),
                    ]
                    const strip = line.kind !== "context"
                    return (
                      <React.Fragment key={li}>
                        {renderLine ? (
                          renderLine(line, {
                            kind: line.kind,
                            side: line.kind === "del" ? "old" : "new",
                            file,
                          })
                        ) : (
                          <View
                            accessible
                            accessibilityLabel={`${line.kind === "add" ? `${l.added} ` : line.kind === "del" ? `${l.removed} ` : ""}${line.content}`}
                            style={[
                              { flexDirection: "row", backgroundColor: rowBg(line.kind) },
                              lineStyle,
                            ]}
                          >
                            {[line.oldLine, line.newLine].map((n, gi) => (
                              <Text
                                key={gi}
                                numberOfLines={1}
                                style={{
                                  ...mono,
                                  width: gw,
                                  flexShrink: 0,
                                  paddingHorizontal: 8,
                                  textAlign: "right",
                                  fontVariant: ["tabular-nums"],
                                  color: strip ? kindColor[line.kind] : c.textHint,
                                  backgroundColor: gutterBg(line.kind),
                                  borderLeftWidth: gi === 0 && strip ? 3 : 0,
                                  borderLeftColor: kindColor[line.kind],
                                }}
                              >
                                {n}
                              </Text>
                            ))}
                            <Text
                              style={{
                                ...mono,
                                width: 20,
                                flexShrink: 0,
                                textAlign: "center",
                                color: line.kind === "add" ? c.accentGreen : c.accentRed,
                              }}
                            >
                              {line.kind === "add" ? "+" : line.kind === "del" ? "−" : ""}
                            </Text>
                            <Text
                              style={{
                                ...mono,
                                flex: 1,
                                minWidth: 0,
                                paddingRight: 12,
                                color: c.textPrimary,
                              }}
                            >
                              {line.content}
                              {line.noNewline ? `  ${l.noNewline}` : ""}
                            </Text>
                          </View>
                        )}
                        {notes.map((a, k) => note(a, `n${li}-${k}`))}
                      </React.Fragment>
                    )
                  })}
                </View>
              ))}
          </View>
        )
      })}
    </View>
  )
}
