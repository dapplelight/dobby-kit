/**
 * This oracle owns `@dobbykit/native`'s toast store (`toast.show`, `toast.dismiss`,
 * `getToasts`, `subscribeToasts`): arbitrary show/dismiss sequences must match an independent
 * ordered-list model, dismissing an unknown or already-dismissed ID is a safe no-op, and
 * subscribers are notified on every state change and never after unsubscribing.
 * Owns: packages/native/src/toast-store.ts#toast,
 *   packages/native/src/toast-store.ts#getToasts,
 *   packages/native/src/toast-store.ts#subscribeToasts
 *
 * Authority: `packages/native/src/toast-store.ts`.
 */

import assert from "node:assert/strict"
import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { getToasts, subscribeToasts, toast } from "../packages/native/src/toast-store.ts"

type ToastAction =
  | { kind: "show"; title: string }
  | { kind: "dismiss-idx"; idx: number }
  | { kind: "dismiss-unknown" }

type ToastHistory = { actions: ToastAction[] }

oracleProperty<ToastHistory, ToastHistory, { ok: true }>({
  id: "native-toast/show, dismiss, and subscriber notifications match model",
  owns: [
    "packages/native/src/toast-store.ts#toast",
    "packages/native/src/toast-store.ts#getToasts",
    "packages/native/src/toast-store.ts#subscribeToasts",
  ],
  law: {
    statement:
      "toast.show and toast.dismiss maintain an exact ordered list of active toast IDs, unknown dismissals are safe no-ops, and subscribers fire only while subscribed.",
    authority: "packages/native/src/toast-store.ts",
    limits: "Uses duration: 0 to disable auto-dismiss timers for deterministic state checks.",
  },
  histories: {
    arbitrary: fc.record({
      actions: fc.array(
        fc.oneof(
          fc.record({
            kind: fc.constant("show" as const),
            title: fc.constantFrom("Saved", "Error", "Copied", "Synced"),
          }),
          fc.record({
            kind: fc.constant("dismiss-idx" as const),
            idx: fc.integer({ min: 0, max: 5 }),
          }),
          fc.record({ kind: fc.constant("dismiss-unknown" as const) }),
        ),
        { minLength: 1, maxLength: 15 },
      ),
    }),
    states: ["has-dismiss", "has-unknown", "show-only"],
    measured: [],
    runs: 80,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "show then dismiss unknown then dismiss active",
        enters: ["has-dismiss", "has-unknown"],
        build: () => ({
          actions: [
            { kind: "show", title: "Saved" },
            { kind: "dismiss-unknown" },
            { kind: "dismiss-idx", idx: 0 },
          ],
        }),
      },
      {
        name: "show only",
        enters: ["show-only"],
        build: () => ({ actions: [{ kind: "show", title: "Copied" }] }),
      },
    ],
  },
  resolve: (h) => h,
  model: () => ({ ok: true }),
  reached: (h) => [
    ...(h.actions.some((a) => a.kind === "dismiss-idx") ? ["has-dismiss"] : []),
    ...(h.actions.some((a) => a.kind === "dismiss-unknown") ? ["has-unknown"] : []),
    ...(h.actions.every((a) => a.kind === "show") ? ["show-only"] : []),
  ],
  driver: (h, observe) => {
    // Clear any lingering toasts before starting
    for (const t of [...getToasts()]) toast.dismiss(t.id)
    const modelIds: string[] = []
    let notifications = 0
    let expectedNotifications = 0
    const unsub = subscribeToasts(() => {
      notifications++
    })
    let issue: string | null = null
    try {
      for (const a of h.actions) {
        if (a.kind === "show") {
          const id = toast.show(a.title, { duration: Number.POSITIVE_INFINITY })
          modelIds.push(id)
          expectedNotifications++
        } else if (a.kind === "dismiss-unknown") {
          toast.dismiss("nonexistent-toast-id")
        } else if (modelIds.length > 0) {
          const index = a.idx % modelIds.length
          const target = modelIds[index]
          assert(target !== undefined, "dismiss index must identify a model toast")
          modelIds.splice(index, 1)
          toast.dismiss(target)
          expectedNotifications++
        }
        const liveIds = getToasts().map((t) => t.id)
        if (JSON.stringify(liveIds) !== JSON.stringify(modelIds)) {
          issue = `liveIds=${JSON.stringify(liveIds)} modelIds=${JSON.stringify(modelIds)}`
          break
        }
      }
      unsub()
      const beforeAfterUnsub = notifications
      const extraId = toast.show("After unsub", { duration: Number.POSITIVE_INFINITY })
      toast.dismiss(extraId)
      if (notifications !== beforeAfterUnsub) {
        issue = "subscriber notified after unsubscribe"
      }
      if (!issue && notifications < expectedNotifications) {
        issue = `notifications=${notifications} < expected=${expectedNotifications}`
      }
      observe("toast", { issue })
    } finally {
      for (const t of [...getToasts()]) toast.dismiss(t.id)
    }
  },
  check: (_h, obs) => {
    const actual = obs.find((o) => o.checkpoint === "toast")?.value as
      | { issue: string | null }
      | undefined
    if (!actual) return violation("toast", "missing observation", "toast store state machine")
    if (actual.issue) return violation("toast", actual.issue, "toast store state machine")
    return pass
  },
  calibrations: [
    {
      name: "stale toast after dismiss detected",
      law: "toast store state machine",
      history: { constructed: "show only" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "toast" ? { ...o, value: { issue: 'liveIds=["t1"] modelIds=[]' } } : o,
        ),
    },
  ],
})
