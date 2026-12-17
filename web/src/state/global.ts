import { toast } from "sonner"
import { organizerKey } from "@/components/organizer"
import { collectLines, aiMatches, fillKinds, ruleMatches } from "@/lib/autofill"
import { formatDate } from "@/lib/constants"
import { b64ToBytes, callNative, isNative, tellNative } from "@/lib/native"
import { isSignatureImage, signatureFromFile } from "@/lib/signature"
import type { Slot, TextAnno } from "@/lib/types"
import {
  activateTab,
  closeTab,
  commitEditing,
  duplicateAnno,
  nudge,
  openDialog,
  openIncoming,
  placeDetail,
  placeSlot,
  redo,
  removeAnno,
  saveActive,
  selectedAnno,
  select,
  setMode,
  smartFill,
  stepTab,
  toggleMode,
  undo,
  zoomFit,
  zoomIn,
  zoomOut,
} from "./docs"
import { changeStyle, setSlot } from "./sets"
import { activeSet, activeTab, getState, setState, subscribe } from "./store"
import { applyTheme } from "./theme"

const isEditable = (el: Element | null) =>
  !!el && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || (el as HTMLElement).isContentEditable)

/** A dialog, menu or popover is open: the page's own shortcuts step aside. */
function overlayOpen() {
  const s = getState()
  if (s.keysOpen || s.setDialog || s.draw || s.tool || s.confirm || s.renameOpen) return true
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
  }
  if (!tools[key]) return false
  tools[key]()
  return true
}

function onKeyDown(e: KeyboardEvent) {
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
    if (key === "o") return e.preventDefault(), void openDialog()
    if (key === "f" && e.shiftKey) return e.preventDefault(), void smartFill()
    if (key === "z" && !isEditable(active)) return e.preventDefault(), void (e.shiftKey ? redo() : undo())
    if (key === "=" || key === "+") return e.preventDefault(), zoomIn()
    if (key === "-") return e.preventDefault(), zoomOut()
    if (key === "0") return e.preventDefault(), zoomFit()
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
      activateTab(target.id)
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
  if (mod && a?.type === "text" && (key === "b" || key === "i" || key === "u")) {
    e.preventDefault()
    const k = ({ b: "bold", i: "italic", u: "underline" } as const)[key]
    changeStyle({ [k]: !(a as TextAnno)[k] })
    return
  }
  if (e.key === "Escape") {
    if (getState().mode) setMode(null)
    else if (inText) (active as HTMLElement).blur()
    else select(null)
    return
  }
  if (inText || inField || mod || e.altKey) return
  if (!a && !e.repeat && toolKey(key)) return e.preventDefault()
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
    const name = t ? t.name : null
    if (name !== doc) {
      doc = name
      tellNative("doc", { name, path: t?.path || "" })
    }
  })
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
  syncNative()
  checkAi()

  if (isNative) {
    // No browser menu on right-click, except where text can be edited.
    document.addEventListener("contextmenu", (e) => {
      if (!isEditable(e.target as Element) && !(e.target as HTMLElement).closest?.("[data-anno-text]")) e.preventDefault()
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
      const editing = isEditable(document.activeElement)
      // With a dialog or menu open, menu bar commands would act on the page behind it.
      if (overlayOpen() && !(editing && (cmd === "undo" || cmd === "redo"))) return
      switch (cmd) {
        case "open":
        case "newTab":
          return openDialog()
        case "save":
          return saveActive()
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
        case "closeTab":
          commitEditing()
          return closeTab()
        case "nextTab":
          return stepTab(1)
        case "prevTab":
          return stepTab(-1)
      }
    },
    setTheme(v: "system" | "light" | "dark") {
      applyTheme(v, true)
    },
    endDrag,
    updateReady(info: { version: string }) {
      setState({ updateVersion: info.version })
    },
    /** For quitting: are there unsaved changes in any tab? */
    dirtyNames() {
      return getState().tabs.filter((t) => t.dirty).map((t) => t.name)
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
      const lines = await collectLines(t.pages)
      const kinds = fillKinds(set)
      const show = (ms: { line: { id: string; text: string }; kind: string; blank: unknown }[]) =>
        ms.map((m) => [m.line.id, m.line.text.trim().slice(0, 40), m.kind, m.blank])
      let ai: unknown
      try {
        ai = show(await aiMatches(lines, kinds, set))
      } catch (err) {
        ai = "error: " + (err as Error).message
      }
      return { kinds, ai, rules: show(ruleMatches(lines, kinds)) }
    },
  }
}
