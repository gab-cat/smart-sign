import { toast } from "sonner"
import { findMatches, placeMatches } from "@/lib/autofill"
import { clamp, formatDate, LINE_HEIGHT, newId } from "@/lib/constants"
import { b64ToBytes, callNative, isNative, reveal, saveFile, type NativeFile } from "@/lib/native"
import {
  annoHeight,
  annoWidth,
  asPdfBytes,
  buildPdf,
  extractPages,
  isImageName,
  isPdfName,
  openPdf,
  PdfError,
  rebuildPdf,
  turnBox,
  type PagePlanItem,
} from "@/lib/pdf"
import { pictureFromBytes, pictureSize } from "@/lib/picture"
import { boxFromDrag, defaultShapeSize, isLine, turnShape } from "@/lib/shapes"
import { stampLayout } from "@/lib/stamps"
import { baseName, defaultImageSize, outputName } from "@/lib/signature"
import type { Anno, Mode, NewAnno, ShapeAnno, ShapeKind, Snap, Tab } from "@/lib/types"
import { hashBytes } from "@/lib/library"
import { LiftError, picturePixels, removePicture } from "@/lib/lift"
import { imageBoxes } from "@/lib/page-objects"
import { isFilesView, setFilesView } from "./files-view"
import { crossfade } from "@/lib/crossfade"
import { saveNow } from "./autosave"
import { afterExport, noteOpened, openSaved } from "./library"
import { activeSet, activeTab, choose, getState, setState, updateTab } from "./store"

let nextAnnoId = 1
const hist = new Map<string, { key: string | null; time: number }>()

// ---------- The viewer, for fitting pages to its width ----------
let viewerEl: HTMLElement | null = null
export const registerViewer = (el: HTMLElement | null) => {
  viewerEl = el
}
export const getViewer = () => viewerEl

/** A point on a page that should stay at the same place on screen across a zoom. */
export type ZoomAnchor = { page: number; x: number; y: number; sx: number; sy: number }
let pendingAnchor: ZoomAnchor | null = null
export const takeAnchor = () => {
  const a = pendingAnchor
  pendingAnchor = null
  return a
}

/** The page point under a spot in the viewer (sx, sy from its top-left), at the current zoom. */
export function anchorAt(sx: number, sy: number, extraScale = 1): ZoomAnchor | null {
  const t = activeTab()
  if (!viewerEl || !t?.scale) return null
  const r = viewerEl.getBoundingClientRect()
  const pages = viewerEl.querySelectorAll<HTMLElement>(".pdf-page")
  let el: HTMLElement | null = null
  for (const p of pages) {
    el = p
    if (p.getBoundingClientRect().bottom >= r.top + sy) break
  }
  if (!el) return null
  const b = el.getBoundingClientRect()
  const k = t.scale * extraScale
  return { page: Number(el.dataset.page), x: (r.left + sx - b.left) / k, y: (r.top + sy - b.top) / k, sx, sy }
}

// ---------- The page in view ----------
let pageInView = 0
const pageListeners = new Set<() => void>()
export const getPageInView = () => pageInView
export function setPageInView(i: number) {
  if (i === pageInView) return
  pageInView = i
  pageListeners.forEach((l) => l())
}
export function onPageInView(l: () => void) {
  pageListeners.add(l)
  return () => {
    pageListeners.delete(l)
  }
}

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches

/** Scrolls the document so a page's top is in view. */
export function goToPage(i: number, smooth = true) {
  const t = activeTab()
  if (!viewerEl || !t) return
  const n = clamp(Math.round(i), 0, t.pages.length - 1)
  const el = viewerEl.querySelector<HTMLElement>(`.pdf-page[data-page="${n}"]`)
  if (!el) return
  viewerEl.scrollTo({ top: Math.max(0, el.offsetTop - 16), behavior: smooth && !reducedMotion() ? "smooth" : "auto" })
}

/** Scrolls so a spot on a page sits a little above the middle of the view. */
export function revealSpot(page: number, y: number) {
  const t = activeTab()
  const el = viewerEl?.querySelector<HTMLElement>(`.pdf-page[data-page="${page}"]`)
  if (!viewerEl || !t || !el) return
  const top = el.offsetTop + y * t.scale - viewerEl.clientHeight * 0.4
  viewerEl.scrollTo({ top: Math.max(0, top), behavior: reducedMotion() ? "auto" : "smooth" })
}

/** Selects an item, brings it into view and flashes it. */
export function revealItem(id: number) {
  const t = activeTab()
  const a = t?.annos.find((x) => x.id === id)
  if (!t || !a) return
  commitEditing()
  if (t.view !== "sign") updateTab(t.id, { view: "sign" })
  setState({ selected: id, flash: [] })
  requestAnimationFrame(() => {
    revealSpot(a.page, a.y + annoHeight(a) / 2)
    setState({ flash: [id] })
  })
}

