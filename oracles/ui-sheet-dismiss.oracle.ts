/**
 * This oracle owns when a UI SDK sheet (the phone presentation of `@dobbykit/ui` dialogs, comboboxes
 * and drawers) dismisses itself. Every sheet driver, pointer and scroll snap, feeds input into one pure
 * reducer, `next(state, event, config)` in `@ui-sdk/core`'s motion machine, and executes the effects it
 * returns; a `dismiss` effect with reason "swipe" is what closes the popup. These laws pin that decision.
 * Owns: @ui-sdk/core dist/foundation/motion/machine.js#next (with content-scroll.js#contentScroll and
 *   physics.js#sheetPhysics, as wired by dist/foundation/popups/sheet.js)
 *
 * Laws:
 * 1. `content scroll never dismisses`: on a sheet resting at its largest snap point, a touch gesture
 *    whose scroll area never reports being at its top only scrolls the content: no move, settle,
 *    dismiss or attempt-dismiss effect, whatever the moves and release velocity.
 * 2. `only a deliberate drag dismisses`: a tap (movement under the slop) has no effect at all; a drag
 *    on the sheet dismisses only when it is dismissible and released either past half its smallest
 *    snap extent or with a downward finger velocity of at least `minFlingVelocity`; a slow release
 *    past that half-way line always dismisses.
 * 3. `a tap during the open never dismisses`: while the open spring runs the sheet is "settling"
 *    with no resting snap point; it rests only after `settled`, and a tap at rest does nothing. A
 *    still tap DURING the open catches the sheet wherever the spring is and lets it go on to the
 *    snap point it was opening to; it never dismisses (upstream #2001, patched in).
 * 4. `only a gesture's rest near closed dismisses`: the scroll-snap driver reports `rest` with
 *    whether a finger or wheel drove the scroll. A dismissible sheet dismisses on a rest under 1px
 *    only when a gesture drove it; a script scroll (Playwright scroll-into-view, focus) never
 *    dismisses and keeps the snap point the sheet rested on (patches/@ui-sdk%2Fcore@0.1.0-beta.2.patch).
 *
 * Authority: `@ui-sdk/core` (dapplelight/ui-sdk) packages/core/src/foundation/motion/machine.ts and
 *   content-scroll.ts. The reducer is not in `@ui-sdk/core`'s public exports, so this deep-imports the
 *   installed dist file, as the server and db oracles do for hono and drizzle.
 */

import { oracleProperty, pass, violation } from "@tanstack/oracles"
import fc from "fast-check"
import { contentScroll } from "../packages/ui/node_modules/@ui-sdk/core/dist/foundation/motion/content-scroll.js"
import {
  currentMotion,
  initialState,
  next,
  type SheetConfig,
  type SheetEffect,
  type SheetEvent,
  type SheetState,
} from "../packages/ui/node_modules/@ui-sdk/core/dist/foundation/motion/machine.js"
import { sheetPhysics } from "../packages/ui/node_modules/@ui-sdk/core/dist/foundation/motion/physics.js"

const physics = sheetPhysics.ios

function config(extents: number[], dismissible: boolean): SheetConfig {
  return {
    snapPoints: extents.map((extent, i) => ({ id: `p${i}`, extent })),
    dimension: 740,
    dismissible,
    expandOnScroll: true,
    physics,
    contentScroll,
  }
}

// Ascending, distinct snap extents within a 740px phone screen.
const extentsArb = fc
  .uniqueArray(fc.integer({ min: 80, max: 700 }), { minLength: 1, maxLength: 3 })
  .map(
    (xs) => [...xs].sort((a, b) => a - b),
    // A sorted list is already a valid draw, so constructed histories can shrink.
    (v) => {
      if (!Array.isArray(v)) throw new Error("not snap extents")
      return v as number[]
    },
  )

type Run = { effects: SheetEffect[]; states: SheetState[] }

