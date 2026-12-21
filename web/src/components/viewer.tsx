import { CopyIcon, DownloadSimpleIcon, MinusIcon, ArrowsOutCardinalIcon, PlusIcon, ArrowUUpRightIcon, ArrowUUpLeftIcon } from "@phosphor-icons/react"
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Kbd } from "@/components/ui/kbd"
import { Spinner } from "@/components/ui/spinner"
import { AnnoView, MarkSvg, StampSvg, textCss } from "@/components/anno-view"
import { FieldSpots, useFieldValues } from "@/components/field-layer"
import { openPageMenu, PageMenu } from "@/components/page-menu"
import { stampLayout } from "@/lib/stamps"
import { PageRail } from "@/components/page-rail"
import { Tip } from "@/components/tip"
import { clamp, formatDate } from "@/lib/constants"
import { bytesToB64, callNative, isNative, saveFile } from "@/lib/native"
import { cropPage, imageBoxes, type Pic } from "@/lib/page-objects"
import { pictureSize } from "@/lib/picture"
import { KeptDrawings } from "@/lib/kept-drawings"
import { onWords } from "@/lib/page-text"
import { PageRenderer } from "@/lib/renderer"
import { SHAPES } from "@/lib/shapes"
import { defaultImageSize, docName } from "@/lib/signature"
import type { Anno, Mode, PageInfo, ShapeKind, Tab } from "@/lib/types"
import { capturePointer, cn } from "@/lib/utils"
import { useLeaving } from "@/lib/leaving"
import {
  addText,
  anchorAt,
  carryPages,
  commitEditing,
  dragShape,
  endShape,
  fitScale,
  getPageInView,
  goToPage,
  liftPicture,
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
  updateAnno,
  zoomFit,
  zoomIn,
  zoomOut,
  type ZoomAnchor,
} from "@/state/docs"
import { activeSet, activeTab, getState, setState, updateTab, useApp } from "@/state/store"
import { selectedIds, selectIds } from "@/state/docs"
import { useBlanks } from "@/state/blanks"
import { followGhost, GhostBody } from "@/components/snap-ghost"
import { ensureLayout } from "@/state/item-clipboard"
import { notePlace } from "@/state/session"
import { snapsNow } from "@/state/snapping"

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
    const r = await saveFile(pic.bytes, `${docName(pic.t)} picture, page ${pic.page + 1}.png`, pic.t.dir, "image/png")
    if (r) toast(`Saved ${r.name}`)
  } catch (err) {
    console.error(err)
    toast.error("Could not save the picture.")
  }
}