/** Brings an empty blank into view and outlines it for a moment. */
let spotTimer = 0
export function revealBlank(b: { page: number; x0: number; x1: number; y0: number; y1: number }) {
  const t = activeTab()
  if (!t) return
  if (t.view !== "sign") updateTab(t.id, { view: "sign" })
  setState({ selected: null, spot: null })
  clearTimeout(spotTimer)
  requestAnimationFrame(() => {
    revealSpot(b.page, (b.y0 + b.y1) / 2)
    setState({ spot: { page: b.page, x0: b.x0, x1: b.x1, y0: b.y0, y1: b.y1, at: Date.now() } })
    spotTimer = window.setTimeout(() => setState({ spot: null }), 2200)
  })
}

/** Scrolls the document by an amount, smoothly. */
export function scrollViewer(dy: number) {
  viewerEl?.scrollBy({ top: dy, behavior: reducedMotion() ? "auto" : "smooth" })
}

/** A page to bring into view the next time the document is shown. */
let pendingPage: number | null = null
export const showPageLater = (i: number) => {
  pendingPage = i
}
export const takePendingPage = () => {
  const p = pendingPage
  pendingPage = null
  return p
}

export function fitScale(t: Tab) {
  const avail = (viewerEl?.clientWidth || 900) - 64
  const maxW = Math.max(...t.pages.map((p) => p.w))
  return clamp(avail / maxW, 0.4, 1.75)
}

export const MIN_SCALE = 0.4
export const MAX_SCALE = 3

/** Zooms, keeping `anchor` (or the middle of the view) where it is on screen. */
export function setScale(s: number, fit = false, anchor?: ZoomAnchor | null) {
  const t = activeTab()
  if (!t) return
  const scale = clamp(s, MIN_SCALE, MAX_SCALE)
  if (scale === t.scale && fit === t.fit) return
  if (viewerEl) pendingAnchor = anchor || anchorAt(viewerEl.clientWidth / 2, viewerEl.clientHeight / 2)
  updateTab(t.id, { scale, fit })
}
export const zoomIn = () => {
  const t = activeTab()
  if (t) setScale(t.scale * 1.2)
}
export const zoomOut = () => {
  const t = activeTab()
  if (t) setScale(t.scale / 1.2)
}
export const zoomFit = () => {
  const t = activeTab()
  if (t) setScale(fitScale(t), true)
}

// ---------- Editing text in place ----------
export function commitEditing() {
  const a = document.activeElement as HTMLElement | null
  if (a && a.classList && a.classList.contains("anno-text")) a.blur()
}

// ---------- Undo and redo ----------
/** Call before a change. Changes with the same key in quick succession share one undo step. */
export function checkpoint(tabId: string, key?: string, snap?: Snap) {
  const now = Date.now()
  const h = hist.get(tabId) || { key: null, time: 0 }
  if (key && key === h.key && now - h.time < 1200) {
    h.time = now
    hist.set(tabId, h)
    return
  }
  hist.set(tabId, { key: key || null, time: now })
  updateTab(tabId, (t) => ({ undo: [...t.undo.slice(-199), snap || { annos: t.annos }], redo: [] }))
}

/**
 * Set when a document's new bytes draw the same as the old ones (a picture became an item), so
 * the page view can keep showing the old drawing until the new one is ready.
 */
export let carryPages: { tabId: string; version: number } | null = null

async function restore(t: Tab, snap: Snap) {
  if (snap.bytes && snap.bytes !== t.bytes) {
    const { doc, pages } = await openPdf(snap.bytes)
    const old = t.doc
    if (snap.same) carryPages = { tabId: t.id, version: t.version + 1 }
    updateTab(t.id, (x) => ({ bytes: snap.bytes!, doc, pages, annos: snap.annos, version: x.version + 1, dirty: true }))
    old.destroy()
  } else {
    updateTab(t.id, { annos: snap.annos, dirty: true })
  }
  setState({ selected: null, pageSel: [] })
}

export async function undo() {
  commitEditing()
  const t = activeTab()
  if (!t || !t.undo.length || getState().pageBusy) return
  const snap = t.undo[t.undo.length - 1]
  const current: Snap = { annos: t.annos, bytes: snap.bytes ? t.bytes : undefined, same: snap.same }
  hist.set(t.id, { key: null, time: 0 })
  updateTab(t.id, (x) => ({ undo: x.undo.slice(0, -1), redo: [...x.redo, current] }))
  await restore(t, snap)
}

export async function redo() {
  commitEditing()
  const t = activeTab()
  if (!t || !t.redo.length || getState().pageBusy) return
  const snap = t.redo[t.redo.length - 1]
  const current: Snap = { annos: t.annos, bytes: snap.bytes ? t.bytes : undefined, same: snap.same }
  hist.set(t.id, { key: null, time: 0 })
  updateTab(t.id, (x) => ({ redo: x.redo.slice(0, -1), undo: [...x.undo, current] }))
  await restore(t, snap)
}

// ---------- Items on the page ----------
export function selectedAnno() {
  const s = getState()
  const t = activeTab(s)
  return t && s.selected != null ? t.annos.find((a) => a.id === s.selected) || null : null
}

export function select(id: number | null) {
  if (getState().selected === id) return
  setState({ selected: id })
}

