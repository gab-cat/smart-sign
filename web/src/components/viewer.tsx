import { MinusIcon, PlusIcon, Redo2Icon, Undo2Icon } from "lucide-react"
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react"
import { Button } from "@/components/ui/button"
import { Kbd } from "@/components/ui/kbd"
import { AnnoView, MarkSvg, textCss } from "@/components/anno-view"
import { Tip } from "@/components/tip"
import { PageRenderer } from "@/lib/renderer"
import { defaultImageSize } from "@/lib/signature"
import type { Anno, Mode, PageInfo, Tab } from "@/lib/types"
import { cn } from "@/lib/utils"
import {
  addText,
  commitEditing,
  fitScale,
  markSize,
  placeAt,
  redo,
  registerViewer,
  select,
  setScale,
  takePendingPage,
  takeScrollRatio,
  undo,
  zoomFit,
  zoomIn,
  zoomOut,
} from "@/state/docs"
import { activeSet, getState, setState, updateTab, useApp } from "@/state/store"

// ---------- Which page is in view, for the dock ----------
let currentPage = 0
const pageListeners = new Set<() => void>()
function setCurrentPage(i: number) {
  if (i === currentPage) return
  currentPage = i
  pageListeners.forEach((l) => l())
}
const usePageInView = () =>
  useSyncExternalStore(
    (l) => {
      pageListeners.add(l)
      return () => pageListeners.delete(l)
    },
    () => currentPage
  )

/** Where each tab was scrolled to, so switching tabs comes back to the same place. */
const scrollMemory = new Map<string, number>()

// ---------- One page ----------
type PageProps = {
  i: number
  p: PageInfo
  scale: number
  renderer: PageRenderer
  annos: Anno[] | undefined
  selected: number | null
  flash: number[]
}

const PageView = memo(function PageView({ i, p, scale, renderer, annos, selected, flash }: PageProps) {
  const el = useRef<HTMLDivElement>(null)
  const holder = useRef<HTMLDivElement>(null)
  useEffect(() => renderer.observe(i, el.current!, holder.current!), [renderer, i])

  const point = (e: React.MouseEvent) => {
    const r = el.current!.getBoundingClientRect()
    return { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale }
  }
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("[data-anno]")) return
    if (getState().mode) {
      e.preventDefault()
      commitEditing()
      const { x, y } = point(e)
      placeAt(i, x, y)
      return
    }
    commitEditing()
    select(null)
  }
  const onDoubleClick = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest("[data-anno]") || getState().mode) return
    const { x, y } = point(e)
    addText(i, x, y, "")
  }

  return (
    <div
      ref={el}
      className="pdf-page"
      data-page={i}
      data-loading=""
      style={{ width: p.w * scale, height: p.h * scale, "--i": i } as React.CSSProperties}
      onPointerDown={onPointerDown}
      onDoubleClick={onDoubleClick}
    >
      <div ref={holder} className="pdf-canvas" />
      {annos?.map((a) => (
        <AnnoView key={a.id} a={a} scale={scale} page={p} selected={a.id === selected} flash={flash.includes(a.id)} />
      ))}
    </div>
  )
})

// ---------- What follows the pointer while placing ----------
function GhostContent({ mode, scale }: { mode: Mode; scale: number }) {
  const set = useApp(activeSet)
  if (mode.type === "sig") {
    const sig = set[mode.slot]
    if (!sig) return null
    const { w, h } = defaultImageSize(sig, mode.slot)
    return <img src={sig.src} alt="" className="block" style={{ width: w * scale, height: h * scale }} />
  }
  if (mode.type === "mark") {
    const size = markSize() * scale
    return (
      <div style={{ width: size, height: size, color: set.style.color }} className="[&_svg]:size-full">
        <MarkSvg kind={mode.kind} />
      </div>
    )
  }
  if (mode.text) return <div style={{ ...textCss(set.style, scale), whiteSpace: "pre" }}>{mode.text}</div>
  return null
}

function hintFor(m: Mode) {
  if (m.type === "sig") return m.slot === "initials" ? "Click where your initials go" : "Click where your signature goes"
  if (m.type === "mark") return m.kind === "check" ? "Click to add checkmarks" : "Click to add crosses"
  if (m.label) return `Click where your ${m.label} goes`
  return "Click where the text goes"
}

function PlaceHint() {
  const mode = useApp((s) => s.mode)
  if (!mode) return null
  return (
    <div
      key={mode.id}
      className="enter pointer-events-none absolute top-3 left-1/2 z-20 flex h-8 -translate-x-1/2 items-center gap-2 rounded-md bg-foreground pr-1.5 pl-3 text-background"
    >
      {hintFor(mode)}
      <Kbd className="bg-background/15 text-background">Esc</Kbd>
    </div>
  )
}

