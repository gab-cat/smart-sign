import { useEffect, useSyncExternalStore, type ReactNode } from "react"
import { MarkSvg, textCss } from "@/components/anno-view"
import { clamp } from "@/lib/constants"
import type { Mode, NewAnno, Tab } from "@/lib/types"
import { snapPreview } from "@/state/finish"
import { activeTab, getState } from "@/state/store"

const HINT = { color: "#9b9ba3", fontStyle: "normal", fontWeight: 400, textDecoration: "none" } as const

/** The placing preview once it snaps into a blank: the item exactly as a click would place it. */
function SnapContent({ item, scale }: { item: NewAnno; scale: number }) {
  if (item.type === "sig") return <img src={item.src} alt="" className="block" style={{ width: item.w * scale, height: item.h * scale }} />
  if (item.type === "mark")
    return (
      <div style={{ width: item.w * scale, height: item.h * scale, color: item.color }} className="[&_svg]:size-full">
        <MarkSvg kind={item.kind} />
      </div>
    )
  if (item.type !== "text") return null
  const css = { ...textCss(item, scale), ...(item.text ? null : HINT) }
  if (item.cell && item.text)
    return (
      <div className="flex whitespace-pre" style={css}>
        {[...item.text].map((ch, k) => (
          <span key={k} className="inline-block text-center" style={{ width: item.cell! * scale }}>
            {ch}
          </span>
        ))}
      </div>
    )
  return <div style={{ ...css, whiteSpace: item.wrap ? "pre-wrap" : "pre", width: item.wrap ? item.wrap * scale : undefined }}>{item.text || "Type here"}</div>
}

// What the preview snaps to now, for the mode it was worked out for.
let snapped: { modeId: string; item: NewAnno; key: string } | null = null
let pointer: { x: number; y: number; g: HTMLDivElement } | null = null
const listeners = new Set<() => void>()
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

/**
 * Moves the placing preview with the pointer. Over a blank it would snap into, the preview sits
 * where the click will place it instead, sized the same: both come from `snapPreview`, which is
 * what `placeAt` places. With `free` (⌘ held) it follows the pointer again.
 */
export function followGhost(g: HTMLDivElement, t: Tab, clientX: number, clientY: number, free: boolean) {
  const m = getState().mode
  if (!m) return
  pointer = { x: clientX, y: clientY, g }
  const pageEl = (document.elementFromPoint(clientX, clientY) as HTMLElement | null)?.closest<HTMLElement>(".pdf-page")
  let item: NewAnno | null = null
  let r: DOMRect | null = null
  if (pageEl && !free) {
    const i = Number(pageEl.dataset.page)
    const p = t.pages[i]
    r = pageEl.getBoundingClientRect()
    if (p) item = snapPreview(t, m, i, clamp((clientX - r.left) / t.scale, 0, p.w), clamp((clientY - r.top) / t.scale, 0, p.h))
  }
  const key = item ? m.id + JSON.stringify(item) : ""
  if (key !== (snapped?.key || "")) {
    snapped = item ? { modeId: m.id, item, key } : null
    listeners.forEach((l) => l())
  }
  g.toggleAttribute("data-snapped", !!item)
  if (item && r) g.style.transform = `translate(${r.left + item.x * t.scale}px, ${r.top + item.y * t.scale}px)`
  else g.style.transform = `translate(${clientX}px, ${clientY}px) translate(${g.dataset.left ? "0" : "-50%"}, -50%)`
}

/** The preview's content: the snapped item, or `children` (the usual preview) when it isn't snapped. */
export function GhostBody({ mode, scale, children }: { mode: Mode; scale: number; children: ReactNode }) {
  const now = useSyncExternalStore(subscribe, () => snapped)
  // ⌘ pressed or let go while the pointer rests moves the preview at once.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = activeTab()
      if (e.key === "Meta" && pointer && t) followGhost(pointer.g, t, pointer.x, pointer.y, e.type === "keydown")
    }
    window.addEventListener("keydown", onKey)
    window.addEventListener("keyup", onKey)
    return () => {
      window.removeEventListener("keydown", onKey)
      window.removeEventListener("keyup", onKey)
    }
  }, [])
  return now && now.modeId === mode.id ? <SnapContent item={now.item} scale={scale} /> : children
}