export function addAnnos(list: NewAnno[], opts: { select?: boolean; checkpoint?: boolean } = {}) {
  const t = activeTab()
  if (!t || !list.length) return []
  if (opts.checkpoint !== false) checkpoint(t.id)
  const made = list.map((p) => ({ ...p, id: nextAnnoId++ }) as Anno)
  updateTab(t.id, (x) => ({ annos: [...x.annos, ...made], dirty: true }))
  if (opts.select !== false && made.length === 1) setState({ selected: made[0].id })
  return made.map((a) => a.id)
}

export function updateAnno(id: number, patch: Partial<Anno>, key?: string) {
  const t = activeTab()
  if (!t) return
  if (key !== "none") checkpoint(t.id, key)
  updateTab(t.id, (x) => ({ annos: x.annos.map((a) => (a.id === id ? ({ ...a, ...patch } as Anno) : a)), dirty: true }))
}

export function removeAnno(id: number, silent = false) {
  const t = activeTab()
  if (!t || !t.annos.some((a) => a.id === id)) return
  if (!silent) checkpoint(t.id)
  updateTab(t.id, (x) => ({ annos: x.annos.filter((a) => a.id !== id), dirty: silent ? x.dirty : true }))
  if (getState().selected === id) setState({ selected: null })
}

/** An empty new text box leaves no trace in the undo history. */
export function dropEmptyText(id: number, undoDepth: number) {
  const t = activeTab()
  if (!t) return
  updateTab(t.id, (x) => ({
    annos: x.annos.filter((a) => a.id !== id),
    undo: x.undo.length === undoDepth ? x.undo.slice(0, -1) : x.undo,
  }))
  if (getState().selected === id) setState({ selected: null })
}

const copyOf = (a: Anno, over: Partial<Anno>): NewAnno => {
  const { id: _id, ...rest } = a
  void _id
  return { ...rest, ...over, ...(a.type === "text" ? { fresh: false } : {}) } as NewAnno
}

export function duplicateAnno(id: number) {
  commitEditing()
  const t = activeTab()
  const a = t?.annos.find((x) => x.id === id)
  if (!t || !a) return
  const pg = t.pages[a.page]
  const w = annoWidth(a)
  const h = annoHeight(a)
  addAnnos([copyOf(a, { x: clamp(a.x + 14, 0, Math.max(0, pg.w - w)), y: clamp(a.y + 14, 0, Math.max(0, pg.h - h)) })])
}

export function copyToAllPages(id: number) {
  commitEditing()
  const t = activeTab()
  const a = t?.annos.find((x) => x.id === id)
  if (!t || !a) return
  if (t.pages.length < 2) {
    toast("This document has one page.")
    return
  }
  const w = annoWidth(a)
  const h = annoHeight(a)
  const list = t.pages
    .map((p, i) => (i === a.page ? null : copyOf(a, { page: i, x: clamp(a.x, 0, Math.max(0, p.w - w)), y: clamp(a.y, 0, Math.max(0, p.h - h)) })))
    .filter(Boolean) as NewAnno[]
  addAnnos(list, { select: false })
  toast(`Added a copy to ${list.length} more ${list.length === 1 ? "page" : "pages"}.`)
}

export function nudge(id: number, dx: number, dy: number) {
  const t = activeTab()
  const a = t?.annos.find((x) => x.id === id)
  if (!t || !a) return
  updateAnno(id, { x: a.x + dx / t.scale, y: a.y + dy / t.scale }, "nudge:" + id)
}

// ---------- Placing ----------
export function setMode(m: Mode | null) {
  setState(m?.type === "shape" || m?.type === "mark" ? { mode: m, lastShape: m.kind } : { mode: m })
}
export function toggleMode(m: Mode) {
  const cur = getState().mode
  setMode(cur && cur.id === m.id ? null : m)
}

export const markSize = () => Math.max(10, Math.round(activeSet().style.size * 1.15))
/** Stamps follow the text size a little, so they suit the form: 1 at 11 pt text. */
export const stampScale = () => clamp(activeSet().style.size / 11, 0.75, 1.6)

/** Places what the current mode holds, centred where the person clicked (PDF points). */
export function placeAt(page: number, x: number, y: number) {
  const s = getState()
  const t = activeTab(s)
  const m = s.mode
  if (!t || !m) return
  const pg = t.pages[page]
  const set = activeSet(s)
  if (m.type !== "mark") setMode(null)
  if (m.type === "image") {
    const { w, h } = pictureSize(m, pg)
    addAnnos([{ type: "image", page, src: m.src, w, h, x: clamp(x - w / 2, 0, Math.max(0, pg.w - w)), y: clamp(y - h / 2, 0, Math.max(0, pg.h - h)) }])
  } else if (m.type === "shape") {
    // A click without a drag: a shape of the usual size, centred on the click.
    const { w, h } = defaultShapeSize(m.kind)
    addAnnos([newShape(m.kind, page, clamp(x - w / 2, 0, Math.max(0, pg.w - w)), clamp(y - h / 2, 0, Math.max(0, pg.h - h)), w, h, "tl")])
  } else if (m.type === "sig") {
    const sig = set[m.slot]
    if (!sig) return
    const { w, h } = defaultImageSize(sig, m.slot)
    addAnnos([{ type: "sig", slot: m.slot, page, src: sig.src, w, h, x: clamp(x - w / 2, 0, pg.w - w), y: clamp(y - h / 2, 0, pg.h - h) }])
  } else if (m.type === "stamp") {
    const date = m.dated ? formatDate(set.dateFormat) : undefined
    const l = stampLayout(m.label, date)
    const k = stampScale()
    const w = l.w * k
    const h = l.h * k
    addAnnos([{ type: "stamp", label: m.label, date, page, w, h, color: set.style.color, x: clamp(x - w / 2, 0, Math.max(0, pg.w - w)), y: clamp(y - h / 2, 0, Math.max(0, pg.h - h)) }])
  } else if (m.type === "mark") {
    const size = markSize()
    addAnnos([
      { type: "mark", kind: m.kind, page, w: size, h: size, color: set.style.color, x: clamp(x - size / 2, 0, pg.w - size), y: clamp(y - size / 2, 0, pg.h - size) },
    ])
  } else {
    addText(page, x, y, m.text || "")
  }
}

