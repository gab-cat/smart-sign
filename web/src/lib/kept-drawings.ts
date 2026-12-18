import { getState } from "@/state/store"

type Kept = { version: number; canvases: Map<number, HTMLCanvasElement> }

/**
 * Page drawings kept per tab when its view closes (a tab switch, or Sign to Pages), so coming back
 * shows them at once instead of blank pages. Only for the same bytes, only for open tabs, and only
 * the most recent few, to keep memory down.
 */
export class KeptDrawings {
  private kept = new Map<string, Kept>()
  private readonly max: number
  constructor(max: number) {
    this.max = max
  }

  get(tabId: string, version: number) {
    const k = this.kept.get(tabId)
    return k && k.version === version ? k.canvases : null
  }

  /** The drawings, handed to the view that shows them now; it keeps them from here on. */
  take(tabId: string, version: number) {
    const canvases = this.get(tabId, version)
    this.kept.delete(tabId)
    return canvases
  }

  put(tabId: string, version: number, canvases: Map<number, HTMLCanvasElement>) {
    this.kept.delete(tabId)
    if (canvases.size) this.kept.set(tabId, { version, canvases })
    const open = new Set(getState().tabs.map((t) => t.id))
    for (const id of [...this.kept.keys()]) if (!open.has(id)) this.kept.delete(id)
    for (const id of [...this.kept.keys()].slice(0, Math.max(0, this.kept.size - this.max))) this.kept.delete(id)
  }
}
