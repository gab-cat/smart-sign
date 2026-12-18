import { Menu as MenuPrimitive } from "@base-ui/react/menu"
import { useEffect, useState, useSyncExternalStore } from "react"
import { DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut } from "@/components/ui/dropdown-menu"
import type { Blank } from "@/lib/autofill"
import { commitEditing, select, selectedIds, selectIds } from "@/state/docs"
import { contextNow, menuEntries, runCommand, type Command, type CommandContext, type MenuKind } from "@/state/commands"
import { ensureLayout, onLayout } from "@/state/item-clipboard"
import { activeTab, getState, setState } from "@/state/store"

// The right-click menus on the page: on an item, on several selected items, on the page and on an
// empty blank. Their entries come from the command list (`menus` on each command).

type Target = { kind: MenuKind; x: number; y: number; ctx: Partial<CommandContext> }

let target: Target | null = null
let open = false
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

export const isPageMenuOpen = () => open

function closePageMenu() {
  open = false
  emit()
}

function show(t: Target) {
  target = t
  open = true
  emit()
}

const hasTextSelection = () => {
  const sel = window.getSelection()
  return !!sel && !sel.isCollapsed && sel.toString().trim().length > 0
}

/**
 * Focus and selection when the right button went down. WebKit focuses a text item on its own before
 * the menu event, and focusing one selects it alone.
 */
let focusAtRightDown: Element | null = null
let selectionAtRightDown: number[] = []
/** The PDF's own text was selected before the right-click (a right-click on a word selects it on its own). */
let textAtRightDown = false
if (typeof window !== "undefined") {
  window.addEventListener(
    "mousedown",
    (e) => {
      if (e.button !== 2) return
      focusAtRightDown = document.activeElement
      selectionAtRightDown = selectedIds()
      textAtRightDown = hasTextSelection() && !!(e.target as HTMLElement).closest?.(".textLayer")
    },
    true
  )
}


/**
 * A right-click in the document. Opens the menu that fits what was clicked, or leaves the event alone
 * where the system's menu belongs: the PDF's own selected text, and a text item being edited.
 */
export function openPageMenu(e: React.MouseEvent, blanks: Blank[] | null) {
  const el = e.target as HTMLElement
  const t = activeTab()
  if (!t || t.view !== "sign" || getState().mode) return
  const textItem = el.closest<HTMLElement>("[data-anno-text]")
  if (textItem && focusAtRightDown === textItem) return
  if (el.closest(".textLayer") && textAtRightDown) return
  const annoEl = el.closest<HTMLElement>("[data-anno]")
  const pageEl = el.closest<HTMLElement>(".pdf-page")
  if (!annoEl && !pageEl) return
  e.preventDefault()
  commitEditing()
  // Drop the word the right-click selected.
  if (hasTextSelection()) window.getSelection()?.removeAllRanges()
  if (annoEl) {
    const id = Number(annoEl.dataset.anno)
    const ids = selectionAtRightDown
    if (ids.length > 1 && ids.includes(id)) {
      selectIds(ids)
      return show({ kind: "items", x: e.clientX, y: e.clientY, ctx: { ids } })
    }
    select(id)
    return show({ kind: "item", x: e.clientX, y: e.clientY, ctx: { ids: [id] } })
  }
  const page = Number(pageEl!.dataset.page)
  const r = pageEl!.getBoundingClientRect()
  const p = t.pages[page]
  const at = { page, x: Math.min(Math.max((e.clientX - r.left) / t.scale, 0), p.w), y: Math.min(Math.max((e.clientY - r.top) / t.scale, 0), p.h) }
  if (getState().pdfImage) setState({ pdfImage: null })
  select(null)
  // A little room around a blank's line, as a click would allow.
  const blank = blanks?.find((b) => b.page === page && at.x >= b.x0 - 2 && at.x <= b.x1 + 2 && at.y >= b.y0 - 4 && at.y <= b.y1 + 4)
  show({ kind: blank ? "blank" : "page", x: e.clientX, y: e.clientY, ctx: { ids: [], at, blank } })
}

const shortcut = (keys?: string) => (keys && !keys.includes("|") && !keys.includes("@") ? keys.replace(/ /g, "") : null)

/** The right-click menu itself. One for the whole document view. */
export function PageMenu() {
  const isOpen = useSyncExternalStore(subscribe, () => open)
  const t = useSyncExternalStore(subscribe, () => target)
  // Labels for "Save as detail" can arrive a moment after the menu opens.
  const [, bump] = useState(0)
  useEffect(() => onLayout(() => bump((n) => n + 1)), [])
  useEffect(() => {
    const tab = activeTab()
    if (isOpen && tab) ensureLayout(tab.pages)
  }, [isOpen])

  // While it fades out, the menu keeps what it showed: the command may have changed the selection.
  let live: { ctx: CommandContext; entries: (Command | null)[] } | null = null
  if (isOpen && t) {
    const ctx = contextNow("menu", t.ctx)
    live = { ctx, entries: menuEntries(t.kind, ctx) }
  }
  const key = live && t ? `${t.kind}:${t.x},${t.y}:` + live.entries.map((x) => x?.id ?? "-").join(",") : ""
  const [held, setHeld] = useState<{ key: string; menu: NonNullable<typeof live> } | null>(null)
  if (live && held?.key !== key) setHeld({ key, menu: live })
  const shown = live ?? held?.menu ?? null

  const close = closePageMenu
  const run = (cmd: Command) => {
    const ctx = shown!.ctx
    close()
    // After the menu has let go of focus, so a text item or file panel it opens starts clean.
    requestAnimationFrame(() => void runCommand(cmd, contextNow("menu", { ids: ctx.ids, at: ctx.at, blank: ctx.blank })))
  }

  const point = t ? { x: t.x, y: t.y } : { x: 0, y: 0 }
  const anchor = { getBoundingClientRect: () => DOMRect.fromRect({ x: point.x, y: point.y, width: 0, height: 0 }) }

  return (
    <MenuPrimitive.Root
      open={isOpen && !!shown?.entries.length}
      onOpenChange={(o) => {
        if (!o) close()
      }}
      onOpenChangeComplete={(o) => {
        if (!o) setHeld(null)
      }}
    >
      <MenuPrimitive.Portal>
        <MenuPrimitive.Positioner className="isolate z-50 outline-none" anchor={anchor} side="right" align="start" sideOffset={2}>
          <MenuPrimitive.Popup
            // Focus stays where the command puts it (a text item to edit), not where it was before.
            finalFocus={false}
            data-slot="context-menu-content"
            data-page-menu={t?.kind}
            className="popup-motion z-50 max-h-(--available-height) min-w-48 overflow-x-hidden overflow-y-auto rounded-lg bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-none"
          >
            {shown?.entries.map((cmd, i) =>
              cmd ? (
                <DropdownMenuItem
                  key={cmd.id}
                  data-command={cmd.id}
                  data-panel={cmd.panel}
                  variant={cmd.destructive ? "destructive" : "default"}
                  onClick={() => run(cmd)}
                >
                  {cmd.icon ? <cmd.icon /> : null}
                  {cmd.label}
                  {shortcut(cmd.keys) ? <DropdownMenuShortcut>{shortcut(cmd.keys)}</DropdownMenuShortcut> : null}
                </DropdownMenuItem>
              ) : (
                <DropdownMenuSeparator key={"sep" + i} />
              )
            )}
          </MenuPrimitive.Popup>
        </MenuPrimitive.Positioner>
      </MenuPrimitive.Portal>
    </MenuPrimitive.Root>
  )
}