export function addText(page: number, x: number, y: number, text: string) {
  const t = activeTab()
  if (!t) return
  const st = activeSet().style
  const pg = t.pages[page]
  const lh = st.size * LINE_HEIGHT
  addAnnos([{ type: "text", page, text, fresh: !text, ...st, x: clamp(x, 0, pg.w - 10), y: clamp(y - lh / 2, 0, pg.h - lh) }])
  if (!text) setState({ editingText: getState().selected })
}

export function placeSlot(slot: "signature" | "initials") {
  const set = activeSet()
  if (!set[slot]) {
    setState({ draw: { slot, into: "active" } })
    return
  }
  if (!activeTab()) {
    toast("Open a PDF first.")
    return
  }
  toggleMode({ id: "sig:" + slot, type: "sig", slot })
}

export function placeDetail(key: string, value: string, modeId: string) {
  if (!activeTab()) {
    toast("Open a PDF first.")
    return
  }
  toggleMode({ id: modeId, type: "text", text: value, label: key.toLowerCase() })
}
export const placeDate = () => placeDetail("Date", formatDate(activeSet().dateFormat), "detail:date")

// ---------- Pictures ----------
/** Picks a picture file, then lets the person click where it goes. */
export async function pickPicture() {
  if (!activeTab()) {
    toast("Open a PDF first.")
    return
  }
  try {
    const [f] = await pickFiles({ multiple: false, kinds: ["picture"] })
    if (!f) return
    const pic = await pictureFromBytes(f.bytes, f.name)
    setMode({ id: "image", type: "image", ...pic })
  } catch (err) {
    console.error(err)
    toast.error("Could not read that picture.")
  }
}

/** Adds a picture to a page, centred on a point, or in the middle of the page in view. */
export function addPicture(pic: { src: string; w: number; h: number }, page = getPageInView(), at?: { x: number; y: number }) {
  const t = activeTab()
  if (!t) return
  const n = clamp(page, 0, t.pages.length - 1)
  const pg = t.pages[n]
  const { w, h } = pictureSize(pic, pg)
  const c = at || visibleCentre(n)
  setMode(null)
  addAnnos([{ type: "image", page: n, src: pic.src, w, h, x: clamp(c.x - w / 2, 0, Math.max(0, pg.w - w)), y: clamp(c.y - h / 2, 0, Math.max(0, pg.h - h)) }])
}

/** The middle of the part of a page that is on screen, in PDF points. */
function visibleCentre(page: number) {
  const t = activeTab()!
  const pg = t.pages[page]
  const el = viewerEl?.querySelector<HTMLElement>(`.pdf-page[data-page="${page}"]`)
  if (!viewerEl || !el || !t.scale) return { x: pg.w / 2, y: pg.h / 2 }
  const v = viewerEl.getBoundingClientRect()
  const b = el.getBoundingClientRect()
  const top = Math.max(v.top, b.top)
  const bottom = Math.min(v.bottom, b.bottom)
  const left = Math.max(v.left, b.left)
  const right = Math.min(v.right, b.right)
  if (bottom <= top || right <= left) return { x: pg.w / 2, y: pg.h / 2 }
  return { x: ((left + right) / 2 - b.left) / t.scale, y: ((top + bottom) / 2 - b.top) / t.scale }
}

/** Adds pasted text as a text item in the middle of the page in view. */
export function addPastedText(text: string) {
  const t = activeTab()
  if (!t) return
  const page = clamp(getPageInView(), 0, t.pages.length - 1)
  const c = visibleCentre(page)
  addText(page, c.x, c.y, text.replace(/\r\n?/g, "\n").slice(0, 4000))
}

// ---------- Shapes ----------
function newShape(kind: ShapeKind, page: number, x: number, y: number, w: number, h: number, from: ShapeAnno["from"]): NewAnno {
  const st = getState().shapeStyle
  return { type: "shape", kind, page, x, y, w, h, from, color: activeSet().style.color, stroke: st.stroke, fill: isLine(kind) ? false : st.fill }
}

/** Starts drawing a shape where the pointer went down. Returns its id so the drag can size it. */
export function startShape(kind: ShapeKind, page: number, x: number, y: number) {
  const [id] = addAnnos([newShape(kind, page, x, y, 0, 0, "tl")], { select: false })
  return id
}

