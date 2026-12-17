import { useEffect, useRef, useState } from "react"
import { useLeaving } from "@/lib/leaving"
import { clamp } from "@/lib/constants"
import type { PageInfo, Tab } from "@/lib/types"
import { capturePointer } from "@/lib/utils"
import { goToPage } from "@/state/docs"

// Small drawings of pages for the preview, kept while the page object lives.
const PEEK_W = 128
const thumbs = new WeakMap<object, Promise<HTMLCanvasElement>>()
function thumb(p: PageInfo) {
  let hit = thumbs.get(p.page)
  if (!hit) {
    hit = (async () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const vp = p.page.getViewport({ scale: (PEEK_W / p.w) * dpr })
      const c = document.createElement("canvas")
      c.width = Math.ceil(vp.width)
      c.height = Math.ceil(vp.height)
      const ctx = c.getContext("2d")!
      ctx.fillStyle = "#fff"
      ctx.fillRect(0, 0, c.width, c.height)
      await p.page.render({ canvasContext: ctx, viewport: vp }).promise
      return c
    })()
    hit.catch(() => thumbs.delete(p.page))
    thumbs.set(p.page, hit)
  }
  return hit
}

function PeekPicture({ p }: { p: PageInfo }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let live = true
    thumb(p).then((c) => {
      if (!live || !box.current) return
      const copy = document.createElement("canvas")
      copy.width = c.width
      copy.height = c.height
      copy.getContext("2d")!.drawImage(c, 0, 0)
      box.current.replaceChildren(copy)
    })
    return () => {
      live = false
    }
  }, [p])
  return (
    <div
      ref={box}
      className="peek-page overflow-hidden rounded-[3px] bg-white ring-1 ring-black/10 dark:ring-white/10 [&>canvas]:block [&>canvas]:size-full"
      style={{ width: PEEK_W, height: (PEEK_W * p.h) / p.w }}
    />
  )
}

/**
 * Stands in for the scrollbar: a slim thumb shows where you are in the document; hovering the
 * rail shows the page at that spot, a click goes there, and the thumb can be dragged.
 */
export function PageRail({ tab, scroller, tops }: { tab: Tab; scroller: React.RefObject<HTMLDivElement | null>; tops: React.RefObject<number[]> }) {
  const rail = useRef<HTMLDivElement>(null)
  const thumbEl = useRef<HTMLDivElement>(null)
  const [peek, setPeek] = useState<{ page: number; y: number; h: number } | null>(null)
  const [dragging, setDragging] = useState(false)
  const [ticks, setTicks] = useState<number[]>([])
  const [scrollable, setScrollable] = useState(false)

  // Keep the thumb in step with the scroll position, once a frame.
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    let frame = 0
    const paint = () => {
      frame = 0
      const r = rail.current
      const t = thumbEl.current
      if (!r || !t) return
      const H = r.clientHeight
      const total = Math.max(1, el.scrollHeight)
      const can = el.scrollHeight > el.clientHeight + 2
      setScrollable(can)
      const h = Math.max(28, (el.clientHeight / total) * H)
      const top = (el.scrollTop / Math.max(1, total - el.clientHeight)) * (H - h)
      t.style.height = `${h}px`
      t.style.transform = `translateY(${clamp(top, 0, H - h)}px)`
      r.dataset.moving = ""
      clearTimeout(idle)
      idle = window.setTimeout(() => r && delete r.dataset.moving, 900)
    }
    let idle = 0
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(paint)
    }
    const measureTicks = () => {
      const r = rail.current
      if (!r) return
      const total = Math.max(1, el.scrollHeight)
      const list = tops.current || []
      setTicks(list.length > 1 && list.length <= 400 ? list.map((y) => (y / total) * r.clientHeight) : [])
      onScroll()
    }
    el.addEventListener("scroll", onScroll, { passive: true })
    const ro = new ResizeObserver(measureTicks)
    ro.observe(el)
    if (el.firstElementChild) ro.observe(el.firstElementChild)
    measureTicks()
    return () => {
      el.removeEventListener("scroll", onScroll)
      ro.disconnect()
      cancelAnimationFrame(frame)
      clearTimeout(idle)
    }
  }, [scroller, tops, tab.scale, tab.version, tab.pages.length])

  /** The page at a height on the rail: the rail stands for the whole document. */
  const pageAt = (y: number) => {
    const el = scroller.current
    const r = rail.current
    if (!el || !r) return 0
    const docY = (clamp(y, 0, r.clientHeight) / r.clientHeight) * el.scrollHeight
    const list = tops.current || []
    let i = 0
    while (i < list.length - 1 && list[i + 1] <= docY) i++
    return i
  }
  const localY = (e: { clientY: number }) => e.clientY - (rail.current?.getBoundingClientRect().top || 0)
  const peekAt = (e: { clientY: number }) => setPeek({ page: pageAt(localY(e)), y: localY(e), h: rail.current?.clientHeight || 0 })

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    const el = scroller.current
    const r = rail.current
    if (!el || !r) return
    e.preventDefault()
    const onThumb = e.target === thumbEl.current
    if (!onThumb) {
      // A click on the rail goes to the page shown in the preview.
      goToPage(pageAt(localY(e)))
      return
    }
    capturePointer(r, e.pointerId)
    setDragging(true)
    const startY = e.clientY
    const startTop = el.scrollTop
    const ratio = el.scrollHeight / r.clientHeight
    const move = (ev: PointerEvent) => {
      el.scrollTop = startTop + (ev.clientY - startY) * ratio
      peekAt(ev)
    }
    const up = () => {
      r.removeEventListener("pointermove", move)
      r.removeEventListener("pointerup", up)
      r.removeEventListener("pointercancel", up)
      setDragging(false)
    }
    r.addEventListener("pointermove", move)
    r.addEventListener("pointerup", up)
    r.addEventListener("pointercancel", up)
  }

  const [shownPeek, peekLeaving] = useLeaving(peek)
  const p = shownPeek ? tab.pages[shownPeek.page] : null
  const peekH = p ? (PEEK_W * p.h) / p.w + 30 : 0

  return (
    <div
      ref={rail}
      className="page-rail"
      data-hidden={scrollable ? undefined : ""}
      data-dragging={dragging ? "" : undefined}
      role="scrollbar"
      aria-orientation="vertical"
      aria-label="Pages"
      aria-valuemin={1}
      aria-valuemax={tab.pages.length}
      aria-valuenow={peek ? peek.page + 1 : undefined}
      onPointerDown={onPointerDown}
      onPointerMove={(e) => {
        if (!dragging) peekAt(e)
      }}
      onPointerLeave={() => !dragging && setPeek(null)}
    >
      <div className="page-rail-track">
        {ticks.map((y, i) => (i ? <span key={i} className="page-rail-tick" style={{ top: y }} /> : null))}
      </div>
      <div ref={thumbEl} className="page-rail-thumb" />
      {p && shownPeek ? (
        <div
          data-leaving={peekLeaving ? "" : undefined}
          className="peek enter-pop pointer-events-none absolute right-[22px] flex flex-col gap-1.5 rounded-lg border bg-popover p-1.5"
          style={{ top: clamp(shownPeek.y - peekH / 2, 0, Math.max(0, shownPeek.h - peekH)) }}
        >
          <PeekPicture p={p} />
          <span className="px-0.5 pb-0.5 text-xs font-medium tabular-nums">
            Page {shownPeek.page + 1} of {tab.pages.length}
          </span>
        </div>
      ) : null}
    </div>
  )
}
