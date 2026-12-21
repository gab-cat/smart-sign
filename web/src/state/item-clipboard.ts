// Copying and pasting placed items, and saving a typed value as a detail. The app keeps its own copy
// of the items and also puts something useful on the system clipboard: the text of text items, or
// the picture of a signature or picture. Paste takes the items unless the system clipboard has
// changed since, so something copied in another app afterwards still pastes as it always did.
import { toast } from "sonner"
import { emptyBlanks, layoutOf, type Layout } from "@/lib/autofill"
import { clamp } from "@/lib/constants"
import { b64ToBytes, bytesToB64, callNative, dataUrlToBytes, isNative } from "@/lib/native"
import { annoHeight, annoWidth } from "@/lib/pdf"
import { pictureFromBytes } from "@/lib/picture"
import type { Anno, NewAnno, PageInfo, TextAnno } from "@/lib/types"
import { addAnnos, addPastedText, addPicture, addText, commitEditing, getPageInView, selectedIds, selectIds } from "./docs"
import { patchActiveSet } from "./sets"
import { activeSet, activeTab, getState } from "./store"

/** What the system clipboard held right after a copy, to tell later whether something newer replaced it. */
type Mark = { text?: string; image?: string } | null

type Copied = {
  key: string
  tabId: string
  pages: number[]
  items: NewAnno[]
  mark: Mark
  /** Pastes so far onto each page ("tab:page"), so each lands a step further along. */
  pastes: Map<string, number>
  /** The window lost focus since the copy, so another app may have copied something (browser only). */
  left: boolean
}

let copied: Copied | null = null

/** The image part of a mark: its length and ends, enough to tell two pictures apart. */
const sum = (b64: string) => `${b64.length}:${b64.slice(0, 48)}:${b64.slice(-48)}`

const strip = (a: Anno): NewAnno => {
  const { id: _id, smart: _smart, ...rest } = a
  void [_id, _smart]
  return { ...rest, ...(a.type === "text" ? { fresh: false } : {}) } as NewAnno
}

/** The text a copy puts on the system clipboard: text items, else stamp words. */
function textOf(list: Anno[]) {
  const texts = list.filter((a): a is TextAnno => a.type === "text").map((a) => a.text)
  if (texts.length) return texts.join("\n")
  const stamps = list.flatMap((a) => (a.type === "stamp" ? [a.date ? `${a.label} ${a.date}` : a.label] : []))
  return stamps.join("\n")
}

/** A signature or picture as PNG bytes, for the system clipboard. */
async function pngOf(src: string): Promise<Uint8Array> {
  if (src.startsWith("data:image/png")) return dataUrlToBytes(src)
  const img = new Image()
  img.src = src
  await img.decode()
  const c = document.createElement("canvas")
  c.width = img.naturalWidth
  c.height = img.naturalHeight
  c.getContext("2d")!.drawImage(img, 0, 0)
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/png"))
  return new Uint8Array(await blob!.arrayBuffer())
}

async function readMark(): Promise<Mark> {
  if (!isNative) return null
  const r = await callNative<{ image?: string; text?: string }>("readPasteboard").catch(() => null)
  if (!r) return null
  return r.image ? { image: sum(r.image) } : r.text ? { text: r.text } : {}
}

const sameMark = (a: Mark, b: Mark) => !!a && !!b && a.text === b.text && a.image === b.image

/**
 * Copies items (the selection by default). A browser copy event can be passed in, so the text goes
 * on the clipboard with it. Returns false when there is nothing to copy.
 */