function PictureSelection({ p, page, index, scale, leaving }: { p: PageInfo; page: number; index: number; scale: number; leaving: boolean }) {
  const [box, setBox] = useState<Pic | null>(null)
  const busy = useApp((s) => s.pageBusy)
  useEffect(() => {
    let live = true
    imageBoxes(p).then((list) => live && setBox(list[index] || null))
    return () => {
      live = false
    }
  }, [p, index])
  if (!box) return null
  return (
    <div className="pdf-picture-picked" data-leaving={leaving ? "" : undefined} style={{ left: box.x * scale, top: box.y * scale, width: box.w * scale, height: box.h * scale }}>
      <div
        data-item-bar
        onPointerDown={(e) => {
          e.stopPropagation()
          e.preventDefault()
        }}
        className="enter-pop absolute bottom-[calc(100%+9px)] -left-[5px] z-10 flex gap-px rounded-md border bg-popover p-0.5 text-[13px] leading-none text-popover-foreground"
      >
        <Tip label={box.liftable ? "Move and resize it. Or drag it, or double-click it." : "Part of a form or drawing, so it stays in place"} side="top">
          <Button variant="ghost" size="xs" className="gap-1.5" disabled={busy} aria-busy={busy} onClick={() => liftPicture(page, index)}>
            {busy ? <Spinner /> : <ArrowsOutCardinalIcon />}
            Move
          </Button>
        </Tip>
        <Tip label="Copy picture" keys="⌘ C" side="top">
          <Button variant="ghost" size="xs" className="gap-1.5" onClick={copyPdfPicture}>
            <CopyIcon />
            Copy
          </Button>
        </Tip>
        <Tip label="Save as PNG" side="top">
          <Button variant="ghost" size="xs" className="gap-1.5" data-panel="save" onClick={savePdfPicture}>
            <DownloadSimpleIcon />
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
  /** The items on this page that are part of a selection of several. */
  chosen: number[]
  flash: number[]
  picked: number | null
}

const sameList = (a: Anno[] | undefined, b: Anno[] | undefined) => a === b || (!!a && !!b && a.length === b.length && a.every((x, k) => x === b[k]))

/** A page draws again only when something on it changed, so typing on one page leaves the others alone. */
const samePage = (a: PageProps, b: PageProps) =>
  a.i === b.i &&
  a.p === b.p &&
  a.scale === b.scale &&
  a.renderer === b.renderer &&
  a.selected === b.selected &&
  a.chosen === b.chosen &&
  a.picked === b.picked &&
  a.flash === b.flash &&
  sameList(a.annos, b.annos)

const NONE: number[] = []

const PageView = memo(function PageView({ i, p, scale, renderer, annos, selected, chosen, flash, picked }: PageProps) {
  const el = useRef<HTMLDivElement>(null)
  const holder = useRef<HTMLDivElement>(null)
  const text = useRef<HTMLDivElement>(null)
  const pictures = useRef<HTMLDivElement>(null)
  const spot = useApp((s) => (s.spot?.page === i ? s.spot : null))
  // The blank Tab is on (state/finish.ts).
  const current = useApp((s) => (s.blank?.blank.page === i && s.blank.tabId === s.activeTabId ? s.blank.blank : null))
  const [shownPick, pickLeaving] = useLeaving(picked)
  useLayoutEffect(() => renderer.observe(i, el.current!, holder.current!, { text: text.current, images: pictures.current }), [renderer, i])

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
      // Near a blank it snaps in when snapping is on; ⌘ does the other (state/snapping).
      placeAt(i, x, y, { free: !snapsNow(e.metaKey) })
      return
    }
    commitEditing()
    // With Shift, a drag box adds to the selection.
    if (!e.shiftKey) select(null)
    const pic = target.closest<HTMLElement>("[data-pdf-image]")
    if (pic) {
      e.preventDefault()
      window.getSelection()?.removeAllRanges()
      const index = Number(pic.dataset.pdfImage)
      setState({ pdfImage: { page: i, index } })
      dragPicture(e, index)
    } else if (getState().pdfImage) setState({ pdfImage: null })
  }

  // Dragging one of the PDF's own pictures takes it off the page as an item that follows the pointer.
  const dragPicture = (e: React.PointerEvent, index: number) => {
    // Taking the picture off redraws the page, so positions come from whichever element is
    // page i at the time, and the pointer is held by the document rather than the page.
    const at = (ev: { clientX: number; clientY: number }) => {
      const node = el.current?.isConnected ? el.current : document.querySelector<HTMLElement>(`[data-pages] .pdf-page[data-page="${i}"]`)
      if (!node) return last
      const r = node.getBoundingClientRect()
      return { x: (ev.clientX - r.left) / scale, y: (ev.clientY - r.top) / scale }
    }
    const start = point(e)
    let last = start
    const follow = () => {
      if (id == null) return
      const a = activeTab()?.annos.find((x) => x.id === id)
      if (!a || a.type !== "image") return
      origin ||= { x: a.x, y: a.y }
      updateAnno(id, { x: clamp(origin.x + last.x - start.x, 0, Math.max(0, p.w - a.w)), y: clamp(origin.y + last.y - start.y, 0, Math.max(0, p.h - a.h)) }, "none")
    }
    let id: number | null = null
    let origin: { x: number; y: number } | null = null
    let lifting = false
    const move = (ev: PointerEvent) => {
      last = at(ev)
      if (!lifting && Math.hypot(last.x - start.x, last.y - start.y) * scale > 4) {
        lifting = true
        capturePointer(document.documentElement, e.pointerId)
        document.documentElement.classList.add("grabbing")
        liftPicture(i, index).then((n) => {
          id = n
          follow()
        })
      }
      follow()
    }
    const up = () => {
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", up)
      window.removeEventListener("pointercancel", up)
      document.documentElement.classList.remove("grabbing")
    }
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", up)
    window.addEventListener("pointercancel", up)
  }
  // A double-click adds text, so it should not also select a word of the page's own text.
  const onMouseDown = (e: React.MouseEvent) => {
    if (e.detail >= 2 && !(e.target as HTMLElement).closest("[data-anno]")) e.preventDefault()
  }
  const onDoubleClick = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest("[data-anno], [data-item-bar]") || getState().mode) return
    window.getSelection()?.removeAllRanges()
    const pic = document.elementsFromPoint(e.clientX, e.clientY).find((n): n is HTMLElement => n instanceof HTMLElement && n.matches("[data-pdf-image]"))
    if (pic && el.current?.contains(pic)) {
      liftPicture(i, Number(pic.dataset.pdfImage))
      return
    }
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
      <FieldSpots i={i} p={p} />
      {shownPick != null ? <PictureSelection p={p} page={i} index={shownPick} scale={scale} leaving={pickLeaving} /> : null}
      {spot ? (
        <div
          key={spot.at}
          aria-hidden
          className="blank-spot"
          style={{ left: (spot.x0 - 3) * scale, top: (spot.y0 - 2) * scale, width: (spot.x1 - spot.x0 + 6) * scale, height: (spot.y1 - spot.y0 + 4) * scale }}
        />
      ) : null}
      {current ? (
        <div
          key={current.id}
          aria-hidden
          className="blank-current"
          style={{ left: (current.x0 - 3) * scale, top: (current.y0 - 2) * scale, width: (current.x1 - current.x0 + 6) * scale, height: (current.y1 - current.y0 + 4) * scale }}
        />
      ) : null}
      {annos?.map((a) => (
        <AnnoView
          key={a.id}
          a={a}
          scale={scale}
          page={p}
          selected={a.id === selected || chosen.includes(a.id)}
          group={chosen.length > 0}
          flash={flash.includes(a.id)}
        />
      ))}
    </div>
  )
}, samePage)

