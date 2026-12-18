import { toast } from "sonner"
import { organizerKey } from "@/components/organizer"
import { copyPdfPicture } from "@/components/viewer"
import { collectLayout, aiMatches, fillKinds, ruleMatches, type Match } from "@/lib/autofill"
import { clamp, formatDate } from "@/lib/constants"
import { b64ToBytes, bytesToB64, callNative, isNative, tellNative } from "@/lib/native"
import { baselineRatio, textWidth } from "@/lib/pdf"
import { pictureFromBlob, pictureFromBytes } from "@/lib/picture"
import { SHAPES } from "@/lib/shapes"
import { docName, isSignatureImage, signatureFromFile } from "@/lib/signature"
import type { Slot, TextAnno } from "@/lib/types"
import {
  addPastedText,
  addPicture,
  closeTab,
  commitEditing,
  duplicateAnno,
  goToPage,
  nudge,
  openDialog,
  openIncoming,
  pickPicture,
  placeDetail,
  placeSlot,
  redo,
  removeAnno,
  exportActive,
  scrollViewer,
  selectedAnno,
  signedBytes,
  select,
  setMode,
  smartFill,
  stepTab,
  switchTab,
  toggleMode,
  undo,
  zoomFit,
  zoomIn,
  zoomOut,
} from "./docs"
import { saveActive, saveAll } from "./library"
import { changeStyle, setSlot } from "./sets"
import { isCommandOpen, setCommandOpen } from "./command"
import { activeSet, activeTab, getState, setState, subscribe } from "./store"
import { applyTheme } from "./theme"

const isEditable = (el: Element | null) =>
  !!el && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || (el as HTMLElement).isContentEditable)

/** A dialog, menu or popover is open: the page's own shortcuts step aside. */
function overlayOpen() {
  const s = getState()
  if (s.keysOpen || s.settingsOpen || s.aboutOpen || s.welcome || s.setDialog || s.draw || s.tool || s.confirm || s.renameOpen || isCommandOpen()) return true
  // Base UI keeps some closed popups in the page, marked data-closed.
  return !!document.querySelector(
    ['[role="menu"]', '[role="dialog"]', '[role="alertdialog"]', '[data-slot="select-content"]', '[data-slot="popover-content"]']
      .map((sel) => `${sel}:not([data-closed])`)
      .join(", ")
  )
}

function needDoc() {
  if (activeTab()) return true
  toast("Open a PDF first.")
  return false
}

// Single keys pick a tool, as in design apps. They are ignored while typing.
function toolKey(key: string) {
  const tools: Record<string, () => void> = {
    s: () => placeSlot("signature"),
    i: () => placeSlot("initials"),
    t: () => needDoc() && toggleMode({ id: "text", type: "text" }),
    d: () => needDoc() && placeDetail("Date", formatDate(activeSet().dateFormat), "detail:date"),
    c: () => needDoc() && toggleMode({ id: "mark:check", type: "mark", kind: "check" }),
    x: () => needDoc() && toggleMode({ id: "mark:cross", type: "mark", kind: "cross" }),
    p: () => needDoc() && (getState().mode?.type === "image" ? setMode(null) : void pickPicture()),
  }
  for (const sh of SHAPES) tools[sh.key.toLowerCase()] = () => needDoc() && toggleMode({ id: `shape:${sh.kind}`, type: "shape", kind: sh.kind })
  if (!tools[key]) return false
  tools[key]()
  return true
}

/** Moving through the document from the keyboard when nothing on the page is selected. */
function scrollKey(e: KeyboardEvent) {
  const t = activeTab()
  const el = document.querySelector<HTMLElement>("[data-pages]")?.parentElement
  if (!t || !el) return false
  const page = el.clientHeight * 0.88
  switch (e.key) {
    case "ArrowDown":
      scrollViewer(e.shiftKey ? page : 64)
      return true
    case "ArrowUp":
      scrollViewer(e.shiftKey ? -page : -64)
      return true
    case "PageDown":
      scrollViewer(page)
      return true
    case "PageUp":
      scrollViewer(-page)
      return true
    case " ":
      scrollViewer(e.shiftKey ? -page : page)
      return true
    case "Home":
      goToPage(0)
      return true
    case "End":
      goToPage(t.pages.length - 1)
      return true
  }
  return false
}

