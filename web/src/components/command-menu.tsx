import { Autocomplete } from "@base-ui/react/autocomplete"
import { Dialog } from "@base-ui/react/dialog"
import {
  CalendarIcon,
  DownloadIcon,
  FileTextIcon,
  FolderIcon,
  FolderOpenIcon,
  InfoIcon,
  KeyboardIcon,
  PenLineIcon,
  PlusIcon,
  SaveIcon,
  SearchIcon,
  Settings2Icon,
  SignatureIcon,
  StampIcon,
  TextCursorInputIcon,
  TypeIcon,
  UserIcon,
} from "lucide-react"
import { useMemo, useState } from "react"
import { detailIcon } from "@/components/sidebar"
import { Keys } from "@/components/tip"
import { matches } from "@/lib/command-match"
import { formatDate } from "@/lib/constants"
import type { LibEntry } from "@/lib/library"
import { isNative } from "@/lib/native"
import { baseName } from "@/lib/signature"
import { STAMPS } from "@/lib/stamps"
import { toolLabel, TOOLS } from "@/lib/tools"
import { isCommandOpen, setCommandOpen, useCommandOpen } from "@/state/command"
import { exportActive, openDialog, placeSlot, setMode, showFiles, smartFill, switchTab } from "@/state/docs"
import { useFilesView } from "@/state/files-view"
import { openRecent, saveActive } from "@/state/library"
import { openSetDialog, selectSet } from "@/state/sets"
import { activeSet, setState, useApp } from "@/state/store"
import { runTool } from "@/state/tools"

type Cmd = {
  id: string
  label: string
  /** Said on the right: what kind of thing it is ("Recent", "Email"). */
  hint?: string
  keys?: string
  icon: typeof FileTextIcon
  /** Other words that find it, besides its label, hint and group. */
  words?: string
  run: () => unknown
}
type Group = { value: string; items: Cmd[] }

/** How many Recent documents the menu offers; typing narrows them. */
const RECENT = 30

const reopenable = (e: LibEntry) => e.savedAt > 0 || (isNative && !!e.source)