function replay(start: SheetState, events: SheetEvent[], cfg: SheetConfig): Run {
  let state = start
  const effects: SheetEffect[] = []
  const states: SheetState[] = []
  for (const event of events) {
    const result = next(state, event, cfg)
    state = result.state
    effects.push(...result.effects)
    states.push(state)
  }
  return { effects, states }
}

type Move = { dx: number; dy: number; atEnd: boolean }

// A touch at (200, 400), then each move offset from the previous one, then a release at `velocity` px/ms.
function gesture(moves: Move[], velocity: number, scroll: "content" | "none"): SheetEvent[] {
  let x = 200
  let y = 400
  let time = 0
  const events: SheetEvent[] = [{ type: "down", time, x, y, pointer: "touch" }]
  for (const m of moves) {
    x += m.dx
    y += m.dy
    time += 16
    events.push({
      type: "move",
      time,
      x,
      y,
      scroll: scroll === "content" ? { atStart: false, atEnd: m.atEnd } : null,
    })
  }
  events.push({ type: "up", time: time + 16, velocity })
  return events
}

const moveArb = fc.record({
  dx: fc.integer({ min: -30, max: 30 }),
  dy: fc.integer({ min: -120, max: 120 }),
  atEnd: fc.boolean(),
})
const velocityArb = fc.double({ min: -6, max: 6, noNaN: true })

// ── Law 1: a scroll of the sheet's content never dismisses it ───────────────

type ScrollHistory = { extents: number[]; dismissible: boolean; moves: Move[]; velocity: number }

function runScroll(h: ScrollHistory) {
  const cfg = config(h.extents, h.dismissible)
  const largest = h.extents.length - 1
  return replay(
    initialState(h.extents[largest], largest),
    gesture(h.moves, h.velocity, "content"),
    cfg,
  )
}

