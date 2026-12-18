import { cn } from "@/lib/utils"
import { getState, subscribe } from "@/state/store"
import { useState, type ReactNode } from "react"

// The document shown before the current one (null for the start page or Files).
let shown = getState().activeTabId
let before: string | null = null
subscribe(() => {
  const id = getState().activeTabId
  if (id === shown) return
  before = shown
  shown = id
})

/**
 * A document's part of the panel, keyed by its tab. It fades in when it replaces the start page or
 * Files. Coming from another document it doesn't: that switch crossfades (or is instant), so the
 * panel never goes empty in between.
 */
export function DocArea({ children }: { children: ReactNode }) {
  const [fade] = useState(() => before === null)
  return <div className={cn("flex min-h-0 flex-1 flex-col", fade && "enter-fade")}>{children}</div>
}
