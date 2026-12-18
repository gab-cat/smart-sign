import { useSyncExternalStore } from "react"
import { toast } from "sonner"
import type { LibEntry } from "@/lib/library"
import { isNative } from "@/lib/native"
import { load, save } from "@/lib/persist"
import { baseName } from "@/lib/signature"
import { removeEntries, staleEntries } from "./library"
import { ask, setState } from "./store"

// Clearing out Files: documents not opened in a chosen number of days are removed, with their
// saved items. Off unless chosen in Settings. The PDFs on disk are never touched.
export const CLEANUP_DAYS = [7, 14, 30, 90] as const
const KEY = "cleanupDays"
/** How often an open app looks again. */
const EVERY = 6 * 60 * 60 * 1000

const valid = (v: unknown) => (CLEANUP_DAYS as readonly number[]).includes(Number(v)) ? Number(v) : 0
let days = valid(load<unknown>(KEY, 0))
const listeners = new Set<() => void>()

/** The chosen number of days, or 0 for never. */
export function useCleanupDays() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => days
  )
}

function told(removed: LibEntry[], after: number) {
  const one = removed.length === 1
  toast(one ? `Removed ${baseName(removed[0].name)} from Files` : `Removed ${removed.length} documents from Files`, {
    description: one
      ? `It hadn’t been opened in ${after} days. The PDF itself stays where it is.`
      : `They hadn’t been opened in ${after} days. The PDFs themselves stay where they are.`,
    action: { label: "Settings", onClick: () => setState({ settingsOpen: true }) },
  })
}

/**
 * Chooses how old a document gets before it's removed (0: never). When that would remove
 * documents straight away, asks first. False if the person said no.
 */
export async function setCleanupDays(next: number): Promise<boolean> {
  next = valid(next)
  if (next === days) return true
  const now = staleEntries(next)
  if (now.length) {
    const one = now.length === 1
    const ok = await ask({
      title: one ? `Remove ${baseName(now[0].name)} now?` : `Remove ${now.length} documents now?`,
      body: one
        ? `It hasn’t been opened in ${next} days. Your items on it are deleted. The PDF itself stays where it is.`
        : `They haven’t been opened in ${next} days. Your items on them are deleted. The PDFs themselves stay where they are.`,
      action: "Remove",
      destructive: true,
    })
    if (!ok) return false
  }
  days = next
  save(KEY, next)
  listeners.forEach((l) => l())
  if (now.length) {
    await removeEntries(now)
    told(now, next)
  }
  return true
}

async function sweep() {
  if (!days) return
  const old = staleEntries(days)
  if (!old.length) return
  await removeEntries(old)
  told(old, days)
}

// Look once the app has settled after starting, then every few hours while it stays open.
setTimeout(() => void sweep(), 4000)
setInterval(() => void sweep(), EVERY)

// Another open page in the same browser may change the setting.
if (!isNative)
  window.addEventListener("storage", (e) => {
    if (e.key !== "sign." + KEY) return
    days = valid(load<unknown>(KEY, 0))
    listeners.forEach((l) => l())
  })
