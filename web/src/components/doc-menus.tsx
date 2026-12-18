import { DownloadIcon, FileOutputIcon, FolderIcon, FolderOpenIcon, XIcon } from "lucide-react"
import { DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut } from "@/components/ui/dropdown-menu"
import type { LibEntry } from "@/lib/library"
import { isNative } from "@/lib/native"
import type { Tab } from "@/lib/types"
import { activateTab, closeOtherTabs, closeTab, exportActive } from "@/state/docs"
import { exportRecent, openRecent, removeRecent, revealFile } from "@/state/library"
import { useApp } from "@/state/store"

/** "/Users/alex/Downloads/lease.pdf" as "~/Downloads/lease.pdf". */
export const tildePath = (p: string) => p.replace(/^\/Users\/[^/]+(?=\/|$)/, "~")

/**
 * Where a Recent document lives, in a few words: "Saved in Smart Sign", or the folder of the file it
 * came from. items counts what was placed on a saved copy. title has the full story, for a tooltip.
 */
export function whereOf(e: LibEntry, missing = false): { place: string; items: string; title: string; lost?: boolean } {
  if (e.savedAt) {
    return {
      place: "Saved in Smart Sign",
      items: !e.items ? "" : e.items === 1 ? "1 item" : `${e.items} items`,
      title:
        `Smart Sign keeps this copy ${isNative ? "on this Mac" : "in this browser"}, still editable.` +
        (e.exported ? `\nLast exported to ${tildePath(e.exported)}` : ""),
    }
  }
  if (missing) return { place: "File not found", items: "", title: `It was at ${tildePath(e.source)}`, lost: true }
  return { place: e.source.split("/").slice(-2, -1)[0] || "Unknown folder", items: "", title: tildePath(e.source) }
}

/** Open, export, find in Finder and remove: for a document in Files, from its ⋯ button or a right-click. */
export function RecentMenuItems({ e, missing = false }: { e: LibEntry; missing?: boolean }) {
  return (
    <>
      <DropdownMenuItem onClick={() => openRecent(e)}>
        <FolderOpenIcon />
        Open
      </DropdownMenuItem>
      {e.savedAt ? (
        <DropdownMenuItem onClick={() => exportRecent(e)}>
          <DownloadIcon />
          Export PDF…
        </DropdownMenuItem>
      ) : null}
      {isNative && (e.source || e.exported) ? (
        <>
          <DropdownMenuSeparator />
          {e.source ? (
            <DropdownMenuItem disabled={missing} onClick={() => revealFile(e.source)}>
              <FolderIcon />
              Show original in Finder
            </DropdownMenuItem>
          ) : null}
          {e.exported ? (
            <DropdownMenuItem onClick={() => revealFile(e.exported)}>
              <FileOutputIcon />
              Show exported PDF in Finder
            </DropdownMenuItem>
          ) : null}
        </>
      ) : null}
      <DropdownMenuSeparator />
      <DropdownMenuItem variant="destructive" onClick={() => removeRecent(e.id, true)}>
        <XIcon />
        {e.savedAt ? "Remove from Files…" : "Remove from Files"}
      </DropdownMenuItem>
    </>
  )
}

/** Export, find in Finder and close: for a tab, on right-click. Changes save on their own. */
export function TabMenuItems({ tab }: { tab: Tab }) {
  const entry = useApp((s) => s.library.find((e) => e.id === tab.docId))
  const others = useApp((s) => s.tabs.length > 1)
  const source = entry?.source || tab.path
  const act = (fn: () => unknown) => () => {
    activateTab(tab.id)
    void fn()
  }
  return (
    <>
      <DropdownMenuItem data-panel="save" onClick={act(exportActive)}>
        <DownloadIcon />
        Export PDF…
        <DropdownMenuShortcut>⌘E</DropdownMenuShortcut>
      </DropdownMenuItem>
      {isNative && (source || entry?.exported) ? (
        <>
          <DropdownMenuSeparator />
          {source ? (
            <DropdownMenuItem onClick={() => revealFile(source)}>
              <FolderIcon />
              Show original in Finder
            </DropdownMenuItem>
          ) : null}
          {entry?.exported ? (
            <DropdownMenuItem onClick={() => revealFile(entry.exported)}>
              <FileOutputIcon />
              Show exported PDF in Finder
            </DropdownMenuItem>
          ) : null}
        </>
      ) : null}
      <DropdownMenuSeparator />
      <DropdownMenuItem onClick={() => closeTab(tab.id)}>
        <XIcon />
        Close
        <DropdownMenuShortcut>⌘W</DropdownMenuShortcut>
      </DropdownMenuItem>
      <DropdownMenuItem inset disabled={!others} onClick={() => closeOtherTabs(tab.id)}>
        Close other tabs
      </DropdownMenuItem>
    </>
  )
}
