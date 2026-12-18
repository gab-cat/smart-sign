import { ContextMenu } from "@base-ui/react/context-menu"
import {
  TextAlignCenterIcon,
  TextAlignRightIcon,
  CheckIcon,
  CaretDownIcon,
  DownloadSimpleIcon,
  FileTextIcon,
  ImagesIcon,
  SquaresFourIcon,
  PenNibIcon,
  PencilSimpleIcon,
  ScissorsIcon,
  ArrowsInIcon,
  TextboxIcon,
  LockIcon,
  ExportIcon,
} from "@phosphor-icons/react"
import { useLayoutEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Spinner } from "@/components/ui/spinner"
import { BlankCount, ExportTip } from "@/components/blank-count"
import { SaveStatus } from "@/components/save-status"
import { Tip } from "@/components/tip"
import { save } from "@/lib/persist"
import { baseName, cleanFileName, docName, outputName } from "@/lib/signature"
import type { Tab } from "@/lib/types"
import { capturePointer } from "@/lib/utils"
import { exportActive, setView, smartFill } from "@/state/docs"
import { ExportPasswordDialog } from "@/components/export-password-dialog"
import { isNative } from "@/lib/native"
import { exportWithPassword, shareActive } from "@/state/docs"
import { getState, setState, updateTab, useApp } from "@/state/store"
import { runTool } from "@/state/tools"

function RenameButton({ tab }: { tab: Tab }) {
  const open = useApp((s) => s.renameOpen)
  const [value, setValue] = useState("")
  const title = docName(tab)

  const commit = (v: string) => {
    const clean = cleanFileName(v)
    const out = !clean || clean === cleanFileName(baseName(tab.name)) ? null : clean + ".pdf"
    // The name is the document's own, in its tab and in Files, and it saves like any other change.
    // The original file keeps its name.
    if (out !== tab.outName) updateTab(tab.id, { outName: out, dirty: true })
  }

  return (
    <Popover
      open={open}
      onOpenChange={(o, details) => {
        if (o) setValue(title)
        else if (details?.reason !== "escape-key") commit(value)
        setState({ renameOpen: o })
      }}
    >
      {/* The name takes whatever room the bar has left. Hover or keyboard focus shows it in full. */}
      <Tip
        label={
          <span className="flex flex-col gap-0.5 [overflow-wrap:anywhere]">
            <span>{title}</span>
            <span className="font-normal opacity-80">Exports as {outputName(tab)}</span>
          </span>
        }
      >
        <PopoverTrigger
          render={<Button variant="ghost" aria-label={`Rename ${title}`} className="group/name max-w-full min-w-0 shrink justify-start gap-1.5 px-2 font-semibold" />}
        >
          <span className="truncate">{title}</span>
          <PencilSimpleIcon className="size-3.5 opacity-0 transition-opacity group-hover/name:opacity-100 group-aria-expanded/name:opacity-100" />
        </PopoverTrigger>
      </Tip>
      <PopoverContent align="start" className="w-80 gap-2 p-3">
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            commit(value)
            setState({ renameOpen: false })
          }}
        >
          <Label htmlFor="rename-input">Name</Label>
          <Input
            id="rename-input"
            autoFocus
            spellCheck={false}
            autoComplete="off"
            value={value}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => setValue(e.target.value)}
            className="h-8"
          />
          <p className="truncate text-xs">Exports as {outputName(tab, value)}</p>
          <div className="flex justify-end gap-2 pt-1">
            {tab.outName ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  updateTab(tab.id, { outName: null, dirty: true })
                  setState({ renameOpen: false })
                }}
              >
                Use original name
              </Button>
            ) : null}
            <Button type="submit" size="sm">
              Done
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  )
}

type SwitchAt = "middle" | "right"

/** Where the switch was on screen before it moved, so it can glide to its new place. */
let glideFrom: DOMRect | null = null
const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches

