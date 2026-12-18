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
const running = new Map<string, Promise<boolean>>()
const seen = new Map<string, unknown>()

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

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * Saves a tab's changes now, showing Saving… then Saved. True once they're kept (or there were
 * none). A save already under way finishes first, then this one runs.
 */
export async function saveNow(tabId: string): Promise<boolean> {
  clearTimeout(pending.get(tabId))
  pending.delete(tabId)
  const before = running.get(tabId)
  if (before) await before
  const t = getState().tabs.find((x) => x.id === tabId)
  if (!t || t.practice) return true
  if (!t.dirty) {
    // ⌘S with nothing new still answers: Saved.
    if (phases.get(tabId) !== "saving") flashSaved(tabId)
    return true
  }
  const run = (async () => {
    clearTimeout(hiding.get(tabId))
    setPhase(tabId, "saving")
    const started = performance.now()
    let ok = true
    try {
      await saveCopy(tabId)
    } catch (err) {
      console.error(err)
      ok = false
      // One notice per document: a second failure replaces it instead of stacking.
      toast.error(`Couldn’t save ${docName(t)}`, {
        id: "save-" + tabId,
        description: whyNot(err),
        action: { label: "Retry", onClick: () => void saveNow(tabId) },
      })
    }
    await sleep(Math.max(0, HOLD - (performance.now() - started)))
    if (!ok) {
      setPhase(tabId, "failed")
      return false
    }
    toast.dismiss("save-" + tabId)
    flashSaved(tabId)
    noteFirstSave()
    // Changes made while it was writing get their own save.
    if (getState().tabs.find((x) => x.id === tabId)?.dirty) schedule(tabId)
    return true
  })()
  running.set(tabId, run)
  try {
    return await run
  } finally {
    if (running.get(tabId) === run) running.delete(tabId)
  }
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

/** Saves every tab with changes now, for leaving: the window hiding, closing or quitting. */
export async function saveEverything(): Promise<boolean> {
  const results = await Promise.all(getState().tabs.filter((t) => t.dirty).map((t) => saveNow(t.id)))
  return results.every(Boolean)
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
    const key = [t.annos, t.bytes, t.outName]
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
