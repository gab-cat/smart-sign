import { CopyIcon, FilePlusIcon, ArrowCounterClockwiseIcon, ArrowClockwiseIcon, ScissorsIcon, ArrowSquareOutIcon, TrashIcon, XIcon } from "@phosphor-icons/react"
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { MarkSvg, ShapeSvg, StampSvg, textCss } from "@/components/anno-view"
import { Tip } from "@/components/tip"
import { KeptDrawings } from "@/lib/kept-drawings"
import { PageRenderer } from "@/lib/renderer"
import { keptPage } from "@/components/viewer"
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
import { activeTab, getState, setState, useApp } from "@/state/store"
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
async function change(tab: Tab, fn: () => unknown, said?: string) {
  captureThumbs(tab.version)
  await fn()
  const now = activeTab()
  if (said && now?.id === tab.id && now.version > tab.version) announce(said)
}

// ---------- Keyboard focus and selection in the grid ----------
// The grid is one tab stop: the page with focus (the cursor) is the only one Tab reaches, and the
// arrows move it. Shift ranges start at the anchor; `base` is what was selected before the range.
let cursor = 0
let anchor = 0
let base: number[] = []
const cursorListeners = new Set<() => void>()
const onCursor = (f: () => void) => {
  cursorListeners.add(f)
  return () => {
    cursorListeners.delete(f)
  }
}
const getCursor = () => cursor

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches

function setCursor(i: number, focus = true) {
  if (cursor !== i) {
    cursor = i
    cursorListeners.forEach((f) => f())
  }
  if (!focus) return
  const el = document.querySelector<HTMLElement>(`[data-thumb="${i}"]`)
  if (!el) return
  el.focus({ preventScroll: true })
  el.scrollIntoView({ block: "nearest", behavior: reducedMotion() ? "auto" : "smooth" })
}

const pagesLabel = (n: number) => `${n} ${n === 1 ? "page" : "pages"}`
const whichPages = (sorted: number[]) => (sorted.length === 1 ? `page ${sorted[0] + 1}` : pagesLabel(sorted.length))

/** Tells VoiceOver what an action did, without moving focus. */
function announce(text: string) {
  const el = document.querySelector("[data-pages-status]")
  if (!el) return
  el.textContent = ""
  // Cleared first, so the same words twice in a row are still read.
  requestAnimationFrame(() => (el.textContent = text))
}

function selectOnly(i: number) {
  anchor = i
  base = []
  setState({ pageSel: [i] })
}

function toggle(i: number) {
  const cur = getState().pageSel
  const next = cur.includes(i) ? cur.filter((x) => x !== i) : [...cur, i]
  anchor = i
  base = next.filter((x) => x !== i)
  setState({ pageSel: next })
}

/** Selects from the anchor to i, keeping what was picked one by one before. */
function extendTo(i: number) {
  const [a, b] = anchor < i ? [anchor, i] : [i, anchor]
  const range = Array.from({ length: b - a + 1 }, (_, k) => a + k)
  setState({ pageSel: [...new Set([...base, ...range])] })
}

/** How many thumbnails sit in one row, from the layout as it is now (it follows the window width). */
function gridShape() {
  const items = document.querySelectorAll<HTMLElement>("[data-pages-grid] [data-thumb]")
  if (!items.length) return { cols: 1, rows: 1 }
  const top = items[0].offsetTop
  let cols = 0
  while (cols < items.length && items[cols].offsetTop === top) cols++
  const rowH = items[cols] ? items[cols].offsetTop - top : items[0].offsetHeight
  const view = items[0].closest<HTMLElement>("[data-pages-scroller]")?.clientHeight || rowH
  return { cols: Math.max(1, cols), rows: Math.max(1, Math.floor(view / Math.max(1, rowH))) }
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
  count: number
  p: PageInfo
  renderer: PageRenderer
  selected: boolean
  current: boolean
  dimmed: boolean
  annos: Anno[] | undefined
  onPointerDown: (e: React.PointerEvent, i: number) => void
}

