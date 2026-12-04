"use client"

// Dialog is in the browser's top layer: a popup portalled to <body> paints behind it, and a
// modal dialog makes it inert. The Base UI popups (Combobox, Drawer) portal inside it instead.
import * as React from "react"

/** The element in the enclosing Dialog to portal into: undefined outside one, null until mounted. */
export const PopupHostContext = React.createContext<HTMLElement | null | undefined>(undefined)

const show = (el: HTMLElement | null) => el?.showPopover?.()

/**
 * Inside a Dialog, puts the popup in its own top-layer box, so the dialog's transform and
 * scrolling neither move nor clip it. The box has no height; the popup positions itself
 * against the screen as it does on a page. Outside a Dialog it renders the children alone.
 */
export function PopupLayer({ children }: { children?: React.ReactNode }) {
  if (React.useContext(PopupHostContext) === undefined) return children
  return (
    <div
      ref={show}
      popover="manual"
      data-slot="popup-layer"
      className="fixed inset-x-0 top-0 bottom-auto m-0 h-0 w-full max-w-none overflow-visible border-0 bg-transparent p-0 text-inherit"
    >
      {children}
    </div>
  )
}
