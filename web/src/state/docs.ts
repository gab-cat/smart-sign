import { toast } from "sonner"
import { cellsAt, fieldBlank, fillPlaces, layoutNow, layoutOf, placeInBlank, planFill, type Blank, type FillWhat } from "@/lib/autofill"
import { fieldsNow, fieldsOf, hiddenFields, onField, repairForm, type Field } from "@/lib/fields"
import { clamp, formatDate, LINE_HEIGHT, newId } from "@/lib/constants"
import { b64ToBytes, bytesToB64, callNative, isNative, saveFile, type NativeFile } from "@/lib/native"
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
import { defaultImageSize, docName, outputName } from "@/lib/signature"
import type { Anno, Mode, NewAnno, ShapeAnno, ShapeKind, SigSet, Snap, Tab } from "@/lib/types"
import { hashBytes } from "@/lib/library"
import { LiftError, picturePixels, removePicture } from "@/lib/lift"
import { imageBoxes } from "@/lib/page-objects"
import { isFilesView, setFilesView } from "./files-view"
import { crossfade } from "@/lib/crossfade"
import { saveNow } from "./autosave"
import { asSmart, blanksNote, hasRun, movedNotBlanks, sideOf, smartFillResult, smartFilled, snapPlace } from "./finish"
import { afterExport, forgetDoc, noteOpened, openSaved } from "./library"
import { dropDestination, pickSave, printBytes, shareBytes, writeProtected } from "@/lib/native"
import { showExported } from "@/components/export-notice"
import { rememberSent } from "./library"
import { loadWaiting, closeWaiting, showWaiting } from "./session"
import { activeSet, activeTab, choose, getState, setState, stripTabs, subscribe, updateTab } from "./store"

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
  updateTab(tabId, (t) => ({ undo: [...t.undo.slice(-199), snap || { annos: t.annos, cleared: t.cleared || [], notBlanks: t.notBlanks || [] }], redo: [] }))
}

/**
 * Set when a document's new bytes draw the same as the old ones (a picture became an item), so
 * the page view can keep showing the old drawing until the new one is ready.
 */
export let carryPages: { tabId: string; version: number } | null = null

/**
 * Steps back (or forward) one change. A step that only moves items happens at once. A step that
 * brings other pages back reads them first, holding page changes meanwhile; if the document
 * changed or closed while they were read, the step is dropped rather than undoing the wrong state.
 */
async function step(from: "undo" | "redo") {
  commitEditing()
  const to = from === "undo" ? "redo" : "undo"
  const t = activeTab()
  if (!t || !t[from].length || getState().pageBusy) return
  const snap = t[from][t[from].length - 1]
  hist.set(t.id, { key: null, time: 0 })
  if (!snap.bytes || snap.bytes === t.bytes) {
    const current: Snap = { annos: t.annos, bytes: snap.bytes ? t.bytes : undefined, same: snap.same, cleared: t.cleared || [], notBlanks: t.notBlanks || [] }
    updateTab(t.id, (x) => ({
      [from]: x[from].slice(0, -1),
      [to]: [...x[to], current],
      annos: snap.annos,
      dirty: true,
      ...(snap.cleared ? { cleared: snap.cleared } : {}),
      ...(snap.notBlanks ? { notBlanks: snap.notBlanks } : {}),
    }))
    if (getState().activeTabId === t.id) setState({ selected: null, pageSel: [] })
    return
  }
  setState({ pageBusy: true })
  try {
    const { doc, pages } = await openPdf(snap.bytes)
    const x = getState().tabs.find((y) => y.id === t.id)
    if (!x || x.bytes !== t.bytes || x[from][x[from].length - 1] !== snap) {
      await doc.destroy()
      return
    }
    const current: Snap = { annos: x.annos, bytes: x.bytes, same: snap.same, notBlanks: x.notBlanks || [] }
    if (snap.same) carryPages = { tabId: x.id, version: x.version + 1 }
    updateTab(x.id, (y) => ({
      [from]: y[from].slice(0, -1),
      [to]: [...y[to], current],
      bytes: snap.bytes!,
      doc,
      pages,
      annos: snap.annos,
      ...(snap.notBlanks ? { notBlanks: snap.notBlanks } : {}),
      version: y.version + 1,
      dirty: true,
    }))
    if (getState().activeTabId === x.id) setState({ selected: null, pageSel: [] })
    setTimeout(() => void x.doc.destroy(), 300)
  } catch (err) {
    console.error(err)
    toast.error(`Could not ${from} that change.`)
  } finally {
    setState({ pageBusy: false })
  }
}

export const undo = () => step("undo")
export const redo = () => step("redo")

// ---------- Items on the page ----------
export function selectedAnno() {
  const s = getState()
  const t = activeTab(s)
  return t && s.selected != null ? t.annos.find((a) => a.id === s.selected) || null : null
}

export function select(id: number | null) {
  const s = getState()
  // Several selected items have `selected` null, so check the whole selection too.
  if (s.selected === id && s.selection.length === (id == null ? 0 : 1)) return
  setState({ selected: id })
}

/**
 * Adds items to the active document, or to `tabId` when given: a caller that waited on something
 * names the document it started with. Only a document on screen gets its new item selected.
 */
