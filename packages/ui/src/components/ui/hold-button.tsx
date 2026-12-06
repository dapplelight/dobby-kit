"use client"

// Hold to confirm a big action ("Hold to delete project") without a dialog.
// Press and hold with a mouse, a finger, or Space / Enter: a fill runs across
// the button over `holdMs`. Let go early and it drains back and nothing runs.
// When it completes, `onConfirm` runs once and the button shows `doneLabel`
// with a check that pops in. The behaviour (state, timing, onConfirm) is the
// shared `holdButton` definition in behaviors/hold.ts, which kit-native draws
// too; UI SDK `bindHold` only feeds it pointer and key input here and sets
// `--hold-delay`. The fill is plain CSS on top.
// Reduced motion keeps the fill (it says how long to hold) and turns the pop
// and the drain off. Remount it (change its `key`) to arm it again.
import { bindHold } from "@ui-sdk/core"
import * as React from "react"

import { HOLD_MS, holdButton } from "../../behaviors/hold.js"
import { cn } from "../../lib/utils.js"

type HoldButtonTone = "danger" | "default"
type HoldButtonSize = "sm" | "md" | "lg"

interface HoldButtonProps
  extends Omit<React.ComponentProps<"button">, "children" | "onClick" | "type"> {
  /** The label at rest, like "Hold to delete". */
  children: React.ReactNode
  /** Runs once, when a press lasts `holdMs`. */
  onConfirm?: () => void
  /** How long to hold, in milliseconds. Default 1200. */
  holdMs?: number
  /** `danger` (default) for destructive actions, `default` for the rest. */
  tone?: HoldButtonTone
  /** Default `md`. */
  size?: HoldButtonSize
  /** Shown while held. Default "Keep holding…". */
  holdingLabel?: React.ReactNode
  /** Shown once confirmed. Default "Done". */
  doneLabel?: React.ReactNode
  /** An icon before the label. */
  icon?: React.ReactNode
}

const SIZE: Record<HoldButtonSize, string> = {
  sm: "h-8 gap-1.5 rounded-md px-3 text-[13px]",
  md: "h-10 gap-2 rounded-lg px-4 text-sm",
  lg: "h-12 gap-2 rounded-xl px-5 text-[15px]",
}

function CheckIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
      <path
        d="m5 12.5 4.5 4.5L19 7.5"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function HoldButton({
  children,
  onConfirm,
  holdMs = HOLD_MS,
  tone = "danger",
  size = "md",
  holdingLabel = "Keep holding…",
  doneLabel = "Done",
  icon,
  disabled,
  className,
  ...props
}: HoldButtonProps) {
  const ref = React.useRef<HTMLButtonElement>(null)
  const id = React.useId()
  const [hold] = React.useState(() => holdButton({ id, holdMs, disabled, onConfirm }))
  const state = React.useSyncExternalStore(hold.subscribe, hold.get, hold.get)
  const done = state.done

  React.useEffect(() => {
    hold.setOptions({ id, holdMs, disabled, onConfirm })
  })
  React.useEffect(
    () => () => {
      hold.api.release()
      hold.destroy()
    },
    [hold],
  )

  React.useEffect(() => {
    if (!ref.current) return
    // ponytail: bindHold keeps its own (no-op) timer beside the definition's; a
    // DOM-only input binder without timing would drop it.
    const unbind = bindHold(ref.current, {
      delay: holdMs,
      disabled: () => hold.get().done || hold.get().disabled,
      onPress: () => hold.api.press(),
      onEnd: () => hold.api.release(),
      onHold: () => false,
    })
    return () => {
      unbind()
      hold.api.release()
    }
  }, [hold, holdMs])

  const root = hold.part("root").attrs
  const danger = tone === "danger"
  return (
    <button
      ref={ref}
      type="button"
      data-slot="hold-button"
      data-tone={tone}
      data-size={size}
      data-holding={root["data-holding"]}
      data-done={root["data-done"]}
      disabled={disabled}
      aria-description={root["aria-description"]}
      className={cn(
        "group/hold relative isolate inline-flex max-w-full shrink-0 select-none items-center justify-center overflow-hidden border font-medium whitespace-nowrap outline-none [touch-action:manipulation]",
        "transition-[scale,background-color,border-color,color,box-shadow] duration-150 ease-out active:scale-[.97]",
        "focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50",
        SIZE[size],
        danger
          ? "border-destructive/30 bg-bg-base text-destructive hover:border-destructive/50 hover:bg-destructive/5 focus-visible:ring-destructive/30"
          : "border-border bg-bg-base text-text-primary hover:bg-bg-elevated",
        done &&
          (danger
            ? "border-destructive bg-destructive text-bg-base hover:border-destructive hover:bg-destructive"
            : "border-primary bg-primary text-primary-foreground hover:bg-primary"),
        className,
      )}
      {...props}
    >
      {/* The fill: runs linear over --hold-delay while held (kept under
          reduced motion, `!` beats the global cut), drains fast on release. */}
      <span
        aria-hidden="true"
        data-slot="hold-button-fill"
        className={cn(
          "absolute inset-0 -z-10 origin-left scale-x-0 transition-[scale] duration-300 ease-out",
          "group-data-holding/hold:scale-x-100 group-data-holding/hold:ease-linear group-data-holding/hold:duration-(--hold-delay)!",
          danger ? "bg-destructive/15" : "bg-primary/15",
          done && "hidden",
        )}
      />
      {done ? (
        <span
          key="done"
          className="inline-flex items-center gap-1.5 transition-[opacity,scale] duration-200 ease-out starting:scale-90 starting:opacity-0"
        >
          <CheckIcon className="size-4 transition-[scale] delay-75 duration-300 ease-[cubic-bezier(.3,1.6,.5,1)] starting:scale-0" />
          <span aria-live="polite">{doneLabel}</span>
        </span>
      ) : (
        <>
          {icon && <span className="shrink-0 [&_svg]:size-4">{icon}</span>}
          <span className="min-w-0 truncate group-data-holding/hold:hidden">{children}</span>
          <span aria-hidden="true" className="hidden group-data-holding/hold:inline">
            {holdingLabel}
          </span>
        </>
      )}
    </button>
  )
}

export { HOLD_MS, HoldButton, type HoldButtonProps, type HoldButtonSize, type HoldButtonTone }
