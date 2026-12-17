import {
  AlignLeftIcon,
  BriefcaseIcon,
  Building2Icon,
  CalendarIcon,
  CheckIcon,
  FolderOpenIcon,
  HashIcon,
  KeyboardIcon,
  MailIcon,
  MapPinIcon,
  MonitorIcon,
  MoonIcon,
  PencilIcon,
  PhoneIcon,
  PlusIcon,
  RefreshCwIcon,
  SunIcon,
  TypeIcon,
  UserIcon,
  XIcon,
} from "lucide-react"
import { createElement, useState, type ReactNode } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Kbd } from "@/components/ui/kbd"
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { Toggle } from "@/components/ui/toggle"
import { SlotTiles } from "@/components/slot-tiles"
import { StyleControls } from "@/components/style-controls"
import { Tip } from "@/components/tip"
import { ToolsMenu } from "@/components/tools-menu"
import { formatDate } from "@/lib/constants"
import { callNative } from "@/lib/native"
import type { Theme } from "@/lib/types"
import { cn } from "@/lib/utils"
import { openDialog, placeDate, placeDetail, placeSlot, toggleMode } from "@/state/docs"
import { changeStyle, openSetDialog, selectSet } from "@/state/sets"
import { activeSet, activeTab, setState, useApp } from "@/state/store"
import { applyTheme } from "@/state/theme"

const NEW_SET = "__new"

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2 pt-4">
      <div className="flex h-6 items-center justify-between">
        <h2 className="text-xs font-semibold">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  )
}

function IconAction({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <Tip label={label}>
      <Button variant="ghost" size="icon-xs" aria-label={label} onClick={onClick}>
        {children}
      </Button>
    </Tip>
  )
}

