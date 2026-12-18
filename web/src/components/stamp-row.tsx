import { PlusIcon, TrashIcon } from "@phosphor-icons/react"
import { useState } from "react"
import { toast } from "sonner"
import { StampSvg } from "@/components/anno-view"
import { Tip } from "@/components/tip"
import { Button } from "@/components/ui/button"
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@/components/ui/context-menu"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover"
import { Switch } from "@/components/ui/switch"
import { Toggle } from "@/components/ui/toggle"
import { formatDate } from "@/lib/constants"
import { cleanStampWord, MAX_CUSTOM_STAMPS, STAMP_WORD_MAX, STAMPS, stampTip } from "@/lib/stamps"
import type { Mode } from "@/lib/types"
import { dragToPlace } from "@/state/drag"
import { toggleMode } from "@/state/docs"
import { addStamp, removeStamp, stampProblem } from "@/state/stamps"
import { activeSet, activeTab, setState, useApp } from "@/state/store"

const FULL_TIP = "Six custom stamps is the limit. Right-click one to remove it."

const needDoc = (fn: () => void) => () => {
  if (!activeTab()) {
    toast("Open a PDF first.")
    return
  }
  fn()
}

function StampButton({ label, dated, tip, custom, n }: { label: string; dated: boolean; tip: string; custom: boolean; n: number }) {
  const on = useApp((s) => s.mode?.id === "stamp:" + label)
  const mode: Mode = { id: "stamp:" + label, type: "stamp", label, dated }
  const toggle = (
    <Toggle
      variant="outline"
      pressed={on}
      data-stamp={label}
      data-custom={custom ? "" : undefined}
      onPressedChange={needDoc(() => toggleMode(mode))}
      onPointerDown={(e) => e.button === 0 && dragToPlace(e, () => mode)}
      style={custom ? ({ "--i": n } as React.CSSProperties) : undefined}
      className={
        "h-8 min-w-0 justify-center bg-card px-2 text-xs font-medium data-[pressed]:bg-brand-soft" + (custom ? " enter" : "")
      }
    >
      <span className="truncate">{label}</span>
    </Toggle>
  )
  if (!custom) return <Tip label={tip}>{toggle}</Tip>
  // A custom stamp is removed from its own right-click menu.
  return (
    <ContextMenu>
      <Tip label={tip}>
        <ContextMenuTrigger render={toggle} />
      </Tip>
      <ContextMenuContent className="min-w-40">
        <DropdownMenuItem variant="destructive" onClick={() => removeStamp(label)}>
          <TrashIcon />
          Remove stamp
        </DropdownMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}

/** The plus at the end of the Stamps row, and its popover for a new stamp. */
function NewStamp() {
  const open = useApp((s) => s.newStamp)
  const full = useApp((s) => s.customStamps.length >= MAX_CUSTOM_STAMPS)
  const color = useApp((s) => activeSet(s).style.color)
  const dateFormat = useApp((s) => activeSet(s).dateFormat)
  const [word, setWord] = useState("")
  const [dated, setDated] = useState(false)
  const label = cleanStampWord(word)
  const problem = useApp(() => stampProblem(word))
  const setOpen = (o: boolean) => {
    if (o && full) return
    // Each opening starts empty; closing keeps the words in place while it fades.
    if (o) {
      setWord("")
      setDated(false)
    }
    setState({ newStamp: o })
  }
  const submit = () => {
    if (!label || problem) return
    if (addStamp(label, dated)) toast(`Added the ${label} stamp.`)
  }
  return (
    <Popover open={open && !full} onOpenChange={setOpen}>
      <Tip label={full ? FULL_TIP : "New stamp"}>
        <PopoverTrigger
          render={
            <Button
              variant="outline"
              aria-label="New stamp"
              aria-disabled={full || undefined}
              data-new-stamp
              className="h-8 w-full bg-card px-0 aria-disabled:cursor-default aria-disabled:opacity-50 aria-disabled:hover:bg-card aria-expanded:bg-accent"
            />
          }
        >
          <PlusIcon />
        </PopoverTrigger>
      </Tip>
      <PopoverContent side="right" align="start" sideOffset={8} className="w-64 gap-3 p-3">
        <PopoverTitle>New stamp</PopoverTitle>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            submit()
          }}
        >
          <div className="flex flex-col gap-1">
            <Input
              autoFocus
              aria-label="Stamp word"
              aria-invalid={!!problem || undefined}
              placeholder="Word"
              spellCheck={false}
              autoComplete="off"
              maxLength={STAMP_WORD_MAX}
              value={word}
              onChange={(e) => setWord(e.target.value)}
              className="h-8"
            />
            {/* The line is always there, so a message doesn't push the rest down. */}
            <p aria-live="polite" className="h-4 truncate text-xs text-destructive">
              {problem}
            </p>
          </div>
          <label className="flex cursor-pointer items-center justify-between gap-3 text-sm">
            With today’s date
            <Switch checked={dated} onCheckedChange={setDated} aria-label="With today’s date" />
          </label>
          <div className="grid h-14 place-items-center rounded-md border bg-card px-3" aria-hidden>
            {label ? (
              <div className="h-9 max-w-full" style={{ color }}>
                <StampPreview label={label} date={dated ? formatDate(dateFormat) : undefined} />
              </div>
            ) : (
              <span className="text-xs text-muted-foreground">Type a word</span>
            )}
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={!label || !!problem}>
              Add stamp
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  )
}

/** The stamp as it will print, fitted inside the preview box. */
function StampPreview({ label, date }: { label: string; date?: string }) {
  return (
    <div className="h-full max-w-[13rem] [&_svg]:h-full [&_svg]:w-auto [&_svg]:max-w-full">
      <StampSvg label={label} date={date} />
    </div>
  )
}

/** The built-in stamps, then the person's own, then the plus. Three to a row, so nothing resizes as stamps come and go. */
export function StampRow() {
  const custom = useApp((s) => s.customStamps)
  return (
    <div className="grid grid-cols-3 gap-1.5">
      {STAMPS.map((st, i) => (
        <StampButton key={st.label} label={st.label} dated={st.dated} tip={st.tip} custom={false} n={i} />
      ))}
      {custom.map((st, i) => (
        <StampButton key={st.label} label={st.label} dated={st.dated} tip={stampTip(st)} custom n={i} />
      ))}
      <NewStamp />
    </div>
  )
}