export function addAnnos(list: NewAnno[], opts: { select?: boolean; checkpoint?: boolean; tabId?: string } = {}) {
  const s = getState()
  const t = opts.tabId ? s.tabs.find((x) => x.id === opts.tabId) : activeTab(s)
  if (!t || !list.length) return []
  if (opts.checkpoint !== false) checkpoint(t.id)
  const made = list.map((p) => ({ ...p, id: nextAnnoId++ }) as Anno)
  updateTab(t.id, (x) => ({ annos: [...x.annos, ...made], dirty: true }))
  if (opts.select !== false && made.length === 1 && s.activeTabId === t.id) setState({ selected: made[0].id })
  return made.map((a) => a.id)
}

/** The document holding an item. Item ids are unique across documents, so a late change finds its own. */
function tabOfAnno(id: number) {
  const s = getState()
  const t = activeTab(s)
  return t?.annos.some((a) => a.id === id) ? t : s.tabs.find((x) => x.annos.some((a) => a.id === id)) || null
}

export function updateAnno(id: number, patch: Partial<Anno>, key?: string) {
  const t = tabOfAnno(id)
  if (!t) return
  if (key !== "none") checkpoint(t.id, key)
  updateTab(t.id, (x) => ({ annos: x.annos.map((a) => (a.id === id ? ({ ...a, ...patch } as Anno) : a)), dirty: true }))
}

