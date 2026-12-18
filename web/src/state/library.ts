// Save keeps an editable copy of a document in the app; Export writes the signed PDF and keeps
// the copy too. Opening the original file, or a PDF exported from it, brings the items back.
import { toast } from "sonner"
import { deleteDoc, hashBytes, readDoc, writeDoc, type LibEntry, type SavedState } from "@/lib/library"
import { b64ToBytes, callNative, isNative, reveal, type NativeFile } from "@/lib/native"
import { openPdf } from "@/lib/pdf"
import { load, save } from "@/lib/persist"
import { baseName } from "@/lib/signature"
import type { Tab } from "@/lib/types"
import { activateTab, closeTab, commitEditing, exportActive, freshIds, makeTab, openIncoming, type Incoming } from "./docs"
import { saveEverything, saveNow } from "./autosave"
// Old documents leave Files on their own, when that is chosen in Settings.
import "./cleanup"
import { activeTab, ask, getState, setState, updateTab } from "./store"

/** Entries without a saved copy are only a list of files; keep the newest of those. */
const MAX_UNSAVED = 40

/** The bytes last written for each copy, so an unchanged PDF isn't sent again. */
const written = new Map<string, Uint8Array>()
/** Files opened without a path (dropped in a browser): their hash, kept until they are saved. */
const unlisted = new Map<string, string>()

/** The list as stored. In a browser, other open Smart Sign pages may have changed it since this one read it. */
function storedLibrary(): LibEntry[] {
  if (isNative) return getState().library
  const l = load<unknown>("library", null)
  return Array.isArray(l) ? (l as LibEntry[]) : getState().library
}

function setLibrary(change: (l: LibEntry[]) => LibEntry[]) {
  // Start from the stored list, so a change here never drops what another page added.
  const sorted = change(storedLibrary()).sort((a, b) => b.openedAt - a.openedAt)
  let unsaved = 0
  const next = sorted.filter((e) => e.savedAt > 0 || ++unsaved <= MAX_UNSAVED)
  setState({ library: next })
  save("library", next)
}

// Follow changes other open pages make to the list.
if (!isNative)
  window.addEventListener("storage", (e) => {
    if (e.key === "sign.library") setState({ library: storedLibrary() })
  })

const entryOf = (id: string) => getState().library.find((e) => e.id === id) || null

function stateOf(t: Tab): SavedState {
  return { v: 1, name: t.name, path: t.path, outName: t.outName, kind: t.kind, pagesChanged: t.pagesChanged, annos: t.annos }
}

// ---------- Opening ----------
/** The newest saved copy of a file with these bytes, if there is one. */
export function findSaved(hash: string) {
  return (
    getState()
      .library.filter((e) => e.savedAt > 0 && e.hashes.includes(hash))
      .sort((a, b) => b.savedAt - a.savedAt)[0] || null
  )
}

/** Remembers a file that was just opened, for Recent. Returns the id of its entry. */
export function noteOpened(t: Tab, hash: string, source: string, fresh = false): string {
  if (!source) {
    // Made here, or dropped without a path: listed once it is saved, and found by its bytes then.
    unlisted.set(t.docId, hash)
    return t.docId
  }
  const same = fresh ? null : getState().library.find((e) => !e.savedAt && (e.source === source || e.hashes.includes(hash)))
  const id = same?.id || t.docId
  setLibrary((l) => [
    {
      id,
      name: t.name,
      path: t.path,
      source,
      outName: null,
      exported: same?.exported || "",
      kind: t.kind,
      hashes: [hash, ...(same?.hashes || []).filter((h) => h !== hash)].slice(0, 12),
      openedAt: Date.now(),
      savedAt: 0,
      pages: t.pages.length,
      items: 0,
    },
    ...l.filter((e) => e.id !== id),
  ])
  return id
}

/** Opens a saved copy in a new tab, with its items editable. Null if the copy is gone. */
export async function restoreTab(e: LibEntry): Promise<Tab | null> {
  const saved = await readDoc(e.id).catch((err) => (console.error(err), null))
  if (!saved) {
    setLibrary((l) => l.map((x) => (x.id === e.id ? { ...x, savedAt: 0, items: 0 } : x)))
    return null
  }
  const { doc, pages } = await openPdf(saved.pdf)
  const s = saved.state
  const tab = makeTab(saved.pdf, s.name, s.path, s.kind, doc, pages)
  tab.docId = e.id
  tab.annos = freshIds(s.annos.filter((a) => a.page < pages.length))
  tab.outName = s.outName
  tab.pagesChanged = s.pagesChanged
  tab.dirty = false
  written.set(e.id, saved.pdf)
  setState((st) => ({ tabs: [...st.tabs, tab] }))
  setLibrary((l) => l.map((x) => (x.id === e.id ? { ...x, openedAt: Date.now() } : x)))
  return tab
}

/**
 * Opening a file that has a saved copy (the original or a PDF exported from it) opens the copy,
 * with a way back to the file as it is.
 */
export async function openSaved(hash: string, f: Incoming): Promise<string | null> {
  const e = findSaved(hash)
  if (!e) return null
  const open = getState().tabs.find((t) => t.docId === e.id)
  if (open) return open.id
  const tab = await restoreTab(e)
  if (!tab) return null
  const n = tab.annos.length
  toast(`Opened ${baseName(e.name)} with your saved ${n === 1 ? "item" : "items"}.`, {
    action: { label: "Open the file as is", onClick: () => openAsIs(tab.id, f) },
  })
  return tab.id
}