// ---------- Copy and paste ----------
const inTextLayer = (n: Node | null) => !!(n && (n instanceof Element ? n : n.parentElement)?.closest(".textLayer"))
const hasTextSelection = () => {
  const sel = window.getSelection()
  return !!sel && !sel.isCollapsed && sel.toString().trim().length > 0
}

/** Copy on the page: a picked PDF picture is copied as a picture. Returns false to copy as usual. */
function copyHere() {
  if (isEditable(document.activeElement) || hasTextSelection() || !getState().pdfImage) return false
  void copyPdfPicture()
  return true
}

async function pasteBlob(blob: Blob) {
  try {
    addPicture(await pictureFromBlob(blob))
  } catch (err) {
    console.error(err)
    toast.error("Could not paste that picture.")
  }
}

/** Paste on the page: a picture becomes a picture on the page, text becomes a text item. */
function pasteHere() {
  if (isEditable(document.activeElement) || overlayOpen() || !activeTab() || activeTab()!.view !== "sign") return false
  callNative<{ image?: string; name?: string; text?: string }>("readPasteboard")
    .then(async (r) => {
      if (r?.image) addPicture(await pictureFromBytes(b64ToBytes(r.image), r.name || "Pasted picture.png"))
      else if (r?.text?.trim()) addPastedText(r.text)
      else toast("Nothing to paste.")
    })
    .catch((err) => {
      console.error(err)
      toast.error("Could not paste that.")
    })
  return true
}

function installClipboard() {
  document.addEventListener("copy", (e) => {
    const sel = window.getSelection()
    if (sel && !sel.isCollapsed && inTextLayer(sel.anchorNode)) {
      // pdf.js leaves some characters a PDF uses for layout; copy clean text.
      const text = sel
        .toString()
        .normalize("NFKC")
        .replaceAll("\u0000", "")
      e.clipboardData?.setData("text/plain", text)
      e.preventDefault()
      toast("Copied")
      return
    }
    if (!isNative && copyHere()) e.preventDefault()
  })
  if (isNative) return
  // In a browser the paste event carries the clipboard. (The Mac app reads it in pasteHere.)
  document.addEventListener("paste", (e) => {
    if (isEditable(document.activeElement) || overlayOpen() || activeTab()?.view !== "sign") return
    const items = [...(e.clipboardData?.items || [])]
    const pic = items.find((i) => i.kind === "file" && i.type.startsWith("image/"))?.getAsFile()
    const text = e.clipboardData?.getData("text/plain")
    if (pic) {
      e.preventDefault()
      void pasteBlob(pic)
    } else if (text?.trim()) {
      e.preventDefault()
      addPastedText(text)
    }
  })
}

/** ⌘K, Search… in the File menu: opens the command menu, or closes it. Not over another dialog. */
function toggleSearch() {
  if (isCommandOpen()) return setCommandOpen(false)
  if (!overlayOpen()) setCommandOpen(true)
}

