import {
  CopyIcon,
  FilePlus2Icon,
  RotateCcwIcon,
  RotateCwIcon,
  ScissorsIcon,
  SquareArrowOutUpRightIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react"
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { MarkSvg, ShapeSvg, StampSvg, textCss } from "@/components/anno-view"
import { Tip } from "@/components/tip"
import { KeptDrawings } from "@/lib/kept-drawings"
import { PageRenderer } from "@/lib/renderer"
import { keptPage } from "@/components/viewer"
import { useBusy } from "@/lib/use-busy"
import type { Anno, PageInfo, Tab } from "@/lib/types"
import { cn } from "@/lib/utils"
import {
  deletePages,
  duplicatePages,
  extractToTab,
  insertFiles,
  lastPlan,
  movePages,
  rotatePages,
  setView,
  showPageLater,
} from "@/state/docs"
import { getState, setState, useApp } from "@/state/store"
import { runTool } from "@/state/tools"

const BOX = { w: 148, h: 196 }

/** Drawings and places of the thumbnails just before a page change, by old page index. */
let before: { canvases: Map<number, HTMLCanvasElement>; rects: Map<number, DOMRect>; version: number } | null = null

function captureThumbs(version: number) {
  const canvases = new Map<number, HTMLCanvasElement>()
  const rects = new Map<number, DOMRect>()
  document.querySelectorAll<HTMLElement>("[data-thumb]").forEach((el) => {
    const i = Number(el.dataset.thumb)
    rects.set(i, el.getBoundingClientRect())
    const c = el.querySelector("canvas")
    if (c && c.width) canvases.set(i, c)
  })
  before = { canvases, rects, version }
}

/** Runs a page change; the thumbnails keep their drawings and glide to their new places. */
async function change(tab: Tab, fn: () => unknown) {
  captureThumbs(tab.version)
  await fn()
}

function turned(src: HTMLCanvasElement, turn: number) {
  const t = ((turn % 360) + 360) % 360
  if (!t) return copyCanvas(src)
  const c = document.createElement("canvas")
  const side = t === 90 || t === 270
  c.width = side ? src.height : src.width
  c.height = side ? src.width : src.height
  const ctx = c.getContext("2d")!
  ctx.translate(c.width / 2, c.height / 2)
  ctx.rotate((t * Math.PI) / 180)
  ctx.drawImage(src, -src.width / 2, -src.height / 2)
  return c
}
function copyCanvas(src: HTMLCanvasElement) {
  const c = document.createElement("canvas")
  c.width = src.width
  c.height = src.height
  c.getContext("2d")!.drawImage(src, 0, 0)
  return c
}

/** An item drawn as it looks on the page, at scale s: for page pictures that are only looked at. */
export function StaticAnno({ a, s }: { a: Anno; s: number }) {
  const pos: React.CSSProperties = { position: "absolute", left: a.x * s, top: a.y * s }
  if (a.type === "sig" || a.type === "image") return <img src={a.src} alt="" style={{ ...pos, width: a.w * s, height: a.h * s }} />
  if (a.type === "shape")
    return (
      <div style={pos}>
        <ShapeSvg a={a} scale={s} />
      </div>
    )
  if (a.type === "stamp")
    return (
      <div style={{ ...pos, width: a.w * s, height: a.h * s, color: a.color }}>
        <StampSvg label={a.label} date={a.date} />
      </div>
    )
  if (a.type === "mark")
    return (
      <div style={{ ...pos, width: a.w * s, height: a.h * s, color: a.color }} className="[&_svg]:size-full">
        <MarkSvg kind={a.kind} />
      </div>
    )
  return <div style={{ ...pos, ...textCss(a, s), whiteSpace: "pre" }}>{a.text}</div>
}

type ThumbProps = {
  i: number
  p: PageInfo
  renderer: PageRenderer
  selected: boolean
  dimmed: boolean
  annos: Anno[] | undefined
  onPointerDown: (e: React.PointerEvent, i: number) => void
}

const Thumb = memo(function Thumb({ i, p, renderer, selected, dimmed, annos, onPointerDown }: ThumbProps) {
  const el = useRef<HTMLDivElement>(null)
  const page = useRef<HTMLDivElement>(null)
  const holder = useRef<HTMLDivElement>(null)
  const s = Math.min(BOX.w / p.w, BOX.h / p.h)
  useLayoutEffect(() => renderer.observe(i, page.current!, holder.current!), [renderer, i])
  return (
    <div
      ref={el}
      data-thumb={i}
      className={cn("group/thumb flex flex-col items-center gap-2 transition-opacity duration-150", dimmed && "opacity-35")}
      onPointerDown={(e) => onPointerDown(e, i)}
      onDoubleClick={() => {
        showPageLater(i)
        setView("sign")
      }}
    >
      <div className="grid h-[200px] w-full place-items-center">
        <div
          ref={page}
          data-loading=""
          aria-label={`Page ${i + 1}`}
          aria-selected={selected}
          role="option"
          className={cn(
            "pdf-page relative !m-0 cursor-default outline-offset-[3px] transition-[outline-color] duration-100",
            selected ? "outline-2 outline-[#2747c0] outline-solid" : "group-hover/thumb:outline-1 group-hover/thumb:outline-[color-mix(in_srgb,#2747c0_45%,transparent)] group-hover/thumb:outline-solid"
          )}
          style={{ width: p.w * s, height: p.h * s, "--i": Math.min(i, 12) } as React.CSSProperties}
        >
          <div ref={holder} className="pdf-canvas" />
          {annos?.length ? (
            <div className="pointer-events-none absolute inset-0 overflow-hidden">
              {annos.map((a) => (
                <StaticAnno key={a.id} a={a} s={s} />
              ))}
            </div>
          ) : null}
        </div>
      </div>
      <span className={cn("h-5 rounded px-1.5 text-xs leading-5 tabular-nums", selected && "bg-brand-soft font-medium")}>{i + 1}</span>
    </div>
  )
})

function ActionBar({ tab }: { tab: Tab }) {
  const sel = useApp((s) => s.pageSel)
  const busy = useApp((s) => s.pageBusy)
  const [adding, add] = useBusy()
  const sorted = useMemo(() => [...sel].sort((a, b) => a - b), [sel])
  const at = sorted.length ? sorted[sorted.length - 1] + 1 : tab.pages.length
  /** picks: the action opens a file dialog first, so the button spins from the click. */
  const act = (label: string, keys: string | undefined, Icon: typeof XIcon, fn: () => unknown, danger = false, picks = false) => (
    <Tip label={label} keys={keys} side="top">
      <Button
        variant={danger ? "destructive-ghost" : "ghost"}
        size="icon-sm"
        aria-label={label}
        disabled={busy || adding}
        aria-busy={(picks && adding) || undefined}
        data-panel={picks ? "open" : undefined}
        onClick={() => (picks ? add(() => change(tab, fn)) : change(tab, fn))}
      >
        {picks && adding ? <Spinner /> : <Icon />}
      </Button>
    </Tip>
  )
  return (
    <div className="enter absolute bottom-3.5 left-1/2 z-20 flex h-[38px] -translate-x-1/2 items-center gap-0.5 rounded-lg border bg-popover p-[3px]">
      {sorted.length ? (
        <>
          <span className="flex min-w-[96px] items-center gap-1.5 pr-1 pl-2.5 tabular-nums">
            {busy ? <Spinner className="size-3.5" /> : null}
            {sorted.length} selected
          </span>
          {act("Turn left", "⇧ R", RotateCcwIcon, () => rotatePages(sorted, -90))}
          {act("Turn right", "R", RotateCwIcon, () => rotatePages(sorted, 90))}
          {act("Duplicate", "⌘ D", CopyIcon, () => duplicatePages(sorted))}
          {act("Open in a new tab", undefined, SquareArrowOutUpRightIcon, () => extractToTab(sorted))}
          {act("Add pages after these", undefined, FilePlus2Icon, () => insertFiles(at), false, true)}
          {act("Delete", "⌫", Trash2Icon, () => deletePages(sorted), true)}
          <span className="mx-1 h-4 w-px bg-border" />
          <Tip label="Clear selection" keys="Esc" side="top">
            <Button variant="ghost" size="icon-sm" aria-label="Clear selection" onClick={() => setState({ pageSel: [] })}>
              <XIcon />
            </Button>
          </Tip>
        </>
      ) : (
        <>
          <Button variant="ghost" size="sm" disabled={busy || adding} aria-busy={adding} data-panel="open" onClick={() => add(() => change(tab, () => insertFiles(tab.pages.length)))}>
            {busy || adding ? <Spinner /> : <FilePlus2Icon />}
            Add pages
          </Button>
          <Button variant="ghost" size="sm" onClick={() => runTool("split")}>
            <ScissorsIcon />
            Split
          </Button>
        </>
      )}
    </div>
  )
}

type Drag = { indices: number[]; x: number; y: number; to: number | null; line: { left: number; top: number; height: number } | null }

/**
 * The thumbnails on screen when a tab's Pages view last closed (another tab, or Sign), so coming
 * back shows them at once instead of blank pages. Thumbnails are small, so all of them, for six tabs.
 */
const keptThumbs = new KeptDrawings(6)

export function Organizer({ tab }: { tab: Tab }) {
  const scroller = useRef<HTMLDivElement>(null)
  const grid = useRef<HTMLDivElement>(null)
  const sel = useApp((s) => s.pageSel)
  const [drag, setDrag] = useState<Drag | null>(null)
  const renderer = useMemo(() => new PageRenderer(tab.pages, BOX), [tab.pages])
  const byPage = useMemo(() => {
    const m = new Map<number, Anno[]>()
    for (const a of tab.annos) m.set(a.page, [...(m.get(a.page) || []), a])
    return m
  }, [tab.annos])

  useEffect(() => {
    renderer.attach(scroller.current!, "600px 0px")
    return () => renderer.destroy()
  }, [renderer])

  // Back from Sign: put the kept thumbnails up before the first paint.
  useLayoutEffect(() => {
    const k = keptThumbs.take(tab.id, tab.version)
    if (k) {
      for (const [i, cv] of k) renderer.placeholder(i, cv)
      return
    }
    // First time on Pages: shrink the pages Sign already drew, so the thumbnails arrive drawn.
    const ratio = window.devicePixelRatio || 1
    tab.pages.forEach((p, i) => {
      const src = keptPage(tab.id, tab.version, i)
      if (!src) return
      const s = Math.min(BOX.w / p.w, BOX.h / p.h)
      const c = document.createElement("canvas")
      c.width = Math.round(p.w * s * ratio)
      c.height = Math.round(p.h * s * ratio)
      const ctx = c.getContext("2d")
      if (!ctx) return
      ctx.imageSmoothingQuality = "high"
      ctx.drawImage(src, 0, 0, c.width, c.height)
      renderer.placeholder(i, c)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [renderer])
  // Keep the thumbnails when Pages closes, for the next time it opens on this tab.
  const tabRef = useRef(tab)
  useLayoutEffect(() => {
    tabRef.current = tab
  })
  useLayoutEffect(
    () => () => {
      const t = tabRef.current
      const canvases = new Map<number, HTMLCanvasElement>()
      grid.current?.querySelectorAll<HTMLElement>("[data-thumb]").forEach((el) => {
        const cv = el.querySelector<HTMLCanvasElement>(".pdf-canvas > canvas")
        if (cv && cv.width) canvases.set(Number(el.dataset.thumb), cv)
      })
      keptThumbs.put(t.id, t.version, canvases)
    },
    []
  )

  // After a page change: carry the old drawings over, then glide each page from its old place.
  useLayoutEffect(() => {
    const prev = before
    before = null
    const plan = lastPlan
    if (!prev || !plan || plan.tabId !== tab.id || plan.version !== tab.version || prev.version !== tab.version - 1) return
    const moved: HTMLElement[] = []
    plan.plan.forEach((item, i) => {
      const el = grid.current?.querySelector<HTMLElement>(`[data-thumb="${i}"]`)
      if (!el) return
      if (item.src !== "self") {
        el.classList.add("enter-pop")
        return
      }
      const canvas = prev.canvases.get(item.index)
      if (canvas) renderer.placeholder(i, turned(canvas, item.rotate))
      const from = prev.rects.get(item.index)
      if (!from) return
      const to = el.getBoundingClientRect()
      const dx = from.left - to.left
      const dy = from.top - to.top
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return
      el.style.transition = "none"
      el.style.transform = `translate(${dx}px, ${dy}px)`
      moved.push(el)
    })
    // Pages already in place skip their entrance.
    grid.current?.querySelectorAll<HTMLElement>(".pdf-page").forEach((p) => (p.style.animation = "none"))
    if (!moved.length) return
    requestAnimationFrame(() => {
      for (const el of moved) {
        el.style.transition = "transform 220ms cubic-bezier(.2,.8,.2,1)"
        el.style.transform = ""
      }
    })
  }, [tab.id, tab.version, renderer])

  const select = (i: number, e: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean }) => {
    const cur = getState().pageSel
    if (e.metaKey || e.ctrlKey) {
      setState({ pageSel: cur.includes(i) ? cur.filter((x) => x !== i) : [...cur, i] })
    } else if (e.shiftKey && cur.length) {
      const anchor = cur[cur.length - 1]
      const [a, b] = anchor < i ? [anchor, i] : [i, anchor]
      const range = Array.from({ length: b - a + 1 }, (_, k) => a + k)
      setState({ pageSel: [...cur.filter((x) => !range.includes(x)), ...range.filter((x) => x !== anchor), anchor] })
    } else {
      setState({ pageSel: [i] })
    }
  }

  const onThumbDown = (e: React.PointerEvent, i: number) => {
    if (e.button !== 0) return
    e.stopPropagation()
    if (e.metaKey || e.ctrlKey || e.shiftKey) {
      select(i, e)
      return
    }
    const cur = getState().pageSel
    const wasSelected = cur.includes(i)
    if (!wasSelected) setState({ pageSel: [i] })
    const indices = wasSelected ? cur : [i]
    const sx = e.clientX
    const sy = e.clientY
    let moving = false
    let to: number | null = null
    let frame = 0
    let pointer = { x: sx, y: sy }

    const target = (x: number, y: number) => {
      const g = grid.current!
      const gr = g.getBoundingClientRect()
      let best: { i: number; d: number; r: DOMRect } | null = null
      g.querySelectorAll<HTMLElement>("[data-thumb]").forEach((el) => {
        const r = el.getBoundingClientRect()
        const d = Math.hypot(x - (r.left + r.width / 2), y - (r.top + r.height / 2))
        if (!best || d < best.d) best = { i: Number(el.dataset.thumb), d, r }
      })
      if (!best) return null
      const b = best as { i: number; d: number; r: DOMRect }
      const after = x > b.r.left + b.r.width / 2
      return {
        to: b.i + (after ? 1 : 0),
        line: { left: (after ? b.r.right + 8 : b.r.left - 8) - gr.left, top: b.r.top - gr.top + 4, height: 200 },
      }
    }
    // Scroll when dragging near the top or bottom edge.
    const tick = () => {
      const sc = scroller.current
      if (!sc || !moving) return
      const r = sc.getBoundingClientRect()
      const edge = 48
      const dy = pointer.y < r.top + edge ? -(r.top + edge - pointer.y) : pointer.y > r.bottom - edge ? pointer.y - (r.bottom - edge) : 0
      if (dy) {
        sc.scrollTop += dy * 0.35
        const t = target(pointer.x, pointer.y)
        to = t?.to ?? null
        setDrag((d) => (d ? { ...d, to, line: t?.line || null } : d))
      }
      frame = requestAnimationFrame(tick)
    }
    const move = (ev: PointerEvent) => {
      pointer = { x: ev.clientX, y: ev.clientY }
      if (!moving && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5) return
      if (!moving) {
        moving = true
        frame = requestAnimationFrame(tick)
      }
      const t = target(ev.clientX, ev.clientY)
      to = t?.to ?? null
      setDrag({ indices, x: ev.clientX, y: ev.clientY, to, line: t?.line || null })
    }
    const up = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", up)
      window.removeEventListener("pointercancel", up)
      cancelAnimationFrame(frame)
      setDrag(null)
      if (moving && to != null && ev.type === "pointerup") change(tab, () => movePages(indices, to!))
      else if (!moving && wasSelected && cur.length > 1) setState({ pageSel: [i] })
    }
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", up)
    window.addEventListener("pointercancel", up)
  }

  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={scroller}
        className="absolute inset-0 overflow-y-auto"
        onPointerDown={() => setState({ pageSel: [] })}
        role="listbox"
        aria-label="Pages"
        aria-multiselectable
      >
        <div
          ref={grid}
          className={cn("relative grid grid-cols-[repeat(auto-fill,minmax(172px,1fr))] gap-x-4 gap-y-5 px-8 pt-7 pb-24", drag && "cursor-grabbing")}
        >
          {tab.pages.map((p, i) => (
            <Thumb
              key={`${tab.version}:${i}`}
              i={i}
              p={p}
              renderer={renderer}
              selected={sel.includes(i)}
              dimmed={!!drag && drag.indices.includes(i)}
              annos={byPage.get(i)}
              onPointerDown={onThumbDown}
            />
          ))}
          {drag?.line ? (
            <div
              className="pointer-events-none absolute w-0.5 rounded-full bg-[#2747c0] transition-[left,top] duration-75"
              style={{ left: drag.line.left - 1, top: drag.line.top, height: drag.line.height - 8 }}
            />
          ) : null}
        </div>
      </div>
      {drag ? (
        <div
          className="pointer-events-none fixed top-0 left-0 z-50 rounded-md bg-foreground px-2 py-1 text-xs text-background"
          style={{ transform: `translate(${drag.x + 12}px, ${drag.y + 12}px)` }}
        >
          {drag.indices.length === 1 ? `Page ${drag.indices[0] + 1}` : `${drag.indices.length} pages`}
        </div>
      ) : null}
      <ActionBar tab={tab} />
    </div>
  )
}

/** Keyboard actions in the Pages view. Returns true when the key was used. */
export function organizerKey(e: KeyboardEvent, tab: Tab) {
  const sel = [...getState().pageSel].sort((a, b) => a - b)
  const mod = e.metaKey || e.ctrlKey
  const key = e.key.toLowerCase()
  const run = (fn: () => unknown) => {
    e.preventDefault()
    change(tab, fn)
    return true
  }
  if (mod && key === "a") {
    e.preventDefault()
    setState({ pageSel: tab.pages.map((_, i) => i) })
    return true
  }
  if (e.key === "Escape" && sel.length) {
    setState({ pageSel: [] })
    return true
  }
  if (!sel.length) {
    if (["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"].includes(e.key) && !mod) {
      e.preventDefault()
      setState({ pageSel: [0] })
      return true
    }
    return false
  }
  if (mod && key === "d") return run(() => duplicatePages(sel))
  if (mod) return false
  if (e.key === "Delete" || e.key === "Backspace") return run(() => deletePages(sel))
  if (key === "r") return run(() => rotatePages(sel, e.shiftKey ? -90 : 90))
  if (e.key === "Enter") {
    e.preventDefault()
    showPageLater(sel[0])
    setView("sign")
    return true
  }
  const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key]
  if (step) {
    e.preventDefault()
    const last = getState().pageSel[getState().pageSel.length - 1]
    const next = Math.max(0, Math.min(tab.pages.length - 1, last + step))
    setState({ pageSel: e.shiftKey ? [...new Set([...getState().pageSel, next])] : [next] })
    document.querySelector(`[data-thumb="${next}"]`)?.scrollIntoView({ block: "nearest" })
    return true
  }
  return false
}
