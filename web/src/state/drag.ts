// Dragging sidebar items onto a page. A press that doesn't move stays a click, so clicking an
// item and then the page still works. Once the pointer moves, the item's preview follows it and
// the item is placed where it's let go, exactly as a click on the page there would place it.
import type React from "react"
import { toast } from "sonner"
import { clamp } from "@/lib/constants"
import type { Mode } from "@/lib/types"
import { commitEditing, placeAt, setMode } from "./docs"
import { snapsNow } from "./snapping"
import { activeTab, getState, setState } from "./store"

/** How far the pointer travels before a press becomes a drag, in CSS pixels. */
const SLOP = 5
/** Near the top or bottom of the pages, by this much, the pages scroll. */
const EDGE = 56

let active: (() => void) | null = null

/** Starts watching a press on a sidebar item; `make` gives what the item places. */
export function dragToPlace(e: React.PointerEvent, make: () => Mode | null) {
  if (e.button !== 0 || active) return
  const id = e.pointerId
  const x0 = e.clientX
  const y0 = e.clientY
  let mode: Mode | null = null
  let prev: Mode | null = null
  let speed = 0
  let frame = 0

  const scroll = () => {
    const el = document.querySelector<HTMLElement>("[data-scroller]")
    if (!el || !speed) return (frame = 0)
    el.scrollTop += speed
    frame = requestAnimationFrame(scroll)
  }
  const edge = (x: number, y: number) => {
    const el = document.querySelector<HTMLElement>("[data-scroller]")
    const r = el?.getBoundingClientRect()
    speed = 0
    if (r && x > r.left && x < r.right) {
      if (y < r.top + EDGE) speed = -Math.ceil(((r.top + EDGE - y) / EDGE) * 18)
      else if (y > r.bottom - EDGE) speed = Math.ceil(((y - (r.bottom - EDGE)) / EDGE) * 18)
    }
    if (speed && !frame) frame = requestAnimationFrame(scroll)
  }

  const begin = (ev: PointerEvent) => {
    if (!activeTab()) {
      toast("Open a PDF first.")
      return false
    }
    mode = make()
    if (!mode) return false
    commitEditing()
    prev = getState().mode
    setMode(mode)
    setState({ dragging: true })
    document.documentElement.dataset.dragging = ""
    window.getSelection()?.removeAllRanges()
    edge(ev.clientX, ev.clientY)
    return true
  }

  const stop = () => {
    window.removeEventListener("pointermove", move)
    window.removeEventListener("pointerup", up)
    window.removeEventListener("pointercancel", cancel)
    window.removeEventListener("keydown", key, true)
    window.removeEventListener("blur", cancel)
    cancelAnimationFrame(frame)
    frame = 0
    active = null
    if (!mode) return
    delete document.documentElement.dataset.dragging
    setState({ dragging: false })
  }
  // After a drag, the release isn't a click on whatever is under it.
  const swallowClick = () => {
    const eat = (ev: MouseEvent) => {
      ev.stopPropagation()
      ev.preventDefault()
    }
    window.addEventListener("click", eat, { capture: true, once: true })
    setTimeout(() => window.removeEventListener("click", eat, true), 0)
  }
  const restore = () => setMode(prev && mode && prev.id !== mode.id ? prev : null)

  function move(ev: PointerEvent) {
    if (ev.pointerId !== id) return
    if (!mode) {
      if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < SLOP) return
      if (!begin(ev)) return stop()
      return
    }
    edge(ev.clientX, ev.clientY)
  }
  function up(ev: PointerEvent) {
    if (ev.pointerId !== id) return
    const dragged = mode
    stop()
    if (!dragged) return
    swallowClick()
    const page = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest<HTMLElement>(".pdf-page")
    const t = activeTab()
    if (page && t) {
      const i = Number(page.dataset.page)
      const p = t.pages[i]
      const r = page.getBoundingClientRect()
      // As a click there would: near a blank it snaps in when snapping is on (state/snapping).
      if (p) placeAt(i, clamp((ev.clientX - r.left) / t.scale, 0, p.w), clamp((ev.clientY - r.top) / t.scale, 0, p.h), { free: !snapsNow(ev.metaKey) })
    }
    restore()
  }
  function cancel() {
    const dragged = mode
    stop()
    if (dragged) restore()
  }
  function key(ev: KeyboardEvent) {
    if (ev.key !== "Escape" || !mode) return
    ev.preventDefault()
    ev.stopPropagation()
    cancel()
  }

  window.addEventListener("pointermove", move)
  window.addEventListener("pointerup", up)
  window.addEventListener("pointercancel", cancel)
  window.addEventListener("keydown", key, true)
  window.addEventListener("blur", cancel)
  active = cancel
}
