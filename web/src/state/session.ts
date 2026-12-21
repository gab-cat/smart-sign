// The open tabs, kept between launches: which documents, which one was showing, and where each was
// scrolled, zoomed and viewed. The next launch puts every tab back in the strip and reads only the one
// that was showing; the others are read when they're chosen, so many tabs don't slow the start.
// Items and pages aren't kept here: they are in each document's saved copy (state/autosave.ts).
import { toast } from "sonner"
import { callNative, isNative } from "@/lib/native"
import { cleanSession, type Saved } from "@/lib/session"
import { docName } from "@/lib/signature"
import type { Place, Tab, Waiting } from "@/lib/types"
import { activateTab, commitEditing, neighbour, switchTab } from "./docs"
import { isFilesView, onFilesView, setFilesView } from "./files-view"
import { Cancelled, CopyUnreadable, reopenable, reopenFile, restoreTab, tellUnreadable } from "./library"
import { getState, setState, stripTabs, subscribe } from "./store"

/** After this many, the last document waits for a click instead of opening by itself. */
const MAX_TRIES = 2
/** How long a document must have been open before opening it counts as having gone well. */
const SETTLED = 3000
/** Scrolling and zooming are written once they pause; opening, closing and switching tabs at once. */
const PAUSE = 250
/** A document read faster than this replaces the one on screen directly, with no empty panel in between. */
const SLOW = 200

// ---------- Keeping it ----------
/** Where each open document is scrolled, by docId. */
const places = new Map<string, Place>()
let tries = 0
let written = ""
let timer = 0
let recording = false

/** Only documents that can be opened again are kept, so never the tour's practice form. */
function current(): Saved {
  const s = getState()
  const kept = new Set(s.library.filter(reopenable).map((e) => e.id))
  const tabs = stripTabs(s).filter((t) => kept.has(t.docId))
  const shown = s.opening ?? s.activeTabId
  return {
    v: 1,
    tabs: tabs.map((t) => ({ id: t.docId, view: t.view, scale: "doc" in t && t.fit ? 0 : t.scale, place: places.get(t.docId) ?? t.place })),
    active: tabs.find((t) => t.id === shown)?.docId ?? null,
    files: isFilesView(),
    tries,
  }
}

function write(): Promise<unknown> {
  clearTimeout(timer)
  timer = 0
  if (!recording) return Promise.resolve()
  const value = current()
  const json = JSON.stringify(value)
  if (json === written) return Promise.resolve()
  written = json
  return callNative("session", { value }).catch((err) => console.error(err))
}

const later = () => {
  if (recording && !timer) timer = window.setTimeout(() => void write(), PAUSE)
}

/** For quitting: writes what's waiting now. */
export const flushSession = () => write()

/** The viewer says where a document is scrolled to. */
export function notePlace(docId: string, place: Place) {
  places.set(docId, place)
  later()
}

function record() {
  recording = true
  let shape = ""
  const look = () => {
    const s = getState()
    const next = [stripTabs(s).map((t) => t.docId), s.library.map((e) => e.id + reopenable(e)), s.opening ?? s.activeTabId, isFilesView()].join("|")
    if (next === shape) return later()
    shape = next
    const open = new Set(stripTabs(s).map((t) => t.docId))
    for (const id of [...places.keys()]) if (!open.has(id)) places.delete(id)
    void write()
  }
  subscribe(look)
  onFilesView(look)
  look()
}

// ---------- Reading a tab from last time ----------
const loading = new Map<string, Promise<Tab | null>>()

/** Reads a waiting tab's document. Null when it couldn't be, and the person has been told; its tab stays. */
export function loadWaiting(id: string): Promise<Tab | null> {
  let run = loading.get(id)
  if (!run) {
    run = read(id).finally(() => loading.delete(id))
    loading.set(id, run)
  }
  return run
}

