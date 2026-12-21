// Whether Files (Recent documents) is showing. Files is its own view, opened with the folder button
// or ⇧⌘O. With no document showing and Files off, the start page shows: on launch and after the
// last tab closes.
import { useSyncExternalStore } from "react"
import { getState, subscribe } from "./store"

let shown = false
const listeners = new Set<() => void>()

export const isFilesView = () => shown

export function setFilesView(on: boolean) {
  if (shown === on) return
  shown = on
  listeners.forEach((l) => l())
}

/** Calls back whenever Files opens or closes. */
export function onFilesView(l: () => void) {
  listeners.add(l)
}

export function useFilesView() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => {
        listeners.delete(l)
      }
    },
    () => shown
  )
}

// Showing a document leaves Files, however it got shown: a tab click, Open, a drop, a recent file.
subscribe(() => {
  if (shown && getState().activeTabId) setFilesView(false)
})