async function openAsIs(tabId: string, f: Incoming) {
  const t = getState().tabs.find((x) => x.id === tabId)
  if (t && !t.dirty) await closeTab(t.id)
  await openIncoming([f], "file", "sign", { fresh: true })
}

/** Opens a document from Files: its saved copy if it has one, otherwise the file. */
export async function openRecent(e: LibEntry) {
  const open = getState().tabs.find((t) => t.docId === e.id)
  if (open) return activateTab(open.id)
  try {
    if (e.savedAt) {
      const tab = await restoreTab(e)
      if (tab) return activateTab(tab.id)
      toast.error(`Your saved items on ${baseName(e.name)} couldn’t be found.`)
    }
    if (!isNative || !e.source) return
    const f = await callNative<NativeFile | null>("readFile", { path: e.source })
    if (!f) {
      toast.error(`${baseName(e.name)} isn’t where it was. It may have been moved or deleted.`, {
        action: { label: "Remove from Files", onClick: () => removeRecent(e.id) },
      })
      return
    }
    await openIncoming([{ bytes: b64ToBytes(f.data), name: f.name, path: f.path }])
  } catch (err) {
    console.error(err)
    toast.error(`Could not open ${baseName(e.name)}.`)
  }
}

/** Takes a document off Files, and deletes its saved copy if it has one. */
export async function removeRecent(id: string, confirm = false) {
  const e = entryOf(id)
  if (!e) return
  if (confirm && e.savedAt) {
    const ok = await ask({
      title: `Remove ${baseName(e.name)} from Files?`,
      body: "Your saved items on it are deleted. The PDF itself stays where it is.",
      action: "Remove",
      destructive: true,
    })
    if (!ok) return
  }
  setLibrary((l) => l.filter((x) => x.id !== id))
  written.delete(id)
  if (e.savedAt) await deleteDoc(id).catch((err) => console.error(err))
}

const DAY = 24 * 60 * 60 * 1000

/** Documents in Files not opened (or saved) in this many days, leaving out those open in a tab. */
export function staleEntries(days: number, now = Date.now()): LibEntry[] {
  if (!(days > 0)) return []
  const open = new Set(getState().tabs.map((t) => t.docId))
  return storedLibrary().filter((e) => !open.has(e.id) && now - Math.max(e.openedAt, e.savedAt) > days * DAY)
}

/** Takes these documents out of Files and deletes their saved copies. The PDFs themselves stay. */
export async function removeEntries(entries: LibEntry[]) {
  if (!entries.length) return
  const ids = new Set(entries.map((e) => e.id))
  setLibrary((l) => l.filter((x) => !ids.has(x.id)))
  for (const e of entries) {
    written.delete(e.id)
    if (e.savedAt) await deleteDoc(e.id).catch((err) => console.error(err))
  }
}

/** Opens a document from Files, then asks where to export its signed PDF. */
export async function exportRecent(e: LibEntry) {
  await openRecent(e)
  if (activeTab()?.docId === e.id) await exportActive()
}

/** Shows a document's file in Finder: the file it was opened from, or the PDF last exported. */
export function revealFile(path: string) {
  if (isNative && path) reveal(path)
}

/** The Recent entry for an open tab, if it has one. */
export const entryOfTab = (t: Tab) => entryOf(t.docId)

// ---------- Saving ----------
/** Writes a tab's editable copy. Throws if it can't. */
export async function saveCopy(tabId: string) {
  const t = getState().tabs.find((x) => x.id === tabId)
  if (!t) return
  await writeDoc(t.docId, stateOf(t), written.get(t.docId) === t.bytes ? undefined : t.bytes)
  written.set(t.docId, t.bytes)
  const prev = entryOf(t.docId)
  const now = Date.now()
  setLibrary((l) => [
    {
      id: t.docId,
      name: t.name,
      path: t.path,
      source: prev?.source || t.path,
      outName: t.outName,
      exported: prev?.exported || "",
      kind: t.kind,
      hashes: prev?.hashes || (unlisted.has(t.docId) ? [unlisted.get(t.docId)!] : []),
      openedAt: now,
      savedAt: now,
      pages: t.pages.length,
      items: t.annos.length,
    },
    ...l.filter((e) => e.id !== t.docId),
  ])
  // Changes made while it was writing still need saving.
  updateTab(t.id, (x) => (x.annos === t.annos && x.bytes === t.bytes ? { dirty: false } : {}))
}

/** ⌘S: saves the active document now. Changes also save on their own, a moment after each edit. */
export async function saveActive() {
  const t = activeTab()
  if (!t) return
  commitEditing()
  await saveNow(t.id)
}

/** For quitting: saves every tab with changes. False if any couldn't be saved. */
export async function saveAll() {
  commitEditing()
  return saveEverything()
}

/** After an export: keep the editable copy, and know the exported PDF when it is opened again. */
export async function afterExport(tabId: string, exported: Uint8Array, path = "") {
  const t = getState().tabs.find((x) => x.id === tabId)
  if (!t) return
  try {
    await saveCopy(tabId)
    const hash = await hashBytes(exported)
    setLibrary((l) =>
      l.map((e) => (e.id === t.docId ? { ...e, exported: path || e.exported, hashes: [hash, ...e.hashes.filter((h) => h !== hash)].slice(0, 12) } : e))
    )
  } catch (err) {
    console.error(err)
    toast.error("The PDF was exported, but its items couldn’t be kept for editing. " + ((err as Error)?.message || ""))
  }
}