/** Sizes a shape being drawn from (x0, y0) to (x1, y1). */
export function dragShape(id: number, kind: ShapeKind, x0: number, y0: number, x1: number, y1: number, square: boolean) {
  updateAnno(id, boxFromDrag(kind, x0, y0, x1, y1, square), "none")
}

/** Ends drawing. A click with almost no drag gets a shape of the usual size. */
export function endShape(id: number) {
  const t = activeTab()
  const a = t?.annos.find((x) => x.id === id)
  if (!t || !a || a.type !== "shape") return
  const pg = t.pages[a.page]
  if (Math.max(a.w, a.h) < 4) {
    const { w, h } = defaultShapeSize(a.kind)
    updateAnno(id, { x: clamp(a.x - w / 2, 0, Math.max(0, pg.w - w)), y: clamp(a.y - h / 2, 0, Math.max(0, pg.h - h)), w, h, from: "tl" }, "none")
  }
  setMode(null)
  select(id)
}

// ---------- Tabs ----------
export type Incoming = { bytes: Uint8Array; name: string; path: string }

/** Items from a saved copy, with ids that can't clash with ones already in use. */
export const freshIds = (annos: Anno[]) => annos.map((a) => ({ ...a, id: nextAnnoId++ }))

export function makeTab(bytes: Uint8Array, name: string, path: string, kind: Tab["kind"], doc: Tab["doc"], pages: Tab["pages"]): Tab {
  const lastDir = activeTab()?.dir || ""
  return {
    id: newId("t"),
    docId: newId("d"),
    name,
    path,
    dir: path ? path.replace(/\/[^/]*$/, "") : lastDir,
    kind,
    bytes,
    doc,
    pages,
    annos: [],
    undo: [],
    redo: [],
    outName: null,
    scale: 0,
    fit: true,
    scrollTop: 0,
    dirty: kind === "new",
    pagesChanged: false,
    view: "sign",
    version: 1,
  }
}

/**
 * Opens files in new tabs. A file that's already open comes to the front instead, and a file
 * with a saved copy opens the copy, items and all. `fresh` opens the file as it is; `practice`
 * marks the tour's form, which is never kept.
 */
export async function openIncoming(
  files: Incoming[],
  kind: Tab["kind"] = "file",
  view: Tab["view"] = "sign",
  opts: { fresh?: boolean; practice?: boolean } = {}
) {
  let last: string | null = null
  for (const f of files) {
    const open = !opts.fresh && f.path && getState().tabs.find((t) => t.path === f.path)
    if (open) {
      last = open.id
      continue
    }
    if (!isPdfName(f.name) && !isImageName(f.name)) {
      toast.error(`${f.name} isn’t a PDF, PNG or JPG.`)
      continue
    }
    try {
      const hash = await hashBytes(f.bytes)
      const saved = opts.fresh || kind === "new" ? null : await openSaved(hash, f)
      if (saved) {
        last = saved
        continue
      }
      const conv = await asPdfBytes(f.bytes, f.name)
      const { doc, pages } = await openPdf(conv.bytes)
      const tab = makeTab(conv.bytes, conv.name, conv.name === f.name ? f.path : "", kind, doc, pages)
      tab.view = view
      if (opts.practice) tab.practice = true
      tab.docId = noteOpened(tab, hash, f.path, opts.fresh)
      setState((s) => ({ tabs: [...s.tabs, tab] }))
      last = tab.id
    } catch (err) {
      console.error(err)
      toast.error(err instanceof PdfError ? err.message : `Could not open ${f.name}.`)
    }
  }
  if (last) activateTab(last)
}

export function activateTab(id: string) {
  if (getState().activeTabId === id) return
  commitEditing()
  setState({ activeTabId: id, selected: null, mode: null, pageSel: [], editingText: null, renameOpen: false })
}

/** Closes every tab but one, saving changes as it goes. Stops if one couldn’t be saved and stays open. */
export async function closeOtherTabs(keep: string) {
  for (const t of getState().tabs.filter((x) => x.id !== keep)) {
    await closeTab(t.id)
    if (getState().tabs.some((x) => x.id === t.id)) return
  }
  activateTab(keep)
}

/** The tab Files was opened from, to go back to when Files is closed. */
let filesFrom: string | null = null

/** Shows Files (Recent documents). Open documents stay in their tabs. */
export function showFiles() {
  if (isFilesView()) return
  const s = getState()
  filesFrom = s.activeTabId
  // Files first, so the start page never flashes between the document and Files.
  setFilesView(true)
  if (!s.activeTabId) return
  commitEditing()
  setState({ activeTabId: null, selected: null, mode: null, pageSel: [], editingText: null, renameOpen: false })
}

/** Closes Files: back to the tab it was opened from (or the last tab), or the start page with none open. */
export function leaveFiles() {
  if (!isFilesView()) return
  const { tabs } = getState()
  const to = tabs.find((t) => t.id === filesFrom) || tabs[tabs.length - 1]
  filesFrom = null
  if (to) activateTab(to.id)
  else setFilesView(false)
}

export const toggleFiles = () => (isFilesView() ? leaveFiles() : showFiles())

/** The tab a crossfade is about to show, so a quick second ⌃Tab steps on from it. */
let pending: string | null = null