function onKeyDown(e: KeyboardEvent) {
  // Works while typing too, as in Linear. In the Mac app it comes from the File menu.
  if (!isNative && e.metaKey && !e.shiftKey && !e.altKey && !e.ctrlKey && e.key.toLowerCase() === "k") {
    e.preventDefault()
    return toggleSearch()
  }
  if (e.defaultPrevented || overlayOpen()) return
  const mod = e.metaKey || e.ctrlKey
  const key = e.key.toLowerCase()
  const active = document.activeElement
  const inText = !!active?.hasAttribute("data-anno-text")
  const inField = isEditable(active) && !inText
  const t = activeTab()

  // In the Mac app these come from the menu bar instead.
  if (!isNative && mod) {
    if (key === "s") return e.preventDefault(), void saveActive()
    if (key === "e") return e.preventDefault(), void exportActive()
    if (key === "o") return e.preventDefault(), void openDialog()
    if (key === "f" && e.shiftKey) return e.preventDefault(), void smartFill()
    if (key === "z" && !isEditable(active)) return e.preventDefault(), void (e.shiftKey ? redo() : undo())
    if (key === "=" || key === "+") return e.preventDefault(), zoomIn()
    if (key === "-") return e.preventDefault(), zoomOut()
    if (key === "0") return e.preventDefault(), zoomFit()
    if (key === ",") return e.preventDefault(), setState({ settingsOpen: true })
  }

  // Tabs
  if (e.ctrlKey && e.key === "Tab") return e.preventDefault(), stepTab(e.shiftKey ? -1 : 1)
  if (e.metaKey && e.shiftKey && (e.key === "]" || e.key === "}")) return e.preventDefault(), stepTab(1)
  if (e.metaKey && e.shiftKey && (e.key === "[" || e.key === "{")) return e.preventDefault(), stepTab(-1)
  if (e.metaKey && !e.shiftKey && /^[1-9]$/.test(e.key)) {
    const tabs = getState().tabs
    const target = e.key === "9" ? tabs[tabs.length - 1] : tabs[Number(e.key) - 1]
    if (target) {
      e.preventDefault()
      switchTab(target.id)
    }
    return
  }

  if (!inField && !inText && !e.altKey && (e.key === "?" || (key === "/" && e.shiftKey)) && !mod) {
    e.preventDefault()
    setState({ keysOpen: true })
    return
  }

  if (t?.view === "pages") {
    if (!inField) organizerKey(e, t)
    return
  }

  const a = selectedAnno()
  if (mod && key === "d" && a) return e.preventDefault(), duplicateAnno(a.id)
  // Font size steps, for the selected text or the text to come.
  if (mod && !e.shiftKey && (e.key === "[" || e.key === "]") && !inField) {
    e.preventDefault()
    const size = a?.type === "text" ? a.size : activeSet().style.size
    changeStyle({ size: clamp(e.key === "]" ? Math.floor(size) + 1 : Math.ceil(size) - 1, 5, 96) })
    return
  }
  if (mod && a?.type === "text" && (key === "b" || key === "i" || key === "u")) {
    e.preventDefault()
    const k = ({ b: "bold", i: "italic", u: "underline" } as const)[key]
    changeStyle({ [k]: !(a as TextAnno)[k] })
    return
  }
  if (e.key === "Escape") {
    if (getState().mode) setMode(null)
    else if (inText) (active as HTMLElement).blur()
    else if (getState().pdfImage) setState({ pdfImage: null })
    else select(null)
    return
  }
  if (inText || inField || mod || e.altKey) return
  if (!a && !e.repeat && toolKey(key)) return e.preventDefault()
  if (!a && !(active instanceof HTMLButtonElement && e.key === " ") && scrollKey(e)) return e.preventDefault()
  if (!a) return
  if (e.key === "Delete" || e.key === "Backspace") return e.preventDefault(), removeAnno(a.id)
  const step = e.shiftKey ? 10 : 1
  const move = ({ ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] } as Record<string, number[]>)[e.key]
  if (move) {
    e.preventDefault()
    nudge(a.id, move[0], move[1])
  }
}

// ---------- Moving the window (there is no title bar) ----------
const NOT_DRAG = 'button, input, select, textarea, a, label, [contenteditable], [role="tab"], [role="option"], [data-no-drag]'
function onMouseDown(e: MouseEvent) {
  if (!isNative || e.button !== 0) return
  const target = e.target as HTMLElement
  const zone = target.closest?.("[data-drag]")
  if (!zone || target.closest(NOT_DRAG)) return
  if (e.detail === 2) return tellNative("titlebarDoubleClick")
  tellNative("dragWindow")
}

// ---------- Files dropped on the window ----------
let dragDepth = 0
function endDrag() {
  dragDepth = 0
  if (getState().dropping) setState({ dropping: false })
  document.querySelectorAll("[data-slot-tile][data-drop]").forEach((el) => el.removeAttribute("data-drop"))
}
const hasFiles = (e: DragEvent) => [...(e.dataTransfer?.types || [])].includes("Files")