/** Everything the menu offers right now, in groups. Only built while the menu is open. */
function useGroups(open: boolean, searching: boolean): Group[] {
  const tabs = useApp((s) => s.tabs)
  const activeId = useApp((s) => s.activeTabId)
  const library = useApp((s) => s.library)
  const sets = useApp((s) => s.sets)
  const set = useApp(activeSet)
  const files = useFilesView()

  return useMemo(() => {
    if (!open) return []
    const tab = tabs.find((t) => t.id === activeId)
    const openDocs = new Set(tabs.map((t) => t.docId))

    // The tab you're on only shows once you type, so an empty search starts on another document.
    const documents: Cmd[] = [
      ...tabs
        .filter((t) => t.id !== activeId || searching)
        .map((t) => ({
          id: "tab:" + t.id,
          label: baseName(t.name),
          hint: t.id === activeId ? "This tab" : "Open tab",
          icon: FileTextIcon,
          run: () => switchTab(t.id),
        })),
      ...library
        .filter((e) => !openDocs.has(e.id) && reopenable(e))
        .slice(0, RECENT)
        .map((e) => ({ id: "recent:" + e.id, label: baseName(e.name), hint: "Recent", icon: FileTextIcon, run: () => openRecent(e) })),
      { id: "open", label: "Open file…", keys: "⌘ O", icon: FolderOpenIcon, words: "pdf document", run: openDialog },
      ...(files ? [] : [{ id: "files", label: "Files", keys: "⇧ ⌘ O", icon: FolderIcon, words: "recent documents home", run: showFiles }]),
    ]

    // Placing works as from the sidebar: pick it here, then click where it goes on the page.
    const place: Cmd[] =
      tab?.view === "sign"
        ? [
            {
              id: "signature",
              label: "Signature",
              keys: "S",
              icon: SignatureIcon,
              run: () => (set.signature ? setMode({ id: "sig:signature", type: "sig", slot: "signature" }) : placeSlot("signature")),
            },
            {
              id: "initials",
              label: "Initials",
              keys: "I",
              icon: PenLineIcon,
              run: () => (set.initials ? setMode({ id: "sig:initials", type: "sig", slot: "initials" }) : placeSlot("initials")),
            },
            ...set.details
              .filter((d) => d.key.trim() && d.value.trim())
              .map((d, i) => ({
                id: "detail:" + i,
                label: d.value.trim(),
                hint: d.key.trim(),
                icon: detailIcon(d.key),
                run: () => setMode({ id: `detail:${i}`, type: "text", text: d.value.trim(), label: d.key.trim().toLowerCase() }),
              })),
            {
              id: "date",
              label: formatDate(set.dateFormat),
              hint: "Date",
              keys: "D",
              icon: CalendarIcon,
              words: "today",
              run: () => setMode({ id: "detail:date", type: "text", text: formatDate(set.dateFormat), label: "date" }),
            },
            { id: "text", label: "Text", keys: "T", icon: TypeIcon, words: "type write box", run: () => setMode({ id: "text", type: "text" }) },
            ...STAMPS.map((st) => ({
              id: "stamp:" + st.label,
              label: st.label,
              hint: "Stamp",
              icon: StampIcon,
              run: () => setMode({ id: "stamp:" + st.label, type: "stamp", label: st.label, dated: st.dated }),
            })),
          ]
        : []

    const doc: Cmd[] = tab
      ? [
          { id: "smartfill", label: "Smart Fill", keys: "⇧ ⌘ F", icon: TextCursorInputIcon, words: "autofill fill details", run: smartFill },
          // Documents save themselves; this saves at once and answers "Saved".
          { id: "save", label: "Save now", keys: "⌘ S", icon: SaveIcon, words: "keep", run: saveActive },
          { id: "export", label: "Export PDF…", keys: "⌘ E", icon: DownloadIcon, words: "signed save download", run: exportActive },
        ]
      : []

    const tools: Cmd[] = TOOLS.map((t) => ({ id: "tool:" + t.id, label: toolLabel(t), icon: t.icon, words: t.words, run: () => runTool(t.id) }))

    const setCmds: Cmd[] = [
      ...sets
        .filter((s) => s.id !== set.id)
        .map((s) => ({ id: "set:" + s.id, label: s.name, hint: "Use this set", icon: UserIcon, run: () => selectSet(s.id) })),
      { id: "newset", label: "New signature set…", icon: PlusIcon, run: () => openSetDialog(null) },
    ]

    const app: Cmd[] = [
      { id: "settings", label: "Settings", keys: "⌘ ,", icon: Settings2Icon, words: "preferences appearance theme dark light updates", run: () => setState({ settingsOpen: true }) },
      { id: "shortcuts", label: "Keyboard shortcuts", keys: "?", icon: KeyboardIcon, words: "keys hotkeys", run: () => setState({ keysOpen: true }) },
      { id: "about", label: "About Smart Sign", icon: InfoIcon, words: "version nib", run: () => setState({ aboutOpen: true }) },
    ]

    const groups: Group[] = [
      { value: "Documents", items: documents },
      { value: "Place on the page", items: place },
      { value: "This document", items: doc },
      { value: "Tools", items: tools },
      { value: "Signature sets", items: setCmds },
      { value: "Smart Sign", items: app },
    ]
    // Each item can be found by its group's name too, so "stamp" or "tools" lists the lot.
    return groups
      .filter((g) => g.items.length)
      .map((g) => ({ ...g, items: g.items.map((c) => ({ ...c, words: `${c.words ?? ""} ${g.value}` })) }))
  }, [open, searching, tabs, activeId, library, sets, set, files])
}

const findText = (c: Cmd) => `${c.label} ${c.hint ?? ""} ${c.words ?? ""}`

