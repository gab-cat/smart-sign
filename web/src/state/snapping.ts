import { save } from "@/lib/persist"
import { getState, setState } from "./store"

/**
 * Whether placing or dragging an item snaps it into a nearby blank. Settings decides, and ⌘ held does the other:
 * with snapping on, ⌘ places freely; with it off, ⌘ snaps. A blank picked on purpose (right-clicked, or reached
 * with Tab) is always filled, whatever this says.
 */
export const snapsNow = (cmd: boolean) => getState().snapBlanks !== cmd

export function setSnapBlanks(on: boolean) {
  setState({ snapBlanks: on })
  save("snapBlanks", on)
}
