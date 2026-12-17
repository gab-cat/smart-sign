import { CopyIcon, DownloadIcon, MinusIcon, PlusIcon, Redo2Icon, Undo2Icon } from "lucide-react"
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Kbd } from "@/components/ui/kbd"
import { AnnoView, MarkSvg, StampSvg, textCss } from "@/components/anno-view"
import { stampLayout } from "@/lib/stamps"
import { PageRail } from "@/components/page-rail"
import { Tip } from "@/components/tip"
import { clamp, formatDate } from "@/lib/constants"
import { bytesToB64, callNative, isNative, saveFile } from "@/lib/native"
import { cropPage, imageBoxes, type Box } from "@/lib/page-objects"
import { pictureSize } from "@/lib/picture"
import { PageRenderer } from "@/lib/renderer"
import { SHAPES } from "@/lib/shapes"
import { baseName, defaultImageSize } from "@/lib/signature"
import type { Anno, Mode, PageInfo, ShapeKind, Tab } from "@/lib/types"
import { capturePointer, cn } from "@/lib/utils"
import {
  addText,
  anchorAt,
  commitEditing,
  dragShape,
  endShape,
  fitScale,
  getPageInView,
  goToPage,
  markSize,
  stampScale,
  MAX_SCALE,
  MIN_SCALE,
  onPageInView,
  placeAt,
  redo,
  registerViewer,
  select,
  setPageInView,
  setScale,
  startShape,
  takeAnchor,
  takePendingPage,
  undo,
  zoomFit,
  zoomIn,
  zoomOut,
  type ZoomAnchor,
} from "@/state/docs"
import { activeSet, activeTab, getState, setState, updateTab, useApp } from "@/state/store"

const usePageInView = () => useSyncExternalStore(onPageInView, getPageInView)

/** Where each tab was scrolled to, so switching tabs comes back to the same place. */
const scrollMemory = new Map<string, number>()

// ---------- A picture inside the PDF, picked to copy or save ----------
async function pickedPicture() {
  const s = getState()
  const t = activeTab(s)
  if (!t || !s.pdfImage) return null
  const p = t.pages[s.pdfImage.page]
  const b = (await imageBoxes(p))[s.pdfImage.index]
  if (!b) return null
  return { t, page: s.pdfImage.page, bytes: new Uint8Array(await (await cropPage(p, b)).arrayBuffer()) }
}

export async function copyPdfPicture() {
  try {
    const pic = await pickedPicture()
    if (!pic) return
    if (isNative) await callNative("copyImage", { data: bytesToB64(pic.bytes) })
    else await navigator.clipboard.write([new ClipboardItem({ "image/png": new Blob([pic.bytes as BlobPart], { type: "image/png" }) })])
    toast("Picture copied")
  } catch (err) {
    console.error(err)
    toast.error("Could not copy the picture.")
  }
}

async function savePdfPicture() {
  try {
    const pic = await pickedPicture()
    if (!pic) return
    const r = await saveFile(pic.bytes, `${baseName(pic.t.name)} picture, page ${pic.page + 1}.png`, pic.t.dir, "image/png")
    if (r) toast(`Saved ${r.name}`)
  } catch (err) {
    console.error(err)
    toast.error("Could not save the picture.")
  }
}

function PictureSelection({ p, index, scale }: { p: PageInfo; index: number; scale: number }) {
  const [box, setBox] = useState<Box | null>(null)
  useEffect(() => {
    let live = true
    imageBoxes(p).then((list) => live && setBox(list[index] || null))
    return () => {
      live = false
    }
  }, [p, index])
  if (!box) return null
  return (
    <div className="pdf-picture-picked" style={{ left: box.x * scale, top: box.y * scale, width: box.w * scale, height: box.h * scale }}>
      <div
        data-item-bar
        onPointerDown={(e) => {
          e.stopPropagation()
          e.preventDefault()
        }}
        className="enter-pop absolute bottom-[calc(100%+9px)] -left-[5px] z-10 flex gap-px rounded-md border bg-popover p-0.5 text-[13px] leading-none text-popover-foreground"
      >
        <Tip label="Copy picture" keys="⌘ C" side="top">
          <Button variant="ghost" size="xs" className="gap-1.5" onClick={copyPdfPicture}>
            <CopyIcon />
            Copy
          </Button>
        </Tip>
        <Tip label="Save as PNG" side="top">
          <Button variant="ghost" size="xs" className="gap-1.5" onClick={savePdfPicture}>
            <DownloadIcon />
            Save
          </Button>
        </Tip>
      </div>
    </div>
  )
}