function installDrop() {
  window.addEventListener("dragenter", (e) => {
    if (!hasFiles(e)) return
    dragDepth++
    if (!getState().dropping) setState({ dropping: true })
  })
  window.addEventListener("dragleave", () => {
    dragDepth = Math.max(0, dragDepth - 1)
    if (!dragDepth) endDrag()
  })
  window.addEventListener("dragover", (e) => {
    e.preventDefault()
    const tile = (e.target as HTMLElement).closest?.("[data-slot-tile]")
    document.querySelectorAll("[data-slot-tile]").forEach((el) => el.toggleAttribute("data-drop", el === tile))
  })
  window.addEventListener("drop", async (e) => {
    e.preventDefault()
    const tile = (e.target as HTMLElement).closest?.<HTMLElement>("[data-slot-tile]")
    endDrag()
    const files = [...(e.dataTransfer?.files || [])]
    if (!files.length) return
    // A picture dropped on a page goes on the page, where it was dropped.
    const pageEl = (e.target as HTMLElement).closest?.<HTMLElement>(".pdf-page")
    const t = activeTab()
    if (pageEl && t && t.view === "sign" && files.every((f) => f.type.startsWith("image/"))) {
      const n = Number(pageEl.dataset.page)
      const r = pageEl.getBoundingClientRect()
      const at = { x: clamp((e.clientX - r.left) / t.scale, 0, t.pages[n].w), y: clamp((e.clientY - r.top) / t.scale, 0, t.pages[n].h) }
      for (const [k, f] of files.entries()) {
        try {
          addPicture(await pictureFromBlob(f), n, { x: at.x + k * 14, y: at.y + k * 14 })
        } catch {
          toast.error(`Could not read ${f.name}.`)
        }
      }
      return
    }
    if (tile) {
      const f = files[0]
      if (!isSignatureImage(f)) {
        toast.error("Drop a PNG or JPG of your signature.")
        return
      }
      try {
        const img = await signatureFromFile(f)
        if (!img) toast.error("That image looks empty.")
        else setSlot({ slot: tile.dataset.slotTile as Slot, into: (tile.dataset.into as "active" | "draft") || "active" }, img)
      } catch {
        toast.error("Could not read that image.")
      }
      return
    }
    const incoming = await Promise.all(
      files.map(async (f) => {
        let path = ""
        if (isNative) path = (await callNative<string | null>("droppedPath", { name: f.name }).catch(() => null)) || ""
        return { bytes: new Uint8Array(await f.arrayBuffer()), name: f.name, path }
      })
    )
    await openIncoming(incoming)
  })
}

// ---------- Keeping the Mac app informed ----------
function syncNative() {
  let dirty: boolean | null = null
  let doc: string | null | undefined
  subscribe(() => {
    const s = getState()
    const d = s.tabs.some((t) => t.dirty)
    if (d !== dirty) {
      dirty = d
      tellNative("dirty", { value: d })
    }
    const t = activeTab(s)
    const name = t ? docName(t) : null
    if (name !== doc) {
      doc = name
      tellNative("doc", { name, path: t?.path || "" })
    }
  })
}

async function checkPdfDefault() {
  if (!isNative) return
  try {
    setState({ pdfDefault: !!(await callNative<boolean>("pdfDefault")) })
  } catch {
    setState({ pdfDefault: null })
  }
}

async function checkAi() {
  if (!isNative) return
  try {
    setState({ aiState: (await callNative<string>("aiStatus")) || "none" })
  } catch {
    setState({ aiState: "none" })
  }
}

