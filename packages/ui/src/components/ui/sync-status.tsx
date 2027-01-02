"use client"

// Calm peer-to-peer / local-first sync status indicator using generic dobby.css tokens.
// `local`, `idle`, `unreachable`, and `unpaired` stay neutral (`bg-bg-elevated` / `text-text-muted`,
// never amber/red); `waiting` and `conflict` use amber (`accent-amber`);
// `outdated` uses red (`accent-red`). Always renders icon + text.
import {
  AlertCircle,
  AlertTriangle,
  Check,
  Clock,
  HardDrive,
  RefreshCw,
  Unlink,
  WifiOff,
} from "lucide-react"
import type * as React from "react"
import { cn } from "../../lib/utils.js"

type SyncState =
  | "local"
  | "idle"
  | "syncing"
  | "waiting"
  | "conflict"
  | "unreachable"
  | "outdated"
  | "unpaired"

type SyncTone = "neutral" | "active" | "warn" | "danger"

interface SyncStatusProps extends Omit<React.ComponentProps<"div">, "children"> {
  state: SyncState
  /** Last completed sync timestamp (formatted string, `Date`, or epoch ms). */
  lastSyncedAt?: string | Date | number | null
  /** Count of pending local changes waiting to sync. */
  pending?: number
  /** Progress percentage (0–100) while `state === "syncing"`. */
  progress?: number
  /** Optional action callback (e.g. retry, resolve conflicts, pair, or update). */
  onAction?: () => void
  /** Label for the action button (falls back to a state-appropriate default). */
  actionLabel?: string
  /** Override the primary status text. */
  label?: string
  /** Compact inline chip vs full-width status bar. Default `"inline"`. */
  variant?: "inline" | "bar"
}

interface StateMeta {
  tone: SyncTone
  label: string
  actionLabel: string
  Icon: React.ComponentType<React.SVGProps<SVGSVGElement>>
  spin?: boolean
}

const STATE_META: Record<SyncState, StateMeta> = {
  local: {
    tone: "neutral",
    label: "Local only",
    actionLabel: "Set up sync",
    Icon: HardDrive,
  },
  idle: {
    tone: "neutral",
    label: "Synced",
    actionLabel: "Sync now",
    Icon: Check,
  },
  syncing: {
    tone: "active",
    label: "Syncing",
    actionLabel: "Details",
    Icon: RefreshCw,
    spin: true,
  },
  waiting: {
    tone: "warn",
    label: "Waiting to sync",
    actionLabel: "Sync now",
    Icon: Clock,
  },
  conflict: {
    tone: "warn",
    label: "Sync conflict",
    actionLabel: "Resolve",
    Icon: AlertTriangle,
  },
  unreachable: {
    tone: "neutral",
    label: "Peer offline",
    actionLabel: "Retry",
    Icon: WifiOff,
  },
  outdated: {
    tone: "danger",
    label: "Update required",
    actionLabel: "Update",
    Icon: AlertCircle,
  },
  unpaired: {
    tone: "neutral",
    label: "Not paired",
    actionLabel: "Pair device",
    Icon: Unlink,
  },
}

const TONE_CLASSES: Record<SyncTone, string> = {
  neutral: "border-border-default bg-bg-elevated text-text-muted",
  active: "border-accent-green/30 bg-accent-green-subtle text-accent-green",
  warn: "border-accent-amber/30 bg-accent-amber-subtle text-accent-amber",
  danger: "border-accent-red/30 bg-accent-red-subtle text-accent-red",
}

function formatSyncTimestamp(ts: string | Date | number | null | undefined): string | null {
  if (ts == null) return null
  if (typeof ts === "string") return ts.trim() || null
  const date = ts instanceof Date ? ts : new Date(ts)
  if (Number.isNaN(date.getTime())) return null
  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
  }).format(date)
}

function SyncStatus({
  state,
  lastSyncedAt,
  pending,
  progress,
  onAction,
  actionLabel,
  label,
  variant = "inline",
  className,
  ...props
}: SyncStatusProps) {
  const meta = STATE_META[state]
  const Icon = meta.Icon
  const formattedTime = formatSyncTimestamp(lastSyncedAt)
  const clampedProgress =
    state === "syncing" && typeof progress === "number" && Number.isFinite(progress)
      ? Math.round(Math.min(100, Math.max(0, progress)))
      : null

  const details: string[] = []
  if (clampedProgress !== null) details.push(`${clampedProgress}%`)
  if (typeof pending === "number" && pending > 0) details.push(`${pending} pending`)
  if (formattedTime && state !== "local" && state !== "unpaired") {
    details.push(formattedTime)
  }

  return (
    <div
      data-slot="sync-status"
      data-state={state}
      data-tone={meta.tone}
      data-variant={variant}
      role="status"
      aria-live="polite"
      className={cn(
        "inline-flex items-center gap-2 border text-xs font-medium",
        variant === "bar"
          ? "flex w-full justify-between rounded-lg px-3 py-2"
          : "rounded-full px-2.5 py-1",
        TONE_CLASSES[meta.tone],
        className,
      )}
      {...props}
    >
      <span className="inline-flex min-w-0 items-center gap-1.5">
        <Icon
          aria-hidden="true"
          className={cn(
            "size-3.5 shrink-0",
            meta.spin && "animate-spin motion-reduce:animate-none",
          )}
        />
        <span data-slot="sync-status-label" className="truncate">
          {label ?? meta.label}
        </span>
        {details.length > 0 && (
          <span
            data-slot="sync-status-meta"
            className="truncate font-normal opacity-80 tabular-nums"
          >
            · {details.join(" · ")}
          </span>
        )}
      </span>

      {onAction && (
        <button
          type="button"
          data-slot="sync-status-action"
          onClick={onAction}
          className="shrink-0 rounded px-1.5 py-0.5 text-xs font-semibold underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {actionLabel ?? meta.actionLabel}
        </button>
      )}
    </div>
  )
}

export { type SyncState, SyncStatus, type SyncStatusProps, type SyncTone }