const Thumb = memo(function Thumb({ i, count, p, renderer, selected, current, dimmed, annos, onPointerDown }: ThumbProps) {
  const el = useRef<HTMLDivElement>(null)
  const page = useRef<HTMLDivElement>(null)
  const holder = useRef<HTMLDivElement>(null)
  const s = Math.min(BOX.w / p.w, BOX.h / p.h)
  useLayoutEffect(() => renderer.observe(i, page.current!, holder.current!), [renderer, i])
  return (
    <div
      ref={el}
      data-thumb={i}
      role="option"
      aria-label={`Page ${i + 1} of ${count}`}
      aria-selected={selected}
      tabIndex={current ? 0 : -1}
      className={cn("page-thumb group/thumb flex flex-col items-center gap-2 transition-[opacity,outline-color] duration-150", dimmed && "opacity-35")}
      onPointerDown={(e) => onPointerDown(e, i)}
      onFocus={() => setCursor(i, false)}
      onDoubleClick={() => {
        showPageLater(i)
        setView("sign")
      }}
    >
      <div className="grid h-[200px] w-full place-items-center">
        <div
          ref={page}
          data-loading=""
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
      <span aria-hidden className={cn("h-5 rounded px-1.5 text-xs leading-5 tabular-nums", selected && "bg-brand-soft font-medium")}>
        {i + 1}
      </span>
    </div>
  )
})

