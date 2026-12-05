// The vendored renderer's popup layer (popover, menu) calls these core exports,
// which no published @ui-sdk/core has yet. Typed loosely so the package compiles;
// nothing the phone basics use reaches them. Delete this file when a published
// core carries the popup driver.
import "@ui-sdk/core/renderer"

declare module "@ui-sdk/core/renderer" {
  // biome-ignore lint/suspicious/noExplicitAny: stand-in for an unpublished core type
  type Fn = (...args: any[]) => any
  export interface PopupDriver {
    live: Fn
    tree: boolean
    focused: Fn
    isRoot: Fn
    top: { show: Fn; hide: Fn }
    presence: { in: Fn; out: Fn; mark: Fn }
    modal: { lock: Fn; inert: (keep: unknown[]) => unknown }
    listen: Fn
    back: Fn
    pressEnd: Fn
    position?: Fn
  }
  // biome-ignore lint/suspicious/noExplicitAny: stand-in for an unpublished core export
  export const computePlacement: (...args: any[]) => any
  // biome-ignore lint/suspicious/noExplicitAny: stand-in for an unpublished core export
  export const layerInput: any
  // biome-ignore lint/suspicious/noExplicitAny: stand-in for an unpublished core export
  export const setPopupDriver: (driver: any) => void
}
