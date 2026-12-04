"use client"

// Dobby Kit behaviours: the keyboard, state and matching logic the components are
// built from, with Dobby Kit's own names and types. UI SDK implements them today;
// nothing from it appears in this module's types, so it can be swapped here
// without touching an app. Build a new component from these plus token classes.
import { definePrimitive } from "@ui-sdk/core"
// The part readers the SDK's own framework renderers use; its version is pinned.
import { attrs, handlers, present, press } from "@ui-sdk/core/renderer"
import { fuzzyScore } from "@ui-sdk/core/text-match"
import { useShortcut as useSdkShortcut, useShortcutHint } from "@ui-sdk/react/shortcuts"
import { useCallback, useRef, useState } from "react"

export interface ShortcutOptions {
  /** Default true. A disabled shortcut is not registered. */
  enabled?: boolean
}

/**
 * Runs `handler` while mounted when `keys` is pressed, like "mod+k" (⌘ on Apple
 * platforms, Ctrl elsewhere). Pass null to register nothing. A modal dialog
 * built on these behaviours pauses page shortcuts while it is open. The latest
 * handler always runs, so it need not be stable.
 */
export function useShortcut(
  keys: string | null | undefined,
  handler: (event: KeyboardEvent) => void,
  { enabled = true }: ShortcutOptions = {},
): void {
  useSdkShortcut(enabled ? keys : null, handler)
}

/**
 * `keys` formatted for this platform ("⌘K" or "Ctrl+K") and the matching
 * `aria-keyshortcuts` value. Server and first client render agree.
 */
export function useShortcutLabel(keys: string): { text: string; ariaKeyShortcuts: string } {
  const { text, ariaKeyshortcuts } = useShortcutHint(keys)
  return { text, ariaKeyShortcuts: ariaKeyshortcuts }
}

export interface ControllableStateOptions<T> {
  /** Controlled value. Leave undefined for uncontrolled. */
  value?: T
  defaultValue: T
  onChange?: (value: T) => void
}

/**
 * One state that works controlled (`value` + `onChange`) or uncontrolled
 * (`defaultValue`), the contract every stateful Dobby Kit component follows.
 */
export function useControllableState<T>({
  value,
  defaultValue,
  onChange,
}: ControllableStateOptions<T>): [T, (next: T) => void] {
  const [own, setOwn] = useState(defaultValue)
  const controlled = value !== undefined
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  const set = useCallback(
    (next: T) => {
      if (!controlled) setOwn(next)
      onChangeRef.current?.(next)
    },
    [controlled],
  )
  return [controlled ? (value as T) : own, set]
}

/**
 * How well `text` matches `query`, from 0 (no match) to 1 (the same text):
 * the query's letters in order, ignoring case and accents. The score Command
 * ranks by; use it to filter or sort your own lists the same way.
 */
export function matchScore(text: string, query: string): number {
  return fuzzyScore(text, query)
}

/** How an option or slot prop is read: a plain value, a boolean attribute, a callback and so on. */
export type PropKind = "string" | "number" | "boolean" | "list" | "value" | "callback" | "id"

/** The state a component keeps. `set` merges a patch and tells every part that read it. */
export interface ComponentStore<State> {
  get(): State
  set(patch: Partial<State>): void
}

export interface ComponentSlotDefinition<State, Api, Props> {
  /** Kind of each prop this part takes. */
  props?: { [K in keyof Props]?: PropKind }
  /** ARIA role, like "button" or "dialog". */
  role?: string
  /** Whether the part exists for this state. Default always. */
  present?: (state: State, part: { props: Props }) => boolean
  /** HTML attributes for this state. Strings only; undefined removes one. */
  attrs?: (state: State, part: { props: Props; api: Api }) => Record<string, string | undefined>
  /** Runs on a click, Enter or Space. */
  press?: (part: { api: Api; store: ComponentStore<State> }, event?: Event) => void
}