/** The command menu (⌘K): documents, things to place, tools and settings, found by typing. */
export function CommandMenu() {
  const open = useCommandOpen()
  const [query, setQuery] = useState("")
  // Every open starts with an empty search, even one that comes before the last close finished.
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setQuery("")
  }
  const live = useGroups(open, query.trim() !== "")
  // While it fades out, the menu keeps showing what it showed: the command it ran may already have
  // switched the tab or opened Files, and an emptied list would collapse the popup mid-fade.
  const [held, setHeld] = useState<Group[]>([])
  if (open && held !== live) setHeld(live)
  const groups = open ? live : held

  const run = (c: Cmd) => {
    setCommandOpen(false)
    // After the menu has let go of focus, so dialogs and file pickers the command opens start clean.
    requestAnimationFrame(() => void c.run())
  }

  return (
    <Dialog.Root
      open={open}
      onOpenChange={setCommandOpen}
      onOpenChangeComplete={(o) => {
        if (o) return
        setQuery("")
        setHeld([])
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 isolate z-50 bg-black/20 duration-150 data-open:animate-in data-open:fade-in-0 data-closed:pointer-events-none data-closed:animate-out data-closed:fade-out-0 dark:bg-black/40" />
        <Dialog.Viewport className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[72px] pb-4 data-closed:pointer-events-none">
          <Dialog.Popup
            aria-label="Search"
            className="popup-motion flex max-h-[min(30rem,100%)] w-full max-w-[560px] flex-col overflow-hidden rounded-lg bg-popover text-sm text-popover-foreground shadow-xl shadow-black/10 ring-1 ring-foreground/10 outline-none"
          >
            <Autocomplete.Root
              open
              inline
              items={groups}
              value={query}
              onValueChange={(v, details) => {
                // Picking an item would put its name in the field and filter the list as it fades.
                if (details.reason !== "item-press" && isCommandOpen()) setQuery(v)
              }}
              filter={(c: Cmd, q: string) => matches(findText(c), q)}
              itemToStringValue={(c: Cmd) => c.label}
              autoHighlight="always"
              keepHighlight
            >
              <label className="flex h-11 shrink-0 cursor-text items-center gap-2 border-b px-3">
                <SearchIcon className="size-4 shrink-0" />
                <Autocomplete.Input
                  aria-label="Search documents, tools and details"
                  placeholder="Search documents, tools and details"
                  spellCheck={false}
                  autoComplete="off"
                  className="h-full min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground"
                />
              </label>
              <Autocomplete.Empty>
                <p className="px-3 py-8 text-center">Nothing matches “{query.trim()}”.</p>
              </Autocomplete.Empty>
              <Autocomplete.List className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1 [scroll-padding-block:0.25rem] empty:hidden">
                {(g: Group) => (
                  <Autocomplete.Group key={g.value} items={g.items} className="not-first:mt-1">
                    <Autocomplete.GroupLabel className="flex h-7 items-end px-2 pb-1 text-xs font-medium select-none">{g.value}</Autocomplete.GroupLabel>
                    <Autocomplete.Collection>
                      {(c: Cmd) => (
                        <Autocomplete.Item
                          key={c.id}
                          value={c}
                          onClick={() => run(c)}
                          className="flex h-8 cursor-default items-center gap-2 rounded-md px-2 outline-none select-none [scroll-margin-block:0.25rem] data-highlighted:bg-accent"
                        >
                          <c.icon className="size-4 shrink-0" />
                          <span className="min-w-0 flex-1 truncate">{c.label}</span>
                          {c.hint ? <span className="max-w-[40%] shrink-0 truncate text-xs">{c.hint}</span> : null}
                          {c.keys ? <Keys keys={c.keys} className="shrink-0" /> : null}
                        </Autocomplete.Item>
                      )}
                    </Autocomplete.Collection>
                  </Autocomplete.Group>
                )}
              </Autocomplete.List>
            </Autocomplete.Root>
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
