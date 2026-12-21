import { FileTextIcon, FolderIcon, FolderOpenIcon, PlusIcon, XIcon, DeviceMobileIcon } from "@phosphor-icons/react"
import { TabMenuItems } from "@/components/doc-menus"
import { Button } from "@/components/ui/button"
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@/components/ui/context-menu"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Spinner } from "@/components/ui/spinner"
import { Tip } from "@/components/tip"
import { importFromDevice, isNative } from "@/lib/native"
import { docName } from "@/lib/signature"
import { TOOLS, toolLabel } from "@/lib/tools"
import type { Tab, Waiting } from "@/lib/types"
import { useBusy } from "@/lib/use-busy"
import { cn } from "@/lib/utils"
import { closeTab, openDialog, showFiles, switchTab, toggleFiles } from "@/state/docs"
import { useSavePhase } from "@/state/autosave"
import { useFilesView } from "@/state/files-view"
import { openRecent } from "@/state/library"
import { openDocIds, stripTabs, useApp } from "@/state/store"
import { runTool } from "@/state/tools"
import { useEffect, useMemo, useRef, useState } from "react"

type AnyTab = Tab | Waiting

/**
 * The open tabs, plus ones just closed, kept in place for a moment so they can fold away. Told apart by
 * document, so a tab from last time stays the same tab once its document is read.
 */
function useTabsWithClosing(tabs: AnyTab[]) {
  const [gone, setGone] = useState<{ tab: AnyTab; after: string | null }[]>([])
  const prev = useRef(tabs)
  useEffect(() => {
    const before = prev.current
    prev.current = tabs
    const ids = new Set(tabs.map((t) => t.docId))
    const closed = before.flatMap((t, i): { tab: AnyTab; after: string | null }[] => (ids.has(t.docId) ? [] : [{ tab: t, after: before[i - 1]?.docId ?? null }]))
    if (!closed.length || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return
    setGone((g) => [...g, ...closed])
    setTimeout(() => setGone((g) => g.filter((x) => !closed.includes(x))), 170)
  }, [tabs])
  const out = tabs.map((tab) => ({ tab, leaving: false }))
  for (const g of gone) {
    if (out.some((x) => x.tab.docId === g.tab.docId)) continue
    const i = g.after ? out.findIndex((x) => x.tab.docId === g.after) + 1 : 0
    out.splice(i, 0, { tab: g.tab, leaving: true })
  }
  return out
}

function TabItem({ tab, active, leaving }: { tab: AnyTab; active: boolean; leaving?: boolean }) {
  const title = docName(tab)
  // Documents save themselves, so the dot only appears when a save failed.
  const failed = useSavePhase(tab.id) === "failed"
  return (
    <ContextMenu>
      <ContextMenuTrigger
        render={
          <div
            role="tab"
            tabIndex={0}
            aria-selected={active}
            data-active={active ? "" : undefined}
            data-leaving={leaving ? "" : undefined}
            aria-hidden={leaving || undefined}
            onPointerDown={(e) => {
              if (e.button === 0) switchTab(tab.id)
            }}
            onAuxClick={(e) => {
              if (e.button === 1) closeTab(tab.id)
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") switchTab(tab.id)
            }}
            title={title}
            className="group/tab enter-pop relative flex h-7 min-w-[92px] flex-[0_1_200px] items-center gap-1.5 rounded-md pr-1 pl-2.5 outline-none transition-colors hover:bg-accent active:bg-press focus-visible:ring-2 focus-visible:ring-ring data-[active]:bg-panel data-[active]:shadow-[0_0_0_1px_var(--border)] data-[active]:active:bg-panel data-popup-open:bg-accent"
          />
        }
      >
        <FileTextIcon className="size-3.5 shrink-0" />
        <span className="min-w-0 flex-1 truncate">{title}</span>
        <span className="relative grid size-5 shrink-0 place-items-center">
          {failed ? <span role="img" aria-label="Couldn’t save" title="Couldn’t save" className="size-1.5 rounded-full bg-destructive transition-opacity group-hover/tab:opacity-0" /> : null}
          <button
            type="button"
            aria-label={`Close ${title}`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => closeTab(tab.id)}
            className={cn(
              "absolute inset-0 grid place-items-center rounded outline-none transition-opacity hover:bg-press focus-visible:opacity-100 group-hover/tab:opacity-100",
              active && !failed ? "opacity-100" : "opacity-0"
            )}
          >
            <XIcon className="size-3.5" />
          </button>
        </span>
      </ContextMenuTrigger>
      {leaving ? null : (
        <ContextMenuContent>
          <TabMenuItems tab={tab} />
        </ContextMenuContent>
      )}
    </ContextMenu>
  )
}

/** Files, always the first tab: Recent documents, and the way back to them. Selected like a document. */
function FilesTab() {
  const active = useFilesView()
  return (
    <Tip label="Files" keys="⇧ ⌘ O">
      <div
        role="tab"
        tabIndex={0}
        aria-label="Files"
        aria-selected={active}
        data-active={active ? "" : undefined}
        onPointerDown={(e) => {
          if (e.button === 0) showFiles()
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault()
            showFiles()
          }
        }}
        className="grid h-7 w-8 shrink-0 place-items-center rounded-md outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring active:bg-press data-[active]:bg-panel data-[active]:shadow-[0_0_0_1px_var(--border)]"
      >
        <FolderIcon className="size-4" />
      </div>
    </Tip>
  )
}