// ---------- One page ----------
type PageProps = {
  i: number
  p: PageInfo
  scale: number
  renderer: PageRenderer
  annos: Anno[] | undefined
  selected: number | null
  flash: number[]
  picked: number | null
}

const PageView = memo(function PageView({ i, p, scale, renderer, annos, selected, flash, picked }: PageProps) {
  const el = useRef<HTMLDivElement>(null)
  const holder = useRef<HTMLDivElement>(null)
  const text = useRef<HTMLDivElement>(null)
  const pictures = useRef<HTMLDivElement>(null)
  const spot = useApp((s) => (s.spot?.page === i ? s.spot : null))
  useEffect(() => renderer.observe(i, el.current!, holder.current!, { text: text.current, images: pictures.current }), [renderer, i])

  const point = (e: { clientX: number; clientY: number }) => {
    const r = el.current!.getBoundingClientRect()
    return { x: clamp((e.clientX - r.left) / scale, 0, p.w), y: clamp((e.clientY - r.top) / scale, 0, p.h) }
  }

  const drawShape = (e: React.PointerEvent, kind: ShapeKind) => {
    const page = el.current!
    const start = point(e)
    const id = startShape(kind, i, start.x, start.y)
    capturePointer(page, e.pointerId)
    const move = (ev: PointerEvent) => {
      const q = point(ev)
      dragShape(id, kind, start.x, start.y, q.x, q.y, ev.shiftKey)
    }
    const up = () => {
      page.removeEventListener("pointermove", move)
      page.removeEventListener("pointerup", up)
      page.removeEventListener("pointercancel", up)
      endShape(id)
    }
    page.addEventListener("pointermove", move)
    page.addEventListener("pointerup", up)
    page.addEventListener("pointercancel", up)
  }

  const onPointerDown = (e: React.PointerEvent) => {
    const target = e.target as HTMLElement
    if (e.button !== 0 || target.closest("[data-anno], [data-item-bar]")) return
    const mode = getState().mode
    if (mode) {
      e.preventDefault()
      commitEditing()
      if (mode.type === "shape") return drawShape(e, mode.kind)
      const { x, y } = point(e)
      placeAt(i, x, y)
      return
    }
    commitEditing()
    select(null)
    const pic = target.closest<HTMLElement>("[data-pdf-image]")
    if (pic) {
      e.preventDefault()
      window.getSelection()?.removeAllRanges()
      setState({ pdfImage: { page: i, index: Number(pic.dataset.pdfImage) } })
    } else if (getState().pdfImage) setState({ pdfImage: null })
  }
  // A double-click adds text, so it should not also select a word of the page's own text.
  const onMouseDown = (e: React.MouseEvent) => {
    if (e.detail >= 2 && !(e.target as HTMLElement).closest("[data-anno]")) e.preventDefault()
  }
  const onDoubleClick = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest("[data-anno], [data-item-bar]") || getState().mode) return
    window.getSelection()?.removeAllRanges()
    setState({ pdfImage: null })
    const { x, y } = point(e)
    addText(i, x, y, "")
  }

  return (
    <div
      ref={el}
      className="pdf-page"
      data-page={i}
      data-loading=""
      style={{ width: p.w * scale, height: p.h * scale, "--i": i, "--scale-factor": scale } as React.CSSProperties}
      onPointerDown={onPointerDown}
      onMouseDown={onMouseDown}
      onDoubleClick={onDoubleClick}
    >
      <div ref={holder} className="pdf-canvas" />
      <div ref={text} className="textLayer" />
      <div ref={pictures} className="pdf-pictures" />
      {picked != null ? <PictureSelection p={p} index={picked} scale={scale} /> : null}
      {spot ? (
        <div
          key={spot.at}
          aria-hidden
          className="blank-spot"
          style={{ left: (spot.x0 - 3) * scale, top: (spot.y0 - 2) * scale, width: (spot.x1 - spot.x0 + 6) * scale, height: (spot.y1 - spot.y0 + 4) * scale }}
        />
      ) : null}
      {annos?.map((a) => (
        <AnnoView key={a.id} a={a} scale={scale} page={p} selected={a.id === selected} flash={flash.includes(a.id)} />
      ))}
    </div>
  )
})

