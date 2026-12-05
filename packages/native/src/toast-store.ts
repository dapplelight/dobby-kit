export interface ToastOptions {
  id?: string
  description?: string
  /** Milliseconds; Infinity keeps the toast until dismissed. */
  duration?: number
  action?: { label: string; onClick: () => unknown }
  onDismiss?: () => void
}
export interface ToastEntry extends ToastOptions {
  id: string
  message: string
}
let entries: readonly ToastEntry[] = []
let sequence = 0
const listeners = new Set<() => void>()
const timers = new Map<string, ReturnType<typeof setTimeout>>()
const emit = () => {
  for (const listener of listeners) listener()
}
export const getToasts = () => entries
export function subscribeToasts(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
function dismiss(id?: string) {
  const removed = entries.filter((item) => id === undefined || item.id === id)
  for (const item of removed) {
    clearTimeout(timers.get(item.id))
    timers.delete(item.id)
  }
  entries = entries.filter((item) => !removed.includes(item))
  emit()
  for (const item of removed) item.onDismiss?.()
}
function show(message: string, options: ToastOptions = {}) {
  const id = options.id ?? `toast-${++sequence}`
  clearTimeout(timers.get(id))
  timers.delete(id)
  entries = [...entries.filter((item) => item.id !== id), { ...options, id, message }]
  const duration = options.duration ?? 5000
  if (Number.isFinite(duration))
    timers.set(
      id,
      setTimeout(() => dismiss(id), Math.max(0, duration)),
    )
  emit()
  return id
}
/** Mount one Toaster near the app root. Reusing an id replaces its message and timer. */
export const toast = Object.assign(show, { show, dismiss })