/**
 * Switches documents the way a person does (a tab, ⌃Tab, ⌘1–9): the old one dissolves into the
 * new one. From Files or the start page there's nothing to dissolve, so the document fades in.
 */
export function switchTab(id: string) {
  const s = getState()
  if ((pending ?? s.activeTabId) === id) return
  if (!s.activeTabId && !pending) return activateTab(id)
  pending = id
  crossfade(() => {
    const to = pending
    pending = null
    if (to && getState().tabs.some((t) => t.id === to)) activateTab(to)
  })
}

export function stepTab(dir: 1 | -1) {
  const s = getState()
  const n = s.tabs.length
  const i = s.tabs.findIndex((t) => t.id === (pending ?? s.activeTabId))
  // From Files or the start page, the next tab is the first and the previous one the last.
  if (i < 0) return n ? switchTab(s.tabs[dir === 1 ? 0 : n - 1].id) : undefined
  if (n < 2) return
  switchTab(s.tabs[(i + dir + n) % n].id)
}

export async function closeTab(id?: string) {
  const s = getState()
  const t = s.tabs.find((x) => x.id === (id || s.activeTabId))
  if (!t) {
    if (id) return
    // ⌘W closes Files like a tab. On the start page it closes the window, once no documents are open.
    if (isFilesView()) leaveFiles()
    else if (isNative && !s.tabs.length) callNative("closeWindow").catch(() => {})
    return
  }
  // Changes save on their own; one still waiting is saved now. Only a failed save asks.
  if (t.dirty && !(await saveNow(t.id))) {
    const answer = await choose({
      title: `Close ${baseName(t.name)} without saving?`,
      body: "Smart Sign couldn’t save your latest changes. If you close it, they’re lost.",
      action: "Try again",
      alt: "Close without saving",
    })
    if (answer === "cancel") return
    if (answer === "ok") return void closeTab(t.id)
  }
  const tabs = getState().tabs
  const i = tabs.findIndex((x) => x.id === t.id)
  const rest = tabs.filter((x) => x.id !== t.id)
  const next = getState().activeTabId === t.id ? rest[Math.min(i, rest.length - 1)]?.id || null : getState().activeTabId
  setState({ tabs: rest, activeTabId: next, selected: null, mode: null, pageSel: [] })
  hist.delete(t.id)
  setTimeout(() => t.doc.destroy(), 300)
}

/** Opens the system file dialog (or a browser file picker) and returns the chosen files. */
export async function pickFiles(opts: { multiple?: boolean; kinds?: ("pdf" | "image" | "picture")[] } = {}): Promise<Incoming[]> {
  const kinds = opts.kinds || ["pdf", "image"]
  if (isNative) {
    const r = await callNative<{ files: NativeFile[] } | null>("open", { multiple: opts.multiple !== false, kinds })
    return (r?.files || []).map((f) => ({ bytes: b64ToBytes(f.data), name: f.name, path: f.path }))
  }
  return new Promise((resolve) => {
    const input = document.createElement("input")
    input.type = "file"
    input.multiple = opts.multiple !== false
    input.accept = [
      kinds.includes("pdf") ? "application/pdf,.pdf" : "",
      kinds.includes("image") ? "image/png,image/jpeg" : "",
      kinds.includes("picture") ? "image/*" : "",
    ]
      .filter(Boolean)
      .join(",")
    input.onchange = async () => {
      const list = Array.from(input.files || [])
      resolve(await Promise.all(list.map(async (f) => ({ bytes: new Uint8Array(await f.arrayBuffer()), name: f.name, path: "" }))))
    }
    input.addEventListener("cancel", () => resolve([]))
    // Browsers without the cancel event: once the page has focus again and nothing was chosen,
    // the dialog was dismissed, so buttons waiting on it stop showing they are busy.
    window.addEventListener("focus", () => setTimeout(() => input.files?.length || resolve([]), 1000), { once: true })
    input.click()
  })
}

export async function openDialog() {
  try {
    const files = await pickFiles()
    if (files.length) await openIncoming(files)
  } catch (err) {
    console.error(err)
    toast.error("Could not open this file.")
  }
}

export function setView(view: Tab["view"]) {
  const t = activeTab()
  if (!t || t.view === view) return
  commitEditing()
  updateTab(t.id, { view })
  setState({ mode: null, selected: null, pageSel: [] })
}

// ---------- Smart Fill ----------
export async function smartFill() {
  const s = getState()
  const t = activeTab(s)
  if (!t) {
    toast("Open a PDF first.")
    return
  }
  if (s.filling) return
  commitEditing()
  if (t.view !== "sign") updateTab(t.id, { view: "sign" })
  const set = activeSet(s)
  setState({ mode: null, filling: true, selected: null })
  try {
    const { matches, layout } = await findMatches(t.pages, set, s.aiState === "available")
    const current = activeTab()?.annos || []
    const props = placeMatches(matches, layout, t.pages, set, current)
    if (!props.length) {
      const hasAny = set.signature || set.details.some((d) => d.key.trim() && d.value.trim())
      toast(hasAny ? "Found no empty fields for your details." : "Add your details first.")
      return
    }
    const ids = addAnnos(props, { select: false })
    setState({ flash: ids })
    toast(`Filled ${ids.length} ${ids.length === 1 ? "place" : "places"}. Check them before saving.`)
  } catch (err) {
    console.error(err)
    toast.error("Could not read the text in this PDF.")
  } finally {
    setState({ filling: false })
  }
}

