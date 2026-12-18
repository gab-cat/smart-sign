import { toast } from "sonner"
import { organizerKey } from "@/components/organizer"
import { copyPdfPicture } from "@/components/viewer"
import { collectLayout, aiMatches, fillKinds, ruleMatches, type Match } from "@/lib/autofill"
import { clamp } from "@/lib/constants"
import { b64ToBytes, bytesToB64, callNative, isNative, tellNative } from "@/lib/native"
import { baselineRatio, textWidth } from "@/lib/pdf"
import { pictureFromBlob } from "@/lib/picture"
import { docName, isSignatureImage, signatureFromFile } from "@/lib/signature"
import type { Slot } from "@/lib/types"
import {
  addPastedText,
  addPicture,
  goToPage,
  nudge,
  nudgeAnnos,
  openIncoming,
  scrollViewer,
  signedBytes,
  select,
  selectAllOnPage,
  setMode,
  stepTab,
  switchTab,
} from "./docs"
import { blanksNow } from "./blanks"
import { saveAll } from "./library"
import { setSlot } from "./sets"
import { isCommandOpen, setCommandOpen } from "./command"
import { applies, barMenus, barState, commandForKey, commandsFor, contextNow, findCommand, menuEntries, runCommand, sheetSections, type MenuKind } from "./commands"
import { copyItems, pasteHereAt, pasteItemsFrom } from "./item-clipboard"
import { activeSet, activeTab, getState, setState, subscribe } from "./store"
import { applyTheme } from "./theme"

const isEditable = (el: Element | null) =>
  !!el && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || (el as HTMLElement).isContentEditable)