oracleProperty<ScrollHistory, ScrollHistory, { ok: true }>({
  id: "ui-sheet-dismiss/content scroll never dismisses",
  owns: ["@ui-sdk/core/dist/foundation/motion/machine.js#next"],
  law: {
    statement:
      "On a sheet at its largest snap point, a touch gesture whose scroll area is never at its top only scrolls content: no move, settle, dismiss or attempt-dismiss effect.",
    authority: "@ui-sdk/core motion/machine.ts + motion/content-scroll.ts",
    limits:
      "Pointer-driver input model; 1-3 snap points, up to 12 moves of ±120px, release velocity ±6 px/ms.",
  },
  histories: {
    arbitrary: fc.record({
      extents: extentsArb,
      dismissible: fc.boolean(),
      moves: fc.array(moveArb, { maxLength: 12 }),
      velocity: velocityArb,
    }),
    states: ["scrolling", "pending", "idle"],
    measured: [],
    runs: 200,
    fixedSeeds: [20261209],
    constructed: [
      {
        name: "hard downward fling on scrolled content",
        enters: ["scrolling"],
        build: () => ({
          extents: [740 - 60],
          dismissible: true,
          moves: [
            { dx: 0, dy: 60, atEnd: false },
            { dx: 0, dy: 120, atEnd: false },
            { dx: 0, dy: 120, atEnd: false },
          ],
          velocity: 6,
        }),
      },
      {
        name: "tap on a list",
        enters: ["pending"],
        build: () => ({ extents: [300, 680], dismissible: true, moves: [], velocity: 0 }),
      },
      {
        name: "sideways swipe",
        enters: ["idle"],
        build: () => ({
          extents: [680],
          dismissible: true,
          moves: [
            { dx: 30, dy: 5, atEnd: false },
            { dx: 0, dy: 120, atEnd: false },
          ],
          velocity: 3,
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: () => ({ ok: true }),
  reached: (h) => {
    const phases = runScroll(h).states.map((s) => s.phase)
    return [
      phases.includes("scrolling") ? "scrolling" : phases.at(-2) === "pending" ? "pending" : "idle",
    ]
  },
  driver: (h, observe) => {
    observe(
      "effects",
      runScroll(h).effects.map((e) => e.type),
    )
  },
  check: (_h, obs) => {
    const types = obs.find((o) => o.checkpoint === "effects")?.value as string[] | undefined
    if (!types) return violation("effects", "missing observation", "content scroll never dismisses")
    const sheetEffects = types.filter((t) => t !== "scroll" && t !== "fling-scroll")
    if (sheetEffects.length > 0) {
      return violation("effects", sheetEffects.join(","), "content scroll never dismisses", {
        types,
      })
    }
    return pass
  },
  calibrations: [
    {
      name: "a dismiss from a content scroll is caught",
      law: "content scroll never dismisses",
      history: { constructed: "hard downward fling on scrolled content" },
      corrupt: (t) =>
        t.map((o) => (o.checkpoint === "effects" ? { ...o, value: ["settle", "dismiss"] } : o)),
    },
  ],
})

// ── Law 2: only a deliberate drag on the sheet dismisses it ──────────────────

type DragHistory = {
  extents: number[]
  dismissible: boolean
  restIndex: number
  moves: Move[]
  velocity: number
}

function runDrag(h: DragHistory) {
  const cfg = config(h.extents, h.dismissible)
  const index = Math.min(h.restIndex, h.extents.length - 1)
  const events = gesture(h.moves, h.velocity, "none")
  const run = replay(initialState(h.extents[index], index), events, cfg)
  const beforeUp = run.states.at(-2) as SheetState
  return { ...run, beforeUp }
}

oracleProperty<DragHistory, DragHistory, { ok: true }>({
  id: "ui-sheet-dismiss/only a deliberate drag dismisses",
  owns: ["@ui-sdk/core/dist/foundation/motion/machine.js#next"],
  law: {
    statement:
      "A tap has no effect. A drag dismisses only a dismissible sheet, and only when released at or past half its smallest snap extent or with downward velocity >= minFlingVelocity; a slow release past half-way always dismisses. A non-dismissible sheet never emits dismiss.",
    authority: "@ui-sdk/core motion/machine.ts#onUp + motion/projection.ts#chooseSnapTarget",
    limits: "iOS physics preset; drags with no scroll area under the finger.",
  },
  histories: {
    arbitrary: fc.record({
      extents: extentsArb,
      dismissible: fc.boolean(),
      restIndex: fc.integer({ min: 0, max: 2 }),
      moves: fc.array(moveArb, { maxLength: 10 }),
      velocity: velocityArb,
    }),
    states: ["tap", "dragged", "dismissed"],
    measured: [],
    runs: 300,
    fixedSeeds: [20261209],
    constructed: [
      {
        name: "tap",
        enters: ["tap"],
        build: () => ({
          extents: [400],
          dismissible: true,
          restIndex: 0,
          moves: [{ dx: 3, dy: 5, atEnd: false }],
          velocity: 0,
        }),
      },
      {
        name: "slow drag past half-way",
        enters: ["dismissed"],
        build: () => ({
          extents: [400],
          dismissible: true,
          restIndex: 0,
          moves: [
            { dx: 0, dy: 120, atEnd: false },
            { dx: 0, dy: 120, atEnd: false },
          ],
          velocity: 0.1,
        }),
      },
      {
        name: "short drag springs back",
        enters: ["dragged"],
        build: () => ({
          extents: [400],
          dismissible: true,
          restIndex: 0,
          moves: [{ dx: 0, dy: 60, atEnd: false }],
          velocity: 0.1,
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: () => ({ ok: true }),
  reached: (h) => {
    const run = runDrag(h)
    if (run.effects.some((e) => e.type === "dismiss")) return ["dismissed"]
    return [run.states.some((s) => s.phase === "dragging") ? "dragged" : "tap"]
  },
  driver: (h, observe) => {
    const run = runDrag(h)
    observe("release", {
      dragged: run.states.some((s) => s.phase === "dragging"),
      extent: run.beforeUp.extent,
      effects: run.effects.map((e) => e.type),
    })
  },
  check: (h, obs) => {
    const law = "only a deliberate drag dismisses"
    const r = obs.find((o) => o.checkpoint === "release")?.value as
      | { dragged: boolean; extent: number; effects: string[] }
      | undefined
    if (!r) return violation("release", "missing observation", law)
    if (!r.dragged) {
      return r.effects.length === 0
        ? pass
        : violation("release", `tap emitted ${r.effects}`, law, r)
    }
    const dismissed = r.effects.includes("dismiss")
    const pastHalf = r.extent <= h.extents[0] / 2
    if (dismissed && !h.dismissible) {
      return violation("release", "non-dismissible sheet dismissed", law, r)
    }
    if (dismissed && !pastHalf && h.velocity < physics.minFlingVelocity) {
      return violation("release", "dismissed without threshold or fling", law, r)
    }
    if (
      h.dismissible &&
      pastHalf &&
      Math.abs(h.velocity) < physics.minFlingVelocity &&
      !dismissed
    ) {
      return violation("release", "slow release past half-way kept the sheet open", law, r)
    }
    return pass
  },
  calibrations: [
    {
      name: "a tap that dismisses is caught",
      law: "only a deliberate drag dismisses",
      history: { constructed: "tap" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "release"
            ? { ...o, value: { dragged: false, extent: 400, effects: ["dismiss"] } }
            : o,
        ),
    },
    {
      name: "a short drag that dismisses is caught",
      law: "only a deliberate drag dismisses",
      history: { constructed: "short drag springs back" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "release"
            ? { ...o, value: { dragged: true, extent: 340, effects: ["settle", "dismiss"] } }
            : o,
        ),
    },
  ],
})

// ── Law 3: a tap during the open lets it open; it never dismisses ─────────────

type OpenHistory = { extents: number[]; target: number; tapAt: number }

// Opens a closed sheet the way the pointer driver does (`snap-to` from closed), then taps at `tapAt` ms
// (or after `settled` when tapAt < 0) with no movement and no release velocity.
function runOpen(h: OpenHistory) {
  const cfg = config(h.extents, true)
  const target = Math.min(h.target, h.extents.length - 1)
  const open = next(
    initialState(0, -1),
    { type: "snap-to", time: 0, id: `p${target}`, reason: "imperative" },
    cfg,
  )
  const opening = open.state
  const atRest = h.tapAt < 0
  const before = atRest ? next(opening, { type: "settled" }, cfg).state : opening
  const time = atRest ? 0 : h.tapAt
  const caught = currentMotion(before, time).extent
  const tap = replay(
    before,
    [
      { type: "down", time, x: 200, y: 400, pointer: "touch" },
      { type: "up", time, velocity: 0 },
    ],
    cfg,
  )
  const settle = tap.effects.filter((e) => e.type === "settle").at(-1)
  return {
    opening,
    before,
    caught,
    tap,
    targetExtent: h.extents[target],
    settleTo: settle && settle.type === "settle" ? settle.to : null,
  }
}

oracleProperty<OpenHistory, OpenHistory, { ok: true }>({
  id: "ui-sheet-dismiss/a tap during the open never dismisses",
  owns: ["@ui-sdk/core/dist/foundation/motion/machine.js#next"],
  law: {
    statement:
      "An opening sheet is settling with no resting snap point until `settled`; a tap at rest has no effect; a still tap during the open never dismisses and settles on the snap point the open was heading to.",
    authority: "@ui-sdk/core motion/machine.ts#onDown,onUp (resume, upstream #2001)",
    limits:
      "Pointer-driver model; the scroll-snap driver catches to the nearest snap point instead.",
  },
  histories: {
    arbitrary: fc.record({
      extents: extentsArb,
      target: fc.integer({ min: 0, max: 2 }),
      tapAt: fc.oneof(fc.constant(-1), fc.integer({ min: 0, max: 600 })),
    }),
    states: ["tap-at-rest", "tap-early-in-open", "tap-late-in-open"],
    measured: [],
    runs: 200,
    fixedSeeds: [20261209],
    constructed: [
      {
        name: "tap at rest",
        enters: ["tap-at-rest"],
        build: () => ({ extents: [680], target: 0, tapAt: -1 }),
      },
      {
        name: "tap at the first frame of the open",
        enters: ["tap-early-in-open"],
        build: () => ({ extents: [680], target: 0, tapAt: 0 }),
      },
      {
        name: "tap near the end of the open",
        enters: ["tap-late-in-open"],
        build: () => ({ extents: [680], target: 0, tapAt: 500 }),
      },
    ],
  },
  resolve: (h) => h,
  model: () => ({ ok: true }),
  reached: (h) => {
    if (h.tapAt < 0) return ["tap-at-rest"]
    return runOpen(h).caught <= h.extents[0] / 2 ? ["tap-early-in-open"] : ["tap-late-in-open"]
  },
  driver: (h, observe) => {
    const r = runOpen(h)
    observe("open", {
      openingPhase: r.opening.phase,
      openingRest: r.opening.restingIndex,
      beforePhase: r.before.phase,
      beforeRest: r.before.restingIndex,
      caught: r.caught,
      targetExtent: r.targetExtent,
      settleTo: r.settleTo,
      effects: r.tap.effects.map((e) => e.type),
    })
  },
  check: (h, obs) => {
    const law = "a tap during the open never dismisses"
    const r = obs.find((o) => o.checkpoint === "open")?.value as
      | {
          openingPhase: string
          openingRest: number
          beforePhase: string
          beforeRest: number
          caught: number
          targetExtent: number
          settleTo: number | null
          effects: string[]
        }
      | undefined
    if (!r) return violation("open", "missing observation", law)
    if (r.openingPhase !== "settling" || r.openingRest !== -1) {
      return violation("open", "reported at rest while the open spring runs", law, r)
    }
    if (h.tapAt < 0) {
      if (r.beforePhase !== "idle" || r.beforeRest < 0) {
        return violation("open", "not at rest after settled", law, r)
      }
      return r.effects.length === 0
        ? pass
        : violation("open", `tap at rest emitted ${r.effects}`, law, r)
    }
    if (r.effects.includes("dismiss")) {
      return violation("open", `tap caught at ${r.caught}px dismissed the sheet`, law, r)
    }
    if (r.settleTo !== r.targetExtent) {
      return violation("open", `tap settled to ${r.settleTo}, not the open target`, law, r)
    }
    return pass
  },
  calibrations: [
    {
      name: "a sheet reporting rest mid-open is caught",
      law: "a tap during the open never dismisses",
      history: { constructed: "tap near the end of the open" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "open"
            ? { ...o, value: { ...(o.value as object), openingPhase: "idle", openingRest: 0 } }
            : o,
        ),
    },
    {
      name: "a tap during the open that dismisses is caught",
      law: "a tap during the open never dismisses",
      history: { constructed: "tap at the first frame of the open" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "open"
            ? {
                ...o,
                value: {
                  ...(o.value as object),
                  settleTo: 0,
                  effects: ["move", "settle", "dismiss"],
                },
              }
            : o,
        ),
    },
  ],
})

// ── Law 4: only a gesture's rest near closed dismisses ───────────────────────

type RestHistory = {
  extents: number[]
  dismissible: boolean
  restIndex: number
  extent: number
  gesture: boolean
}

oracleProperty<RestHistory, RestHistory, { ok: true }>({
  id: "ui-sheet-dismiss/only a gesture's rest near closed dismisses",
  owns: ["@ui-sdk/core/dist/foundation/motion/machine.js#next"],
  law: {
    statement:
      "For the scroll-snap driver's `rest` event, a dismissible sheet dismisses iff a gesture drove the scroll and the rest extent is under 1px. A rest under 1px no gesture drove keeps the snap point it rested on; any other rest lands on the nearest snap point.",
    authority: "@ui-sdk/core motion/machine.ts#onRest + popups/sheet-scroll-snap.ts#onRest",
    limits:
      "Reducer only. The driver's own guards (upstream #2051: spring back on a script scroll, visibility needs a gesture) are patched in but need a DOM to check.",
  },
  histories: {
    arbitrary: fc.record({
      extents: extentsArb,
      dismissible: fc.boolean(),
      restIndex: fc.integer({ min: 0, max: 2 }),
      extent: fc.oneof(
        fc.double({ min: 0, max: 2, noNaN: true }),
        fc.double({ min: 0, max: 700, noNaN: true }),
      ),
      gesture: fc.boolean(),
    }),
    states: ["dismissed", "kept", "rested"],
    measured: [],
    runs: 200,
    fixedSeeds: [20261209],
    constructed: [
      {
        name: "finger swipe to closed",
        enters: ["dismissed"],
        build: () => ({
          extents: [680],
          dismissible: true,
          restIndex: 0,
          extent: 0,
          gesture: true,
        }),
      },
      {
        name: "script scroll to the top of the viewport",
        enters: ["kept"],
        build: () => ({
          extents: [680],
          dismissible: true,
          restIndex: 0,
          extent: 0,
          gesture: false,
        }),
      },
      {
        name: "rest on a snap point",
        enters: ["rested"],
        build: () => ({
          extents: [300, 680],
          dismissible: true,
          restIndex: 1,
          extent: 310,
          gesture: true,
        }),
      },
    ],
  },
  resolve: (h) => h,
  model: () => ({ ok: true }),
  reached: (h) => {
    if (!h.dismissible || h.extent >= 1) return ["rested"]
    return [h.gesture ? "dismissed" : "kept"]
  },
  driver: (h, observe) => {
    const index = Math.min(h.restIndex, h.extents.length - 1)
    const cfg = config(h.extents, h.dismissible)
    const r = next(
      initialState(h.extents[index], index),
      { type: "rest", extent: h.extent, gesture: h.gesture },
      cfg,
    )
    observe("rest", { effects: r.effects.map((e) => e.type), restingIndex: r.state.restingIndex })
  },
  check: (h, obs) => {
    const law = "only a gesture's rest near closed dismisses"
    const r = obs.find((o) => o.checkpoint === "rest")?.value as
      | { effects: string[]; restingIndex: number }
      | undefined
    if (!r) return violation("rest", "missing observation", law)
    const nearClosed = h.dismissible && h.extent < 1
    const shouldDismiss = nearClosed && h.gesture
    if (r.effects.includes("dismiss") !== shouldDismiss) {
      return violation(
        "rest",
        `effects ${r.effects} at ${h.extent}px, gesture ${h.gesture}`,
        law,
        r,
      )
    }
    if (shouldDismiss) return pass
    if (nearClosed) {
      const index = Math.min(h.restIndex, h.extents.length - 1)
      if (r.effects.length > 0 || r.restingIndex !== index) {
        return violation("rest", "a script scroll moved the sheet off its snap point", law, r)
      }
      return pass
    }
    if (r.restingIndex < 0) {
      return violation("rest", "rested on no snap point", law, r)
    }
    return pass
  },
  calibrations: [
    {
      name: "a script scroll that dismisses is caught",
      law: "only a gesture's rest near closed dismisses",
      history: { constructed: "script scroll to the top of the viewport" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "rest" ? { ...o, value: { effects: ["dismiss"], restingIndex: -1 } } : o,
        ),
    },
    {
      name: "a finger swipe to closed that keeps the sheet is caught",
      law: "only a gesture's rest near closed dismisses",
      history: { constructed: "finger swipe to closed" },
      corrupt: (t) =>
        t.map((o) =>
          o.checkpoint === "rest" ? { ...o, value: { effects: [], restingIndex: 0 } } : o,
        ),
    },
  ],
})
