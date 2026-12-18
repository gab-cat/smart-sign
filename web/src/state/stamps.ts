import { toast } from "sonner"
import { save } from "@/lib/persist"
import { cleanStampWord, MAX_CUSTOM_STAMPS, sameStamp, type CustomStamp } from "@/lib/stamps"
import { setMode } from "./docs"
import { getState, setState } from "./store"

function keepStamps(customStamps: CustomStamp[]) {
  setState({ customStamps })
  save("customStamps", customStamps)
}

/** Why a word can't be a new stamp, or null when it can. An empty word needs no message. */
export function stampProblem(word: string): string | null {
  const w = cleanStampWord(word)
  if (!w) return null
  const same = sameStamp(w, getState().customStamps)
  return same ? `There’s already a ${same.label} stamp.` : null
}

/** Adds a custom stamp; false when the word is empty, taken, or there are already six. */
export function addStamp(word: string, dated: boolean): boolean {
  const label = cleanStampWord(word)
  const list = getState().customStamps
  if (!label || stampProblem(label) || list.length >= MAX_CUSTOM_STAMPS) return false
  keepStamps([...list, { label, dated }])
  setState({ newStamp: false })
  return true
}

export function removeStamp(label: string) {
  const list = getState().customStamps
  const index = list.findIndex((s) => s.label === label)
  if (index < 0) return
  const removed = list[index]
  keepStamps(list.filter((_, i) => i !== index))
  if (getState().mode?.id === "stamp:" + label) setMode(null)
  toast(`Removed the ${label} stamp.`, {
    action: {
      label: "Undo",
      onClick: () => {
        const now = getState().customStamps
        if (now.length >= MAX_CUSTOM_STAMPS || sameStamp(removed.label, now)) return
        const next = [...now]
        next.splice(Math.min(index, next.length), 0, removed)
        keepStamps(next)
      },
    },
  })
}

/** Opens the new-stamp popover by the Stamps section's plus, unfolding the section if it was folded. */
export function openNewStamp() {
  const s = getState()
  if (s.customStamps.length >= MAX_CUSTOM_STAMPS) {
    toast("Six custom stamps is the limit. Right-click one to remove it.")
    return
  }
  if (s.folded.Stamps) {
    const folded = { ...s.folded }
    delete folded.Stamps
    setState({ folded })
    save("folded", folded)
  }
  requestAnimationFrame(() => {
    document.querySelector("[data-new-stamp]")?.scrollIntoView({ block: "nearest" })
    setState({ newStamp: true })
  })
}
