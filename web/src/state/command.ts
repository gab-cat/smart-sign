// Whether the command menu (⌘K) is open. It opens from the Search field at the top of the sidebar,
// ⌘K, or Search… in the File menu.
import { useSyncExternalStore } from "react"

let open = false
const listeners = new Set<() => void>()

export const isCommandOpen = () => open

export function setCommandOpen(on: boolean) {
  if (open === on) return
  open = on
  listeners.forEach((l) => l())
}

export const toggleCommand = () => setCommandOpen(!open)

export function useCommandOpen() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => {
        listeners.delete(l)
      }
    },
    () => open
  )
}