export function placeSwitch(at: SwitchAt, from: DOMRect | null) {
  if (getState().switchAt === at) return
  glideFrom = from
  setState({ switchAt: at })
  save("switchAt", at)
}

/**
 * Sign or Pages. It sits in the middle of the bar; drag it to the right (or use its right-click
 * menu) to keep it next to Smart Fill instead.
 */
function ViewSwitch({ tab, at }: { tab: Tab; at: SwitchAt }) {
  const el = useRef<HTMLDivElement>(null)
  const [dragging, setDragging] = useState(false)
  const moved = useRef(false)

  // Glide from where it was to where it now sits.
  useLayoutEffect(() => {
    const from = glideFrom
    glideFrom = null
    const node = el.current
    if (!from || !node || reduced()) return
    const to = node.getBoundingClientRect()
    const dx = from.left - to.left
    if (Math.abs(dx) < 1) return
    node.animate([{ transform: `translateX(${dx}px)` }, { transform: "none" }], { duration: 260, easing: "cubic-bezier(0.2, 0.7, 0.2, 1)" })
  }, [at])

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    const node = el.current!
    const bar = node.closest<HTMLElement>("[data-doc-toolbar]")!
    const startX = e.clientX
    const pointer = e.pointerId
    moved.current = false
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - startX
      if (!moved.current && Math.abs(dx) < 6) return
      if (!moved.current) {
        moved.current = true
        capturePointer(node, pointer)
        setDragging(true)
      }
      node.style.transform = `translateX(${dx}px)`
    }
    const up = () => {
      node.removeEventListener("pointermove", move)
      node.removeEventListener("pointerup", up)
      node.removeEventListener("pointercancel", up)
      if (!moved.current) return
      const r = node.getBoundingClientRect()
      const b = bar.getBoundingClientRect()
      node.style.transform = ""
      setDragging(false)
      const target: SwitchAt = r.left + r.width / 2 > b.left + b.width * 0.62 ? "right" : "middle"
      if (target === at) {
        if (!reduced()) node.animate([{ transform: `translateX(${r.left - node.getBoundingClientRect().left}px)` }, { transform: "none" }], { duration: 220, easing: "cubic-bezier(0.2, 0.7, 0.2, 1)" })
      } else placeSwitch(target, r)
    }
    node.addEventListener("pointermove", move)
    node.addEventListener("pointerup", up)
    node.addEventListener("pointercancel", up)
  }

  const opts = [
    ["sign", "Sign", "Place signatures, text and marks", PenNibIcon],
    ["pages", "Pages", "Reorder, turn and delete pages", SquaresFourIcon],
  ] as const
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger
        ref={el}
        role="radiogroup"
        aria-label="View"
        data-dragging={dragging ? "" : undefined}
        onPointerDown={onPointerDown}
        // A drag that moved the switch is not a click on Sign or Pages.
        onClickCapture={(e) => {
          if (moved.current) {
            e.stopPropagation()
            e.preventDefault()
            moved.current = false
          }
        }}
        className="relative z-10 flex touch-none rounded-lg border bg-card p-0.5 transition-[box-shadow,background-color] data-[dragging]:cursor-grabbing data-[dragging]:bg-popover data-[dragging]:ring-2 data-[dragging]:ring-ring/40"
      >
        {opts.map(([v, label, tip, Icon]) => (
          <Tip key={v} label={tip}>
            <button
              type="button"
              role="radio"
              aria-checked={tab.view === v}
              aria-label={label}
              onClick={() => setView(v)}
              className="flex h-6 items-center gap-1.5 rounded-md px-2 text-sm font-medium outline-none transition-colors hover:bg-accent active:bg-press focus-visible:ring-2 focus-visible:ring-ring aria-checked:bg-brand-soft"
            >
              <Icon className="size-3.5" />
              {/* In a narrow window the switch keeps only its icons, so the document's name has room. */}
              <span className="@max-[600px]/bar:hidden">{label}</span>
            </button>
          </Tip>
        ))}
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Positioner className="isolate z-50 outline-none">
          <ContextMenu.Popup className="popup-motion z-50 min-w-44 rounded-lg bg-popover p-1 text-popover-foreground ring-1 ring-foreground/10 outline-none">
            {(
              [
                ["middle", "In the middle", TextAlignCenterIcon],
                ["right", "On the right", TextAlignRightIcon],
              ] as const
            ).map(([v, label, Icon]) => (
              <DropdownMenuItem key={v} onClick={() => placeSwitch(v, el.current?.getBoundingClientRect() || null)}>
                <Icon />
                {label}
                {at === v ? <CheckIcon className="ml-auto" /> : null}
              </DropdownMenuItem>
            ))}
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}