// ---------- Dock ----------
function Dock({ tab }: { tab: Tab }) {
  const page = usePageInView()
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
        <Button variant="ghost" size="icon-sm" aria-label="Zoom out" disabled={tab.scale <= 0.4} onClick={zoomOut}>
          <MinusIcon />
        </Button>
      </Tip>
      <Tip label={tab.fit ? "Fits the width" : "Fit width"} keys="⌘ 0" side="top">
        <Button variant="ghost" size="sm" className="w-[54px] px-0 font-medium tabular-nums" onClick={zoomFit}>
          {Math.round(tab.scale * 100)}%
        </Button>
      </Tip>
      <Tip label="Zoom in" keys="⌘ +" side="top">
        <Button variant="ghost" size="icon-sm" aria-label="Zoom in" disabled={tab.scale >= 3} onClick={zoomIn}>
          <PlusIcon />
        </Button>
      </Tip>
      <span className="mx-1 h-4 w-px bg-border" />
      <span className="min-w-[60px] px-2 text-center tabular-nums">
        {Math.min(page, tab.pages.length - 1) + 1} / {tab.pages.length}
      </span>
    </div>
  )
}

// ---------- The document ----------
export function Viewer({ tab }: { tab: Tab }) {
  const scroller = useRef<HTMLDivElement>(null)
  const ghost = useRef<HTMLDivElement>(null)
  const mode = useApp((s) => s.mode)
  const selected = useApp((s) => s.selected)
  const flash = useApp((s) => s.flash)
  const filling = useApp((s) => s.filling)
  const tabRef = useRef(tab)
  tabRef.current = tab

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

  // Keep the same part of the document in view across a zoom.
  useLayoutEffect(() => {
    const r = takeScrollRatio()
    const el = scroller.current
    if (r != null && el) el.scrollTop = r * el.scrollHeight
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
      if (el.clientWidth === w) return
      w = el.clientWidth
      const t = tabRef.current
      if (t.fit && t.scale) setScale(fitScale(t), true)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Pinch to zoom: ctrl + wheel in most browsers, gesture events in WebKit.
  useEffect(() => {
    const el = scroller.current!
    let base = 1
    let frame = 0
    const zoomTo = (s: number) => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => setScale(s))
    }
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return
      e.preventDefault()
      zoomTo(tabRef.current.scale * Math.exp(-e.deltaY * 0.01))
    }
    type Gesture = Event & { scale: number }
    const start = (e: Event) => {
      e.preventDefault()
      base = tabRef.current.scale
    }
    const change = (e: Event) => {
      e.preventDefault()
      zoomTo(base * (e as Gesture).scale)
    }
    el.addEventListener("wheel", wheel, { passive: false })
    el.addEventListener("gesturestart", start)
    el.addEventListener("gesturechange", change)
    return () => {
      el.removeEventListener("wheel", wheel)
      el.removeEventListener("gesturestart", start)
      el.removeEventListener("gesturechange", change)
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

  const onScroll = () => {
    const el = scroller.current!
    scrollMemory.set(tab.id, el.scrollTop)
    const probe = el.scrollTop + el.clientHeight / 3
    const pages = el.querySelectorAll<HTMLElement>(".pdf-page")
    let i = 0
    for (; i < pages.length - 1; i++) if (pages[i + 1].offsetTop > probe) break
    setCurrentPage(i)
  }
  useEffect(() => {
    setCurrentPage(0)
    requestAnimationFrame(() => scroller.current && onScroll())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.id, tab.version])

  const onPointerMove = (e: React.PointerEvent) => {
    const g = ghost.current
    if (!g || !getState().mode) return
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
        onPointerLeave={() => ghost.current && (ghost.current.hidden = true)}
        onPointerDown={(e) => {
          if (e.target === e.currentTarget || (e.target as HTMLElement).hasAttribute("data-pages")) {
            commitEditing()
            select(null)
          }
        }}
      >
        <div data-pages className="flex min-w-fit flex-col items-center px-8 pt-8 pb-24">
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
                />
              ))
            : null}
        </div>
      </div>
      {mode ? (
        <div ref={ghost} className="ghost" hidden data-left={mode.type === "text" ? "1" : undefined}>
          <GhostContent mode={mode} scale={tab.scale} />
        </div>
      ) : null}
      <PlaceHint />
      <Dock tab={tab} />
    </div>
  )
}