/** A dialog, menu or popover is open: the page's own shortcuts step aside. */
export function overlayOpen() {
  const s = getState()
  if (s.keysOpen || s.settingsOpen || s.aboutOpen || s.welcome || s.setDialog || s.draw || s.tool || s.confirm || s.renameOpen || isCommandOpen()) return true
  // Base UI keeps some closed popups in the page, marked data-closed.
  return !!document.querySelector(
    ['[role="menu"]', '[role="dialog"]', '[role="alertdialog"]', '[data-slot="select-content"]', '[data-slot="popover-content"]']
      .map((sel) => `${sel}:not([data-closed])`)
      .join(", ")
  )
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

/**
 * Copy on the page: selected items, or a picked PDF picture. Returns false to copy as usual (text in
 * a field, or the PDF's own text).
 */
function copyHere() {
  if (isEditable(document.activeElement) || hasTextSelection() || activeTab()?.view !== "sign") return false
  if (copyItems()) return true
  if (!getState().pdfImage) return false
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

/** Paste on the page: copied items, or a picture or text from the clipboard as an item. */
function pasteHere() {
  if (isEditable(document.activeElement) || overlayOpen() || !activeTab() || activeTab()!.view !== "sign") return false
  void pasteHereAt()
  return true
}

/** Select All in the Mac's Edit menu: every item on the page in view. Returns false in a text field. */
function selectAllHere() {
  if (isEditable(document.activeElement) || overlayOpen() || activeTab()?.view !== "sign") return false
  selectAllOnPage()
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
    if (isNative || isEditable(document.activeElement) || hasTextSelection() || activeTab()?.view !== "sign") return
    if (copyItems(undefined, e)) return
    if (copyHere()) e.preventDefault()
  })
  if (isNative) return
  // In a browser the paste event carries the clipboard. (The Mac app reads it in pasteHere.)
  document.addEventListener("paste", (e) => {
    if (isEditable(document.activeElement) || overlayOpen() || activeTab()?.view !== "sign") return
    if (pasteItemsFrom(e)) return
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

const isControl = (el: Element | null) => !!el?.closest?.('button, a, [role="tab"], [role="option"], [role="menuitem"], [role="checkbox"], [role="switch"]')

function onKeyDown(e: KeyboardEvent) {
  // Works while typing too, as in Linear. In the Mac app it comes from the File menu.
  if (!isNative && e.metaKey && !e.shiftKey && !e.altKey && !e.ctrlKey && e.key.toLowerCase() === "k") {
    e.preventDefault()
    return toggleSearch()
  }
  if (e.defaultPrevented || overlayOpen()) return
  const mod = e.metaKey || e.ctrlKey
  const active = document.activeElement
  const inText = !!active?.hasAttribute("data-anno-text")
  const inField = isEditable(active) && !inText
  const t = activeTab()

  // Tabs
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

  // Everything in the command list. In the Mac app, ⌘ shortcuts in the menu bar are left to it.
  const c = contextNow("keys")
  const cmd = commandForKey(e, c, inText, inField)
  const bare = !mod && !e.altKey
  const skip =
    !cmd ||
    (bare && e.repeat && cmd.group === "Place on the page") ||
    // Place keys wait while items are selected, so a stray letter doesn't start placing.
    (cmd.group === "Place on the page" && c.ids.length > 0) ||
    (e.key === "Enter" && isControl(active))
  if (!skip) {
    e.preventDefault()
    void runCommand(cmd, c)
    return
  }

  if (t?.view === "pages") {
    if (!inField) organizerKey(e, t)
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
  const ids = c.ids
  if (!ids.length && !(active instanceof HTMLButtonElement && e.key === " ") && scrollKey(e)) return e.preventDefault()
  if (!ids.length) return
  const step = e.shiftKey ? 10 : 1
  const move = ({ ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] } as Record<string, number[]>)[e.key]
  if (move) {
    e.preventDefault()
    if (ids.length === 1) nudge(ids[0], move[0], move[1])
    else nudgeAnnos(ids, move[0], move[1])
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

// ---------- Opened with a document on first launch ----------
/**
 * The rule: a person who starts Smart Sign by opening a PDF (a double-click in Finder, Open With)
 * lands on that PDF. If documents arrive while the first-launch welcome is showing and the person
 * hasn't touched it yet, the welcome steps aside without being marked as seen. It plays on the next
 * launch that starts without a document, and stays in Settings under Help. Once the person has
 * clicked or typed in the welcome, a PDF opened later goes in behind it, as before: they chose to
 * go through it, so it is not taken away from under them.
 */
let touched = false
function noteTouch() {
  touched = true
  window.removeEventListener("pointerdown", noteTouch, true)
  window.removeEventListener("keydown", noteTouch, true)
}

function deferWelcomeFor(files: unknown[]) {
  if (!files.length || touched || !getState().welcome) return
  setState({ welcome: false })
}

// ---------- Keeping the Mac app informed ----------
function syncNative() {
  let dirty: boolean | null = null
  let doc: string | null | undefined
  subscribe(() => {
    const s = getState()
    // An export under way counts, so quitting waits for the file to be written.
    const d = s.exporting || s.tabs.some((t) => t.dirty)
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

/**
 * The Mac menu bar is built from the command list: the page sends the menus when they change, and
 * which commands apply (and are ticked) whenever that changes, including when a dialog opens.
 */
function syncMenuBar() {
  if (!isNative) return
  let menus = ""
  let state = ""
  let timer = 0
  const push = () => {
    timer = 0
    const c = contextNow("bar")
    const m = JSON.stringify(barMenus(c))
    const st = barState(c, overlayOpen())
    const s = JSON.stringify(st)
    if (m === menus && s === state) return
    tellNative("menu", m === menus ? { state: st } : { menus: JSON.parse(m), state: st })
    menus = m
    state = s
  }
  // Soon, not every frame: typing changes the state on each key.
  const later = () => {
    if (!timer) timer = window.setTimeout(push, 40)
  }
  subscribe(later)
  new MutationObserver(later).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-closed", "data-open"] })
  document.addEventListener("focusin", later)
  document.addEventListener("focusout", later)
  push()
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
  window.addEventListener("pointerdown", noteTouch, true)
  window.addEventListener("keydown", noteTouch, true)
  syncNative()
  syncMenuBar()
  if (isNative) callNative<{ version: string; updates: boolean; autoUpdate?: boolean }>("appInfo").then((appInfo) => setState({ appInfo }), () => {})
  checkAi()
  checkPdfDefault()

  if (isNative) {
    // No browser menu on right-click, except where text can be edited or is selected on the page.
    // The page's own right-click menus (items, the page, blanks) open from the viewer.
    document.addEventListener("contextmenu", (e) => {
      const target = e.target as HTMLElement
      if (target.closest?.("[data-anno-text]:focus") && !e.defaultPrevented) return
      if (isEditable(target) && !target.closest?.("[data-anno-text]")) return
      if (target.closest?.(".textLayer") && hasTextSelection() && !e.defaultPrevented) return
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
      deferWelcomeFor(list)
      openIncoming(list.map((f) => ({ bytes: b64ToBytes(f.data), name: f.name, path: f.path || "" })))
    },
    /** Runs a command from the list by id, or by the earlier names the menu bar and tests use. */
    command(cmd: string) {
      if (cmd === "pdfDefaultChanged") {
        setState({ pdfDefault: true })
        return toast("PDFs now open in Smart Sign")
      }
      const c = contextNow("bar")
      const found = findCommand(cmd, c)
      if (!found) return
      // With a dialog or menu open, menu bar commands would act on the page behind it.
      if (!found.overDialogs && overlayOpen() && !(c.typing && (found.id === "undo" || found.id === "redo"))) return
      return runCommand(found, c)
    },
    copyHere,
    pasteHere,
    selectAllHere,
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
    /** The command list as it stands: what ⌘K, the menus and the sheet are built from. */
    commands() {
      const c = contextNow("bar")
      return commandsFor(c).map((x) => ({
        id: x.id,
        label: x.label,
        group: x.group,
        keys: x.keys,
        bar: x.bar,
        menus: x.menus,
        search: x.search,
        sheet: x.sheet,
        sheetLabel: x.sheetLabel,
        runs: !!x.run,
        applies: applies(x, c),
      }))
    },
    sheet: sheetSections,
    bar: () => barMenus(contextNow("bar")),
    menu: (kind: MenuKind) => menuEntries(kind, contextNow("menu")).map((x) => x?.id ?? "-"),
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
    /** The blanks on the active tab as Tab and snapping see them, in PDF points from each page's top left. */
    blanks() {
      const t = activeTab()
      return t ? (blanksNow(t) || []).map((b) => ({ id: b.id, page: b.page, x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1, label: b.label, kind: b.kind, line: b.line, cells: b.cells })) : null
    },
    /** The active tab as it would be saved, base64. */
    async signedPdf() {
      const t = activeTab()
      return t ? bytesToB64((await signedBytes(t)).bytes) : null
    },
  }
}
