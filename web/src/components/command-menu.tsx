import { Autocomplete } from "@base-ui/react/autocomplete"
import { Dialog } from "@base-ui/react/dialog"
import { FileTextIcon, MagnifyingGlassIcon } from "@phosphor-icons/react"
import { useMemo, useState } from "react"
import { Keys } from "@/components/tip"
import { matches } from "@/lib/command-match"
import { isCommandOpen, setCommandOpen, useCommandOpen } from "@/state/command"
import { commandsFor, contextNow, GROUPS, runCommand, type Command } from "@/state/commands"
import { useFilesView } from "@/state/files-view"
import { useApp } from "@/state/store"

type Cmd = {
  id: string
  label: string
  /** Said on the right: what kind of thing it is ("Recent", "Email"). */
  hint?: string
  keys?: string
  icon: typeof FileTextIcon
  /** Other words that find it, besides its label, hint and group. */
  words?: string
  command: Command
}
type Group = { value: string; items: Cmd[] }

/** Everything the menu offers right now, in groups, from the command list. Only built while the menu is open. */
function useGroups(open: boolean, query: string): Group[] {
  const tabs = useApp((s) => s.tabs)
  const waiting = useApp((s) => s.waiting)
  const activeId = useApp((s) => s.activeTabId)
  const library = useApp((s) => s.library)
  const sets = useApp((s) => s.sets)
  const activeSetId = useApp((s) => s.activeSetId)
  const selection = useApp((s) => s.selection)
  const theme = useApp((s) => s.theme)
  const files = useFilesView()
  const searching = query.trim() !== ""

  return useMemo(() => {
    if (!open) return []
    void [tabs, waiting, activeId, library, sets, activeSetId, selection, theme, files]
    const c = contextNow("search", { query: searching ? query : "" })
    const by = new Map<string, Cmd[]>()
    for (const cmd of commandsFor(c)) {
      if (!cmd.run || cmd.search === false || (cmd.search === "typing" && !searching)) continue
      if (cmd.when && !cmd.when(c)) continue
      const group = cmd.group === "Selected item" && c.ids.length > 1 ? "Selected items" : cmd.group
      const list = by.get(group) || []
      list.push({
        id: cmd.id,
        label: cmd.searchLabel?.(c) ?? cmd.label,
        hint: typeof cmd.hint === "function" ? cmd.hint(c) : cmd.hint,
        keys: cmd.keys,
        icon: cmd.icon || FileTextIcon,
        words: cmd.words,
        command: cmd,
      })
      by.set(group, list)
    }
    const order = GROUPS.flatMap((g) => (g === "Selected item" ? ["Selected item", "Selected items"] : [g]))
    // Each item can be found by its group's name too, so "stamp" or "tools" lists the lot.
    return order
      .filter((g) => by.get(g)?.length)
      .map((g) => ({ value: g, items: by.get(g)!.map((x) => ({ ...x, words: `${x.words ?? ""} ${g}` })) }))
    // The query only matters as far as whether something is typed: the list filters itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, searching, tabs, waiting, activeId, library, sets, activeSetId, selection, theme, files])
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
  const live = useGroups(open, query)
  // While it fades out, the menu keeps showing what it showed: the command it ran may already have
  // switched the tab or opened Files, and an emptied list would collapse the popup mid-fade.
  const [held, setHeld] = useState<Group[]>([])
  if (open && held !== live) setHeld(live)
  const groups = open ? live : held

  const run = (c: Cmd) => {
    setCommandOpen(false)
    // After the menu has let go of focus, so dialogs and file pickers the command opens start clean.
    requestAnimationFrame(() => void runCommand(c.command, contextNow("search", { query })))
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
                <MagnifyingGlassIcon className="size-4 shrink-0" />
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