function SmartFillButton() {
  const filling = useApp((s) => s.filling)
  const ai = useApp((s) => s.aiState)
  const label =
    ai === "appleIntelligenceNotEnabled"
      ? "Places your details where this document asks for them. Turn on Apple Intelligence in System Settings to find more kinds of fields."
      : "Places your details where this document asks for them"
  return (
    <Tip label={label} keys="⇧ ⌘ F">
      <Button data-tour="smartfill" variant="outline" className="w-[128px]" disabled={filling} aria-busy={filling} onClick={smartFill}>
        {filling ? <Spinner /> : <TextboxIcon />}
        {filling ? "Smart Filling" : "Smart Fill"}
      </Button>
    </Tip>
  )
}

function ExportButton() {
  const exporting = useApp((s) => s.exporting)
  return (
    <div className="flex">
      <Tip label={<ExportTip />} keys="⌘ E">
        <Button className="w-[96px] rounded-r-none" disabled={exporting} aria-busy={exporting} data-panel="save" onClick={exportActive}>
          {exporting ? <Spinner /> : <DownloadSimpleIcon />}
          {exporting ? "Exporting" : "Export"}
        </Button>
      </Tip>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<Button className="rounded-l-none border-l border-l-white/20 px-1.5" aria-label="More ways to export" />}
        >
          <CaretDownIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuItem data-panel="save" onClick={exportActive}>
            <DownloadSimpleIcon />
            Signed PDF
            <DropdownMenuShortcut>⌘E</DropdownMenuShortcut>
          </DropdownMenuItem>
          {isNative ? (
            <>
              <DropdownMenuItem onClick={exportWithPassword}>
                <LockIcon />
                With a password…
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => shareActive()}>
                <ExportIcon />
                Share…
              </DropdownMenuItem>
            </>
          ) : null}
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => runTool("compress")}>
            <ArrowsInIcon />
            A compressed copy…
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => runTool("split")}>
            <ScissorsIcon />
            Split into files…
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => runTool("images")}>
            <ImagesIcon />
            Pages as images…
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => runTool("text")}>
            <FileTextIcon />
            Text only…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {isNative ? <ExportPasswordDialog /> : null}
    </div>
  )
}

export function DocToolbar({ tab }: { tab: Tab }) {
  const at = useApp((s) => s.switchAt)
  return (
    <div data-doc-toolbar className="@container/bar shrink-0 border-b">
      <div className="grid h-11 grid-cols-[minmax(0,1fr)_auto_minmax(max-content,1fr)] items-center gap-2 px-2">
        <div className="flex min-w-0 items-center gap-1">
          <RenameButton tab={tab} />
          <SaveStatus tab={tab} />
        </div>
        <div className="flex justify-center">{at === "middle" ? <ViewSwitch tab={tab} at={at} /> : null}</div>
        <div className="flex items-center justify-end gap-2">
          {at === "right" ? <ViewSwitch tab={tab} at={at} /> : null}
          <BlankCount tab={tab} />
          <SmartFillButton />
          <div data-tour="export" className="flex items-center">
            <ExportButton />
          </div>
        </div>
      </div>
    </div>
  )
}
