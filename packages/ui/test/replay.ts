/**
 * Replays a script of presses and keys against a UI SDK primitive, mounted with
 * `mount()` from `@ui-sdk/core/testing`, and records what changed after each step.
 * Steps and records are plain JSON, so the same script can run on another
 * platform's runner and the two records can be compared. It drives the primitive
 * behind a component, not the React component. Needs a DOM (happy-dom).
 */
import { mount } from "@ui-sdk/core/testing"

export type Step =
  /** Clicks a part of the markup: a slot name and, where a slot has several parts, its key. */
  | { press: { part: string; key?: string } }
  /** Keys on the focused element, in order: `"Tab"`, `"Shift+Tab"`, `"Space"`. */
  | { keys: string[] }
  /** Types into the focused element. */
  | { type: string }

export type PartRef = { part: string; key?: string }

export type StepRecord = {
  step: Step
  /** The primitive's state after the step. */
  state: unknown
  /** What this step changed, and why. */
  changes: { key: string; value: unknown; reason?: string }[]
  /** What a screen reader would read during this step. */
  announced: string[]
  /** The innermost part that holds focus, or null when focus is outside the markup. */
  focused: PartRef | null
}

type Primitive = Parameters<typeof mount>[0]

const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value ?? null))

/** Part keys named in the markup, so a focused part can be reported the way a step names it. */
const keysIn = (markup: string) => [
  undefined,
  ...[...markup.matchAll(/\svalue="([^"]*)"/g)].map((m) => m[1]),
]

export async function replay<P extends Primitive>(
  primitive: P,
  options: Parameters<typeof mount<P>>[1],
  markup: string,
  steps: Step[],
): Promise<StepRecord[]> {
  const mounted = mount(primitive, options, markup)
  const find = mounted.part as (slot: string, key?: string) => HTMLElement | undefined
  // ponytail: parts are looked up by slot and `value` key; a primitive keyed by another prop reports
  // its focused part without the key.
  const slots = [...new Set([...markup.matchAll(/<([A-Za-z][\w-]*)/g)].map((m) => m[1] as string))]
  const focused = (): PartRef | null => {
    let best: { ref: PartRef; el: HTMLElement } | undefined
    for (const part of slots)
      for (const key of keysIn(markup)) {
        const el = find(part, key)
        if (!el?.contains(document.activeElement)) continue
        if (!best || (best.el !== el && best.el.contains(el)) || (best.el === el && key))
          best = { ref: key === undefined ? { part } : { part, key }, el }
      }
    return best?.ref ?? null
  }
  try {
    await mounted.settle()
    const records: StepRecord[] = []
    for (const [i, step] of steps.entries()) {
      const changed = mounted.changes.length
      const said = mounted.announced.length
      if ("press" in step) {
        const el = find(step.press.part, step.press.key)
        if (!el) {
          const name = [step.press.part, step.press.key].filter(Boolean).join(" ")
          throw new Error(`Step ${i + 1}: no part "${name}"`)
        }
        await mounted.click(el)
      } else if ("keys" in step) await mounted.keys(...step.keys)
      else await mounted.type(step.type)
      await mounted.settle()
      records.push({
        step,
        state: plain(mounted.state),
        changes: mounted.changes
          .slice(changed)
          .map(({ key, value, reason }) => plain({ key, value, reason })),
        announced: mounted.announced.slice(said),
        focused: focused(),
      })
    }
    return records
  } finally {
    mounted.unmount()
  }
}
