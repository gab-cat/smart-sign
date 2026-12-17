import { ChevronDownIcon, DownloadIcon, FileTextIcon, ImagesIcon, LayoutGridIcon, PenLineIcon, PencilIcon, ScissorsIcon, ShrinkIcon, TextCursorInputIcon } from "lucide-react"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Spinner } from "@/components/ui/spinner"
import { Tip } from "@/components/tip"
import { baseName, cleanFileName, outputName } from "@/lib/signature"
import type { Tab } from "@/lib/types"
import { saveActive, setView, smartFill } from "@/state/docs"
import { setState, updateTab, useApp } from "@/state/store"
import { runTool } from "@/state/tools"

function RenameButton({ tab }: { tab: Tab }) {
  const open = useApp((s) => s.renameOpen)
  const [value, setValue] = useState("")
  const title = tab.outName ? baseName(tab.outName) : baseName(tab.name)

  const commit = (v: string) => {
    const clean = cleanFileName(v)
    const out = !clean || clean === cleanFileName(baseName(tab.name)) ? null : clean + ".pdf"
    if (out !== tab.outName) updateTab(tab.id, { outName: out })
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
      <Tip label={`Saves as ${outputName(tab)}`}>
        <PopoverTrigger
          render={<Button variant="ghost" className="group/name max-w-[min(360px,40%)] min-w-0 justify-start gap-1.5 px-2 font-semibold" />}
        >
          <span className="truncate">{title}</span>
          <PencilIcon className="size-3.5 opacity-0 transition-opacity group-hover/name:opacity-100 group-aria-expanded/name:opacity-100" />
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
          <Label htmlFor="rename-input">Name of the saved copy</Label>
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
          <p className="truncate text-xs">Saves as {outputName(tab, value)}</p>
          <div className="flex justify-end gap-2 pt-1">
            {tab.outName ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  updateTab(tab.id, { outName: null })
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

function ViewSwitch({ tab }: { tab: Tab }) {
  const opts = [
    ["sign", "Sign", PenLineIcon],
    ["pages", "Pages", LayoutGridIcon],
  ] as const
  return (
    <div role="radiogroup" aria-label="View" className="flex rounded-lg border bg-card p-0.5">
      {opts.map(([v, label, Icon]) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={tab.view === v}
          onClick={() => setView(v)}
          className="flex h-6 items-center gap-1.5 rounded-md px-2 text-sm font-medium outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring aria-checked:bg-brand-soft"
        >
          <Icon className="size-3.5" />
          {label}
        </button>
      ))}
    </div>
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
      <Button variant="outline" className="w-[128px]" disabled={filling} aria-busy={filling} onClick={smartFill}>
        {filling ? <Spinner /> : <TextCursorInputIcon />}
        {filling ? "Smart Filling" : "Smart Fill"}
      </Button>
    </Tip>
  )
}

function SaveButton() {
  const saving = useApp((s) => s.saving)
  return (
    <div className="flex">
      <Tip label="Save signed PDF" keys="⌘ S">
        <Button className="w-[88px] rounded-r-none" disabled={saving} aria-busy={saving} onClick={saveActive}>
          {saving ? <Spinner /> : <DownloadIcon />}
          {saving ? "Saving" : "Save"}
        </Button>
      </Tip>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<Button className="rounded-l-none border-l border-l-white/20 px-1.5" aria-label="More ways to save" />}
        >
          <ChevronDownIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuItem onClick={saveActive}>
            <DownloadIcon />
            Save signed PDF
            <DropdownMenuShortcut>⌘S</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => runTool("compress")}>
            <ShrinkIcon />
            Save a compressed copy…
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => runTool("split")}>
            <ScissorsIcon />
            Split into files…
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => runTool("images")}>
            <ImagesIcon />
            Save pages as images…
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => runTool("text")}>
            <FileTextIcon />
            Save text…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

export function DocToolbar({ tab }: { tab: Tab }) {
  return (
    <div className="flex h-11 shrink-0 items-center gap-2 border-b px-2">
      <RenameButton tab={tab} />
      <ViewSwitch tab={tab} />
      <span className="flex-1" />
      <SmartFillButton />
      <SaveButton />
    </div>
  )
}
