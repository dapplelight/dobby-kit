import * as React from "react"
import type { HostElement } from "../host-element"
import { useScopeWrapper } from "../use-primitive"
import { type Entry, entries, type HostStore } from "./native-driver"

const HostContext = React.createContext<HostStore | null>(null)

function PopupSlot({
  element,
  host,
}: {
  element: React.ReactNode
  host: HostElement
}) {
  const store = React.useContext(HostContext)
  const wrap = useScopeWrapper()
  const wrapped = wrap(element)
  const id = React.useId()
  const entry = React.useRef<Entry>(undefined)
  React.useLayoutEffect(() => {
    if (!store) {
      return
    }
    const next: Entry = {
      id,
      el: host,
      element: null,
      shown: false,
      order: 0,
      backdrop: false,
      modal: false,
      host: store,
    }
    entry.current = next
    entries.set(host, next)
    store.entries.add(next)
    return () => {
      entries.delete(host)
      store.entries.delete(next)
      store.notify()
    }
  }, [store, host, id])
  React.useLayoutEffect(() => {
    if (entry.current) {
      entry.current.element = wrapped
      store?.notify()
    }
  })
  return store ? null : wrapped
}

/**
 * Renders a popup's element in the nearest `PopupHost`, or in place without one.
 */
function renderPopup(element: React.ReactNode, host: HostElement) {
  return <PopupSlot element={element} host={host} />
}

export { HostContext, renderPopup }
