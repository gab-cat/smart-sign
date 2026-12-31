import { Collapsible } from "@base-ui/react/collapsible"
import { NightSky } from "@/components/night-sky"
import {
  TextAlignLeftIcon,
  ArrowUpRightIcon,
  BriefcaseIcon,
  BuildingsIcon,
  CalendarBlankIcon,
  CheckIcon,
  CaretDownIcon,
  CaretRightIcon,
  CircleIcon,
  HashIcon,
  ImageIcon,
  KeyboardIcon,
  EnvelopeSimpleIcon,
  MapPinIcon,
  PencilSimpleIcon,
  PhoneIcon,
  PlusIcon,
  ArrowsClockwiseIcon,
  SlidersHorizontalIcon,
  LineSegmentIcon,
  SignatureIcon,
  SquareIcon,
  StampIcon,
  TextTIcon,
  UserIcon,
  IdentificationCardIcon,
  XIcon,
} from "@phosphor-icons/react"
import { createElement, useState, type ReactNode } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { SearchButton } from "@/components/search-button"
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { Toggle } from "@/components/ui/toggle"
import { SlotTiles } from "@/components/slot-tiles"
import { StampRow } from "@/components/stamp-row"
import { StyleControls } from "@/components/style-controls"
import { Tip } from "@/components/tip"
import { formatDate, SWATCHES } from "@/lib/constants"
import { callNative } from "@/lib/native"
import { save } from "@/lib/persist"
import { SHAPES, STROKES, isLine } from "@/lib/shapes"
import type { Anno, Mode, ShapeKind } from "@/lib/types"
import { useBusy } from "@/lib/use-busy"
import { cn } from "@/lib/utils"
import { useBlanks } from "@/state/blanks"
import { dismissBlank } from "@/state/finish"
import { blankName, listedBlanks } from "@/lib/autofill"
import { dragToPlace } from "@/state/drag"
import { pickPicture, placeDate, placeDetail, placeSlot, removeAnno, revealBlank, revealItem, setMode, setView, toggleMode } from "@/state/docs"
import { changeShapeStyle, changeStyle, openSetDialog, selectSet, someoneElseSigns } from "@/state/sets"
import { activeSet, activeTab, getState, setState, useApp } from "@/state/store"
import { restyleAnnos, selectIds, selectedIds, toggleSelected } from "@/state/docs"
import type { TextStyle } from "@/lib/types"

const NEW_SET = "__new"
const GUEST = "__guest"