export function detailIcon(key: string) {
  const k = key.toLowerCase()
  if (/\bdate\b|birth/.test(k)) return CalendarIcon
  if (/e-?mail/.test(k)) return MailIcon
  if (/phone|mobile|cell|\btel\b/.test(k)) return PhoneIcon
  if (/address|street|city|zip|postal/.test(k)) return MapPinIcon
  if (/company|organi[sz]ation|employer|business|firm/.test(k)) return Building2Icon
  if (/title|position|role|job|designation/.test(k)) return BriefcaseIcon
  if (/\bno\b|number|\bid\b|#/.test(k)) return HashIcon
  if (/name/.test(k)) return UserIcon
  return AlignLeftIcon
}

function SetPicker() {
  const sets = useApp((s) => s.sets)
  const activeSetId = useApp((s) => s.activeSetId)
  return (
    <Select
      value={activeSetId}
      items={[...sets.map((s) => ({ value: s.id, label: s.name })), { value: NEW_SET, label: "New set…" }]}
      onValueChange={(v) => {
        if (v === NEW_SET) openSetDialog(null)
        else if (v) selectSet(String(v))
      }}
    >
      <SelectTrigger aria-label="Signature set" className="h-8 w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false}>
        {sets.map((s) => (
          <SelectItem key={s.id} value={s.id}>
            <span className="truncate">{s.name}</span>
          </SelectItem>
        ))}
        <SelectSeparator />
        <SelectItem value={NEW_SET}>
          <PlusIcon />
          New set…
        </SelectItem>
      </SelectContent>
    </Select>
  )
}

function SignatureSection() {
  const set = useApp(activeSet)
  const mode = useApp((s) => s.mode)
  return (
    <Section title="Signatures" action={<IconAction label="Edit set" onClick={() => openSetDialog(set.id)}><PencilIcon /></IconAction>}>
      <SetPicker />
      <SlotTiles
        signature={set.signature}
        initials={set.initials}
        into="active"
        activeSlot={mode?.type === "sig" ? mode.slot : null}
        onPick={placeSlot}
        onEdit={(slot) => setState({ draw: { slot, into: "active" } })}
      />
    </Section>
  )
}

function DetailRow({ label, value, modeId, n, keys, onClick }: { label: string; value: string; modeId: string; n: number; keys?: string; onClick: () => void }) {
  const active = useApp((s) => s.mode?.id === modeId)
  return (
    <Tip label={`Place ${label.toLowerCase()}`} keys={keys} side="right">
      <button
        type="button"
        data-active={active ? "" : undefined}
        onClick={onClick}
        style={{ "--i": n } as React.CSSProperties}
        className="enter flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-left outline-none transition-colors hover:bg-accent active:bg-press focus-visible:bg-accent data-[active]:bg-brand-soft"
      >
        {createElement(detailIcon(label), { className: "size-4 shrink-0" })}
        <span className="min-w-0 flex-1 truncate">{value}</span>
        <span className="max-w-[40%] shrink-0 truncate text-xs text-muted-foreground">{label}</span>
      </button>
    </Tip>
  )
}

function DetailsSection() {
  const set = useApp(activeSet)
  const filled = set.details.filter((d) => d.key.trim() && d.value.trim())
  return (
    <Section title="Details" action={<IconAction label="Edit details" onClick={() => openSetDialog(set.id, "details")}><PencilIcon /></IconAction>}>
      <div className="-mx-2 flex flex-col" key={set.id}>
        {!filled.length ? (
          <button
            type="button"
            onClick={() => openSetDialog(set.id, "details")}
            className="enter flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-left outline-none hover:bg-accent active:bg-press focus-visible:bg-accent"
          >
            <PlusIcon className="size-4" />
            Add your name and email
          </button>
        ) : null}
        {filled.map((d, i) => (
          <DetailRow key={i} n={i} label={d.key.trim()} value={d.value.trim()} modeId={`detail:${i}`} onClick={() => placeDetail(d.key.trim(), d.value.trim(), `detail:${i}`)} />
        ))}
        <DetailRow n={filled.length + 1} label="Date" value={formatDate(set.dateFormat)} modeId="detail:date" keys="D" onClick={placeDate} />
      </div>
    </Section>
  )
}

function TextSection() {
  const set = useApp(activeSet)
  const mode = useApp((s) => s.mode)
  const selected = useApp((s) => {
    const t = activeTab(s)
    return t && s.selected != null ? t.annos.find((a) => a.id === s.selected) || null : null
  })
  const style =
    selected?.type === "text"
      ? selected
      : selected?.type === "mark"
        ? { ...set.style, color: selected.color }
        : set.style
  const title = selected?.type === "text" ? "Selected text" : selected?.type === "mark" ? "Selected mark" : "Text and marks"
  const needDoc = (fn: () => void) => () => {
    if (!activeTab()) {
      toast("Open a PDF first.")
      return
    }
    fn()
  }
  return (
    <Section title={title}>
      <div className="flex gap-2">
        <Tip label="Add text" keys="T">
          <Toggle
            variant="outline"
            pressed={mode?.id === "text"}
            onPressedChange={needDoc(() => toggleMode({ id: "text", type: "text" }))}
            className="h-8 flex-1 justify-center gap-2 bg-card data-[pressed]:bg-brand-soft"
          >
            <TypeIcon />
            Text
          </Toggle>
        </Tip>
        <Tip label="Checkmark" keys="C">
          <Toggle
            variant="outline"
            aria-label="Add checkmark"
            pressed={mode?.id === "mark:check"}
            onPressedChange={needDoc(() => toggleMode({ id: "mark:check", type: "mark", kind: "check" }))}
            className="size-8 bg-card data-[pressed]:bg-brand-soft"
          >
            <CheckIcon />
          </Toggle>
        </Tip>
        <Tip label="Cross" keys="X">
          <Toggle
            variant="outline"
            aria-label="Add cross"
            pressed={mode?.id === "mark:cross"}
            onPressedChange={needDoc(() => toggleMode({ id: "mark:cross", type: "mark", kind: "cross" }))}
            className="size-8 bg-card data-[pressed]:bg-brand-soft"
          >
            <XIcon />
          </Toggle>
        </Tip>
      </div>
      <StyleControls value={style} onChange={changeStyle} />
    </Section>
  )
}

function ThemeSwitch() {
  const theme = useApp((s) => s.theme)
  const opts: [Theme, string, typeof SunIcon][] = [
    ["system", "Match system", MonitorIcon],
    ["light", "Light", SunIcon],
    ["dark", "Dark", MoonIcon],
  ]
  return (
    <div role="radiogroup" aria-label="Appearance" className="flex rounded-lg border bg-card p-0.5">
      {opts.map(([v, label, Icon]) => (
        <Tip key={v} label={label} side="top">
          <button
            type="button"
            role="radio"
            aria-checked={theme === v}
            aria-label={label}
            onClick={() => applyTheme(v, true)}
            className="grid h-6 w-7 place-items-center rounded-md outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring aria-checked:bg-brand-soft"
          >
            <Icon className="size-3.5" />
          </button>
        </Tip>
      ))}
    </div>
  )
}

function UpdateRow() {
  const version = useApp((s) => s.updateVersion)
  const [busy, setBusy] = useState(false)
  if (!version) return null
  return (
    <Button
      variant="outline"
      className="enter w-full justify-start"
      disabled={busy}
      onClick={async () => {
        setBusy(true)
        // The app asks about unsaved changes first. If it is still running afterwards, nothing happened.
        try {
          await callNative("installUpdate")
        } catch {
          /* still running */
        }
        setBusy(false)
      }}
    >
      {busy ? <Spinner /> : <RefreshCwIcon />}
      {busy ? "Restarting" : `Restart to update to ${version}`}
    </Button>
  )
}

export function Sidebar() {
  return (
    <aside className="flex w-[280px] shrink-0 flex-col">
      <div data-drag className="flex h-10 shrink-0 items-center justify-end gap-0.5 pr-2.5 pl-[82px]">
        <ToolsMenu />
        <Tip label="Open" keys="⌘ O">
          <Button variant="ghost" size="icon-sm" aria-label="Open" onClick={openDialog}>
            <FolderOpenIcon />
          </Button>
        </Tip>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3.5 pb-5">
        <SignatureSection />
        <DetailsSection />
        <TextSection />
      </div>
      <footer className="flex shrink-0 flex-col gap-2 border-t px-3.5 py-2.5">
        <UpdateRow />
        <div className="flex items-center justify-between">
          <Tip label="Keyboard shortcuts" keys="?" side="top">
            <Button variant="ghost" size="sm" className="-ml-1.5 gap-2" onClick={() => setState({ keysOpen: true })}>
              <KeyboardIcon />
              Shortcuts
              <Kbd className={cn("ml-0.5")}>?</Kbd>
            </Button>
          </Tip>
          <ThemeSwitch />
        </div>
      </footer>
    </aside>
  )
}