// ---------- What follows the pointer while placing ----------
function GhostContent({ mode, scale, page }: { mode: Mode; scale: number; page: PageInfo | undefined }) {
  const set = useApp(activeSet)
  if (mode.type === "sig") {
    const sig = set[mode.slot]
    if (!sig) return null
    const { w, h } = defaultImageSize(sig, mode.slot)
    return <img src={sig.src} alt="" className="block" style={{ width: w * scale, height: h * scale }} />
  }
  if (mode.type === "image") {
    const { w, h } = pictureSize(mode, page || { w: 612, h: 792 })
    return <img src={mode.src} alt="" className="block" style={{ width: w * scale, height: h * scale }} />
  }
  if (mode.type === "mark") {
    const size = markSize() * scale
    return (
      <div style={{ width: size, height: size, color: set.style.color }} className="[&_svg]:size-full">
        <MarkSvg kind={mode.kind} />
      </div>
    )
  }
  if (mode.type === "stamp") {
    const l = stampLayout(mode.label, mode.dated ? formatDate(set.dateFormat) : undefined)
    const k = stampScale() * scale
    return (
      <div style={{ width: l.w * k, height: l.h * k, color: set.style.color }}>
        <StampSvg label={mode.label} date={mode.dated ? formatDate(set.dateFormat) : undefined} />
      </div>
    )
  }
  if (mode.type === "text") {
    if (mode.text) return <div style={{ ...textCss(set.style, scale), whiteSpace: "pre" }}>{mode.text}</div>
    return <div style={{ ...textCss(set.style, scale), whiteSpace: "pre", fontStyle: "normal", fontWeight: 400, textDecoration: "none", color: "#9b9ba3" }}>Type here</div>
  }
  return null
}

function hintFor(m: Mode) {
  if (m.type === "sig") return m.slot === "initials" ? "Click where your initials go" : "Click where your signature goes"
  if (m.type === "mark") return m.kind === "check" ? "Click to add checkmarks" : "Click to add crosses"
  if (m.type === "image") return "Click where the picture goes"
  if (m.type === "stamp") return `Click where the ${m.label === "N/A" ? "N/A" : m.label.toLowerCase()} stamp goes`
  if (m.type === "shape") {
    const name = (SHAPES.find((s) => s.kind === m.kind)?.name || "shape").toLowerCase()
    const shift = m.kind === "rect" ? "a square" : m.kind === "ellipse" ? "a circle" : "a straight line"
    return (
      <>
        Drag to draw {name === "ellipse" || name === "arrow" ? "an" : "a"} {name}
        <span className="opacity-60">Shift for {shift}</span>
      </>
    )
  }
  if (m.label) return `Click where your ${m.label} goes`
  return "Click where the text goes"
}

function PlaceHint() {
  const mode = useApp((s) => s.mode)
  const dragging = useApp((s) => s.dragging)
  if (!mode) return null
  return (
    <div
      key={mode.id}
      className="enter pointer-events-none absolute top-3 left-1/2 z-20 flex h-8 -translate-x-1/2 items-center gap-2 rounded-md bg-foreground pr-1.5 pl-3 whitespace-nowrap text-background"
    >
      {dragging ? "Drop it on the page" : hintFor(mode)}
      <Kbd className="bg-background/15 text-background">Esc</Kbd>
    </div>
  )
}