function Section({ title, action, fold, children }: { title: string; action?: ReactNode; fold?: boolean; children: ReactNode }) {
  const shut = useApp((s) => !!s.folded[title])
  if (!fold) {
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
  const toggle = (open: boolean) => {
    const folded = { ...getState().folded, [title]: !open }
    if (open) delete folded[title]
    setState({ folded })
    save("folded", folded)
  }
  // The heading folds the section. The count stays in the heading, so a folded list still says
  // how much is in it.
  return (
    <Collapsible.Root render={<section />} open={!shut} onOpenChange={toggle} className="flex flex-col pt-4">
      <h2 className="flex">
        <Collapsible.Trigger data-keep-view className="group/fold -mx-1.5 flex h-6 flex-1 items-center gap-1 rounded-md px-1.5 text-xs font-semibold outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring active:bg-press">
          {title}
          <CaretRightIcon aria-hidden className="size-3 transition-transform duration-150 group-data-[panel-open]/fold:rotate-90" />
          <span className="ml-auto font-normal">{action}</span>
        </Collapsible.Trigger>
      </h2>
      <Collapsible.Panel className="fold-panel">
        <div className="flex flex-col gap-2 pt-2">{children}</div>
      </Collapsible.Panel>
    </Collapsible.Root>
  )
}

function IconAction({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <Tip label={label}>
      <Button variant="ghost" size="icon-xs" aria-label={label} data-keep-view onClick={onClick}>
        {children}
      </Button>
    </Tip>
  )
}

export function detailIcon(key: string) {
  const k = key.toLowerCase()
  if (/\bdate\b|birth/.test(k)) return CalendarBlankIcon
  if (/e-?mail/.test(k)) return EnvelopeSimpleIcon
  if (/phone|mobile|cell|\btel\b/.test(k)) return PhoneIcon
  if (/address|street|city|zip|postal/.test(k)) return MapPinIcon
  if (/company|organi[sz]ation|employer|business|firm/.test(k)) return BuildingsIcon
  if (/title|position|role|job|designation/.test(k)) return BriefcaseIcon
  if (/\bno\b|number|\bid\b|#/.test(k)) return HashIcon
  if (/name/.test(k)) return UserIcon
  return TextAlignLeftIcon
}

function SetPicker() {
  const sets = useApp((s) => s.sets)
  const activeSetId = useApp((s) => s.activeSetId)
  return (
    <Select
      value={activeSetId}
      items={[...sets.map((s) => ({ value: s.id, label: s.name })), { value: NEW_SET, label: "New set…" }, { value: GUEST, label: "Someone else signs…" }]}
      onValueChange={(v) => {
        if (v === NEW_SET) openSetDialog(null)
        else if (v === GUEST) someoneElseSigns()
        else if (v) selectSet(String(v))
      }}
    >
      <SelectTrigger aria-label="Signature set" data-keep-view className="h-8 w-full bg-card dark:bg-card dark:hover:bg-accent">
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
        <SelectItem value={GUEST}>
          <IdentificationCardIcon />
          Someone else signs…
        </SelectItem>
      </SelectContent>
    </Select>
  )
}

function SignatureSection() {
  const set = useApp(activeSet)
  const mode = useApp((s) => s.mode)
  return (
    <Section title="Signatures" action={<IconAction label="Edit set" onClick={() => openSetDialog(set.id)}><PencilSimpleIcon /></IconAction>}>
      <SetPicker />
      <div data-tour="signature">
      <SlotTiles
        signature={set.signature}
        initials={set.initials}
        into="active"
        activeSlot={mode?.type === "sig" ? mode.slot : null}
        onPick={placeSlot}
        onPress={(e, slot) => dragToPlace(e, () => ({ id: "sig:" + slot, type: "sig", slot }))}
        onEdit={(slot) => setState({ draw: { slot, into: "active" } })}
      />
      </div>
    </Section>
  )
}

function DetailRow({ label, value, modeId, n, keys, onClick }: { label: string; value: string; modeId: string; n: number; keys?: string; onClick: () => void }) {
  const active = useApp((s) => s.mode?.id === modeId)
  const mode: Mode = { id: modeId, type: "text", text: value, label: label.toLowerCase() }
  return (
    <Tip label={`Place ${label.toLowerCase()}`} keys={keys} side="right">
      <button
        type="button"
        data-active={active ? "" : undefined}
        onClick={onClick}
        onPointerDown={(e) => dragToPlace(e, () => mode)}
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
    <Section title="Details" action={<IconAction label="Edit details" onClick={() => openSetDialog(set.id, "details")}><PencilSimpleIcon /></IconAction>}>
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

const SHAPE_ICONS: Record<ShapeKind | "check" | "cross", typeof SquareIcon> = {
  check: CheckIcon,
  cross: XIcon,
  rect: SquareIcon,
  ellipse: CircleIcon,
  line: LineSegmentIcon,
  arrow: ArrowUpRightIcon,
}

const MARK_ITEMS = [
  { kind: "check", name: "Checkmark", key: "C" },
  { kind: "cross", name: "Cross", key: "X" },
] as const

const needDoc = (fn: () => void) => () => {
  if (!activeTab()) {
    toast("Open a PDF first.")
    return
  }
  fn()
}

/** One button for marks and shapes: it shows the one in use (or used last) and opens a menu of them. */
function ShapeMenu() {
  const mode = useApp((s) => s.mode)
  const last = useApp((s) => s.lastShape)
  const active = mode?.type === "shape" || mode?.type === "mark" ? mode.kind : null
  const Icon = SHAPE_ICONS[active || last]
  return (
    <DropdownMenu>
      <Tip label="Checkmarks and shapes">
        <DropdownMenuTrigger
          render={
            <Button
              variant="outline"
              aria-label="Checkmarks and shapes"
              data-pressed={active ? "" : undefined}
              className="h-8 w-14 shrink-0 gap-0.5 bg-card px-0 data-[pressed]:bg-brand-soft aria-expanded:bg-accent data-[pressed]:aria-expanded:bg-brand-soft"
            />
          }
        >
          <Icon />
          <CaretDownIcon className="size-3! opacity-70" />
        </DropdownMenuTrigger>
      </Tip>
      <DropdownMenuContent align="end" className="w-44">
        {MARK_ITEMS.map((m) => {
          const ItemIcon = SHAPE_ICONS[m.kind]
          return (
            <DropdownMenuItem key={m.kind} onClick={needDoc(() => setMode({ id: `mark:${m.kind}`, type: "mark", kind: m.kind }))}>
              <ItemIcon />
              {m.name}
              <DropdownMenuShortcut>{m.key}</DropdownMenuShortcut>
            </DropdownMenuItem>
          )
        })}
        <DropdownMenuSeparator />
        {SHAPES.map((sh) => {
          const ItemIcon = SHAPE_ICONS[sh.kind]
          return (
            <DropdownMenuItem key={sh.kind} onClick={needDoc(() => setMode({ id: `shape:${sh.kind}`, type: "shape", kind: sh.kind }))}>
              <ItemIcon />
              {sh.name}
              <DropdownMenuShortcut>{sh.key}</DropdownMenuShortcut>
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Colour, line width and fill for shapes. */
function ShapeControls({ color, stroke, fill, line }: { color: string; stroke: number; fill: boolean; line: boolean }) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <div role="radiogroup" aria-label="Line width" className="flex flex-1 rounded-lg border bg-card p-0.5">
          {STROKES.map((s) => (
            <Tip key={s.value} label={`${s.name} line`}>
              <button
                type="button"
                role="radio"
                aria-checked={stroke === s.value}
                aria-label={`${s.name} line`}
                onClick={() => changeShapeStyle({ stroke: s.value })}
                className="grid h-6 flex-1 place-items-center rounded-md outline-none transition-colors hover:bg-accent active:bg-press focus-visible:ring-2 focus-visible:ring-ring aria-checked:bg-brand-soft"
              >
                <span className="w-5 rounded-full bg-foreground" style={{ height: Math.max(1, s.value * 0.75) }} />
              </button>
            </Tip>
          ))}
        </div>
        <Tip label={line ? "Lines have no fill" : fill ? "Filled" : "Outline only"}>
          <Toggle
            variant="outline"
            size="sm"
            aria-label="Fill"
            disabled={line}
            pressed={fill && !line}
            onPressedChange={(p) => changeShapeStyle({ fill: p })}
            className="h-7 gap-1.5 bg-card px-2.5 data-[pressed]:bg-brand-soft"
          >
            <span
              className="size-3.5 rounded-[3px] border-[1.5px] border-current"
              style={{ background: fill && !line ? "color-mix(in srgb, currentColor 30%, transparent)" : undefined }}
            />
            Fill
          </Toggle>
        </Tip>
      </div>
      <div className="flex items-center justify-end gap-1.5">
        {SWATCHES.map((s) => {
          const on = s.color.toLowerCase() === color.toLowerCase()
          return (
            <Tip key={s.color} label={s.name}>
              <button
                type="button"
                aria-label={s.name}
                aria-pressed={on}
                onClick={() => changeStyle({ color: s.color })}
                className={cn(
                  "size-5 rounded-full outline-none transition-[box-shadow,transform] hover:scale-110 active:scale-95 focus-visible:ring-2 focus-visible:ring-ring",
                  on ? "ring-2 ring-brand ring-offset-2 ring-offset-background" : "ring-1 ring-black/10 dark:ring-white/30"
                )}
                style={{ background: s.color }}
              />
            </Tip>
          )
        })}
      </div>
    </div>
  )
}

function TextSection() {
  const [picking, pick] = useBusy()
  const set = useApp(activeSet)
  const mode = useApp((s) => s.mode)
  const shapeStyle = useApp((s) => s.shapeStyle)
  const one = useApp((s) => {
    const t = activeTab(s)
    return t && s.selected != null ? t.annos.find((a) => a.id === s.selected) || null : null
  })
  // Several selected: the style shown is the first text item's, and a change goes to all of them.
  const many = useApp((s) => (s.selection.length > 1 ? s.selection.length : 0))
  const firstText = useApp((s) => {
    if (s.selection.length < 2) return null
    const t = activeTab(s)
    return t?.annos.find((a) => a.type === "text" && s.selection.includes(a.id)) || null
  })
  const selected = many ? firstText : one
  const restyle = (patch: Partial<TextStyle>) => (many ? restyleAnnos(selectedIds(), patch) : changeStyle(patch))
  const shapeKind = selected?.type === "shape" ? selected.kind : mode?.type === "shape" ? mode.kind : null
  const style =
    selected?.type === "text"
      ? selected
      : selected?.type === "mark" || selected?.type === "stamp"
        ? { ...set.style, color: selected.color }
        : set.style
  const title = many
    ? `${many} items selected`
    : selected?.type === "text"
      ? "Selected text"
      : selected?.type === "mark"
        ? "Selected mark"
        : selected?.type === "stamp"
          ? "Selected stamp"
        : selected?.type === "shape"
          ? "Selected shape"
          : selected?.type === "image"
            ? "Selected picture"
            : "Add to the page"
  return (
    <Section title={title}>
      <div className="flex gap-1.5">
        <Tip label="Add text" keys="T">
          <Toggle
            variant="outline"
            pressed={mode?.id === "text"}
            onPressedChange={needDoc(() => toggleMode({ id: "text", type: "text" }))}
            onPointerDown={(e) => dragToPlace(e, () => ({ id: "text", type: "text" }))}
            className="h-8 min-w-0 flex-1 justify-center gap-1.5 bg-card px-2 data-[pressed]:bg-brand-soft"
          >
            <TextTIcon />
            Text
          </Toggle>
        </Tip>
        <Tip label="Add a picture" keys="P">
          <Toggle
            variant="outline"
            pressed={mode?.type === "image"}
            data-panel={mode?.type === "image" ? undefined : "open"}
            onPressedChange={needDoc(() => (mode?.type === "image" ? toggleMode(mode) : void pick(pickPicture)))}
            className="h-8 min-w-0 flex-1 justify-center gap-1.5 bg-card px-2 data-[pressed]:bg-brand-soft"
          >
            {picking ? <Spinner /> : <ImageIcon />}
            Picture
          </Toggle>
        </Tip>
        <ShapeMenu />
      </div>
      {selected?.type === "image" ? null : shapeKind ? (
        <ShapeControls
          key="shape"
          color={selected?.type === "shape" ? selected.color : set.style.color}
          stroke={selected?.type === "shape" ? selected.stroke : shapeStyle.stroke}
          fill={selected?.type === "shape" ? selected.fill : shapeStyle.fill}
          line={isLine(shapeKind)}
        />
      ) : (
        <StyleControls key="text" value={style} onChange={restyle} />
      )}
    </Section>
  )
}

function StampsSection() {
  return (
    <Section title="Stamps" fold>
      <StampRow />
    </Section>
  )
}

function itemName(a: Anno) {
  if (a.type === "sig") return a.slot === "initials" ? "Initials" : "Signature"
  if (a.type === "text") return a.text.split("\n")[0].trim() || "Empty text"
  if (a.type === "image") return "Picture"
  if (a.type === "mark") return a.kind === "check" ? "Checkmark" : "Cross"
  if (a.type === "stamp") return `${a.label} stamp`
  return SHAPES.find((x) => x.kind === a.kind)?.name || "Shape"
}

function itemIcon(a: Anno) {
  if (a.type === "sig") return SignatureIcon
  if (a.type === "text") return TextTIcon
  if (a.type === "image") return ImageIcon
  if (a.type === "stamp") return StampIcon
  return SHAPE_ICONS[a.kind]
}

/** Everything placed on the document, by page, and the blanks nobody has filled yet. */
function DocumentSection() {
  const tab = useApp(activeTab)
  const selection = useApp((s) => s.selection)
  const [anchor, setAnchor] = useState<number | null>(null)
  const all = useBlanks(tab || null)
  const blanks = all && listedBlanks(all)
  if (!tab) return null
  const multi = tab.pages.length > 1
  const items = [...tab.annos].sort((a, b) => a.page - b.page || a.y - b.y || a.x - b.x)
  const pages = [...new Set(items.map((a) => a.page))]
  return (
    <Section title="In this document" fold action={items.length ? <span className="text-xs tabular-nums">{items.length}</span> : null}>
      {items.length === 0 ? <p className="px-0.5 text-sm">Nothing on the pages yet.</p> : null}
      {pages.map((p) => (
        <div key={p} className="flex flex-col">
          {multi ? <div className="flex h-6 items-center px-0.5 text-xs font-medium">Page {p + 1}</div> : null}
          {items
            .filter((a) => a.page === p)
            .map((a, i) => {
              const Icon = itemIcon(a)
              const name = itemName(a)
              const active = selection.includes(a.id)
              return (
                <div
                  key={a.id}
                  data-active={active ? "" : undefined}
                  style={{ "--i": i } as React.CSSProperties}
                  className="enter group/item flex h-7 items-center rounded-md transition-colors hover:bg-accent data-[active]:bg-brand-soft"
                >
                  <button
                    type="button"
                    onClick={(e) => {
                      // Shift-click selects the run of items from the last one clicked; ⌘-click adds or removes one.
                      if (e.shiftKey && anchor != null && items.some((x) => x.id === anchor)) {
                        const from = items.findIndex((x) => x.id === anchor)
                        const to = items.findIndex((x) => x.id === a.id)
                        selectIds(items.slice(Math.min(from, to), Math.max(from, to) + 1).map((x) => x.id))
                        return
                      }
                      setAnchor(a.id)
                      if (e.metaKey) return toggleSelected(a.id)
                      revealItem(a.id)
                    }}
                    className="flex h-full min-w-0 flex-1 items-center gap-2.5 rounded-md px-2 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring active:bg-press"
                  >
                    <Icon className="size-3.5 shrink-0" />
                    <span className="truncate">{name}</span>
                  </button>
                  <button
                    type="button"
                    aria-label={"Remove " + name}
                    title="Remove"
                    onClick={() => removeAnno(a.id)}
                    className="mr-1 grid size-5 shrink-0 place-items-center rounded opacity-0 outline-none transition-[opacity,background-color] group-hover/item:opacity-100 group-data-[active]/item:opacity-100 hover:bg-destructive/10 hover:[&_svg]:text-destructive active:bg-destructive/15 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <XIcon className="size-3" />
                  </button>
                </div>
              )
            })}
        </div>
      ))}
      {blanks && blanks.length > 0 ? (
        <div className="flex flex-col">
          <div className="flex h-6 items-center justify-between px-0.5 text-xs font-medium">
            <span>Still blank</span>
            <span className="tabular-nums">{blanks.length}</span>
          </div>
          {blanks.map((b, i) => (
            <div
              key={b.id}
              style={{ "--i": i } as React.CSSProperties}
              // A form can have hundreds: rows out of sight aren't laid out or painted, and only the first ones,
              // the ones in view as the list arrives, animate in.
              className={cn(i < 40 && "enter", "group/item flex h-7 shrink-0 items-center rounded-md transition-colors [contain-intrinsic-size:auto_28px] [content-visibility:auto] hover:bg-accent")}
            >
              <button
                type="button"
                onClick={() => revealBlank(b)}
                className="flex h-full min-w-0 flex-1 items-center gap-2.5 rounded-md px-2 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:bg-press"
              >
                <span aria-hidden className="size-3.5 shrink-0 rounded-[3px] border border-dashed border-current opacity-60" />
                <span className="min-w-0 flex-1 truncate">{b.label || blankName(b)}</span>
                {multi ? <span className="shrink-0 text-xs text-muted-foreground tabular-nums">p. {b.page + 1}</span> : null}
              </button>
              {/* Detected blanks can be wrong: this takes one off the list and the count, saved with the document. */}
              <button
                type="button"
                aria-label={"Not a blank: " + (b.label || blankName(b))}
                title="Not a blank"
                onClick={() => dismissBlank(tab.id, b)}
                className="mr-1 grid size-5 shrink-0 place-items-center rounded opacity-0 outline-none transition-[opacity,background-color] group-hover/item:opacity-100 hover:bg-destructive/10 hover:[&_svg]:text-destructive active:bg-destructive/15 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring"
              >
                <XIcon className="size-3" />
              </button>
            </div>
          ))}
        </div>
      ) : null}
    </Section>
  )
}

function SettingsButton() {
  const ready = useApp((s) => s.updateVersion)
  return (
    <Tip label={ready ? `Version ${ready} is ready` : "Settings"} keys="⌘ ," side="top">
      <Button
        variant="ghost"
        size="sm"
        className="relative -ml-1.5 gap-2"
        aria-label={ready ? `Settings, version ${ready} is ready` : "Settings"}
        data-tour="settings"
        onClick={() => setState({ settingsOpen: true })}
      >
        <SlidersHorizontalIcon />
        Settings
        {ready ? <span aria-hidden className="absolute top-1 left-5 size-1.5 rounded-full bg-brand ring-2 ring-background" /> : null}
      </Button>
    </Tip>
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
      {busy ? <Spinner /> : <ArrowsClockwiseIcon />}
      {busy ? "Restarting" : `Restart to update to ${version}`}
    </Button>
  )
}

/**
 * The tools that place things on the page. In Pages they have nothing to act on, so they are quieted
 * (only faded, so the sidebar keeps its layout), and using one goes back to Sign, where it works.
 * Choosing a set, editing it and folding a section still work in place.
 */
function SigningTools({ children }: { children: ReactNode }) {
  const pages = useApp((s) => activeTab(s)?.view === "pages")
  const toSign = (e: React.SyntheticEvent) => {
    if (!pages || (e.target as HTMLElement).closest("[data-keep-view]")) return
    setView("sign")
  }
  return (
    <div
      data-quiet={pages ? "" : undefined}
      onPointerDownCapture={toSign}
      onClickCapture={toSign}
      className="transition-opacity duration-200 data-[quiet]:opacity-45 data-[quiet]:focus-within:opacity-90 data-[quiet]:hover:opacity-75"
    >
      {children}
    </div>
  )
}

export function Sidebar() {
  return (
    <aside className="relative isolate flex w-[280px] shrink-0 flex-col">
      <NightSky />
      <div data-drag className="flex h-10 shrink-0 items-center pr-2.5 pl-[82px]">
        <SearchButton />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3.5 pb-5">
        <SigningTools>
          <SignatureSection />
          <DetailsSection />
          <TextSection />
          <StampsSection />
        </SigningTools>
        <DocumentSection />
      </div>
      <footer className="flex shrink-0 flex-col gap-2 border-t px-3.5 py-2.5">
        <UpdateRow />
        <div className="flex items-center gap-0.5">
          <SettingsButton />
          <Tip label="Keyboard shortcuts" keys="?" side="top">
            <Button variant="ghost" size="sm" className="gap-2" onClick={() => setState({ keysOpen: true })}>
              <KeyboardIcon />
              Shortcuts
            </Button>
          </Tip>
        </div>
      </footer>
    </aside>
  )
}
