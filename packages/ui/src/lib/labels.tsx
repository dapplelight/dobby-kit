import { createContext, useContext, useMemo } from "react"

/**
 * The words Dobby Kit's components say by themselves (not text you pass in).
 * English by default; wrap the app once to translate them with any i18n library:
 *
 *   <LabelsProvider labels={{ close: t("close"), search: t("search") }}>
 *
 * A component prop for the same text, where one exists, still wins.
 */
export const defaultLabels = {
  close: "Close",
  somethingWentWrong: "Something went wrong",
  tryAgain: "Try again",
  previousPage: "Previous page",
  nextPage: "Next page",
  theme: "Theme",
  themeLight: "Light",
  themeDark: "Dark",
  themeSystem: "System",
  search: "Search",
  searchPlaceholder: "Search…",
  selectAllRows: "Select all rows",
  noValues: "No values",
  toggleColumns: "Toggle columns",
  savedViews: "Saved views",
  noSavedViews: "No saved views",
  viewName: "View name",
  saveViewPlaceholder: "Save current view as…",
  deleteView: (name: string) => `Delete view ${name}`,
  otherEmoji: "Other emoji",
  otherEmojiPlaceholder: "Other…",
  actions: "Actions",
  upload: "Upload",
  uploading: (file: string) => `Uploading ${file}`,
  noData: "No data.",
  clear: "Clear",
  reset: "Reset",
  columns: "Columns",
  views: "Views",
  save: "Save",
  selectRow: (id: string) => `Select row ${id}`,
  resizeColumn: (id: string) => `Resize column ${id}`,
  filterBy: (column: string) => `Filter ${column}`,
  switchToLight: "Switch to light theme",
  switchToDark: "Switch to dark theme",
  linkToSection: (heading: string) => `Link to ${heading || "this section"}`,
  job: "Job",
  status: "Status",
  attempts: "Attempts",
  progress: "Progress",
  error: "Error",
  retry: "Retry",
  cancel: "Cancel",
  retryItem: (what: string) => `Retry ${what}`,
  cancelItem: (what: string) => `Cancel ${what}`,
  submit: "Submit",
  addItem: "Add",
  removeItem: "Remove",
  chooseOption: "Choose…",
  skipToContent: "Skip to content",
  stageDone: "done",
  stageCurrent: "in progress",
  stageUpcoming: "not started",
  showMore: "Show more",
  showLess: "Show less",
  diffSummary: (files: number, added: number, removed: number) =>
    `${files} ${files === 1 ? "file" : "files"} changed, ${added} ${added === 1 ? "addition" : "additions"} and ${removed} ${removed === 1 ? "deletion" : "deletions"}`,
  diffLineCounts: (added: number, removed: number) => `${added} added, ${removed} removed`,
  diffStatus: { added: "New", deleted: "Deleted", renamed: "Renamed", modified: "Changed" },
  diffAdded: "Added:",
  diffRemoved: "Removed:",
  diffNoNewline: "No newline at end of file",
  copyPath: (path: string) => `Copy ${path}`,
  copied: "Copied",
  traceLabel: "Run timeline",
  traceStep: "Step",
  traceDuration: "Duration",
  traceStarted: "Started",
  traceMeta: "Details",
  traceRunning: "running",
  traceDone: "done",
  traceFailed: "failed",
  traceUnderFloor: "< 0.1s",
  traceHidden: (n: number) => (n === 1 ? "1 step hidden" : `${n} steps hidden`),
  traceEmpty: "No steps yet",
  logLabel: "Log",
  logSearch: "Search log",
  logMatches: (n: number) => (n === 0 ? "No matches" : n === 1 ? "1 match" : `${n} matches`),
  logLive: "Live",
  logPaused: "Paused",
  logEmpty: "Waiting for output…",
  copyLog: "Copy log",
  logCopied: "Copied",
  jumpToLatest: "Jump to latest",
  compareBefore: "Before",
  compareAfter: "After",
  compareHandle: "Comparison position",
  compareSlide: "Slide",
  compareSideBySide: "Side by side",
  compareView: "View",
  screenPhone: "Phone",
  screenTablet: "Tablet",
  screenDesktop: "Desktop",
  openScreen: (title: string) => `Open ${title}`,
  zoomIn: "Zoom in",
  zoomOut: "Zoom out",
  zoomReset: (percent: number) => `Zoom ${percent}%, reset to 100%`,
  pinHint: "Click the image to add a pin",
  pinLabel: (n: number) => `Pin ${n}`,
  pinNoNote: "No note yet",
  qrCodeLabel: "QR code",
  qrDownloadSvg: "Download SVG",
  qrEmptyTitle: "Nothing to encode",
  qrEmptyDescription: "Add a value to generate a QR code.",
  qrErrorTitle: "QR code unavailable",
  qrErrorDetail: "Content exceeds the maximum size for this error-correction level.",
  mediaEmptyTitle: "No photos",
  mediaEmptyDescription: "Photos will appear here when added.",
  mediaImageUnavailable: "Image unavailable",
  mediaSelectedCount: (n: number) => `${n} selected`,
  mediaSelectAll: "Select all",
  mediaSelectItem: (title: string) => `Select ${title}`,
  mediaOpenItem: (title: string) => `Open ${title}`,
  mediaPrevious: "Previous photo",
  mediaNext: "Next photo",
  mediaPosition: (current: number, total: number) => `${current} / ${total}`,
  pickDate: "Pick a date",
  chooseTime: "Choose time",
}

export type Labels = typeof defaultLabels

const LabelsContext = createContext<Labels>(defaultLabels)

export function LabelsProvider({
  labels,
  children,
}: {
  labels: Partial<Labels>
  children: React.ReactNode
}) {
  const parent = useContext(LabelsContext)
  const value = useMemo(() => ({ ...parent, ...labels }), [parent, labels])
  return <LabelsContext.Provider value={value}>{children}</LabelsContext.Provider>
}

export function useLabels(): Labels {
  return useContext(LabelsContext)
}
