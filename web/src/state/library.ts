// Save keeps an editable copy of a document in the app; Export writes the signed PDF and keeps
// the copy too. Opening the original file, or a PDF exported from it, brings the items back.
import { toast } from "sonner"
import { deleteDoc, hashBytes, readDoc, writeDoc, type LibEntry, type SavedState } from "@/lib/library"
import { b64ToBytes, callNative, isNative, reveal, type NativeFile } from "@/lib/native"
import { asPdfBytes, openPdf, PdfError } from "@/lib/pdf"
import { load, saveKept } from "@/lib/persist"
import { inOrder } from "@/lib/session"
import { baseName, docName } from "@/lib/signature"
import type { Tab } from "@/lib/types"
import { activateTab, askPassword, closeOtherTabs, closeTab, commitEditing, exportActive, exportDone, freshIds, makeTab, openIncoming, openOrUnlock, type Incoming } from "./docs"
import { saveEverything, saveNow } from "./autosave"
// Old documents leave Files on their own, when that is chosen in Settings.
import "./cleanup"
import { closeWaiting, flushSession, showWaiting } from "./session"
import { activeTab, ask, getState, openDocIds, setState, updateTab } from "./store"

/** Entries without a saved copy are only a list of files; keep the newest of those. */
const MAX_UNSAVED = 40

/**
 * The pages last written for each open document's copy, so an unchanged PDF isn't sent again.
 * The open tab holds the same bytes; the entry goes when its tab closes.
 */
const written = new Map<string, Uint8Array>()
/** Files opened without a path (dropped in a browser): their hash, kept until they are saved or closed. */
const unlisted = new Map<string, string>()

/** A closed document needs neither: its tab and its saves are done. */
export function forgetDoc(docId: string) {
  written.delete(docId)
  unlisted.delete(docId)
}

// For testing from the console, like window.__sign: what is held for which documents.
;(window as unknown as { __signLibrary: unknown }).__signLibrary = {
  held: () => ({ written: [...written.keys()], unlisted: [...unlisted.keys()] }),
  closeOtherTabs,
}

/** The list as stored. In a browser, other open Smart Sign pages may have changed it since this one read it. */
function storedLibrary(): LibEntry[] {
  if (isNative) return getState().library
  const l = load<unknown>("library", null)
  return Array.isArray(l) ? (l as LibEntry[]) : getState().library
}

/** Changes the list in Files. Resolves once it is written: false if it couldn't be. */
function setLibrary(change: (l: LibEntry[]) => LibEntry[]) {
  // Start from the stored list, so a change here never drops what another page added.
  const sorted = change(storedLibrary()).sort((a, b) => b.openedAt - a.openedAt)
  let unsaved = 0
  // An open tab keeps its entry however old it is: the next launch finds the document by it.
  const open = openDocIds()
  const next = sorted.filter((e) => e.savedAt > 0 || ++unsaved <= MAX_UNSAVED || open.has(e.id))
  setState({ library: next })
  return saveKept("library", next)
}

// Follow changes other open pages make to the list.
if (!isNative)
  window.addEventListener("storage", (e) => {
    if (e.key === "sign.library") setState({ library: storedLibrary() })
  })

const entryOf = (id: string) => getState().library.find((e) => e.id === id) || null

function stateOf(t: Tab): SavedState {
  const s: SavedState = { v: 1, name: t.name, path: t.path, outName: t.outName, kind: t.kind, pagesChanged: t.pagesChanged, annos: t.annos }
  if (t.cleared?.length) s.cleared = t.cleared
  if (t.unlocked) s.unlocked = true
  if (t.notBlanks?.length) s.notBlanks = t.notBlanks
  return s
}

