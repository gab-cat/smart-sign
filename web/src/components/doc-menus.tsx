import { DownloadSimpleIcon, FileArrowUpIcon, FolderIcon, FolderOpenIcon, XIcon } from "@phosphor-icons/react"
import { toast } from "sonner"
import { DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut } from "@/components/ui/dropdown-menu"
import type { LibEntry } from "@/lib/library"
import { callNative, isNative } from "@/lib/native"
import type { Tab, Waiting } from "@/lib/types"
import { closeOtherTabs, closeTab, exportActive, openTab } from "@/state/docs"
import { exportRecent, openRecent, removeRecent } from "@/state/library"
import { activeTab, useApp } from "@/state/store"

/** "/Users/alex/Downloads/lease.pdf" as "~/Downloads/lease.pdf". */
export const tildePath = (p: string) => p.replace(/^\/Users\/[^/]+(?=\/|$)/, "~")

/**
 * Where a Recent document lives, in a few words: "Saved in Files", or the folder of the file it
 * came from. items counts what was placed on a saved copy. title has the full story, for a tooltip:
 * where the original PDF is and where it was last exported, since the copy is Smart Sign's own.
 */
export function whereOf(e: LibEntry, missing = false): { place: string; items: string; title: string; lost?: boolean } {
  if (e.savedAt) {
    return {
      place: "Saved in Files",
      items: !e.items ? "" : e.items === 1 ? "1 item" : `${e.items} items`,
      title:
        `Smart Sign keeps an editable copy ${isNative ? "on this Mac" : "in this browser"}.` +
        (e.source ? `\nOriginal: ${tildePath(e.source)}` : "") +
        (e.exported ? `\nLast exported to ${tildePath(e.exported)}` : ""),
    }
  }
  if (missing) return { place: "File not found", items: "", title: `It was at ${tildePath(e.source)}`, lost: true }
  return { place: e.source.split("/").slice(-2, -1)[0] || "Unknown folder", items: "", title: tildePath(e.source) }
}

/** Shows a file in Finder, or says plainly that it isn't there any more. */
export async function showInFinder(path: string, what: "original" | "export") {
  const found = await callNative<boolean>("reveal", { path }).catch(() => false)
  if (found !== false) return
  toast.error(what === "original" ? "The original PDF isn’t where it was" : "The exported PDF isn’t where it was", {
    description: `It was at ${tildePath(path)}. It may have been moved or deleted.`,
  })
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
          <DownloadSimpleIcon />
          Export PDF…
        </DropdownMenuItem>
      ) : null}
      {isNative && (e.source || e.exported) ? (
        <>
          <DropdownMenuSeparator />
          {e.source ? (
            <DropdownMenuItem disabled={missing} onClick={() => void showInFinder(e.source, "original")}>
              <FolderIcon />
              Show original in Finder
            </DropdownMenuItem>
          ) : null}
          {e.exported ? (
            <DropdownMenuItem onClick={() => void showInFinder(e.exported, "export")}>
              <FileArrowUpIcon />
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
export function TabMenuItems({ tab }: { tab: Tab | Waiting }) {
  const entry = useApp((s) => s.library.find((e) => e.id === tab.docId))
  const others = useApp((s) => s.tabs.length + s.waiting.length > 1)
  const source = entry?.source || ("path" in tab ? tab.path : "")
  // A tab from last time is read first; if it couldn't be, there is nothing to act on.
  const act = (fn: () => unknown) => async () => {
    await openTab(tab.id)
    if (activeTab()?.docId === tab.docId) void fn()
  }
  return (
    <>
      <DropdownMenuItem data-panel="save" onClick={act(exportActive)}>
        <DownloadSimpleIcon />
        Export PDF…
        <DropdownMenuShortcut>⌘E</DropdownMenuShortcut>
      </DropdownMenuItem>
      {isNative && (source || entry?.exported) ? (
        <>
          <DropdownMenuSeparator />
          {source ? (
            <DropdownMenuItem onClick={() => void showInFinder(source, "original")}>
              <FolderIcon />
              Show original in Finder
            </DropdownMenuItem>
          ) : null}
          {entry?.exported ? (
            <DropdownMenuItem onClick={() => void showInFinder(entry.exported, "export")}>
              <FileArrowUpIcon />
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