export function copyItems(ids: number[] = selectedIds(), e?: ClipboardEvent): boolean {
  commitEditing()
  const t = activeTab()
  const list = t ? ids.map((id) => t.annos.find((a) => a.id === id)).filter((a): a is Anno => !!a) : []
  if (!t || !list.length) return false
  const key = `${Date.now()}:${Math.random().toString(36).slice(2)}`
  const text = textOf(list)
  const pic = text ? null : list.find((a): a is Extract<Anno, { type: "sig" | "image" }> => a.type === "sig" || a.type === "image")
  copied = { key, tabId: t.id, pages: [...new Set(list.map((a) => a.page))], items: list.map(strip), mark: text ? { text } : null, pastes: new Map(), left: false }
  const mine = copied
  const said = list.length === 1 ? "Copied" : `Copied ${list.length} items`

  if (e?.clipboardData) {
    // A browser copy event: the text, and a marker so paste knows these are ours.
    if (text) e.clipboardData.setData("text/plain", text)
    else if (pic) e.clipboardData.setData("text/html", `<img src="${pic.src}">`)
    e.clipboardData.setData("application/x-smart-sign", key)
    e.preventDefault()
    toast(said)
    return true
  }

  const done = (mark: Mark) => {
    if (copied === mine) copied.mark = mark
    toast(said)
  }
  const failed = (err: unknown) => {
    console.error(err)
    // The items are still copied inside Smart Sign; only the system clipboard missed out.
    toast(said)
  }
  if (isNative) {
    if (text) callNative("copyText", { text }).then(() => done({ text }), failed)
    else if (pic)
      pngOf(pic.src)
        .then((png) => callNative("copyImage", { data: bytesToB64(png) }))
        .then(readMark)
        .then(done, failed)
    else readMark().then(done, failed)
    return true
  }
  // The browser outside a copy event (a menu or ⌘K): the async clipboard, where allowed.
  if (text) navigator.clipboard?.writeText(text).then(() => done({ text }), failed)
  else if (pic)
    pngOf(pic.src)
      .then((png) => navigator.clipboard.write([new ClipboardItem({ "image/png": new Blob([png as BlobPart], { type: "image/png" }) })]))
      .then(() => done({ image: "picture" }), failed)
  else toast(said)
  return true
}

if (typeof window !== "undefined") {
  window.addEventListener("blur", () => {
    if (copied) copied.left = true
  })
}

/** Pastes the copied items onto a page: the page in view, or the point that was right-clicked. */
export function pasteItems(at?: { page: number; x: number; y: number }): boolean {
  const t = activeTab()
  if (!t || t.view !== "sign" || !copied || !copied.items.length) return false
  const page = at ? at.page : clamp(getPageInView(), 0, t.pages.length - 1)
  const pg = t.pages[page]
  const items = copied.items
  const box = {
    x0: Math.min(...items.map((a) => a.x)),
    y0: Math.min(...items.map((a) => a.y)),
    x1: Math.max(...items.map((a) => a.x + annoWidth(a as Anno))),
    y1: Math.max(...items.map((a) => a.y + annoHeight(a as Anno))),
  }
  let dx = 0
  let dy = 0
  if (at) {
    // Centred on the point that was clicked.
    dx = at.x - (box.x0 + box.x1) / 2
    dy = at.y - (box.y0 + box.y1) / 2
  } else if (copied.tabId === t.id && copied.pages.includes(page)) {
    // The same page they came from: a step down and right each time, so the copy shows.
    const k = `${t.id}:${page}`
    const n = (copied.pastes.get(k) || 0) + 1
    copied.pastes.set(k, n)
    dx = dy = 14 * n
  }
  dx = clamp(dx, -box.x0, Math.max(-box.x0, pg.w - box.x1))
  dy = clamp(dy, -box.y0, Math.max(-box.y0, pg.h - box.y1))
  const made = addAnnos(
    items.map((a) => ({ ...a, page, x: a.x + dx, y: a.y + dy }) as NewAnno),
    { select: false }
  )
  selectIds(made)
  return made.length > 0
}

/** Whether the system clipboard still holds what the last item copy put there. */
async function itemsAreNewer(): Promise<boolean> {
  if (!copied) return false
  if (!isNative) return !copied.left
  return sameMark(copied.mark, await readMark())
}

