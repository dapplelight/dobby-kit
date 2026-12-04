// The bottom-sheet look shared by Dialog, Popover, Select and DropdownMenu. UI SDK picks
// the presentation (`presentation="sheet" | "auto"`) and moves the sheet; these classes only
// dress it, keyed on `data-presentation="sheet"`, and cancel the desktop placement, width and
// motion classes. They are `data-[presentation=sheet]:` variants, so the desktop look is
// untouched and a caller's own classes still win on desktop.

/** Size, edge and surface of the sheet. Content-height when short, scrolls when tall. */
export const SHEET_SURFACE =
  "data-[presentation=sheet]:left-0 data-[presentation=sheet]:m-0 data-[presentation=sheet]:max-h-[calc(100dvh-6rem)] data-[presentation=sheet]:w-full data-[presentation=sheet]:max-w-none data-[presentation=sheet]:translate-none data-[presentation=sheet]:animate-none data-[presentation=sheet]:rounded-t-xl data-[presentation=sheet]:rounded-b-none data-[presentation=sheet]:border-0 data-[presentation=sheet]:border-t data-[presentation=sheet]:border-border-default data-[presentation=sheet]:bg-bg-surface data-[presentation=sheet]:shadow-none data-[presentation=sheet]:ring-0 data-[presentation=sheet]:overflow-y-auto data-[presentation=sheet]:overscroll-contain sm:data-[presentation=sheet]:max-w-none"

/** Safe-area padding at the bottom, on top of the content's own padding (1 = p-4, 0.25 = p-1). */
export const sheetPadding = (p: 0.25 | 1) =>
  p === 1
    ? "data-[presentation=sheet]:pb-[calc(1rem+env(safe-area-inset-bottom))]"
    : "data-[presentation=sheet]:pb-[calc(0.25rem+env(safe-area-inset-bottom))]"

/** The decorative drag handle, 96×4, drawn as a pseudo-element so it is not in the tree. */
export const SHEET_HANDLE =
  "data-[presentation=sheet]:flex data-[presentation=sheet]:flex-col data-[presentation=sheet]:before:mx-auto data-[presentation=sheet]:before:mb-3 data-[presentation=sheet]:before:h-1 data-[presentation=sheet]:before:w-24 data-[presentation=sheet]:before:shrink-0 data-[presentation=sheet]:before:rounded-full data-[presentation=sheet]:before:bg-muted data-[presentation=sheet]:before:content-['']"

/** What the page dims to behind a popover, menu or select sheet (Dialog has a backdrop part). */
export const SHEET_DIM =
  "data-[presentation=sheet]:[--sheet-backdrop:rgb(0_0_0/0.1)] data-[presentation=sheet]:backdrop:backdrop-blur-xs"