/** The person was asked for a saved copy's password and cancelled: nothing opens, and nothing is wrong. */
export class Cancelled extends Error {}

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
  // An entry an open tab already owns is never reused: two copies of one file, open side by side,
  // would save over each other.
  const owned = openDocIds()
  const same = fresh ? null : getState().library.find((e) => !e.savedAt && !owned.has(e.id) && (e.source === source || e.hashes.includes(hash)))
  const id = same?.id || t.docId
  setLibrary((l) => [
    {
      id,
      name: t.name,
      path: t.path,
      source,
      outName: null,
      exported: same?.exported || "",
      exportedAt: same?.exportedAt || 0,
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

/** A saved copy that is there but couldn't be read just now (a busy or full disk, a damaged file). */
export class CopyUnreadable extends Error {}

/** Whether a document can be opened again: it has a saved copy, or (in the Mac app) a file to read. */
export const reopenable = (e: LibEntry) => e.savedAt > 0 || (isNative && !!e.source)

/**
 * Puts a document that was just read in the strip. One from last time takes its old place there, with
 * the view, zoom and scroll it had. If its tab was closed while it was being read, it isn't added.
 */
function addTab(tab: Tab, wasWaiting: boolean) {
  const w = getState().waiting.find((x) => x.docId === tab.docId)
  if (wasWaiting && !w) {
    void tab.doc.destroy()
    throw new Cancelled()
  }
  if (w) Object.assign(tab, { rank: w.rank, view: w.view, scale: w.scale, fit: !w.scale, place: w.place } satisfies Partial<Tab>)
  setState((s) => ({ tabs: inOrder([...s.tabs, tab]), waiting: s.waiting.filter((x) => x !== w) }))
}
const isWaiting = (docId: string) => getState().waiting.some((x) => x.docId === docId)

/**
 * Reads a document that has no saved copy from its file again, for a tab from last time. Null when
 * the file isn't there.
 */
export async function reopenFile(e: LibEntry): Promise<Tab | null> {
  const wasWaiting = isWaiting(e.id)
  // Nobody asked for this file just now, so it stays off the Mac's own recent list, like a preview.
  const f = isNative && e.source ? await callNative<NativeFile | null>("readFile", { path: e.source, preview: true }) : null
  if (!f) return null
  const bytes = b64ToBytes(f.data)
  const hash = await hashBytes(bytes)
  const conv = await asPdfBytes(bytes, f.name)
  const opened = await openOrUnlock(conv.bytes, conv.name)
  if (!opened) throw new Cancelled()
  const twin = getState().tabs.find((t) => t.docId === e.id)
  if (twin) {
    void opened.doc.destroy()
    return twin
  }
  const tab = makeTab(opened.bytes, conv.name, conv.name === f.name ? f.path : "", e.kind, opened.doc, opened.pages)
  tab.docId = e.id
  if (opened.unlocked) tab.unlocked = tab.dirty = true
  addTab(tab, wasWaiting)
  setLibrary((l) => l.map((x) => (x.id === e.id ? { ...x, openedAt: Date.now(), pages: tab.pages.length, hashes: [hash, ...x.hashes.filter((h) => h !== hash)].slice(0, 12) } : x)))
  return tab
}

/**
 * Opens a saved copy in a new tab, with its items editable. Null if the copy is gone. Throws
 * CopyUnreadable when it couldn't be read, keeping it in Files to try again.
 */
export async function restoreTab(e: LibEntry): Promise<Tab | null> {
  const wasWaiting = isWaiting(e.id)
  let saved
  try {
    saved = await readDoc(e.id)
  } catch (err) {
    console.error(err)
    throw new CopyUnreadable(String((err as Error)?.message || err))
  }
  if (!saved) {
    setLibrary((l) => l.map((x) => (x.id === e.id ? { ...x, savedAt: 0, items: 0 } : x)))
    return null
  }
  let opened: { doc: Tab["doc"]; pages: Tab["pages"] }
  try {
    opened = await openPdf(saved.pdf)
  } catch (err) {
    // A copy kept with its password (where the Mac couldn't unlock it, or in a browser) asks again.
    if (!(err instanceof PdfError) || err.kind !== "password") throw err
    const r = await askPassword(saved.pdf, saved.state.name)
    if (!r) throw new Cancelled()
    opened = r
  }
  const { doc, pages } = opened
  // Opened twice at once (a double click in Files): the first tab wins.
  const twin = getState().tabs.find((t) => t.docId === e.id)
  if (twin) {
    void doc.destroy()
    return twin
  }
  const s = saved.state
  const tab = makeTab(saved.pdf, s.name, s.path, s.kind, doc, pages)
  tab.docId = e.id
  tab.annos = freshIds(s.annos.filter((a) => a.page < pages.length))
  tab.outName = s.outName
  tab.pagesChanged = s.pagesChanged
  if (Array.isArray(s.cleared)) tab.cleared = s.cleared.filter((x) => typeof x === "string")
  if (s.unlocked) tab.unlocked = true
  if (Array.isArray(s.notBlanks)) tab.notBlanks = s.notBlanks.filter((x) => typeof x === "string")
  tab.dirty = false
  written.set(e.id, saved.pdf)
  addTab(tab, wasWaiting)
  setLibrary((l) => l.map((x) => (x.id === e.id ? { ...x, openedAt: Date.now() } : x)))
  return tab
}

/** Says a saved copy couldn't be read, with a way to try again. */
export function tellUnreadable(e: LibEntry, retry: () => void) {
  toast.error(`Couldn’t open your saved copy of ${docName(e)}`, {
    id: "read-" + e.id,
    description: "It’s still in Files. Try again in a moment.",
    duration: 10000,
    action: { label: "Retry", onClick: retry },
  })
}

/**
 * Opening a file that has a saved copy (the original or a PDF exported from it) opens the copy,
 * with a way back to the file as it is. False when the copy couldn't be read: nothing opens, so
 * the person doesn't start over on a second copy without their items.
 */
export async function openSaved(hash: string, f: Incoming): Promise<string | null | false> {
  const e = findSaved(hash)
  if (!e) return null
  const open = getState().tabs.find((t) => t.docId === e.id)
  if (open) return open.id
  let tab: Tab | null
  try {
    tab = await restoreTab(e)
  } catch (err) {
    if (err instanceof Cancelled) return false
    if (!(err instanceof CopyUnreadable)) throw err
    tellUnreadable(e, () => void openIncoming([f]))
    return false
  }
  if (!tab) return null
  const n = tab.annos.length
  toast(`Opened ${docName(e)} with your saved ${n === 1 ? "item" : "items"}.`, {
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
  if (isWaiting(e.id)) return showWaiting(e.id)
  try {
    if (e.savedAt) {
      let tab: Tab | null
      try {
        tab = await restoreTab(e)
      } catch (err) {
        if (err instanceof Cancelled) return
        if (!(err instanceof CopyUnreadable)) throw err
        return tellUnreadable(e, () => void openRecent(e))
      }
      if (tab) return activateTab(tab.id)
      toast.error(`Your saved items on ${docName(e)} couldn’t be found.`)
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
    toast.error(`Could not open ${docName(e)}.`)
  }
}

/** Takes a document off Files, and deletes its saved copy if it has one. */
export async function removeRecent(id: string, confirm = false) {
  const e = entryOf(id)
  if (!e) return
  if (confirm && e.savedAt) {
    const ok = await ask({
      title: `Remove ${docName(e)} from Files?`,
      body: "Your saved items on it are deleted. The PDF itself stays where it is.",
      action: "Remove",
      destructive: true,
    })
    if (!ok) return
  }
  // After a save already under way, so that save can't list the document again once it's removed.
  await inTurn(id, async () => {
    // Saved for the first time while this waited: nobody was asked about that copy, so it stays.
    if (confirm && !e.savedAt && entryOf(id)?.savedAt) return
    void setLibrary((l) => l.filter((x) => x.id !== id))
    forgetDoc(id)
    // An open tab still has the document; one not read yet has nothing left to read.
    closeWaiting(id)
    // Whatever the entry said when Remove was pressed: that save may have written the first copy.
    await deleteDoc(id).catch((err) => console.error(err))
  })
}

const DAY = 24 * 60 * 60 * 1000

/** Documents in Files not opened (or saved) in this many days, leaving out those open in a tab. */
export function staleEntries(days: number, now = Date.now()): LibEntry[] {
  if (!(days > 0)) return []
  const open = openDocIds()
  return storedLibrary().filter((e) => !open.has(e.id) && now - Math.max(e.openedAt, e.savedAt) > days * DAY)
}

/**
 * Takes these documents out of Files and deletes their saved copies. The PDFs themselves stay.
 * Returns the ones whose copy couldn't be deleted; they stay in Files, so nothing is left behind unseen.
 */
export async function removeEntries(entries: LibEntry[]): Promise<LibEntry[]> {
  const failed: LibEntry[] = []
  const kept = new Set<string>()
  for (const e of entries) {
    // Opened since the list was made: it stays, and that is no failure.
    if (openDocIds().has(e.id)) {
      kept.add(e.id)
      continue
    }
    if (e.savedAt)
      try {
        await deleteDoc(e.id)
      } catch (err) {
        console.error(err)
        failed.push(e)
        continue
      }
    forgetDoc(e.id)
  }
  const gone = new Set(entries.filter((e) => !failed.includes(e) && !kept.has(e.id)).map((e) => e.id))
  if (gone.size) setLibrary((l) => l.filter((x) => !gone.has(x.id)))
  return failed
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
/** Each document's writes, in the order asked: an autosave, ⌘S, a close and an export never overlap. */
const turns = new Map<string, Promise<unknown>>()
function inTurn<T>(docId: string, work: () => Promise<T>): Promise<T> {
  const before = turns.get(docId)
  const run = (before ? before.catch(() => {}) : Promise.resolve()).then(work)
  turns.set(docId, run)
  const done = () => {
    if (turns.get(docId) === run) turns.delete(docId)
  }
  run.then(done, done)
  return run
}

/** Everything a copy keeps. When none of it changed during a write, that write covered it. */
const revision = (t: Tab) => [t.annos, t.bytes, t.name, t.outName, t.pagesChanged, t.path, t.kind, t.cleared, t.unlocked, t.notBlanks]
const sameRevision = (t: Tab, r: unknown[]) => revision(t).every((v, i) => v === r[i])

/**
 * Writes a tab's editable copy as it is when its turn comes. Throws if it can't. With `ifDirty`,
 * skips the write when an earlier one already kept everything.
 */
export function saveCopy(tabId: string, ifDirty = false): Promise<void> {
  const first = getState().tabs.find((x) => x.id === tabId)
  if (!first) return Promise.resolve()
  return inTurn(first.docId, async () => {
    const t = getState().tabs.find((x) => x.id === tabId)
    if (!t || (ifDirty && !t.dirty)) return
    await writeCopy(t)
  })
}

async function writeCopy(t: Tab) {
  const r = revision(t)
  const hash = unlisted.get(t.docId)
  await writeDoc(t.docId, stateOf(t), written.get(t.docId) === t.bytes ? undefined : t.bytes)
  // A tab closed while this wrote keeps nothing more.
  if (getState().tabs.some((x) => x.id === t.id)) written.set(t.docId, t.bytes)
  const prev = entryOf(t.docId)
  const now = Date.now()
  const listed = await setLibrary((l) => [
    {
      id: t.docId,
      name: t.name,
      path: t.path,
      source: prev?.source || t.path,
      outName: t.outName,
      exported: prev?.exported || "",
      exportedAt: prev?.exportedAt || 0,
      kind: t.kind,
      hashes: prev?.hashes || (hash ? [hash] : []),
      openedAt: now,
      savedAt: now,
      pages: t.pages.length,
      items: t.annos.length,
    },
    ...l.filter((e) => e.id !== t.docId),
  ])
  // A copy Files doesn't list would never be found again, so the document isn't saved until it is.
  if (!listed) throw new Error("The list in Files couldn’t be written.")
  // Listed from here on, so Files knows its bytes.
  unlisted.delete(t.docId)
  // Changes made while it was writing, a rename included, still need saving.
  updateTab(t.id, (x) => (sameRevision(x, r) ? { dirty: false } : {}))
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
  // An export that already has its place finishes writing first.
  if (getState().exporting) await exportDone()
  const saved = await saveEverything()
  await flushSession()
  return saved
}

/**
 * After an export: keep the editable copy, and know the exported PDF when it is opened again. `also` are more
 * files that came from it (a protected copy). `from` is the document as it was exported: changed since, Files
 * says so.
 */
export async function afterExport(tabId: string, exported: Uint8Array, path = "", opts: { also?: Uint8Array[]; from?: Tab; startedAt?: number } = {}) {
  const t = getState().tabs.find((x) => x.id === tabId)
  if (!t) return
  try {
    await saveCopy(tabId)
    const hashes = await Promise.all([exported, ...(opts.also || [])].map(hashBytes))
    // Saved just now with what was exported, unless it changed while the export ran.
    const now = getState().tabs.find((x) => x.id === tabId)
    const same = !opts.from || (now && now.annos === opts.from.annos && now.bytes === opts.from.bytes && now.cleared === opts.from.cleared)
    const exportedAt = same ? Date.now() : opts.startedAt || 0
    setLibrary((l) =>
      l.map((e) =>
        e.id === t.docId
          ? { ...e, exported: path || e.exported, exportedAt: path ? exportedAt : e.exportedAt, hashes: [...hashes, ...e.hashes.filter((h) => !hashes.includes(h))].slice(0, 12) }
          : e
      )
    )
  } catch (err) {
    console.error(err)
    toast.error("The PDF was exported, but its items couldn’t be kept for editing. " + ((err as Error)?.message || ""))
  }
}

/** After Share or Print: no file is kept, but the PDF sent is known when it comes back. */
export async function rememberSent(tabId: string, sent: Uint8Array) {
  const t = getState().tabs.find((x) => x.id === tabId)
  if (!t) return
  try {
    await saveCopy(tabId, true)
    const hash = await hashBytes(sent)
    setLibrary((l) => l.map((e) => (e.id === t.docId ? { ...e, hashes: [hash, ...e.hashes.filter((h) => h !== hash)].slice(0, 12) } : e)))
  } catch (err) {
    console.error(err)
  }
}