export function removeAnno(id: number, silent = false) {
  const t = tabOfAnno(id)
  if (!t) return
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
  // A copy made by hand stays when Smart Fill takes its own work back.
  const { id: _id, smart: _smart, ...rest } = a
  void [_id, _smart]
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

/**
 * Places what the current mode holds, centred where the person clicked (PDF points). Near a blank
 * it snaps into it as Smart Fill would place it, unless `free` (⌘ held); `blank` is a right-clicked one.
 */
export function placeAt(page: number, x: number, y: number, opts: { free?: boolean; blank?: Blank } = {}) {
  const s = getState()
  const t = activeTab(s)
  const m = s.mode
  if (!t || !m) return
  const pg = t.pages[page]
  const set = activeSet(s)
  if (m.type !== "mark") setMode(null)
  if (!opts.free && snapPlace(t, m, page, x, y, opts.blank)) return
  if (m.type === "image") {
    const { w, h } = pictureSize(m, pg)
    addAnnos([{ type: "image", page, src: m.src, w, h, x: clamp(x - w / 2, 0, Math.max(0, pg.w - w)), y: clamp(y - h / 2, 0, Math.max(0, pg.h - h)) }])
  } else if (m.type === "shape") {
    // A click without a drag: a shape of the usual size, centred on the click.
    const { w, h } = defaultShapeSize(m.kind)
    addAnnos([newShape(m.kind, page, clamp(x - w / 2, 0, Math.max(0, pg.w - w)), clamp(y - h / 2, 0, Math.max(0, pg.h - h)), w, h, "tl")])
  } else if (m.type === "sig") {
    const sig = m.img || set[m.slot]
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
  // On character boxes, text spreads one character per box.
  const cells = cellsAt(layoutNow(t.pages), fieldsNow(t.pages)?.fields || [], page, x, y)
  if (cells && fillBlank(t.id, cells, { text }, { edit: !text }) != null) return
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
    // Placing needs a document on screen; Files or the start page may be showing by now.
    if (activeTab()) setMode({ id: "image", type: "image", ...pic })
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
    // Its tab from last time is still there, not read yet: that one opens.
    const asleep = !opts.fresh && f.path && getState().waiting.find((w) => getState().library.find((e) => e.id === w.docId)?.source === f.path)
    if (asleep) {
      last = (await loadWaiting(asleep.id))?.id || last
      continue
    }
    if (!isPdfName(f.name) && !isImageName(f.name)) {
      toast.error(`${f.name} isn’t a PDF, PNG or JPG.`)
      continue
    }
    try {
      const hash = await hashBytes(f.bytes)
      const saved = opts.fresh || kind === "new" ? null : await openSaved(hash, f)
      // False: its saved copy couldn't be read just now, and the person was told.
      if (saved === false) continue
      if (saved) {
        last = saved
        continue
      }
      const conv = await asPdfBytes(f.bytes, f.name)
      const opened = await openOrUnlock(conv.bytes, conv.name)
      if (!opened) continue
      const { doc, pages } = opened
      const tab = makeTab(opened.bytes, conv.name, conv.name === f.name ? f.path : "", kind, doc, pages)
      tab.view = view
      if (opts.practice) tab.practice = true
      // Kept at once: the dialog said Smart Sign keeps an unlocked copy.
      if (opened.unlocked) tab.unlocked = tab.dirty = true
      // Dropped from Mail or a browser there is no file to open it from again, so a copy is kept at once.
      if (isNative && !f.path && !opts.practice) tab.dirty = true
      tellAboutForm(tab)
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
  const s = getState()
  if (s.activeTabId === id && !s.opening) return
  commitEditing()
  setState({ activeTabId: id, opening: null, selected: null, mode: null, pageSel: [], editingText: null, renameOpen: false })
}

/** Closes every tab but one, saving changes as it goes. Stops if one couldn’t be saved and stays open. */
export async function closeOtherTabs(keep: string) {
  // Shown first: closing the one on screen would otherwise read its neighbour, only to close it too.
  await openTab(keep)
  for (const t of stripTabs().filter((x) => x.id !== keep && x.docId !== keep)) {
    await closeTab(t.id)
    if (getState().tabs.some((x) => x.id === t.id)) return
  }
}

/** Shows a tab, reading its document first when it's one from last time. */
export async function openTab(id: string) {
  if (getState().waiting.some((w) => w.id === id)) await showWaiting(id)
  else activateTab(id)
}

/** The tab Files was opened from, to go back to when Files is closed. */
let filesFrom: string | null = null

/** Shows Files (Recent documents). Open documents stay in their tabs. */
export function showFiles() {
  if (isFilesView()) return
  const s = getState()
  filesFrom = s.opening ?? s.activeTabId
  // Files first, so the start page never flashes between the document and Files.
  setFilesView(true)
  if (!s.activeTabId && !s.opening) return
  commitEditing()
  setState({ activeTabId: null, opening: null, selected: null, mode: null, pageSel: [], editingText: null, renameOpen: false })
}

/** Closes Files: back to the tab it was opened from (or the last tab), or the start page with none open. */
export function leaveFiles() {
  if (!isFilesView()) return
  const tabs = stripTabs()
  const to = tabs.find((t) => t.id === filesFrom) || tabs[tabs.length - 1]
  filesFrom = null
  if (to) void openTab(to.id)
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
  if ((pending ?? s.opening ?? s.activeTabId) === id) return
  if (s.waiting.some((w) => w.id === id)) return void showWaiting(id)
  if ((!s.activeTabId || s.activeTabId === id) && !pending) return activateTab(id)
  pending = id
  crossfade(() => {
    const to = pending
    pending = null
    if (to && getState().tabs.some((t) => t.id === to)) activateTab(to)
  })
}

export function stepTab(dir: 1 | -1) {
  const s = getState()
  const tabs = stripTabs(s)
  const n = tabs.length
  const i = tabs.findIndex((t) => t.id === (pending ?? s.opening ?? s.activeTabId))
  // From Files or the start page, the next tab is the first and the previous one the last.
  if (i < 0) return n ? switchTab(tabs[dir === 1 ? 0 : n - 1].id) : undefined
  if (n < 2) return
  switchTab(tabs[(i + dir + n) % n].id)
}

/** The tab to show once this one closes: the one after it, or the one before when it's last. */
export function neighbour(id: string) {
  const strip = stripTabs()
  const i = strip.findIndex((t) => t.id === id)
  return (strip[i + 1] ?? strip[i - 1])?.id ?? null
}

/** Tabs being closed, so a second ⌘W waits on the first instead of saving twice. */
const closing = new Map<string, Promise<void>>()

export function closeTab(id?: string): Promise<void> {
  const s = getState()
  const target = id || s.opening || s.activeTabId
  const t = s.tabs.find((x) => x.id === target)
  if (!t) {
    // One from last time that was never read: everything on it is saved already.
    if (target && s.waiting.some((w) => w.id === target)) closeWaiting(target)
    if (target) return Promise.resolve()
    // ⌘W closes Files like a tab. On the start page it closes the window, once no documents are open.
    if (isFilesView()) leaveFiles()
    else if (isNative && !stripTabs(s).length) callNative("closeWindow").catch(() => {})
    return Promise.resolve()
  }
  let run = closing.get(t.id)
  if (!run) {
    run = finishClose(t.id).finally(() => closing.delete(t.id))
    closing.set(t.id, run)
  }
  return run
}

/** Resolves once no export is under way. */
export function exportDone() {
  return new Promise<void>((done) => {
    const stop = subscribe(() => {
      if (getState().exporting) return
      stop()
      done()
    })
  })
}

/**
 * Changes save on their own; one still waiting is saved now. The tab stays open until its newest
 * change is kept, so an edit made while it saves (an Undo, a rename) is saved too, not dropped.
 * Only a failed save asks.
 */
async function finishClose(id: string) {
  for (;;) {
    // An export under way finishes first, so the exported PDF is known when it's opened again.
    if (getState().exporting) await exportDone()
    const t = getState().tabs.find((x) => x.id === id)
    if (!t) return
    if (!t.dirty || t.practice) break
    if (await saveNow(id)) continue
    const answer = await choose({
      title: `Close ${docName(t)} without saving?`,
      body: "Smart Sign couldn’t save your latest changes. If you close it, they’re lost.",
      action: "Try again",
      alt: "Close without saving",
    })
    if (answer === "cancel") return
    if (answer === "alt") break
  }
  const tabs = getState().tabs
  const i = tabs.findIndex((x) => x.id === id)
  if (i < 0) return
  const t = tabs[i]
  const rest = tabs.filter((x) => x.id !== id)
  if (getState().activeTabId === id && !getState().opening) {
    // The tab that slides into its place shows next. One from last time is read first.
    const next = neighbour(id)
    const waits = !!next && getState().waiting.some((w) => w.id === next)
    setState({ tabs: rest, activeTabId: waits ? null : next, opening: waits ? next : null, selected: null, mode: null, pageSel: [] })
    if (waits) void showWaiting(next!)
  } else setState((s) => ({ tabs: rest, activeTabId: s.activeTabId === id ? null : s.activeTabId, selected: null, mode: null, pageSel: [] }))
  hist.delete(id)
  forgetDoc(t.docId)
  // The page view may still be drawing from it for a moment.
  setTimeout(() => void t.doc.destroy(), 300)
}

/** Opens the system file dialog (or a browser file picker) and returns the chosen files. */
export async function pickFiles(opts: { multiple?: boolean; kinds?: ("pdf" | "image" | "picture")[] } = {}): Promise<Incoming[]> {
  const kinds = opts.kinds || ["pdf", "image"]
  if (isNative) {
    const r = await callNative<{ files: NativeFile[]; failed?: string[] } | null>("open", { multiple: opts.multiple !== false, kinds })
    if (r?.failed?.length) unreadable(r.failed)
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
    let answered = false
    const finish = (files: Incoming[]) => {
      answered = true
      window.removeEventListener("focus", onFocus)
      resolve(files)
    }
    input.onchange = async () => {
      const list = Array.from(input.files || [])
      // Files that cannot be read are named; the others still open.
      const read = await Promise.all(list.map((f) => f.arrayBuffer().then((b): Incoming | string => ({ bytes: new Uint8Array(b), name: f.name, path: "" }), () => f.name)))
      const failed = read.filter((x): x is string => typeof x === "string")
      if (failed.length) unreadable(failed)
      finish(read.filter((x): x is Incoming => typeof x !== "string"))
    }
    input.addEventListener("cancel", () => finish([]))
    // Browsers without the cancel event: once the page has focus again and nothing was chosen,
    // the dialog was dismissed, so buttons waiting on it stop showing they are busy.
    const onFocus = () => setTimeout(() => answered || input.files?.length || finish([]), 1000)
    window.addEventListener("focus", onFocus, { once: true })
    input.click()
  })
}

/** Says which picked files could not be read, so a failed read does not look like a cancel. */
function unreadable(names: string[]) {
  toast.error(names.length === 1 ? `Could not read ${names[0]}.` : `Could not read ${names.length} files: ${names.join(", ")}.`)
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
/**
 * Fills the active document with the active set. An agreement with a place for each side is asked about
 * first, unless the words, an earlier pick or `side` say which one is the signer's. With `redo` it takes
 * back what the last run placed, for another side.
 */
export async function smartFill({ side, redo }: { side?: string; redo?: boolean } = {}) {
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
  setState({ mode: null, filling: true, selected: null, sides: null })
  try {
    const [layout, form] = await Promise.all([layoutOf(t.pages), fieldsOf(t.pages, t.doc).catch(() => null)])
    // Reading the pages takes a moment. Whatever happened meanwhile, the result only goes into
    // the document it was read from, and only if its pages and the details used are unchanged.
    const now = getState()
    const x = now.tabs.find((y) => y.id === t.id)
    if (!x) return
    if (x.bytes !== t.bytes || x.pages !== t.pages) {
      toast(`${docName(x)} changed while Smart Fill read it. Run Smart Fill again.`)
      return
    }
    if (now.activeSetId !== s.activeSetId || activeSet(now) !== set) {
      toast("Your details changed while Smart Fill ran. Run Smart Fill again.")
      return
    }
    const fields = form?.fields || []
    const plan = planFill(layout, fields, set, side ?? sideOf(x.id))
    // With its work undone, the side it took before is asked about again.
    const ask = plan.parties.ask || (hasRun(x.id) && sideOf(x.id) == null ? plan.parties.sides : null)
    if (ask?.length && side == null) {
      const rest = fillPlaces(planFill(layout, fields, set, ""), layout, set, x.annos, fields, x.cleared).items.length > 0
      setState({ sides: { tabId: x.id, sides: ask, now: null, rest } })
      return
    }
    const gone = new Set(redo ? smartFilled(x.id) : [])
    const kept = gone.size ? x.annos.filter((a) => !gone.has(a.id)) : x.annos
    const { items, places } = fillPlaces(plan, layout, set, kept, fields, x.cleared)
    if (gone.size) {
      checkpoint(x.id)
      updateTab(x.id, { annos: kept, dirty: true })
    }
    const ids = addAnnos(asSmart(items, plan), { select: false, tabId: x.id, checkpoint: !gone.size })
    const shown = now.activeTabId === x.id
    if (shown && ids.length) setState({ flash: ids })
    smartFillResult({ tabId: x.id, ids, count: places.length, where: shown ? "" : ` in ${docName(x)}`, plan, layout, fields, set })
  } catch (err) {
    console.error(err)
    toast.error("Could not read the text in this PDF.")
  } finally {
    setState({ filling: false })
  }
}

// ---------- Saving ----------
export async function signedBytes(t: Tab) {
  const form = await fieldsOf(t.pages, t.doc).catch(() => null)
  if (!form?.fields.length) return buildPdf(t.bytes, t.pages, t.annos)
  const hidden = hiddenFields(form.fields, t.annos.map(boxOf), t.cleared)
  // A protected original is redrawn from its pages. That drawing gets these fields empty by itself, so
  // the page on screen stays as the latest edit has it.
  return buildPdf(t.bytes, t.pages, t.annos, { fields: form.fields, hidden, doc: t.doc })
}

/** Nothing to export yet: no items, the pages as they came, and no field's own value cleared. */
const untouched = (t: Tab) => !t.annos.length && !t.pagesChanged && !t.cleared?.length && t.kind !== "new"

/** Export: writes the signed PDF where the person picks, and keeps the editable copy. */
export async function exportActive() {
  const s = getState()
  const t = activeTab(s)
  if (!t || s.exporting) return
  commitEditing()
  const tab = activeTab()!
  if (untouched(tab)) {
    toast("Nothing added yet. Place a signature or some text first.")
    return
  }
  setState({ exporting: true })
  const startedAt = Date.now()
  try {
    // Asks where first and makes the PDF after, from the document as it was when Export was pressed, so
    // cancelling makes nothing and later edits do not slip into this copy.
    const made: { pdf?: Awaited<ReturnType<typeof signedBytes>> } = {}
    const r = await saveFile(async () => (made.pdf = await signedBytes(tab)).bytes, outputName(tab), tab.dir)
    if (!r || !made.pdf) return
    const { bytes, flattened } = made.pdf
    if (getState().tabs.some((x) => x.id === tab.id)) {
      updateTab(tab.id, { dir: r.path ? r.path.replace(/\/[^/]*$/, "") : tab.dir })
    }
    await afterExport(tab.id, bytes, r.path || "", { from: tab, startedAt })
    const note =
      (tab.unlocked ? " It has no password." : "") + (flattened ? " The original is protected, so its pages were saved as images." : "") + blanksNote(tab)
    showExported(r, note)
  } catch (err) {
    console.error(err)
    toast.error("Could not export the PDF. " + ((err as Error)?.message || ""))
  } finally {
    setState({ exporting: false })
  }
}

// ---------- Sending: Share, Print, Export with a password (Mac only) ----------
/** Share or Print is making its PDF. */
let sending = false

/** The active document, ready to send: null (and says why) when there is nothing to send. */
function sendable() {
  const s = getState()
  if (!activeTab(s) || s.exporting || sending) return null
  commitEditing()
  const tab = activeTab()!
  if (untouched(tab)) {
    toast("Nothing added yet. Place a signature or some text first.")
    return null
  }
  return tab
}

/** Says something is being made, once it takes long enough to notice. */
function slowNotice(text: string) {
  const id = "sending"
  const t = setTimeout(() => toast.loading(text, { id }), 400)
  return () => {
    clearTimeout(t)
    toast.dismiss(id)
  }
}

/** The Export button, which the share sheet opens beside when there is nothing nearer. */
const exportAnchor = () => document.querySelector('[data-tour="export"]')

/** Share…: the signed PDF, under its export name, in the macOS share sheet. No file is kept. */
export async function shareActive(anchor?: Element | null) {
  const tab = sendable()
  if (!tab) return
  sending = true
  const done = slowNotice("Making the signed PDF…")
  try {
    const { bytes } = await signedBytes(tab)
    done()
    await shareBytes(bytes, outputName(tab), anchor || exportAnchor())
    void rememberSent(tab.id, bytes)
  } catch (err) {
    done()
    console.error(err)
    toast.error("Could not share the PDF. " + ((err as Error)?.message || ""))
  } finally {
    sending = false
  }
}

/** Print…: the signed PDF, the same one Export writes, in the system print dialog. */
export async function printActive() {
  const tab = sendable()
  if (!tab) return
  sending = true
  const done = slowNotice("Making the signed PDF…")
  try {
    const { bytes } = await signedBytes(tab)
    done()
    await printBytes(bytes, outputName(tab))
  } catch (err) {
    done()
    console.error(err)
    toast.error("Could not print the PDF. " + ((err as Error)?.message || ""))
  } finally {
    sending = false
  }
}

/** Export with a password…: asks for the password, then exports as Export does. */
export function exportWithPassword() {
  const tab = sendable()
  if (tab) setState({ exportPassword: tab.id })
}

/**
 * Asks where, then writes the signed PDF protected with the password, and records it like any export so opening
 * it again finds the editable copy. The password is passed on and dropped, never kept. Answers "done",
 * "cancelled", or the problem to show in the dialog.
 */
export async function exportProtected(tabId: string, password: string): Promise<"cancelled" | "done" | string> {
  const tab = getState().tabs.find((t) => t.id === tabId)
  if (!tab || getState().exporting) return "cancelled"
  setState({ exporting: true })
  const startedAt = Date.now()
  try {
    const to = await pickSave(outputName(tab), tab.dir)
    if (!to) return "cancelled"
    let made
    try {
      made = await signedBytes(tab)
    } catch (err) {
      dropDestination(to)
      throw err
    }
    const r = await writeProtected(to, made.bytes, password)
    if (getState().tabs.some((x) => x.id === tab.id)) updateTab(tab.id, { dir: r.path.replace(/\/[^/]*$/, "") || tab.dir })
    await afterExport(tab.id, made.bytes, r.path, { also: [r.bytes], from: tab, startedAt })
    showExported(r, " It opens with the password.")
    return "done"
  } catch (err) {
    console.error((err as Error)?.message || "export failed")
    return "Could not export the PDF. " + ((err as Error)?.message || "")
  } finally {
    setState({ exporting: false })
  }
}

// ---------- Pages ----------
/** The last page plan, so page thumbnails can carry their drawings over and animate to new places. */
export let lastPlan: { tabId: string; version: number; plan: PagePlanItem[] } | null = null

/**
 * Rebuilds the active document (or `tabId`) from a page plan. Items follow their pages; undo
 * brings the old pages back. Items are carried from the document as it is once the new pages are
 * ready, so an item moved meanwhile keeps its move; if its pages changed or it closed, nothing is.
 */
export async function applyPlan(plan: PagePlanItem[], inserts: Uint8Array[] = [], newSel: number[] = [], tabId?: string) {
  const start = tabId ? getState().tabs.find((x) => x.id === tabId) : activeTab()
  if (!start || getState().pageBusy) return false
  setState({ pageBusy: true })
  try {
    const { bytes, flattened } = await rebuildPdf(start.bytes, plan, inserts, start.pages)
    const { doc, pages } = await openPdf(bytes)
    const t = getState().tabs.find((x) => x.id === start.id)
    if (!t || t.bytes !== start.bytes) {
      await doc.destroy()
      return false
    }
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
    checkpoint(t.id, undefined, { annos: t.annos, bytes: t.bytes, notBlanks: t.notBlanks || [] })
    lastPlan = { tabId: t.id, version: t.version + 1, plan }
    const old = t.doc
    updateTab(t.id, (x) => ({ bytes, doc, pages, annos, notBlanks: movedNotBlanks(x.notBlanks, plan), version: x.version + 1, dirty: true, pagesChanged: true }))
    if (getState().activeTabId === t.id) setState({ pageSel: newSel.filter((i) => i < pages.length), selected: null })
    setTimeout(() => void old.destroy(), 300)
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
      await doc.destroy()
      return null
    }
    // Undo goes back to the items as they are now, including any moved while this ran.
    checkpoint(now.id, undefined, { annos: now.annos, bytes: now.bytes, same: true })
    const anno = { id: nextAnnoId++, type: "image", page, src, x: pic.x, y: pic.y, w: pic.w, h: pic.h } as Anno
    const old = now.doc
    carryPages = { tabId: now.id, version: now.version + 1 }
    updateTab(now.id, (x) => ({ bytes, doc, pages, annos: [...x.annos, anno], version: x.version + 1, dirty: true, pagesChanged: true }))
    setState({ pdfImage: null, selected: anno.id })
    setTimeout(() => void old.destroy(), 300)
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
  const added: PagePlanItem[] = []
  for (const f of files) {
    try {
      const conv = await asPdfBytes(f.bytes, f.name)
      const { doc } = await openPdf(conv.bytes)
      const src = inserts.length
      inserts.push(conv.bytes)
      for (let i = 0; i < doc.numPages; i++) added.push({ src, index: i, rotate: 0 })
      // Let it go before reading the next one.
      await doc.destroy()
    } catch (err) {
      toast.error(err instanceof PdfError ? err.message : `Could not read ${f.name}.`)
    }
  }
  if (!added.length) return
  // The pages go into the document they were chosen for, as long as its pages are as they were.
  const x = getState().tabs.find((y) => y.id === t.id)
  if (!x) return
  if (x.bytes !== t.bytes) {
    toast(`${docName(x)} changed while the files were read. Add the pages again.`)
    return
  }
  const plan = selfPlan(x.pages.length)
  plan.splice(at, 0, ...added)
  const ok = await applyPlan(plan, inserts, added.map((_, k) => at + k), x.id)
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
    const tab = makeTab(bytes, `${docName(t)} (${label}).pdf`, "", "new", doc, pages)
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

// ---------- Form fields and blanks ----------
const boxOf = (a: Anno) => ({ page: a.page, x0: a.x, y0: a.y, x1: a.x + annoWidth(a), y1: a.y + annoHeight(a) })

/**
 * Fills a blank the way Smart Fill would: text on its line or inside its field, the signature or
 * initials sized to it, the date, or a checkmark or cross. Click-to-fill, Smart Fill's fields, and
 * anything that fills blanks later go through this, so a blank is filled the same way everywhere.
 * One undo step. A field's own value stops showing under the new one. Returns the new item's id,
 * or null when nothing was placed (no signature yet opens the dialog to make one).
 */
export function fillBlank(tabId: string, blank: Blank, what: FillWhat, opts: { edit?: boolean; set?: SigSet } = {}): number | null {
  const s = getState()
  const t = s.tabs.find((x) => x.id === tabId)
  if (!t) return null
  // `set` stands in for the active set when the signature being placed isn't its own (someone else's).
  const set = opts.set || activeSet(s)
  if ("slot" in what && !set[what.slot]) {
    setState({ draw: { slot: what.slot, into: "active" } })
    return null
  }
  const placed = placeInBlank(blank, what, { layout: layoutNow(t.pages), pages: t.pages, set, existing: t.annos })
  if (!placed) return null
  const f = blank.field
  const fields = (f && fieldsNow(t.pages)?.fields) || (f ? [f] : [])
  const group = f ? fields.filter((o) => o.name === f.name) : []
  // Replacing a value the PDF already holds: it stays gone, even if the new item is deleted later.
  const hadValue = group.some((o) => o.value || o.on)
  const cleared = f && hadValue && !t.cleared?.includes(f.name) ? [...(t.cleared || []), f.name] : t.cleared
  const empty = "text" in what && !what.text
  const item = { ...placed, id: nextAnnoId++, ...(empty ? { fresh: true } : {}) } as Anno
  checkpoint(t.id)
  updateTab(t.id, (x) => ({
    // Choosing a radio option: marks on the group's other options go.
    annos: [...(f?.kind === "radio" ? x.annos.filter((a) => !(a.type === "mark" && group.some((o) => o.id !== f.id && onField(o, boxOf(a))))) : x.annos), item],
    cleared,
    dirty: true,
  }))
  if (getState().activeTabId === t.id) {
    setState({ selected: item.id, ...(opts.edit && item.type === "text" ? { editingText: item.id } : {}) })
  }
  return item.id
}

/**
 * A click on a form field in Sign view. A text field starts text inside it (or edits what's there),
 * a checkbox or radio option ticks or unticks, a signature field takes the signature. A list or
 * dropdown answers "choose" so the page can show its options.
 */
export function clickField(tabId: string, f: Field): "choose" | null {
  const t = getState().tabs.find((x) => x.id === tabId)
  if (!t) return null
  commitEditing()
  const fields = fieldsNow(t.pages)?.fields || [f]
  const onIt = t.annos.filter((a) => onField(f, boxOf(a)))
  if (f.kind === "check" || f.kind === "radio") {
    const mark = onIt.find((a) => a.type === "mark")
    if (mark) {
      removeAnno(mark.id)
      return null
    }
    const hidden = hiddenFields(fields, t.annos.map(boxOf), t.cleared)
    if (f.on && !hidden.has(f.id)) {
      // The PDF's own tick: clicking takes it off.
      checkpoint(t.id)
      updateTab(t.id, (x) => ({ cleared: [...(x.cleared || []), f.name], dirty: true }))
      return null
    }
    fillBlank(tabId, fieldBlank(f), { mark: "check" })
    return null
  }
  if (f.kind === "choice") return "choose"
  const text = onIt.find((a) => a.type === "text")
  if (onIt.length) {
    // Already filled: edit what's there.
    setState({ selected: (text || onIt[0]).id, ...(text ? { editingText: text.id } : {}) })
    return null
  }
  if (f.kind === "signature") {
    fillBlank(tabId, fieldBlank(f), { slot: "signature" })
    return null
  }
  const shows = f.value && !hiddenFields(fields, [], t.cleared).has(f.id)
  fillBlank(tabId, fieldBlank(f), { text: shows ? f.value : "" }, { edit: true })
  return null
}

/** A pick from a list or dropdown field's options: it becomes the text in the field. */
export function pickChoice(tabId: string, f: Field, label: string) {
  const t = getState().tabs.find((x) => x.id === tabId)
  if (!t) return
  const text = t.annos.find((a): a is Extract<Anno, { type: "text" }> => a.type === "text" && onField(f, boxOf(a)))
  if (text) updateAnno(text.id, { text: label } as Partial<Anno>)
  else fillBlank(tabId, fieldBlank(f), { text: label })
}

/** Says when a form only works in Adobe Acrobat, once its fields have been read. */
function tellAboutForm(t: Tab) {
  fieldsOf(t.pages, t.doc).then(
    (r) => {
      if (r.xfaOnly) toast(`${docName(t)} only works in Adobe Acrobat, so its fields can’t be filled here. You can still sign it and add text.`, { duration: 10000 })
    },
    () => {}
  )
}

type Opened = { bytes: Uint8Array; doc: Tab["doc"]; pages: Tab["pages"]; unlocked?: boolean }

/** Opens PDF bytes, asking for the password when the file has one. Null when the person cancels. */
export async function openOrUnlock(bytes: Uint8Array, name: string): Promise<Opened | null> {
  try {
    return { bytes, ...(await openPdf(bytes)) }
  } catch (err) {
    if (!(err instanceof PdfError) || err.kind !== "password") throw err
  }
  return askPassword(bytes, name)
}

/**
 * Asks for a protected PDF's password in a dialog that stays open until it's right or cancelled.
 * The Mac app unlocks it with PDFKit and keeps an unlocked working copy, so text, Smart Fill and a
 * normal export all work. Where it can't (or in a browser), pdf.js opens it with the password, and
 * export saves its pages as images. The password itself is never stored.
 */
export function askPassword(bytes: Uint8Array, name: string): Promise<Opened | null> {
  // One prompt at a time: a second protected PDF waits for the first to be answered.
  const ask = asking.then(() => promptPassword(bytes, name))
  asking = ask.catch(() => null)
  return ask
}
let asking: Promise<unknown> = Promise.resolve()

function promptPassword(bytes: Uint8Array, name: string): Promise<Opened | null> {
  return new Promise((resolve) => {
    const finish = (r: Opened | null) => {
      setState({ password: null })
      resolve(r)
    }
    const submit = async (password: string): Promise<string | null> => {
      if (isNative) {
        const r = await callNative<{ data?: string; error?: string } | null>("unlockPdf", { data: bytesToB64(bytes), password }).catch(() => null)
        if (r?.error === "wrong") return "That password isn’t right."
        if (r?.data) {
          try {
            const plain = await repairForm(b64ToBytes(r.data))
            finish({ bytes: plain, ...(await openPdf(plain)), unlocked: true })
            return null
          } catch (err) {
            console.error(err)
          }
        }
      }
      try {
        const opened = await openPdf(bytes, password)
        if (isNative) toast("Smart Sign couldn’t keep an unlocked copy, so exporting saves its pages as images.")
        finish({ bytes, ...opened, unlocked: true })
        return null
      } catch (err) {
        if (err instanceof PdfError && err.kind === "password") return "That password isn’t right."
        console.error(err)
        return `Could not open ${name}.`
      }
    }
    setState({ password: { name, submit, cancel: () => finish(null) } })
  })
}

// ---------- Several items at once ----------
type TextAnno = Extract<Anno, { type: "text" }>
type TextStyle = Pick<TextAnno, "font" | "size" | "bold" | "italic" | "underline" | "color">
/**
 * `selection` holds every selected item; `selected` stays the one selected item, or null when
 * nothing or several are. These act on a list of ids, each as one undo step.
 */

/** The selected items on the document on screen, in the order they were picked. */
export function selectedIds(s = getState()): number[] {
  const t = activeTab(s)
  if (!t || !s.selection.length) return []
  const here = new Set(t.annos.map((a) => a.id))
  return s.selection.filter((id) => here.has(id))
}

/** Selects these items (one, several or none). */
export function selectIds(ids: number[]) {
  const list = [...new Set(ids)]
  const cur = getState().selection
  if (list.length === cur.length && list.every((id, i) => id === cur[i])) return
  setState({ selection: list })
}

/** Shift-click: adds an item to the selection, or takes it out. */
export function toggleSelected(id: number) {
  const ids = selectedIds()
  selectIds(ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id])
}

/** Every item on a page (⌘A). */
export function selectAllOnPage(page = getPageInView()) {
  commitEditing()
  const t = activeTab()
  if (!t) return
  selectIds(t.annos.filter((a) => a.page === page).map((a) => a.id))
}

const annosOf = (t: Tab, ids: number[]) => ids.map((id) => t.annos.find((a) => a.id === id)).filter((a): a is Anno => !!a)

export function removeAnnos(ids: number[]) {
  commitEditing()
  const t = activeTab()
  if (!t) return
  const gone = new Set(annosOf(t, ids).map((a) => a.id))
  if (!gone.size) return
  checkpoint(t.id)
  updateTab(t.id, (x) => ({ annos: x.annos.filter((a) => !gone.has(a.id)), dirty: true }))
  setState((s) => ({ selection: s.selection.filter((id) => !gone.has(id)) }))
}

/** How far a group can move and stay on its pages: the move, clamped for every item in it. */
function groupMove(t: Tab, list: Anno[], dx: number, dy: number) {
  let lo = { x: -Infinity, y: -Infinity }
  let hi = { x: Infinity, y: Infinity }
  for (const a of list) {
    const pg = t.pages[a.page]
    lo = { x: Math.max(lo.x, -a.x), y: Math.max(lo.y, -a.y) }
    hi = { x: Math.min(hi.x, Math.max(0, pg.w - annoWidth(a)) - a.x), y: Math.min(hi.y, Math.max(0, pg.h - annoHeight(a)) - a.y) }
  }
  return { dx: clamp(dx, Math.min(lo.x, 0), Math.max(hi.x, 0)), dy: clamp(dy, Math.min(lo.y, 0), Math.max(hi.y, 0)) }
}

/** How far a group can move by (dx, dy) and stay on its pages, for a drag in progress. */
export function groupMoveLimit(ids: number[], dx: number, dy: number) {
  const t = activeTab()
  return t ? groupMove(t, annosOf(t, ids), dx, dy) : { dx: 0, dy: 0 }
}

/** Moves items together by (dx, dy) PDF points. Moves with the same key in quick succession share one undo step. */
export function moveAnnos(ids: number[], dx: number, dy: number, key?: string) {
  const t = activeTab()
  if (!t) return
  const list = annosOf(t, ids)
  if (!list.length) return
  const d = groupMove(t, list, dx, dy)
  if (!d.dx && !d.dy) return
  const moving = new Set(list.map((a) => a.id))
  checkpoint(t.id, key)
  updateTab(t.id, (x) => ({ annos: x.annos.map((a) => (moving.has(a.id) ? { ...a, x: a.x + d.dx, y: a.y + d.dy } : a)), dirty: true }))
}

/** Arrow keys on a selection: screen pixels, so a step looks the same at every zoom. */
export function nudgeAnnos(ids: number[], dx: number, dy: number) {
  const t = activeTab()
  if (!t) return
  moveAnnos(ids, dx / t.scale, dy / t.scale, "nudge:" + ids.join(","))
}

export function duplicateAnnos(ids: number[]) {
  commitEditing()
  const t = activeTab()
  if (!t) return
  const list = annosOf(t, ids)
  if (!list.length) return
  const d = groupMove(t, list, 14, 14)
  const made = addAnnos(
    list.map((a) => copyOf(a, { x: a.x + d.dx, y: a.y + d.dy })),
    { select: false }
  )
  selectIds(made)
}

export function copyAnnosToAllPages(ids: number[]) {
  commitEditing()
  const t = activeTab()
  if (!t) return
  const list = annosOf(t, ids)
  if (!list.length) return
  if (t.pages.length < 2) {
    toast("This document has one page.")
    return
  }
  const copies: NewAnno[] = []
  for (const a of list) {
    const w = annoWidth(a)
    const h = annoHeight(a)
    t.pages.forEach((p, i) => {
      if (i !== a.page) copies.push(copyOf(a, { page: i, x: clamp(a.x, 0, Math.max(0, p.w - w)), y: clamp(a.y, 0, Math.max(0, p.h - h)) }))
    })
  }
  addAnnos(copies, { select: false })
  const pages = t.pages.length - 1
  toast(`Added ${list.length} items to ${pages} more ${pages === 1 ? "page" : "pages"}.`)
}

/** Font, size and colour on several items at once: text items take all of it, marks, stamps and shapes the colour. */
export function restyleAnnos(ids: number[], patch: Partial<TextStyle> | ((a: TextAnno) => Partial<TextStyle>)) {
  const t = activeTab()
  if (!t) return
  const list = annosOf(t, ids)
  const change = new Map<number, Partial<Anno>>()
  for (const a of list) {
    if (a.type === "text") change.set(a.id, typeof patch === "function" ? patch(a) : patch)
    else if (typeof patch !== "function" && patch.color && (a.type === "mark" || a.type === "stamp" || a.type === "shape")) change.set(a.id, { color: patch.color })
  }
  if (!change.size) return
  checkpoint(t.id, "style:" + [...change.keys()].join(","))
  updateTab(t.id, (x) => ({ annos: x.annos.map((a) => (change.has(a.id) ? ({ ...a, ...change.get(a.id) } as Anno) : a)), dirty: true }))
}
