// Headless state for a media gallery: lightbox navigation by stable item ID
// (survives reorders and removals) and optional multi-selection by stable ID.
// Built on `defineComponent` (@ui-sdk/core) so every renderer shares the same
// boundary, reorder, and selection rules.
import { defineComponent } from "./define.js"

export interface MediaGalleryBehaviorOptions {
  /** Ordered list of stable item IDs currently in the gallery. */
  itemIds: readonly string[]
  /** Whether multi-selection is enabled. Default false. */
  selectable?: boolean
  /** Controlled active lightbox item ID (`null` when closed). */
  activeId?: string | null
  /** Initial active lightbox item ID for uncontrolled usage. */
  defaultActiveId?: string | null
  /** Controlled selected item IDs. */
  selectedIds?: readonly string[]
  /** Initial selected item IDs for uncontrolled usage. */
  defaultSelectedIds?: readonly string[]
  onActiveIdChange?: (id: string | null) => void
  onSelectedIdsChange?: (ids: string[]) => void
}

export interface MediaGalleryBehaviorState {
  activeId: string | null
  selectedIds: string[]
}

export interface MediaGalleryBehaviorApi {
  /** Opens the lightbox on `id` if it exists in `itemIds`. */
  open(id: string): void
  /** Closes the lightbox. */
  close(): void
  /** Steps to the previous photo if not at the first boundary. */
  prev(): void
  /** Steps to the next photo if not at the last boundary. */
  next(): void
  /** Toggles selection for `id` (no-op when `selectable` is false). */
  toggleSelect(id: string): void
  /** Sets selection for `id` explicitly (no-op when `selectable` is false). */
  setSelected(id: string, selected: boolean): void
  /** Selects every item currently in `itemIds` (no-op when `selectable` is false). */
  selectAll(): void
  /** Clears all selected items. */
  clearSelection(): void
}

/** Filters `ids` to unique IDs that exist in `itemIds`, preserving `itemIds` order. */
export function normalizeSelectedIds(
  ids: readonly string[] | undefined,
  itemIds: readonly string[],
): string[] {
  if (!ids || ids.length === 0) return []
  const wanted = new Set(ids)
  return itemIds.filter((id) => wanted.has(id))
}

/** Returns the index of `activeId` in `itemIds`, or `-1` if closed or missing. */
export function activeItemIndex(itemIds: readonly string[], activeId: string | null): number {
  if (activeId == null) return -1
  return itemIds.indexOf(activeId)
}

/** Picks the fallback item ID when `openingId` is removed from `itemIds`. */
export function resolveFocusFallbackId(
  itemIds: readonly string[],
  openingId: string | null,
  openingIndex: number,
): string | null {
  if (openingId != null && itemIds.includes(openingId)) return openingId
  if (itemIds.length === 0) return null
  const clamped = Math.max(0, Math.min(openingIndex, itemIds.length - 1))
  return itemIds[clamped] ?? null
}

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false
  }
  return true
}

export const mediaGallery = defineComponent<
  MediaGalleryBehaviorOptions,
  MediaGalleryBehaviorState,
  MediaGalleryBehaviorApi
>({
  name: "media-gallery",
  options: {
    itemIds: "list",
    selectable: "boolean",
    activeId: "value",
    defaultActiveId: "value",
    selectedIds: "list",
    defaultSelectedIds: "list",
    onActiveIdChange: "callback",
    onSelectedIdsChange: "callback",
  },
  state: (o) => {
    const rawActive = o.activeId !== undefined ? o.activeId : (o.defaultActiveId ?? null)
    const activeId = rawActive != null && o.itemIds.includes(rawActive) ? rawActive : null
    const rawSelected = o.selectedIds !== undefined ? o.selectedIds : o.defaultSelectedIds
    return {
      activeId,
      selectedIds: o.selectable ? normalizeSelectedIds(rawSelected, o.itemIds) : [],
    }
  },
  sync: (o) => {
    const patch: Partial<MediaGalleryBehaviorState> = {}
    if (o.activeId !== undefined) {
      patch.activeId = o.activeId != null && o.itemIds.includes(o.activeId) ? o.activeId : null
    }
    if (!o.selectable) {
      patch.selectedIds = []
    } else if (o.selectedIds !== undefined) {
      patch.selectedIds = normalizeSelectedIds(o.selectedIds, o.itemIds)
    }
    return patch
  },
  api: ({ store, options }) => {
    const setActive = (next: string | null) => {
      const o = options()
      const valid = next != null && o.itemIds.includes(next) ? next : null
      if (store.get().activeId === valid) return
      if (o.activeId === undefined) {
        store.set({ activeId: valid })
      }
      o.onActiveIdChange?.(valid)
    }

    const setSelection = (nextRaw: readonly string[]) => {
      const o = options()
      if (!o.selectable) return
      const next = normalizeSelectedIds(nextRaw, o.itemIds)
      const stored = store.get().selectedIds
      const current = normalizeSelectedIds(stored, o.itemIds)
      const storedChanged = o.selectedIds === undefined && !sameIds(stored, next)
      const visibleChanged = !sameIds(current, next)
      if (!storedChanged && !visibleChanged) return
      if (o.selectedIds === undefined) {
        store.set({ selectedIds: next })
      }
      o.onSelectedIdsChange?.(next)
    }

    return {
      open: (id) => {
        if (!options().itemIds.includes(id)) return
        setActive(id)
      },
      close: () => {
        setActive(null)
      },
      prev: () => {
        const o = options()
        const idx = activeItemIndex(o.itemIds, store.get().activeId)
        if (idx > 0) {
          setActive(o.itemIds[idx - 1] ?? null)
        }
      },
      next: () => {
        const o = options()
        const idx = activeItemIndex(o.itemIds, store.get().activeId)
        if (idx >= 0 && idx < o.itemIds.length - 1) {
          setActive(o.itemIds[idx + 1] ?? null)
        }
      },
      toggleSelect: (id) => {
        const o = options()
        if (!o.selectable || !o.itemIds.includes(id)) return
        const current = normalizeSelectedIds(store.get().selectedIds, o.itemIds)
        const exists = current.includes(id)
        setSelection(exists ? current.filter((x) => x !== id) : [...current, id])
      },
      setSelected: (id, selected) => {
        const o = options()
        if (!o.selectable || !o.itemIds.includes(id)) return
        const current = normalizeSelectedIds(store.get().selectedIds, o.itemIds)
        const exists = current.includes(id)
        if (selected && !exists) setSelection([...current, id])
        else if (!selected && exists) setSelection(current.filter((x) => x !== id))
      },
      selectAll: () => {
        const o = options()
        if (!o.selectable) return
        setSelection(o.itemIds)
      },
      clearSelection: () => {
        setSelection([])
      },
    }
  },
  slots: (slot) => ({
    root: slot({}),
  }),
})