// ---------- Saving ----------
export async function signedBytes(t: Tab) {
  return buildPdf(t.bytes, t.pages, t.annos)
}

/** Export: writes the signed PDF where the person picks, and keeps the editable copy. */
export async function exportActive() {
  const s = getState()
  const t = activeTab(s)
  if (!t || s.exporting) return
  commitEditing()
  const tab = activeTab()!
  if (!tab.annos.length && !tab.pagesChanged && tab.kind !== "new") {
    toast("Nothing added yet. Place a signature or some text first.")
    return
  }
  setState({ exporting: true })
  try {
    const { bytes, flattened } = await signedBytes(tab)
    const r = await saveFile(bytes, outputName(tab), tab.dir)
    if (!r) return
    updateTab(tab.id, { dir: r.path ? r.path.replace(/\/[^/]*$/, "") : tab.dir })
    await afterExport(tab.id, bytes, r.path || "")
    const note = flattened ? " The original is protected, so its pages were saved as images." : ""
    toast(`Exported ${r.name}.${note}`, r.path ? { action: { label: "Show in Finder", onClick: () => reveal(r.path) } } : undefined)
  } catch (err) {
    console.error(err)
    toast.error("Could not export the PDF. " + ((err as Error)?.message || ""))
  } finally {
    setState({ exporting: false })
  }
}

// ---------- Pages ----------
/** The last page plan, so page thumbnails can carry their drawings over and animate to new places. */
export let lastPlan: { tabId: string; version: number; plan: PagePlanItem[] } | null = null

/** Rebuilds the active document from a page plan. Items follow their pages; undo brings the old pages back. */
export async function applyPlan(plan: PagePlanItem[], inserts: Uint8Array[] = [], newSel: number[] = []) {
  const t = activeTab()
  if (!t || getState().pageBusy) return false
  setState({ pageBusy: true })
  try {
    const { bytes, flattened } = await rebuildPdf(t.bytes, plan, inserts, t.pages)
    const { doc, pages } = await openPdf(bytes)
    const seen = new Set<number>()
    const annos: Anno[] = []
    plan.forEach((item, newIndex) => {
      if (item.src !== "self") return
      const first = !seen.has(item.index)
      seen.add(item.index)
      for (const a of t.annos) {
        if (a.page !== item.index) continue
        let pos: Partial<Anno> = { x: a.x, y: a.y }
        if (item.rotate && a.type === "shape") pos = turnShape(a, t.pages[item.index], item.rotate)
        else if (item.rotate) pos = turnBox(a, annoWidth(a), annoHeight(a), t.pages[item.index], item.rotate)
        annos.push({ ...a, ...pos, page: newIndex, id: first ? a.id : nextAnnoId++ } as Anno)
      }
    })
    checkpoint(t.id, undefined, { annos: t.annos, bytes: t.bytes })
    lastPlan = { tabId: t.id, version: t.version + 1, plan }
    const old = t.doc
    updateTab(t.id, (x) => ({ bytes, doc, pages, annos, version: x.version + 1, dirty: true, pagesChanged: true }))
    setState({ pageSel: newSel.filter((i) => i < pages.length), selected: null })
    setTimeout(() => old.destroy(), 300)
    if (flattened) toast("This PDF is protected, so its pages are now images.")
    return true
  } catch (err) {
    console.error(err)
    toast.error("Could not change the pages. " + ((err as Error)?.message || ""))
    return false
  } finally {
    setState({ pageBusy: false })
  }
}

/**
 * Takes one of the PDF's own pictures off its page and puts it back as an item in the same
 * place, so it can be moved, resized or deleted. One undo step puts the page back as it was.
 */
export async function liftPicture(page: number, index: number): Promise<number | null> {
  const t = activeTab()
  if (!t || getState().pageBusy) return null
  const p = t.pages[page]
  const pic = p && (await imageBoxes(p))[index]
  if (!pic) return null
  if (!pic.liftable) {
    toast("This picture is part of a form or drawing, so it stays in place. You can still copy it.")
    return null
  }
  setState({ pageBusy: true })
  try {
    const [src, bytes] = await Promise.all([picturePixels(p, pic), removePicture(t.bytes, page, p, pic)])
    const { doc, pages } = await openPdf(bytes)
    const now = activeTab()
    if (now?.id !== t.id || now.bytes !== t.bytes) {
      doc.destroy()
      return null
    }
    checkpoint(t.id, undefined, { annos: t.annos, bytes: t.bytes, same: true })
    const anno = { id: nextAnnoId++, type: "image", page, src, x: pic.x, y: pic.y, w: pic.w, h: pic.h } as Anno
    const old = t.doc
    carryPages = { tabId: t.id, version: t.version + 1 }
    updateTab(t.id, (x) => ({ bytes, doc, pages, annos: [...x.annos, anno], version: x.version + 1, dirty: true, pagesChanged: true }))
    setState({ pdfImage: null, selected: anno.id })
    setTimeout(() => old.destroy(), 300)
    return anno.id
  } catch (err) {
    console.error(err)
    toast.error(err instanceof LiftError ? err.message : "Could not move this picture.")
    return null
  } finally {
    setState({ pageBusy: false })
  }
}