// ---------- Dock ----------
/** The page number, which can be typed over to go to another page. */
function PageField({ count }: { count: number }) {
  const page = Math.min(usePageInView(), count - 1)
  const [typed, setTyped] = useState<string | null>(null)
  const [bad, setBad] = useState(false)
  const value = typed ?? String(page + 1)
  const go = (el: HTMLInputElement) => {
    const n = parseInt(value, 10)
    if (!(n >= 1 && n <= count)) {
      setBad(true)
      setTimeout(() => setBad(false), 420)
      return
    }
    goToPage(n - 1)
    setTyped(null)
    el.blur()
  }
  return (
    <div className="flex h-7 items-center gap-1 pr-2 pl-1 tabular-nums">
      <Tip label="Go to page" side="top">
        <input
          aria-label={`Page, of ${count}`}
          inputMode="numeric"
          spellCheck={false}
          autoComplete="off"
          value={value}
          data-bad={bad ? "" : undefined}
          style={{ width: `calc(${Math.max(2, String(count).length)}ch + 12px)` }}
          className="page-field h-6 rounded-md bg-transparent text-center font-medium outline-none transition-colors hover:bg-accent focus:bg-background focus:ring-2 focus:ring-ring"
          onFocus={(e) => {
            const input = e.currentTarget
            setTyped(String(page + 1))
            requestAnimationFrame(() => input.select())
          }}
          onBlur={() => setTyped(null)}
          onChange={(e) => setTyped(e.target.value.replace(/[^0-9]/g, "").slice(0, 5))}
          onKeyDown={(e) => {
            const input = e.currentTarget
            if (e.key === "Enter") {
              e.preventDefault()
              go(input)
            } else if (e.key === "Escape") {
              e.preventDefault()
              e.stopPropagation()
              setTyped(null)
              input.blur()
            } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
              e.preventDefault()
              const next = clamp(page + (e.key === "ArrowUp" ? -1 : 1), 0, count - 1)
              goToPage(next)
              setTyped(String(next + 1))
              requestAnimationFrame(() => input.select())
            }
          }}
        />
      </Tip>
      <span aria-hidden="true">/ {count}</span>
    </div>
  )
}

function Dock({ tab }: { tab: Tab }) {
  const busy = useApp((s) => s.pageBusy)
  return (
    <div className="enter absolute bottom-3.5 left-1/2 z-20 flex -translate-x-1/2 items-center gap-0.5 rounded-lg border bg-popover p-[3px]">
      <Tip label="Undo" keys="⌘ Z" side="top">
        <Button variant="ghost" size="icon-sm" aria-label="Undo" disabled={!tab.undo.length || busy} onClick={() => undo()}>
          <Undo2Icon />
        </Button>
      </Tip>
      <Tip label="Redo" keys="⇧ ⌘ Z" side="top">
        <Button variant="ghost" size="icon-sm" aria-label="Redo" disabled={!tab.redo.length || busy} onClick={() => redo()}>
          <Redo2Icon />
        </Button>
      </Tip>
      <span className="mx-1 h-4 w-px bg-border" />
      <Tip label="Zoom out" keys="⌘ −" side="top">
        <Button variant="ghost" size="icon-sm" aria-label="Zoom out" disabled={tab.scale <= MIN_SCALE} onClick={zoomOut}>
          <MinusIcon />
        </Button>
      </Tip>
      <Tip label={tab.fit ? "Fits the width" : "Fit width"} keys="⌘ 0" side="top">
        <Button variant="ghost" size="sm" className="w-[54px] px-0 font-medium tabular-nums" onClick={zoomFit}>
          {Math.round(tab.scale * 100)}%
        </Button>
      </Tip>
      <Tip label="Zoom in" keys="⌘ +" side="top">
        <Button variant="ghost" size="icon-sm" aria-label="Zoom in" disabled={tab.scale >= MAX_SCALE} onClick={zoomIn}>
          <PlusIcon />
        </Button>
      </Tip>
      <span className="mx-1 h-4 w-px bg-border" />
      <PageField count={tab.pages.length} />
    </div>
  )
}

// ---------- The document ----------
type LiveZoom = { base: number; k: number; anchor: ZoomAnchor | null; sx: number; sy: number; timer: number }