export function installGlobal() {
  document.addEventListener("keydown", onKeyDown)
  document.addEventListener("mousedown", onMouseDown)
  installDrop()
  installClipboard()
  syncNative()
  if (isNative) callNative<{ version: string; updates: boolean; autoUpdate?: boolean }>("appInfo").then((appInfo) => setState({ appInfo }), () => {})
  checkAi()
  checkPdfDefault()

  if (isNative) {
    // No browser menu on right-click, except where text can be edited or is selected on the page.
    document.addEventListener("contextmenu", (e) => {
      const target = e.target as HTMLElement
      if (isEditable(target) || target.closest?.("[data-anno-text]")) return
      if (target.closest?.(".textLayer") && hasTextSelection()) return
      e.preventDefault()
    })
  } else {
    window.addEventListener("beforeunload", (e) => {
      if (getState().tabs.some((t) => t.dirty)) e.preventDefault()
    })
  }

  // Entry points for the Mac app.
  window.signApp = {
    openPayload(p: { data: string; name: string; path: string } | { data: string; name: string; path: string }[]) {
      const list = Array.isArray(p) ? p : [p]
      openIncoming(list.map((f) => ({ bytes: b64ToBytes(f.data), name: f.name, path: f.path || "" })))
    },
    command(cmd: string) {
      if (cmd === "search") return toggleSearch()
      const editing = isEditable(document.activeElement)
      // With a dialog or menu open, menu bar commands would act on the page behind it.
      if (overlayOpen() && !(editing && (cmd === "undo" || cmd === "redo"))) return
      switch (cmd) {
        case "open":
        case "newTab":
          return openDialog()
        case "save":
          return saveActive()
        case "export":
          return exportActive()
        case "undo":
          return editing ? document.execCommand("undo") : undo()
        case "redo":
          return editing ? document.execCommand("redo") : redo()
        case "zoomIn":
          return zoomIn()
        case "zoomOut":
          return zoomOut()
        case "zoomFit":
          return zoomFit()
        case "autofill":
          return smartFill()
        case "shortcuts":
          return setState({ keysOpen: true })
        case "settings":
          return setState({ settingsOpen: true })
        case "about":
          return setState({ aboutOpen: true })
        case "closeTab":
          commitEditing()
          return closeTab()
        case "nextTab":
          return stepTab(1)
        case "prevTab":
          return stepTab(-1)
        case "pdfDefaultChanged":
          setState({ pdfDefault: true })
          return toast("PDFs now open in Smart Sign")
      }
    },
    copyHere,
    pasteHere,
    setTheme(v: "system" | "light" | "dark") {
      applyTheme(v, true)
    },
    endDrag,
    setAutoUpdate(on: boolean) {
      setState((s) => ({ appInfo: s.appInfo && { ...s.appInfo, autoUpdate: on } }))
    },
    updateReady(info: { version: string }) {
      setState({ updateVersion: info.version })
    },
    /** For quitting: saves every tab with changes. */
    saveAll,
    /** For quitting: are there unsaved changes in any tab? */
    dirtyNames() {
      return getState().tabs.filter((t) => t.dirty).map((t) => docName(t))
    },
  }

  // For testing from the console.
  window.__sign = {
    getState,
    setState,
    async debugMatches() {
      const t = activeTab()
      if (!t) return null
      const set = activeSet()
      const layout = await collectLayout(t.pages)
      const lines = layout.lines
      const kinds = fillKinds(set)
      const show = (ms: Match[]) => ms.map((m) => [m.line.id, m.line.text.slice(m.start, m.cellEnd), m.kind, m.colon])
      let ai: unknown
      try {
        ai = show(await aiMatches(lines, kinds, set))
      } catch (err) {
        ai = "error: " + (err as Error).message
      }
      const blanks = layout.h.map((r) => [r.page, Math.round(r.x0), Math.round(r.x1), Math.round(r.y * 10) / 10, r.src])
      return { kinds, ai, rules: show(ruleMatches(layout, kinds)), blanks, v: layout.v.length }
    },
    /** Where each item on the active tab sits, in PDF points from the page's top left. */
    annoBoxes() {
      const t = activeTab()
      if (!t) return []
      return t.annos.map((a) => {
        if (a.type !== "text") return { type: a.type, page: a.page, x: a.x, y: a.y, w: a.w, h: a.h, slot: a.type === "sig" ? a.slot : "kind" in a ? a.kind : a.type }
        const w = Math.max(...a.text.split("\n").map((l) => textWidth(l, a.size, a)))
        return { type: "text", page: a.page, x: a.x, y: a.y, w, size: a.size, baseline: a.y + baselineRatio(a) * a.size, text: a.text }
      })
    },
    /** The active tab as it would be saved, base64. */
    async signedPdf() {
      const t = activeTab()
      return t ? bytesToB64((await signedBytes(t)).bytes) : null
    },
  }
}