const selfPlan = (count: number): PagePlanItem[] => Array.from({ length: count }, (_, i) => ({ src: "self", index: i, rotate: 0 }))

export function rotatePages(indices: number[], turn: number) {
  const t = activeTab()
  if (!t || !indices.length) return
  const plan = selfPlan(t.pages.length).map((p) => (indices.includes(p.index) ? { ...p, rotate: turn } : p))
  return applyPlan(plan, [], indices)
}

export async function deletePages(indices: number[]) {
  const t = activeTab()
  if (!t || !indices.length) return
  if (indices.length >= t.pages.length) {
    toast("A PDF needs at least one page.")
    return
  }
  const plan = selfPlan(t.pages.length).filter((p) => !indices.includes(p.index))
  const ok = await applyPlan(plan)
  if (ok) toast(`Deleted ${indices.length} ${indices.length === 1 ? "page" : "pages"}.`, { action: { label: "Undo", onClick: () => undo() } })
}

export function duplicatePages(indices: number[]) {
  const t = activeTab()
  if (!t || !indices.length) return
  const plan: PagePlanItem[] = []
  const sel: number[] = []
  selfPlan(t.pages.length).forEach((p) => {
    plan.push(p)
    if (indices.includes(p.index)) {
      plan.push({ ...p })
      sel.push(plan.length - 1)
    }
  })
  return applyPlan(plan, [], sel)
}

/** Moves the given pages so they start at `to` (an index in the current order). */
export function movePages(indices: number[], to: number) {
  const t = activeTab()
  if (!t || !indices.length) return
  const sorted = [...indices].sort((a, b) => a - b)
  const all = selfPlan(t.pages.length)
  const moving = all.filter((p) => sorted.includes(p.index))
  const rest = all.filter((p) => !sorted.includes(p.index))
  const before = all.slice(0, to).filter((p) => !sorted.includes(p.index)).length
  const plan = [...rest.slice(0, before), ...moving, ...rest.slice(before)]
  if (plan.every((p, i) => p.index === i)) return
  return applyPlan(plan, [], moving.map((_, k) => before + k))
}

export async function insertFiles(at: number) {
  const t = activeTab()
  if (!t) return
  let files: Incoming[]
  try {
    files = await pickFiles()
  } catch {
    return
  }
  if (!files.length) return
  const inserts: Uint8Array[] = []
  const plan = selfPlan(t.pages.length)
  const added: PagePlanItem[] = []
  for (const f of files) {
    try {
      const conv = await asPdfBytes(f.bytes, f.name)
      const { doc } = await openPdf(conv.bytes)
      const src = inserts.length
      inserts.push(conv.bytes)
      for (let i = 0; i < doc.numPages; i++) added.push({ src, index: i, rotate: 0 })
      doc.destroy()
    } catch (err) {
      toast.error(err instanceof PdfError ? err.message : `Could not read ${f.name}.`)
    }
  }
  if (!added.length) return
  plan.splice(at, 0, ...added)
  const ok = await applyPlan(plan, inserts, added.map((_, k) => at + k))
  if (ok) toast(`Added ${added.length} ${added.length === 1 ? "page" : "pages"}.`)
}

/** Opens the chosen pages, with what's placed on them, as a new document in a new tab. */
export async function extractToTab(indices: number[]) {
  const t = activeTab()
  if (!t || !indices.length) return
  const sorted = [...indices].sort((a, b) => a - b)
  try {
    setState({ pageBusy: true })
    const signed = t.annos.some((a) => sorted.includes(a.page)) ? (await signedBytes(t)).bytes : t.bytes
    const bytes = await extractPages(signed, sorted)
    const { doc, pages } = await openPdf(bytes)
    const label = sorted.length === 1 ? `page ${sorted[0] + 1}` : `pages ${rangeLabel(sorted)}`
    const tab = makeTab(bytes, `${baseName(t.name)} (${label}).pdf`, "", "new", doc, pages)
    tab.dir = t.dir
    setState((s) => ({ tabs: [...s.tabs, tab] }))
    activateTab(tab.id)
    toast(`Opened ${label} in a new tab.`)
  } catch (err) {
    console.error(err)
    toast.error("Could not copy those pages.")
  } finally {
    setState({ pageBusy: false })
  }
}

export function rangeLabel(sorted: number[]) {
  const parts: string[] = []
  let a = sorted[0]
  let b = a
  for (let i = 1; i <= sorted.length; i++) {
    if (sorted[i] === b + 1) {
      b = sorted[i]
      continue
    }
    parts.push(a === b ? `${a + 1}` : `${a + 1}-${b + 1}`)
    a = b = sorted[i]
  }
  return parts.join(", ")
}

/** Opens new documents made here (combined, converted) in tabs. */
export async function openMade(files: { bytes: Uint8Array; name: string }[]) {
  await openIncoming(
    files.map((f) => ({ ...f, path: "" })),
    "new"
  )
}