export function Viewer({ tab }: { tab: Tab }) {
  const scroller = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const ghost = useRef<HTMLDivElement>(null)
  const live = useRef<LiveZoom | null>(null)
  const tops = useRef<number[]>([])
  const frame = useRef(0)
  const mode = useApp((s) => s.mode)
  const selected = useApp((s) => s.selected)
  const flash = useApp((s) => s.flash)
  const filling = useApp((s) => s.filling)
  const pdfImage = useApp((s) => s.pdfImage)
  const tabRef = useRef(tab)
  useLayoutEffect(() => {
    tabRef.current = tab
  })

  const renderer = useMemo(() => new PageRenderer(tab.pages), [tab.pages])
  const byPage = useMemo(() => {
    const m = new Map<number, Anno[]>()
    for (const a of tab.annos) {
      const list = m.get(a.page)
      if (list) list.push(a)
      else m.set(a.page, [a])
    }
    return m
  }, [tab.annos])

  // Where each page starts, for the page in view and the rail.
  const measure = () => {
    const el = scroller.current
    if (el) tops.current = [...el.querySelectorAll<HTMLElement>(".pdf-page")].map((p) => p.offsetTop)
  }

  // The page in view, worked out at most once a frame from the measured page tops.
  const onScroll = () => {
    if (frame.current) return
    frame.current = requestAnimationFrame(() => {
      frame.current = 0
      const el = scroller.current
      if (!el) return
      scrollMemory.set(tabRef.current.id, el.scrollTop)
      const probe = el.scrollTop + el.clientHeight / 3
      const list = tops.current
      let lo = 0
      let hi = list.length - 1
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1
        if (list[mid] <= probe) lo = mid
        else hi = mid - 1
      }
      setPageInView(Math.max(0, lo))
    })
  }

  // Fit the first time this tab is shown, then come back to where it was scrolled.
  useLayoutEffect(() => {
    const el = scroller.current!
    registerViewer(el)
    if (!tabRef.current.scale) updateTab(tabRef.current.id, { scale: fitScale(tabRef.current), fit: true })
    return () => registerViewer(null)
  }, [])
  useLayoutEffect(() => {
    const el = scroller.current!
    if (!tab.scale) return
    const page = takePendingPage()
    const target = page != null ? el.querySelector<HTMLElement>(`[data-page="${page}"]`) : null
    const saved = scrollMemory.get(tab.id)
    if (target) el.scrollTop = target.offsetTop - 24
    else if (saved != null) el.scrollTop = saved
    // Only on the first layout of this tab.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.id, !tab.scale])

  // After a zoom: drop the live preview and keep the anchored point where it was on screen.
  useLayoutEffect(() => {
    const el = scroller.current
    const c = content.current
    if (c) {
      c.style.transform = ""
      c.style.transformOrigin = ""
    }
    measure()
    const a = takeAnchor()
    if (!a || !el) return
    const pageEl = el.querySelector<HTMLElement>(`.pdf-page[data-page="${a.page}"]`)
    if (!pageEl) return
    el.scrollTop = pageEl.offsetTop + a.y * tab.scale - a.sy
    el.scrollLeft = pageEl.offsetLeft + a.x * tab.scale - a.sx
  }, [tab.scale])

  useEffect(() => {
    renderer.attach(scroller.current!)
    return () => renderer.destroy()
  }, [renderer])
  useEffect(() => {
    renderer.setScale(tab.scale)
  }, [renderer, tab.scale])

  // Follow the window width until someone zooms by hand.
  useEffect(() => {
    const el = scroller.current!
    let w = el.clientWidth
    const ro = new ResizeObserver(() => {
      measure()
      if (el.clientWidth === w) return
      w = el.clientWidth
      const t = tabRef.current
      if (t.fit && t.scale) setScale(fitScale(t), true)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Pinch to zoom. The pages scale live as one picture, then are laid out and drawn sharp once
  // the fingers stop, with the point under them kept in place.
  useEffect(() => {
    const el = scroller.current!
    const commit = () => {
      const L = live.current
      if (!L) return
      clearTimeout(L.timer)
      live.current = null
      if (Math.abs(L.k - 1) < 0.002) {
        if (content.current) content.current.style.transform = ""
        return
      }
      setScale(L.base * L.k, false, L.anchor)
    }
    const preview = (k: number, clientX: number, clientY: number, settle: number) => {
      const r = el.getBoundingClientRect()
      let L = live.current
      if (!L) {
        const sx = clientX - r.left
        const sy = clientY - r.top
        L = live.current = { base: tabRef.current.scale, k: 1, anchor: anchorAt(sx, sy), sx, sy, timer: 0 }
      }
      L.k = clamp(k, MIN_SCALE / L.base, MAX_SCALE / L.base)
      const c = content.current!
      c.style.transformOrigin = `${el.scrollLeft + L.sx}px ${el.scrollTop + L.sy}px`
      c.style.transform = `scale(${L.k})`
      clearTimeout(L.timer)
      L.timer = window.setTimeout(commit, settle)
    }
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return
      e.preventDefault()
      preview((live.current?.k ?? 1) * Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY, 160)
    }
    type Gesture = Event & { scale: number; clientX: number; clientY: number }
    const start = (e: Event) => e.preventDefault()
    const change = (e: Event) => {
      e.preventDefault()
      const g = e as Gesture
      preview(g.scale, g.clientX, g.clientY, 400)
    }
    const end = (e: Event) => {
      e.preventDefault()
      commit()
    }
    el.addEventListener("wheel", wheel, { passive: false })
    el.addEventListener("gesturestart", start)
    el.addEventListener("gesturechange", change)
    el.addEventListener("gestureend", end)
    return () => {
      el.removeEventListener("wheel", wheel)
      el.removeEventListener("gesturestart", start)
      el.removeEventListener("gesturechange", change)
      el.removeEventListener("gestureend", end)
      if (live.current) clearTimeout(live.current.timer)
    }
  }, [])

  // Show what Smart Fill placed, then let the highlight fade.
  useEffect(() => {
    if (!flash.length) return
    const first = scroller.current?.querySelector(`[data-anno="${flash[0]}"]`)
    first?.scrollIntoView({ block: "center", behavior: "smooth" })
    const t = setTimeout(() => setState({ flash: [] }), 1600)
    return () => clearTimeout(t)
  }, [flash])

  useEffect(() => {
    setPageInView(0)
    const f = requestAnimationFrame(() => {
      measure()
      onScroll()
    })
    return () => {
      cancelAnimationFrame(f)
      cancelAnimationFrame(frame.current)
      frame.current = 0
    }
  }, [tab.id, tab.version])

  // While a sidebar item is dragged, its preview follows the pointer everywhere, and fades
  // where letting go wouldn't place it.
  const dragging = useApp((s) => s.dragging)
  useEffect(() => {
    if (!dragging) return
    const move = (e: PointerEvent) => {
      const g = ghost.current
      if (!g) return
      const onPage = !!(document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest(".pdf-page")
      g.hidden = false
      g.toggleAttribute("data-off", !onPage)
      g.style.transform = `translate(${e.clientX}px, ${e.clientY}px) translate(${g.dataset.left ? "0" : "-50%"}, -50%)`
    }
    window.addEventListener("pointermove", move)
    return () => window.removeEventListener("pointermove", move)
  }, [dragging])

  const onPointerMove = (e: React.PointerEvent) => {
    const g = ghost.current
    if (!g || !getState().mode || getState().dragging) return
    const onPage = !!(e.target as HTMLElement).closest(".pdf-page") && !(e.target as HTMLElement).closest("[data-anno]")
    g.hidden = !onPage
    g.style.transform = `translate(${e.clientX}px, ${e.clientY}px) translate(${g.dataset.left ? "0" : "-50%"}, -50%)`
  }

  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={scroller}
        className={cn("absolute inset-0 overflow-auto", mode && "placing", filling && "scanning")}
        onScroll={onScroll}
        onPointerMove={onPointerMove}
        data-scroller
        onPointerLeave={() => ghost.current && !getState().dragging && (ghost.current.hidden = true)}
        onPointerDown={(e) => {
          if (e.target === e.currentTarget || (e.target as HTMLElement).hasAttribute("data-pages")) {
            commitEditing()
            select(null)
            if (getState().pdfImage) setState({ pdfImage: null })
          }
        }}
      >
        <div ref={content} data-pages className="flex min-w-fit flex-col items-center px-8 pt-8 pb-24">
          {tab.scale
            ? tab.pages.map((p, i) => (
                <PageView
                  key={`${tab.version}:${i}`}
                  i={i}
                  p={p}
                  scale={tab.scale}
                  renderer={renderer}
                  annos={byPage.get(i)}
                  selected={selected}
                  flash={flash}
                  picked={pdfImage?.page === i ? pdfImage.index : null}
                />
              ))
            : null}
        </div>
      </div>
      {mode && mode.type !== "shape" ? (
        <div ref={ghost} className="ghost" hidden data-left={mode.type === "text" ? "1" : undefined}>
          <GhostContent mode={mode} scale={tab.scale} page={tab.pages[getPageInView()]} />
        </div>
      ) : null}
      <PlaceHint />
      {tab.scale ? <PageRail tab={tab} scroller={scroller} tops={tops} /> : null}
      <Dock tab={tab} />
    </div>
  )
}