/** The page actions, along the top of the grid. They act on the selected pages and wait for one. */
function PageActions({ tab }: { tab: Tab }) {
  const sel = useApp((s) => s.pageSel)
  const busy = useApp((s) => s.pageBusy)
  const [running, setRunning] = useState<string | null>(null)
  const sorted = useMemo(() => [...sel].sort((a, b) => a - b), [sel])
  const none = !sorted.length
  const at = none ? tab.pages.length : sorted[sorted.length - 1] + 1
  const blocked = busy || running != null

  const run = async (id: string, fn: () => unknown, said?: string) => {
    if (blocked) return
    setRunning(id)
    try {
      await change(tab, fn, said)
    } finally {
      setRunning(null)
    }
  }

  type Act = { id: string; label: string; tip?: string; short?: string; keys?: string; Icon: typeof XIcon; fn: () => unknown; said?: string; danger?: boolean; any?: boolean; picks?: boolean; wide?: boolean }
  const act = ({ id, label, tip, short, keys, Icon, fn, said, danger, any, picks, wide }: Act) => (
    <Tip key={id} label={tip || label} keys={keys} side="bottom">
      <Button
        variant={danger ? "destructive-ghost" : "ghost"}
        size="sm"
        aria-label={label}
        disabled={(!any && none) || blocked}
        aria-busy={running === id || undefined}
        data-panel={picks ? "open" : undefined}
        // Below the width for words, a button is its icon alone.
        className={cn("h-8 min-w-8 gap-1.5 px-2", wide ? "@[540px]:px-2.5" : "@[780px]:px-2.5")}
        onClick={() => run(id, fn, said)}
      >
        {running === id ? <Spinner /> : <Icon />}
        <span className={cn("hidden", wide ? "@[540px]:inline" : "@[780px]:inline")}>{short || label}</span>
      </Button>
    </Tip>
  )
  const which = whichPages(sorted)

  return (
    <div className="@container relative z-10 flex h-12 shrink-0 items-center gap-0.5 border-b bg-panel px-3" role="toolbar" aria-label="Page actions">
      <span className="flex min-w-[136px] items-center gap-1.5 px-1.5 tabular-nums" aria-hidden>
        {none ? "No pages selected" : sorted.length === 1 ? `Page ${sorted[0] + 1} selected` : `${sorted.length} pages selected`}
        {busy && running == null ? <Spinner className="size-3.5" /> : null}
      </span>
      <Tip label="Clear selection" keys="Esc" side="bottom">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Clear selection"
          // Kept in place while hidden, so the buttons after it never move.
          className={cn("transition-opacity duration-150", none && "invisible opacity-0")}
          disabled={none}
          onClick={() => setState({ pageSel: [] })}
        >
          <XIcon />
        </Button>
      </Tip>
      <span className="mx-1.5 h-4 w-px bg-border" />
      {act({ id: "left", label: "Turn left", keys: "⇧ R", Icon: ArrowCounterClockwiseIcon, fn: () => rotatePages(sorted, -90), said: `Turned ${which} left` })}
      {act({ id: "right", label: "Turn right", keys: "R", Icon: ArrowClockwiseIcon, fn: () => rotatePages(sorted, 90), said: `Turned ${which} right` })}
      {act({ id: "duplicate", label: "Duplicate", keys: "⌘ D", Icon: CopyIcon, fn: () => duplicatePages(sorted), said: `Duplicated ${which}` })}
      {act({ id: "extract", label: "Open in a new tab", short: "New tab", Icon: ArrowSquareOutIcon, fn: () => extractToTab(sorted) })}
      {act({ id: "delete", label: "Delete", keys: "⌫", Icon: TrashIcon, fn: () => deletePages(sorted), danger: true })}
      <span className="ml-auto" />
      {act({
        id: "add",
        label: "Add pages",
        tip: none ? "Add pages at the end" : "Add pages after the selected ones",
        Icon: FilePlusIcon,
        fn: () => insertFiles(at),
        any: true,
        picks: true,
        wide: true,
      })}
      <Tip label="Split into separate PDFs" side="bottom">
        <Button variant="ghost" size="sm" aria-label="Split" disabled={blocked} className="h-8 min-w-8 gap-1.5 px-2 @[540px]:px-2.5" onClick={() => runTool("split")}>
          <ScissorsIcon />
          <span className="hidden @[540px]:inline">Split</span>
        </Button>
      </Tip>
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
  const current = useSyncExternalStore(onCursor, getCursor)
  const tabRef = useRef(tab)
  useLayoutEffect(() => {
    tabRef.current = tab
  })
  /** Whether the grid had focus, so a change that replaces the thumbnails can give it back. */
  const focused = useRef(false)
  const renderer = useMemo(() => new PageRenderer(tab.pages, BOX, tab.bytes), [tab.pages]) // eslint-disable-line react-hooks/exhaustive-deps -- new bytes always come with new pages
  const byPage = useMemo(() => {
    const m = new Map<number, Anno[]>()
    for (const a of tab.annos) m.set(a.page, [...(m.get(a.page) || []), a])
    return m
  }, [tab.annos])

  useEffect(() => {
    renderer.attach(scroller.current!, "600px 0px")
    return () => renderer.destroy()
  }, [renderer])

  // A new document in the grid: the cursor starts on the first selected page.
  useLayoutEffect(() => {
    const first = [...getState().pageSel].sort((a, b) => a - b)[0] ?? 0
    anchor = first
    base = []
    setCursor(Math.min(first, tabRef.current.pages.length - 1), false)
  }, [tab.id])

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

  // After a page change the thumbnails are new elements: the cursor follows its page (or, when
  // that page was deleted, lands on the next one), and focus comes back if the change took it.
  const shown = useRef({ id: tab.id, version: tab.version })
  useLayoutEffect(() => {
    const was = shown.current
    shown.current = { id: tab.id, version: tab.version }
    if (was.id !== tab.id || was.version === tab.version) return
    const plan = lastPlan?.tabId === tab.id && lastPlan.version === tab.version ? lastPlan.plan : null
    let next = Math.min(cursor, tab.pages.length - 1)
    if (plan) {
      const self = (item: (typeof plan)[number]) => item.src === "self"
      const same = plan.findIndex((item) => self(item) && item.index === cursor)
      const after = plan.findIndex((item) => self(item) && item.index > cursor)
      next = same >= 0 ? same : after >= 0 ? after : tab.pages.length - 1
    }
    anchor = next
    base = []
    const lost = !document.activeElement || document.activeElement === document.body
    setCursor(Math.max(0, next), focused.current && lost)
  }, [tab.id, tab.version, tab.pages.length])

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

  const onThumbDown = (e: React.PointerEvent, i: number) => {
    if (e.button !== 0) return
    e.stopPropagation()
    setCursor(i, false)
    if (e.metaKey || e.ctrlKey) return toggle(i)
    if (e.shiftKey) return extendTo(i)
    const cur = getState().pageSel
    const wasSelected = cur.includes(i)
    if (!wasSelected) selectOnly(i)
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
      if (moving && to != null && ev.type === "pointerup") change(tab, () => movePages(indices, to!), `Moved ${whichPages([...indices].sort((a, b) => a - b))}`)
      else if (!moving && wasSelected && cur.length > 1) selectOnly(i)
    }
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", up)
    window.addEventListener("pointercancel", up)
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageActions tab={tab} />
      <div className="relative min-h-0 flex-1">
        <div ref={scroller} data-pages-scroller className="absolute inset-0 scroll-py-5 overflow-y-auto" onPointerDown={() => setState({ pageSel: [] })}>
          <div
            ref={grid}
            data-pages-grid
            role="listbox"
            aria-label="Pages"
            aria-multiselectable
            className={cn("relative grid grid-cols-[repeat(auto-fill,minmax(172px,1fr))] gap-x-4 gap-y-5 px-8 pt-7 pb-12", drag && "cursor-grabbing")}
            onFocus={() => (focused.current = true)}
            onBlur={(e) => {
              // Focus that goes nowhere (a thumbnail was replaced) still belongs to the grid.
              if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget as Node)) focused.current = false
            }}
          >
            {tab.pages.map((p, i) => (
              <Thumb
                key={`${tab.version}:${i}`}
                i={i}
                count={tab.pages.length}
                p={p}
                renderer={renderer}
                selected={sel.includes(i)}
                current={i === current}
                dimmed={!!drag && drag.indices.includes(i)}
                annos={byPage.get(i)}
                onPointerDown={onThumbDown}
              />
            ))}
            {drag?.line ? (
              <div
                aria-hidden
                className="pointer-events-none absolute w-0.5 rounded-full bg-[#2747c0] transition-[left,top] duration-75"
                style={{ left: drag.line.left - 1, top: drag.line.top, height: drag.line.height - 8 }}
              />
            ) : null}
          </div>
        </div>
        <div data-pages-status role="status" aria-live="polite" className="sr-only" />
      </div>
      {drag ? (
        <div
          className="pointer-events-none fixed top-0 left-0 z-50 rounded-md bg-foreground px-2 py-1 text-xs text-background"
          style={{ transform: `translate(${drag.x + 12}px, ${drag.y + 12}px)` }}
        >
          {drag.indices.length === 1 ? `Page ${drag.indices[0] + 1}` : `${drag.indices.length} pages`}
        </div>
      ) : null}
    </div>
  )
}