async function read(id: string): Promise<Tab | null> {
  const e = getState().library.find((x) => x.id === id)
  if (!e) {
    closeWaiting(id)
    return null
  }
  try {
    const copy = e.savedAt ? await restoreTab(e) : null
    if (copy) return copy
    const tab = await reopenFile(e)
    if (e.savedAt) toast.error(`Your saved items on ${docName(e)} couldn’t be found.`)
    // It may be on a disk that isn't connected now, so the tab is only closed if asked.
    else if (!tab)
      toast.error(`${docName(e)} isn’t where it was`, {
        id: "gone-" + id,
        description: "It may have been moved or deleted, or its disk isn’t connected.",
        action: { label: "Close tab", onClick: () => closeWaiting(id) },
      })
    return tab
  } catch (err) {
    if (err instanceof Cancelled) return null
    if (err instanceof CopyUnreadable) tellUnreadable(e, () => void showWaiting(id))
    else {
      console.error(err)
      toast.error(`Could not open ${docName(e)}.`)
    }
    return null
  }
}

/**
 * Shows a waiting tab. It is the selected tab at once; the document on screen stays until the new one
 * is read, or gives way to an empty page if that takes a while. If it can't be read, everything goes
 * back to how it was.
 */
export async function showWaiting(id: string): Promise<void> {
  const s = getState()
  if (!s.waiting.some((w) => w.id === id) || (s.opening === id && loading.has(id))) return
  commitEditing()
  const from = s.activeTabId
  const files = isFilesView()
  const leave = { selected: null, mode: null, pageSel: [], editingText: null, renameOpen: false }
  setState({ opening: id, ...leave })
  if (files) setFilesView(false)
  const slow = window.setTimeout(() => {
    if (getState().opening === id && getState().activeTabId) setState({ activeTabId: null, ...leave })
  }, SLOW)
  const tab = await loadWaiting(id)
  clearTimeout(slow)
  // Something else was chosen meanwhile: that stays.
  if (getState().opening !== id) return
  if (tab) return switchTab(tab.id)
  if (from && getState().tabs.some((t) => t.id === from)) return activateTab(from)
  setState({ opening: null })
  if (files) setFilesView(true)
}

/** Closes a tab that was never read. Its document stays in Files. */
export function closeWaiting(id: string) {
  const s = getState()
  if (!s.waiting.some((w) => w.id === id)) return
  const next = s.opening === id && !s.activeTabId ? neighbour(id) : null
  setState({ waiting: s.waiting.filter((w) => w.id !== id), opening: s.opening === id ? null : s.opening })
  if (!next) return
  if (getState().waiting.some((w) => w.id === next)) void showWaiting(next)
  else activateTab(next)
}

// ---------- Launch ----------
/** Puts the tabs from last time back, and opens the one that was showing. */
export function startSession() {
  if (!isNative) return
  const saved = cleanSession(window.__signSession)
  const launch = window.__signLaunch || {}
  const { library } = getState()
  const waiting = saved.tabs.flatMap((t, rank): Waiting[] => {
    const e = library.find((x) => x.id === t.id)
    return e && reopenable(e) ? [{ ...t, docId: t.id, name: e.name, outName: e.outName, rank }] : []
  })
  if (waiting.length) setState({ waiting })
  if (launch.recovered)
    toast("Smart Sign ran into a problem and reloaded", {
      description: "Your tabs are back. Check your last change, in case it wasn’t saved.",
      duration: 10000,
    })

  const show = waiting.find((w) => w.id === saved.active) ?? (saved.files ? undefined : waiting[waiting.length - 1])
  // Opened with a file (a double-click in Finder): that file shows, and the tabs wait beside it.
  if (!launch.files && saved.files) setFilesView(true)
  else if (!launch.files && show) {
    if (saved.tries >= MAX_TRIES)
      toast(`${docName(show)} didn’t open by itself`, {
        description: "Smart Sign stopped twice while opening it. Click its tab to try again.",
        duration: 10000,
      })
    else {
      tries = saved.tries + 1
      void showWaiting(show.id).finally(() =>
        setTimeout(() => {
          tries = 0
          void write()
        }, SETTLED)
      )
    }
  }
  record()
}