/** The tools that start from other files. The rest work on the open document, from Search or Export. */
const NEW_FROM = TOOLS.filter((t) => t.id === "combine" || t.id === "convert")

/** How many documents from Recent the "+" menu offers. */
const MENU_RECENT = 6

/** "+": open a file, make one from other files, or reopen a recent one. Busy while a file dialog is up. */
function OpenMenu() {
  const [busy, run] = useBusy()
  const library = useApp((s) => s.library)
  const tabs = useApp((s) => s.tabs)
  const waiting = useApp((s) => s.waiting)
  const recent = useMemo(() => {
    const open = openDocIds({ tabs, waiting })
    return library.filter((e) => !open.has(e.id) && (e.savedAt > 0 || (isNative && e.source))).slice(0, MENU_RECENT)
  }, [library, tabs, waiting])
  return (
    <DropdownMenu>
      <Tip label="Open" keys="⌘ T">
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Open a document" aria-busy={busy} className="shrink-0" />}>
          {busy ? <Spinner /> : <PlusIcon />}
        </DropdownMenuTrigger>
      </Tip>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuItem data-panel="open" onClick={() => run(openDialog)}>
          <FolderOpenIcon />
          Open file…
          <DropdownMenuShortcut>⌘O</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {NEW_FROM.map((t) => (
          <DropdownMenuItem key={t.id} onClick={() => runTool(t.id)}>
            <t.icon />
            {toolLabel(t)}
          </DropdownMenuItem>
        ))}
        {isNative ? (
          // The system's own menu opens where this item was: it lists the iPhones and iPads nearby.
          <DropdownMenuItem onClick={(e) => importFromDevice(e.currentTarget)}>
            <DeviceMobileIcon />
            Import from iPhone or iPad…
          </DropdownMenuItem>
        ) : null}
        {recent.length ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuLabel>Recent</DropdownMenuLabel>
              {recent.map((e) => (
                <DropdownMenuItem key={e.id} onClick={() => run(() => openRecent(e))}>
                  <FileTextIcon />
                  <span className="min-w-0 flex-1 truncate">{docName(e)}</span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function TabStrip() {
  const opened = useApp((s) => s.tabs)
  const waiting = useApp((s) => s.waiting)
  const tabs = useTabsWithClosing(useMemo(() => stripTabs({ tabs: opened, waiting }), [opened, waiting]))
  // A tab being read is the selected one from the moment it's chosen.
  const activeId = useApp((s) => s.tabs.find((t) => t.docId === s.opening)?.id ?? s.opening ?? s.activeTabId)
  // ⇧⌘O opens Files (as Finder opens Documents); again, it goes back. It listens before the page's
  // own ⌘O, which would otherwise open a file dialog too.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey || !e.shiftKey || e.altKey || e.ctrlKey || e.key.toLowerCase() !== "o") return
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return
      e.preventDefault()
      e.stopPropagation()
      toggleFiles()
    }
    document.addEventListener("keydown", onKey, true)
    return () => document.removeEventListener("keydown", onKey, true)
  }, [])
  return (
    <div data-drag role="tablist" aria-label="Open documents" className="flex h-10 min-w-0 shrink-0 items-center gap-1 pr-1">
      <FilesTab />
      {tabs.map(({ tab, leaving }) => (
        <TabItem key={tab.docId} tab={tab} active={!leaving && tab.id === activeId} leaving={leaving} />
      ))}
      <OpenMenu />
    </div>
  )
}
