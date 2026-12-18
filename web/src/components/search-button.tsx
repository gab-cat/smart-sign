import { MagnifyingGlassIcon } from "@phosphor-icons/react"
import { Keys } from "@/components/tip"
import { setCommandOpen, useCommandOpen } from "@/state/command"

/** The Search field at the top of the sidebar. It opens the command menu (⌘K). Solid, so no stars show through it. */
export function SearchButton() {
  const open = useCommandOpen()
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-keyshortcuts="Meta+K"
      onClick={() => setCommandOpen(true)}
      className="flex h-7 min-w-0 flex-1 items-center gap-2 rounded-md border bg-card pr-1 pl-2 text-left outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring active:bg-press aria-expanded:bg-accent dark:bg-card dark:hover:bg-accent dark:aria-expanded:bg-accent"
    >
      <MagnifyingGlassIcon className="size-3.5 shrink-0" />
      <span className="min-w-0 flex-1 truncate">Search</span>
      <Keys keys="⌘ K" />
    </button>
  )
}
