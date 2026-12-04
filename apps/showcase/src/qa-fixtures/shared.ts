import type { ReactNode } from "react"
import type { QaId } from "../qa-items"

/** What every QA fixture group exports: id -> a render function with static, offline data. */
export type Fixtures = Partial<Record<QaId, () => ReactNode>>

const params = new URLSearchParams(location.search)

/** `?motion=1`: qa.html is not frozen, for the specimen video. Stills never set it. */
export const QA_MOTION = params.has("motion")

/** `?variant=`: a prop-driven state that cannot sit beside the default one (a popup, a full page). */
export const QA_VARIANT = params.get("variant")

/** `?load=`: how a fixture's reads behave, for screens that fetch for themselves. */
export const QA_LOAD = params.get("load")

declare global {
  interface Window {
    /** Set by a specimen state (scripts/qa/states.ts) before it presses something. */
    __qaOutcome?: "pending" | "fail" | "refuse"
  }
}

/**
 * What every fixture action replies: `value`, unless a state asked for a reply that never comes,
 * a refusal by error, or a plain `false`.
 */
export async function answer<T = undefined>(value?: T): Promise<T> {
  const outcome = window.__qaOutcome
  if (outcome === "pending") await new Promise(() => {})
  if (outcome === "fail") throw new Error("The server did not answer. Try again.")
  return (outcome === "refuse" ? false : value) as T
}

const holds: Promise<void>[] = []

/** Keeps qa.html from reporting ready until `done` is true, checked each frame. Call from an effect. */
export function holdReady(done: () => boolean) {
  holds.push(
    new Promise<void>((resolve) => {
      const check = () => (done() ? resolve() : void requestAnimationFrame(check))
      requestAnimationFrame(check)
    }),
  )
}

export const held = () => Promise.all(holds)

/** The fixed clock for every fixture and for `Date` itself (qa.tsx freezes it). */
export const QA_NOW_ISO = "2026-01-15T10:00:00.000Z"
export const QA_NOW = Date.parse(QA_NOW_ISO)

/** An ISO time `minutes` before the fixed clock, so fixtures stay relative to it. */
export const minutesAgo = (minutes: number) => new Date(QA_NOW - minutes * 60_000).toISOString()