// ---------- What follows the pointer while placing ----------
function GhostContent({ mode, scale, page }: { mode: Mode; scale: number; page: PageInfo | undefined }) {
  const set = useApp(activeSet)
  if (mode.type === "sig") {
    const sig = mode.img || set[mode.slot]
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
  if (m.type === "sig" && m.img) return "Click where their signature goes"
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
  const live = useApp((s) => s.mode)
  const dragging = useApp((s) => s.dragging)
  const [mode, leaving] = useLeaving(live)
  if (!mode) return null
  return (
    <div
      key={mode.id}
      data-leaving={leaving ? "" : undefined}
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
          <ArrowUUpLeftIcon />
        </Button>
      </Tip>
      <Tip label="Redo" keys="⇧ ⌘ Z" side="top">
        <Button variant="ghost" size="icon-sm" aria-label="Redo" disabled={!tab.redo.length || busy} onClick={() => redo()}>
          <ArrowUUpRightIcon />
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
/**
 * The drawings on screen when a tab's viewer last closed (another tab, or Pages), so coming back
 * shows them at once instead of blank pages. Only the pages in and near view, for six tabs.
 */
const kept = new KeptDrawings(6)

/** A page as Sign last drew it, for Pages to shrink into a thumbnail while its own is drawn. */
export function keptPage(tabId: string, version: number, page: number) {
  return kept.get(tabId, version)?.get(page) || null
}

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
  const selection = useApp((s) => s.selection)
  const flash = useApp((s) => s.flash)
  const blanks = useBlanks(tab)
  const [marquee, setMarquee] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null)
  const filling = useApp((s) => s.filling)
  const pdfImage = useApp((s) => s.pdfImage)
  const tabRef = useRef(tab)
  useLayoutEffect(() => {
    tabRef.current = tab
  })

  const renderer = useMemo(() => new PageRenderer(tab.pages, null, tab.bytes), [tab.pages]) // eslint-disable-line react-hooks/exhaustive-deps -- new bytes always come with new pages
  useFieldValues(tab, renderer)
  // When the new bytes draw the same as the old (a picture became an item), the old renderer hands
  // its drawings to the new one before the first paint, so nothing blinks.
  const lastRenderer = useRef<PageRenderer | null>(null)
  useLayoutEffect(() => {
    const old = lastRenderer.current
    lastRenderer.current = renderer
    const t = tabRef.current
    const c = carryPages
    const carried = old && c && c.tabId === t.id && c.version === t.version ? old.drawings() : null
    const own = kept.take(t.id, t.version)
    const m = carried || own
    if (m) for (const [i, cv] of m) renderer.placeholder(i, cv)
  }, [renderer])
  // Keep the drawings in and near view when the viewer closes, for the next time it opens on this tab.
  useLayoutEffect(
    () => () => {
      const el = scroller.current
      const t = tabRef.current
      if (!el) return
      const view = el.getBoundingClientRect()
      const top = view.top - view.height / 2
      const bottom = view.bottom + view.height / 2
      const canvases = new Map<number, HTMLCanvasElement>()
      for (const pg of el.querySelectorAll<HTMLElement>(".pdf-page")) {
        const cv = pg.querySelector<HTMLCanvasElement>(".pdf-canvas > canvas")
        if (!cv || !cv.width) continue
        const r = pg.getBoundingClientRect()
        if (r.bottom > top && r.top < bottom) canvases.set(Number(pg.dataset.page), cv)
      }
      kept.put(t.id, t.version, canvases)
    },
    []
  )
  // Labels for the right-click menu's "Save as detail", read once the first pages have drawn.
  useEffect(() => {
    const timer = setTimeout(() => ensureLayout(tab.pages), 600)
    return () => clearTimeout(timer)
  }, [tab.pages])

  // Items in a selection of several, by page, so only those pages draw again.
  const chosenByPage = useMemo(() => {
    const m = new Map<number, number[]>()
    if (selection.length < 2) return m
    const ids = new Set(selection)
    for (const a of tab.annos) if (ids.has(a.id)) m.set(a.page, [...(m.get(a.page) || []), a.id])
    return m
  }, [selection, tab.annos])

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
      // Kept for the next launch, in the page's own points: the window may be another size by then.
      const { docId, scale } = tabRef.current
      if (list.length && scale) notePlace(docId, { page: lo, y: Math.round((el.scrollTop - list[lo]) / scale) })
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
    // Back from last time: the spot it was left at, whatever size the window is now.
    const place = saved == null ? tab.place : undefined
    const left = place && el.querySelector<HTMLElement>(`[data-page="${Math.min(place.page, tab.pages.length - 1)}"]`)
    if (target) el.scrollTop = target.offsetTop - 24
    else if (saved != null) el.scrollTop = saved
    else if (left) el.scrollTop = left.offsetTop + place!.y * tab.scale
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
      // A viewer on its way out (sliding away to Pages) measures 0 wide: that is no new width.
      if (!el.isConnected || !el.clientWidth) return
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
      followGhost(g, tabRef.current, e.clientX, e.clientY, !snapsNow(e.metaKey))
    }
    window.addEventListener("pointermove", move)
    return () => window.removeEventListener("pointermove", move)
  }, [dragging])

  /**
   * Whether a press starts a drag box: in the margin, or on a page anywhere but an item, a picture or
   * words of the PDF's own text, which a drag selects. With Shift, words start one too, unless some
   * text is selected already: then Shift extends it.
   */
  const startsBox = (e: React.PointerEvent) => {
    const target = e.target as HTMLElement
    if (e.button !== 0 || getState().mode) return false
    if (!target.closest(".pdf-page")) return true
    if (target.closest("[data-anno], [data-item-bar], [data-pdf-image]")) return false
    return (e.shiftKey && !!window.getSelection()?.isCollapsed) || !onWords(e.clientX, e.clientY)
  }

  /** A drag box: it selects every item it touches. */
  const dragBox = (e: React.PointerEvent, keep: number[]) => {
    const el = scroller.current!
    // The corner it started from stays on its spot in the document while that scrolls.
    const x = e.clientX + el.scrollLeft
    const y = e.clientY + el.scrollTop
    let sx = e.clientX
    let sy = e.clientY
    let last: PointerEvent | null = null
    let on = false
    // Keeps the browser from selecting the page's text along the way.
    el.toggleAttribute("data-boxing", true)
    const pick = (ev: PointerEvent) => {
      const x0 = Math.min(sx, ev.clientX)
      const x1 = Math.max(sx, ev.clientX)
      const y0 = Math.min(sy, ev.clientY)
      const y1 = Math.max(sy, ev.clientY)
      const hits = [...el.querySelectorAll<HTMLElement>("[data-anno]")].filter((n) => {
        const r = n.getBoundingClientRect()
        return r.right > x0 && r.left < x1 && r.bottom > y0 && r.top < y1
      })
      selectIds([...keep, ...hits.map((n) => Number(n.dataset.anno))])
    }
    const move = (ev: PointerEvent) => {
      last = ev
      sx = x - el.scrollLeft
      sy = y - el.scrollTop
      if (!on && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 4) return
      if (!on) capturePointer(el, e.pointerId)
      on = true
      const r = el.parentElement!.getBoundingClientRect()
      setMarquee({ x0: sx - r.left, y0: sy - r.top, x1: ev.clientX - r.left, y1: ev.clientY - r.top })
      pick(ev)
    }
    const scrolled = () => last && move(last)
    const up = () => {
      el.removeAttribute("data-boxing")
      el.removeEventListener("scroll", scrolled)
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", up)
      window.removeEventListener("pointercancel", up)
      setMarquee(null)
      if (!on) return
      // A box that starts and ends on one form field isn't a click on it.
      const drop = (ev: Event) => ev.stopPropagation()
      window.addEventListener("click", drop, true)
      setTimeout(() => window.removeEventListener("click", drop, true))
    }
    el.addEventListener("scroll", scrolled)
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", up)
    window.addEventListener("pointercancel", up)
  }

  const onPointerMove = (e: React.PointerEvent) => {
    const g = ghost.current
    if (!g || !getState().mode || getState().dragging) return
    const onPage = !!(e.target as HTMLElement).closest(".pdf-page") && !(e.target as HTMLElement).closest("[data-anno]")
    g.hidden = !onPage
    followGhost(g, tab, e.clientX, e.clientY, !snapsNow(e.metaKey))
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
          const target = e.target as HTMLElement
          const margin = target === e.currentTarget || target.hasAttribute("data-pages")
          if (margin) {
            commitEditing()
            if (!e.shiftKey) select(null)
            if (getState().pdfImage) setState({ pdfImage: null })
          }
          // A menu opened from a page sends its clicks here too, from outside it.
          if ((margin || (e.currentTarget.contains(target) && target.closest(".pdf-page"))) && startsBox(e)) dragBox(e, e.shiftKey ? selectedIds() : [])
        }}
        onContextMenu={(e) => openPageMenu(e, blanks)}
      >
        <div ref={content} data-pages className="flex min-w-fit flex-col items-center px-8 pt-8 pb-24">
          {tab.scale
            ? tab.pages.map((p, i) => {
                const annos = byPage.get(i)
                return (
                  <PageView
                    key={`${tab.version}:${i}`}
                    i={i}
                    p={p}
                    scale={tab.scale}
                    renderer={renderer}
                    annos={annos}
                    // Only the page that holds the selected or flashing items hears about them.
                    selected={selected != null && annos?.some((a) => a.id === selected) ? selected : null}
                    chosen={chosenByPage.get(i) || NONE}
                    flash={flash.length && annos?.some((a) => flash.includes(a.id)) ? flash : NONE}
                    picked={pdfImage?.page === i ? pdfImage.index : null}
                  />
                )
              })
            : null}
        </div>
      </div>
      {mode && mode.type !== "shape" ? (
        <div ref={ghost} className="ghost" hidden data-left={mode.type === "text" ? "1" : undefined}>
          <GhostBody mode={mode} scale={tab.scale}>
            <GhostContent mode={mode} scale={tab.scale} page={tab.pages[getPageInView()]} />
          </GhostBody>
        </div>
      ) : null}
      <PlaceHint />
      {marquee ? (
        <div
          aria-hidden
          className="drag-box"
          style={{ left: Math.min(marquee.x0, marquee.x1), top: Math.min(marquee.y0, marquee.y1), width: Math.abs(marquee.x1 - marquee.x0), height: Math.abs(marquee.y1 - marquee.y0) }}
        />
      ) : null}
      <PageMenu />
      {tab.scale ? <PageRail tab={tab} scroller={scroller} tops={tops} /> : null}
      <Dock tab={tab} />
    </div>
  )
}