/** Paste in the Mac app (⌘V, the Edit menu, a right-click): the copied items, or what the system clipboard holds. */
export async function pasteHereAt(at?: { page: number; x: number; y: number }) {
  const t = activeTab()
  if (!t || t.view !== "sign") return
  // Reading the clipboard takes a moment: the paste is dropped if the person left this document meanwhile.
  const here = () => {
    const now = activeTab()
    return now?.id === t.id && now.view === "sign" && now.pages === t.pages
  }
  try {
    const ours = await itemsAreNewer()
    if (!here()) return
    if (ours) {
      pasteItems(at)
      return
    }
    if (!isNative) {
      // Outside a paste event the browser may refuse to read the clipboard.
      const text = await navigator.clipboard?.readText().catch(() => "")
      if (!here()) return
      if (text?.trim()) pasteText(text, at)
      else toast("Press ⌘V to paste here.")
      return
    }
    const r = await callNative<{ image?: string; name?: string; text?: string }>("readPasteboard")
    if (!here()) return
    if (r?.image) {
      const picture = await pictureFromBytes(b64ToBytes(r.image), r.name || "Pasted picture.png")
      if (here()) addPicture(picture, at?.page, at)
    } else if (r?.text?.trim()) pasteText(r.text, at)
    else toast("Nothing to paste.")
  } catch (err) {
    console.error(err)
    toast.error("Could not paste that.")
  }
}

function pasteText(text: string, at?: { page: number; x: number; y: number }) {
  if (!at) return addPastedText(text)
  addText(at.page, at.x, at.y, text.replace(/\r\n?/g, "\n").slice(0, 4000))
}

/** A browser paste event: true when it pasted the copied items (the event carried our marker or text). */
export function pasteItemsFrom(e: ClipboardEvent): boolean {
  if (!copied) return false
  const d = e.clipboardData
  const ours =
    d?.getData("application/x-smart-sign") === copied.key ||
    (!!copied.mark?.text && d?.getData("text/plain") === copied.mark.text) ||
    (copied.mark?.image === "picture" && !copied.left)
  if (!ours) return false
  e.preventDefault()
  return pasteItems()
}

// ---------- Save as detail ----------

const layouts = new Map<PageInfo[], Layout>()
const waiting = new Set<PageInfo[]>()
const layoutListeners = new Set<() => void>()

/** Reads a document's layout once, and tells listeners when it is ready (for menus that need labels). */
export function ensureLayout(pages: PageInfo[]) {
  if (layouts.has(pages) || waiting.has(pages)) return
  waiting.add(pages)
  layoutOf(pages).then(
    (l) => {
      layouts.set(pages, l)
      waiting.delete(pages)
      layoutListeners.forEach((f) => f())
    },
    () => waiting.delete(pages)
  )
}
export function onLayout(f: () => void) {
  layoutListeners.add(f)
  return () => {
    layoutListeners.delete(f)
  }
}

/** The label of the blank a text item fills ("Name", "Employee number"), if its layout is known. */
export function detailLabelFor(a: Anno): string | null {
  const t = activeTab()
  if (!t || a.type !== "text" || !a.text.trim()) return null
  const layout = layouts.get(t.pages)
  if (!layout) {
    ensureLayout(t.pages)
    return null
  }
  const others = t.annos.filter((x) => x.id !== a.id)
  const now = new Set(emptyBlanks(layout, t.annos).map((b) => `${b.page}:${b.x0}:${b.y1}`))
  const filled = emptyBlanks(layout, others).find((b) => b.page === a.page && !now.has(`${b.page}:${b.x0}:${b.y1}`))
  return filled?.label.trim() || null
}

/** Keeps a typed value as a detail of the set in use, under the blank's label. */
export function saveAsDetail(a: TextAnno) {
  const label = detailLabelFor(a)
  const value = a.text.trim()
  if (!label || !value) return
  const set = activeSet(getState())
  const i = set.details.findIndex((d) => d.key.trim().toLowerCase() === label.toLowerCase())
  if (i >= 0 && set.details[i].value.trim() === value) {
    toast(`${set.name} already has this ${label}.`)
    return
  }
  const details = i >= 0 ? set.details.map((d, k) => (k === i ? { ...d, value } : d)) : [...set.details, { key: label, value }]
  patchActiveSet({ details })
  toast(`Saved ${label} to ${set.name}.`)
}