const NAV_KEYS = ["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp", "Home", "End", "PageUp", "PageDown"]

/**
 * Keyboard actions in the Pages view, following the listbox pattern. Arrows move the focused page
 * (Up and Down by a row) and select it; Shift extends from the anchor; ⌘ moves focus alone, and
 * Space then toggles. Returns true when the key was used.
 */
export function organizerKey(e: KeyboardEvent, tab: Tab) {
  const sel = [...getState().pageSel].sort((a, b) => a - b)
  const mod = e.metaKey || e.ctrlKey
  const key = e.key.toLowerCase()
  const count = tab.pages.length
  const active = document.activeElement
  const inGrid = !!active?.closest("[data-pages-grid]")
  // A button or menu outside the grid keeps Space, Enter and paging keys for itself.
  const elsewhere = !inGrid && !!active && active !== document.body
  const at = Math.min(cursor, count - 1)
  const run = (fn: () => unknown, said?: string) => {
    e.preventDefault()
    change(tab, fn, said)
    return true
  }
  if (mod && key === "a") {
    e.preventDefault()
    setState({ pageSel: tab.pages.map((_, i) => i) })
    announce(`Selected all ${pagesLabel(count)}`)
    return true
  }
  if (e.key === "Escape" && sel.length) {
    setState({ pageSel: [] })
    announce("No pages selected")
    return true
  }
  if (NAV_KEYS.includes(e.key) && !e.altKey) {
    if (elsewhere && !e.key.startsWith("Arrow")) return false
    e.preventDefault()
    // From outside the grid, the first key brings focus to the page it left off on.
    if (!inGrid) {
      setCursor(at)
      if (!sel.length) selectOnly(at)
      return true
    }
    const { cols, rows } = gridShape()
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols, PageDown: cols * rows, PageUp: -cols * rows }[e.key]
    let next = e.key === "Home" ? 0 : e.key === "End" ? count - 1 : at + (step || 0)
    // Up and Down stay in the same column: past the first or last row they stop.
    if (e.key === "ArrowUp" || e.key === "ArrowDown") next = next < 0 || next >= count ? at : next
    next = Math.max(0, Math.min(count - 1, next))
    setCursor(next)
    if (e.shiftKey) extendTo(next)
    else if (!mod) selectOnly(next)
    return true
  }
  if (inGrid && e.key === " " && !mod) {
    e.preventDefault()
    if (e.shiftKey) extendTo(at)
    else toggle(at)
    return true
  }
  if (e.key === "Enter" && !mod && !elsewhere) {
    const page = inGrid ? at : sel[0]
    if (page == null) return false
    e.preventDefault()
    showPageLater(page)
    setView("sign")
    return true
  }
  if (!sel.length) return false
  const which = whichPages(sel)
  if (mod && key === "d") return run(() => duplicatePages(sel), `Duplicated ${which}`)
  if (mod) return false
  if (e.key === "Delete" || e.key === "Backspace") return run(() => deletePages(sel))
  if (key === "r") return run(() => rotatePages(sel, e.shiftKey ? -90 : 90), `Turned ${which} ${e.shiftKey ? "left" : "right"}`)
  return false
}