export interface ComponentDefinition<Options extends object, State extends object, Api> {
  /** Kebab case. Prefixes each part's `data-slot`. */
  name: string
  /** Kind of each option. */
  options?: { [K in keyof Options]?: PropKind }
  /** The starting state. Read `default<Key>` options here. */
  state: (options: Options) => State
  /** Maps controlled options onto state whenever options change. */
  sync?: (options: Options) => Partial<State>
  /** Built once per instance: the functions parts and callers use to change state. */
  api: (context: { store: ComponentStore<State>; options: () => Options }) => Api
  /** The parts, one `slot({...})` each. */
  slots: (
    slot: <Props extends object = Record<never, never>>(
      part: ComponentSlotDefinition<State, Api, Props>,
    ) => ComponentSlotDefinition<State, Api, Props>,
  ) => Record<string, ComponentSlotDefinition<State, Api, never>>
}

/** One part as it is now. Read it again after a state change. */
export interface ComponentPart {
  /** Whether the part's element should exist. */
  present: boolean
  /** Attributes for its element, with `data-slot` and any `role`. Undefined means leave it off. */
  attrs: Record<string, string | undefined>
  /** The press handler, if the part has one. A `defaultPrevented` event is ignored. */
  press?: (event?: Event) => void
}

/** One running component: its state, api, parts and subscription. */
export interface ComponentInstance<State, Api, Options extends object = object> {
  id: string
  get(): State
  subscribe(listener: () => void): () => void
  readonly api: Api
  /** The part in `slot`. Give an `id` or `value` prop to tell repeated parts apart. */
  part(slot: string, props?: object): ComponentPart
  /** Replaces the options (not a merge) and runs `sync`. The id stays. */
  setOptions(options: Options & { id?: string }): void
  destroy(): void
}

/**
 * Defines a component's behaviour without its markup: state, an api that
 * changes it, and named parts with their attributes and press handlers. Style
 * the result with token classes like any Dobby Kit component. Returns a function
 * that makes an instance from options plus an `id`.
 *
 * @example
 * const disclosure = defineComponent({
 *   name: "disclosure",
 *   options: { open: "boolean", defaultOpen: "boolean" },
 *   state: (o: { open?: boolean; defaultOpen?: boolean }) => ({ open: o.open ?? o.defaultOpen ?? false }),
 *   sync: (o) => (o.open === undefined ? {} : { open: o.open }),
 *   api: ({ store }) => ({ toggle: () => store.set({ open: !store.get().open }) }),
 *   slots: (slot) => ({
 *     trigger: slot({
 *       attrs: (s) => ({ type: "button", "aria-expanded": String(s.open) }),
 *       press: ({ api }) => api.toggle(),
 *     }),
 *     panel: slot({ present: (s) => s.open }),
 *   }),
 * })
 * const d = disclosure({ id: "faq" })
 * d.api.toggle() // d.get().open === true
 * d.part("trigger").attrs["aria-expanded"] // "true"
 * d.setOptions({ open: false }) // d.get().open === false
 */
export function defineComponent<Options extends object, State extends object, Api>(
  definition: ComponentDefinition<Options, State, Api>,
): (options: Options & { id: string }) => ComponentInstance<State, Api, Options> {
  // ponytail: loose Dobby Kit types over UI SDK's strict role/aria ones; the SDK checks roles at runtime.
  // biome-ignore lint/suspicious/noExplicitAny: the SDK's own types stay out of Dobby Kit's public API
  const primitive = definePrimitive(definition as any) as any
  return (options) => {
    const instance = primitive(options)
    return {
      id: instance.id,
      get: instance.get,
      subscribe: instance.subscribe,
      get api(): Api {
        return instance.api
      },
      part(slot, props) {
        const part = instance.part(slot, props)
        const activate = press(part)
        const click = handlers(part).click
        return {
          present: present(part),
          attrs: attrs(part),
          press: activate && ((event) => (event ? click?.(event) : activate())),
        }
      },
      setOptions: (next) => instance.setOptions(next),
      destroy: () => instance.destroy(),
    }
  }
}
export * from "./motion.js"
