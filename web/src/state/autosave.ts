import { docName } from "@/lib/signature"
import { useSyncExternalStore } from "react"
import { toast } from "sonner"
import { load, save } from "@/lib/persist"
import { showFiles } from "./docs"
import { saveCopy } from "./library"
import { getState, subscribe } from "./store"

// Autosave: a document's changes are kept a moment after the editing pauses, so there is nothing
// to remember and nothing to lose. Saving writes Smart Sign's own copy, never the original PDF.
const PAUSE = 800
/** A save takes a few milliseconds; “Saving…” stays up long enough to read. */
const HOLD = 450
/** How long “Saved” shows before it steps aside. */
const SHOWN = 2400

export type SavePhase = "rest" | "saving" | "saved" | "failed"

const phases = new Map<string, SavePhase>()
const listeners = new Set<() => void>()
const pending = new Map<string, number>()
const hiding = new Map<string, number>()
const seen = new Map<string, unknown>()
/** When “Saving…” went up, so it stays long enough to read. Display only: saves never wait for it. */
const savingSince = new Map<string, number>()
/** The newest save asked for, per tab: only its outcome changes what the tab shows. */
const latest = new Map<string, number>()

function setPhase(tabId: string, phase: SavePhase) {
  if (phases.get(tabId) === phase) return
  phases.set(tabId, phase)
  listeners.forEach((l) => l())
}

/** Where a tab's saving is: shown beside the document's name. */
export function useSavePhase(tabId: string): SavePhase {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => phases.get(tabId) ?? "rest"
  )
}

function schedule(tabId: string, ms = PAUSE) {
  clearTimeout(pending.get(tabId))
  pending.set(tabId, window.setTimeout(() => void saveNow(tabId), ms))
}

function showSaving(tabId: string) {
  clearTimeout(hiding.get(tabId))
  if (phases.get(tabId) !== "saving") savingSince.set(tabId, performance.now())
  setPhase(tabId, "saving")
}

/** Saved shows once Saving… has been up long enough to read. */
function showSaved(tabId: string) {
  clearTimeout(hiding.get(tabId))
  const wait = phases.get(tabId) === "saving" ? HOLD - (performance.now() - (savingSince.get(tabId) ?? 0)) : 0
  if (wait <= 0) return flashSaved(tabId)
  hiding.set(tabId, window.setTimeout(() => flashSaved(tabId), wait))
}

/**
 * Saves a tab's changes now, showing Saving… then Saved. True once its newest changes are kept
 * (or there were none). Writes to one document take turns, so they never overlap or land out of
 * order. It resolves as soon as the write is done; how long Saving… shows is only for the eye.
 */
export async function saveNow(tabId: string): Promise<boolean> {
  clearTimeout(pending.get(tabId))
  pending.delete(tabId)
  const t = getState().tabs.find((x) => x.id === tabId)
  if (!t || t.practice) return true
  if (!t.dirty) {
    // ⌘S with nothing new still answers: Saved.
    if (phases.get(tabId) !== "saving") flashSaved(tabId)
    return true
  }
  const n = (latest.get(tabId) ?? 0) + 1
  latest.set(tabId, n)
  showSaving(tabId)
  try {
    await saveCopy(tabId, true)
  } catch (err) {
    console.error(err)
    if (latest.get(tabId) === n) {
      clearTimeout(hiding.get(tabId))
      setPhase(tabId, "failed")
    }
    // One notice per document: a second failure replaces it instead of stacking.
    toast.error(`Couldn’t save ${docName(t)}`, {
      id: "save-" + tabId,
      description: whyNot(err),
      action: { label: "Retry", onClick: () => void saveNow(tabId) },
    })
    return false
  }
  toast.dismiss("save-" + tabId)
  if (latest.get(tabId) === n) showSaved(tabId)
  noteFirstSave()
  // Changes made while it was writing get their own save.
  if (getState().tabs.find((x) => x.id === tabId)?.dirty) schedule(tabId)
  return true
}

/** What to tell the person, in plain words: the system's own message names internal folders. */
function whyNot(err: unknown) {
  const e = err as { name?: string; message?: string } | null
  const full = e?.name === "QuotaExceededError" || /space|quota|full/i.test(e?.message || "")
  return full
    ? "There’s no room left to save. Your changes are still open here."
    : "Your changes are still open here. Retry, or export the PDF to keep them."
}

function flashSaved(tabId: string) {
  setPhase(tabId, "saved")
  clearTimeout(hiding.get(tabId))
  hiding.set(
    tabId,
    window.setTimeout(() => {
      if (phases.get(tabId) === "saved") setPhase(tabId, "rest")
    }, SHOWN)
  )
}

/**
 * Saves every tab with changes now, for leaving: the window hiding, closing or quitting. Looks
 * again after each round, so a change made while saving is kept too. False if any save failed.
 */
export async function saveEverything(): Promise<boolean> {
  for (let round = 0; round < 10; round++) {
    const dirty = getState().tabs.filter((t) => t.dirty && !t.practice)
    if (!dirty.length) return true
    const results = await Promise.all(dirty.map((t) => saveNow(t.id)))
    if (!results.every(Boolean)) return false
  }
  return !getState().tabs.some((t) => t.dirty && !t.practice)
}

/** The first time, say once where the work goes, since there's no Save button to tell. */
function noteFirstSave() {
  if (load<boolean>("autosaveNoted", false)) return
  save("autosaveNoted", true)
  toast("Your changes save as you go", {
    description: "Find this document in Files, still editable.",
    action: { label: "Show Files", onClick: showFiles },
  })
}

// A change to a tab (its items or its pages) starts the pause; each further change restarts it.
// A document made here (combined, converted) has changes from the start, so it's kept too.
subscribe(() => {
  const tabs = getState().tabs
  for (const t of tabs) {
    const key = [t.annos, t.bytes, t.name, t.outName, t.pagesChanged, t.cleared, t.notBlanks]
    const last = seen.get(t.id) as unknown[] | undefined
    if (last && last.every((v, i) => v === key[i])) continue
    seen.set(t.id, key)
    if (t.dirty && !t.practice) schedule(t.id)
  }
  if (seen.size > tabs.length)
    for (const id of [...seen.keys()])
      if (!tabs.some((t) => t.id === id)) {
        seen.delete(id)
        phases.delete(id)
        clearTimeout(pending.get(id))
        pending.delete(id)
        clearTimeout(hiding.get(id))
        hiding.delete(id)
        savingSince.delete(id)
        latest.delete(id)
      }
})

// Leaving the window (another app, a hidden browser tab, closing the page): save what's waiting.
if (typeof window !== "undefined") {
  const flush = () => {
    if (pending.size) void saveEverything()
  }
  window.addEventListener("blur", flush)
  window.addEventListener("pagehide", flush)
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) flush()
  })
}
