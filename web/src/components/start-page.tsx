// What shows when no document tab is active. On launch and after the last tab closes it is the start
// page: one place to drop or open a PDF, and the PDF tools. Files (the folder button or ⇧⌘O) lists
// recent documents, like Acrobat's Home.
import {
  CaretRightIcon,
  DotsThreeIcon,
  SealCheckIcon,
  FileDashedIcon,
  FolderOpenIcon,
  SquaresFourIcon,
  RowsIcon,
  MagnifyingGlassIcon,
  XIcon,
  CheckCircleIcon,
  CircleDashedIcon,
  WarningCircleIcon,
} from "@phosphor-icons/react"
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from "react"
import { toast } from "sonner"
import { RecentMenuItems, tildePath, whereOf } from "@/components/doc-menus"
import { StaticAnno } from "@/components/organizer"
import { Tip } from "@/components/tip"
import { TOOLS } from "@/lib/tools"
import { Button } from "@/components/ui/button"
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@/components/ui/context-menu"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuShortcut, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Kbd, KbdGroup } from "@/components/ui/kbd"
import { Spinner } from "@/components/ui/spinner"
import { exportStatus, type ExportStatus, type LibEntry } from "@/lib/library"
import { callNative, dragOutProps, isNative } from "@/lib/native"
import { load, save } from "@/lib/persist"
import { docName } from "@/lib/signature"
import { useThumb, type Thumb } from "@/lib/thumbs"
import { useBusy } from "@/lib/use-busy"
import { cn } from "@/lib/utils"
import { openDialog } from "@/state/docs"
import { useFilesView } from "@/state/files-view"
import { openRecent, removeRecent } from "@/state/library"
import { setState, useApp } from "@/state/store"
import { runTool, type ToolKey } from "@/state/tools"

function Art() {
  return (
    // A short window gets a smaller drawing, so the button and the tools stay near the top.
    <svg width="84" height="100" viewBox="0 0 84 100" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="enter-seq mb-4 shrink-0 text-foreground [@media(max-height:700px)]:mb-3 [@media(max-height:700px)]:h-[62px] [@media(max-height:700px)]:w-[52px]">
      <path d="M56 3H10a6 6 0 0 0-6 6v82a6 6 0 0 0 6 6h64a6 6 0 0 0 6-6V27Z" />
      <path d="M56 3v18a6 6 0 0 0 6 6h18" />
      <path className="opacity-25" d="M17 38h44M17 48h50M17 58h34M17 84h50" />
      <path
        className="start-ink"
        stroke="var(--brand)"
        strokeWidth={2.2}
        d="M19 80c3-9 7-14 9-10s-4 10 0 9 6-10 9-8-1 8 3 7 6-6 9-5 3 3 6 2"
      />
    </svg>
  )
}

/** Offers once to open PDFs with this app, until it is the default or the person says not now. */
function DefaultAppPrompt({ className }: { className?: string }) {
  const isDefault = useApp((s) => s.pdfDefault)
  const dismissed = useApp((s) => s.defaultAskDismissed)
  const [busy, setBusy] = useState(false)
  if (isDefault !== false || dismissed) return null
  const makeDefault = async () => {
    setBusy(true)
    try {
      const r = await callNative<{ ok: boolean; error?: string }>("makePdfDefault")
      if (r?.ok) {
        setState({ pdfDefault: true })
        toast("PDFs now open in Smart Sign")
      } else toast.error(r?.error || "macOS kept the current app.")
    } catch {
      toast.error("Could not change the app for PDFs.")
    } finally {
      setBusy(false)
    }
  }
  return (
    <div
      className={cn("enter-seq flex w-full max-w-[420px] items-center gap-2 rounded-lg border bg-card py-2 pr-2 pl-3.5", className)}
      style={{ "--i": 4 } as CSSProperties}
    >
      <span className="min-w-0 flex-1 truncate">Open PDFs with Smart Sign?</span>
      <Button
        variant="ghost"
        size="sm"
        disabled={busy}
        onClick={() => {
          setState({ defaultAskDismissed: true })
          save("defaultAskDismissed", true)
        }}
      >
        Not now
      </Button>
      <Button size="sm" variant="outline" disabled={busy} aria-busy={busy} onClick={makeDefault}>
        {busy ? <Spinner /> : <SealCheckIcon />}
        Make default
      </Button>
    </div>
  )
}

const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString()

/** "2:14 PM" today, "Yesterday", "Dec 16" this year, "Dec 16, 2025" before. */
function when(ms: number) {
  const d = new Date(ms)
  const now = new Date()
  if (sameDay(d, now)) return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
  if (sameDay(d, new Date(now.getTime() - 86_400_000))) return "Yesterday"
  return d.toLocaleDateString(undefined, d.getFullYear() === now.getFullYear() ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" })
}

/** Opens the file dialog. Shows it is busy from the moment it is pressed until the files are open. */
function OpenButton({ label }: { label: string }) {
  const [busy, run] = useBusy()
  return (
    <Button disabled={busy} aria-busy={busy} data-panel="open" onClick={() => run(openDialog)}>
      {busy ? <Spinner /> : <FolderOpenIcon />}
      {label}
      <KbdGroup className="ml-1">
        <Kbd className="bg-white/15 text-inherit">⌘</Kbd>
        <Kbd className="bg-white/15 text-inherit">O</Kbd>
      </KbdGroup>
    </Button>
  )
}

// ---------- Page pictures ----------
/** The box a page is fitted into, in CSS pixels. */
const BOXES = { row: { w: 26, h: 34 }, card: { w: 132, h: 156 } }

/** A document's first page, fitted into its box, with its saved items on it when there is room. */
function PageThumb({ thumb, size, busy }: { thumb: Thumb | undefined; size: keyof typeof BOXES; busy?: boolean }) {
  const box = BOXES[size]
  // Until the page is drawn, its placeholder has the shape of a Letter page.
  const page = thumb?.kind === "page" ? thumb : { w: 612, h: 792 }
  const s = Math.min(box.w / page.w, box.h / page.h)
  return (
    <span className="relative grid shrink-0 place-items-center" style={{ width: box.w, height: box.h }}>
      <span
        className={cn(
          "relative overflow-hidden rounded-[2px]",
          !thumb
            ? "animate-pulse bg-muted ring-1 ring-[var(--page-edge)] motion-reduce:animate-none"
            : thumb.kind === "page"
              ? "bg-white ring-1 ring-[var(--page-edge)]"
              : // No file to draw: an empty outline, so it can't pass for a blank page.
                "border border-dashed border-foreground/25"
        )}
        style={{ width: Math.round(page.w * s), height: Math.round(page.h * s) }}
      >
        {thumb?.kind === "page" ? <img src={thumb.url} alt="" draggable={false} className="enter-fade absolute inset-0 size-full" /> : null}
        {thumb && thumb.kind !== "page" ? (
          <span className="absolute inset-0 grid place-items-center text-foreground/55">
            <FileDashedIcon className={size === "row" ? "size-3.5" : "size-6"} />
          </span>
        ) : null}
        {size === "card" && thumb?.kind === "page" && thumb.annos.length ? (
          <span className="pointer-events-none absolute inset-0">
            {thumb.annos.map((a) => (
              <StaticAnno key={a.id} a={a} s={s} />
            ))}
          </span>
        ) : null}
        {busy ? (
          <span className="absolute inset-0 grid place-items-center bg-white/75 text-[#24429a]">
            <Spinner className={size === "row" ? "size-3.5" : "size-5"} />
          </span>
        ) : null}
      </span>
    </span>
  )
}

// ---------- Recent ----------
function RowMenu({ e, missing, className }: { e: LibEntry; missing: boolean; className?: string }) {
  return (
    <DropdownMenu>
      <Tip label="More" side="left">
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={`More for ${docName(e)}`}
              className={cn(
                "opacity-0 transition-opacity group-hover/recent:opacity-100 group-focus-within/recent:opacity-100 data-popup-open:opacity-100",
                className
              )}
            />
          }
        >
          <DotsThreeIcon />
        </DropdownMenuTrigger>
      </Tip>
      <DropdownMenuContent align="end" className="w-60">
        <RecentMenuItems e={e} missing={missing} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function OpenTag() {
  return <span className="shrink-0 rounded border px-1.5 text-xs leading-[18px]">Open</span>
}

type ItemProps = { e: LibEntry; i: number; isOpen: boolean }

const STATUS_ICON = { none: CircleDashedIcon, exported: CheckCircleIcon, changed: WarningCircleIcon }

/** Not exported, Exported with its date, or Changed since export: one status, with the full time on hover. */
function Status({ status, className }: { status: ExportStatus; className?: string }) {
  const Icon = STATUS_ICON[status.kind]
  const line = (
    <span data-status={status.kind} className={cn("flex min-w-0 items-center gap-1.5", className)}>
      <Icon className="size-3.5 shrink-0" />
      <span className="truncate">{status.label}</span>
    </span>
  )
  if (!status.at) return line
  const at = new Date(status.at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })
  return (
    <Tip label={status.kind === "changed" ? `Changed after the export on ${at}` : `Exported on ${at}`} side="bottom">
      {line}
    </Tip>
  )
}

/** A document whose exported PDF is on disk can be dragged out of Files as that PDF. */
const dragExported = (e: LibEntry) => dragOutProps(() => (isNative ? e.exported : null))

function RecentRow({ e, i, isOpen }: ItemProps) {
  const el = useRef<HTMLDivElement>(null)
  const thumb = useThumb(e, el)
  const [busy, run] = useBusy()
  const missing = thumb?.kind === "missing"
  const where = whereOf(e, missing)
  return (
    <div
      ref={el}
      data-entry={e.id}
      style={{ "--i": i + 1 } as CSSProperties}
      className="enter group/recent relative border-b transition-colors last:border-b-0 hover:bg-accent has-[[data-nav]:active]:bg-press"
    >
      <button
        type="button"
        data-nav
        aria-busy={busy}
        onClick={() => run(() => openRecent(e))}
        {...dragExported(e)}
        className={cn("grid h-12 w-full items-center gap-4 pr-11 pl-3 text-left outline-none focus-visible:bg-accent", LIST_COLS)}
      >
        <span className="flex min-w-0 items-center gap-3">
          <PageThumb thumb={thumb} size="row" busy={busy} />
          <span className="truncate font-medium">{docName(e)}</span>
          {isOpen ? <OpenTag /> : null}
        </span>
        <Tip label={<span className="whitespace-pre-line">{where.items ? `${where.title}\n${where.items}` : where.title}</span>} side="bottom">
          <span className={cn("truncate", WIDE_ONLY, where.lost && "text-destructive")}>{where.place}</span>
        </Tip>
        {isNative ? <Status status={exportStatus(e)} /> : null}
        <span className="tabular-nums">{when(e.openedAt)}</span>
      </button>
      <RowMenu e={e} missing={missing} className="absolute top-1/2 right-2 -translate-y-1/2" />
    </div>
  )
}

function RecentCard({ e, i, isOpen }: ItemProps) {
  const el = useRef<HTMLDivElement>(null)
  const thumb = useThumb(e, el)
  const [busy, run] = useBusy()
  const missing = thumb?.kind === "missing"
  const where = whereOf(e, missing)
  return (
    <div ref={el} data-entry={e.id} style={{ "--i": i + 1 } as CSSProperties} className="enter group/recent relative">
      <button
        type="button"
        data-nav
        aria-busy={busy}
        title={`${where.title}${where.items ? `\n${where.items}` : ""}\nOpened ${when(e.openedAt)}`}
        onClick={() => run(() => openRecent(e))}
        {...dragExported(e)}
        className="flex w-full flex-col gap-2 rounded-lg border bg-card p-1.5 text-left outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring active:bg-press"
      >
        <span className="grid h-[172px] w-full place-items-center rounded-md bg-background">
          <PageThumb thumb={thumb} size="card" busy={busy} />
        </span>
        <span className="flex w-full min-w-0 flex-col gap-0.5 px-1.5 pb-1">
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate font-medium">{docName(e)}</span>
            {isOpen ? <OpenTag /> : null}
          </span>
          <span className={cn("truncate text-xs", where.lost && "text-destructive")}>{where.place}</span>
          {isNative ? <Status status={exportStatus(e)} className="text-xs" /> : null}
        </span>
      </button>
      <RowMenu e={e} missing={missing} className="absolute top-3 right-3 bg-card/90 hover:bg-card" />
    </div>
  )
}

/** Arrow keys move between documents: up and down in the list, any way in the grid. */
function moveFocus(ev: ReactKeyboardEvent<HTMLElement>, grid: boolean) {
  const items = [...ev.currentTarget.querySelectorAll<HTMLElement>("[data-nav]")]
  const i = items.indexOf(document.activeElement as HTMLElement)
  if (i < 0) return
  if (ev.metaKey && ev.key === "Backspace") {
    const id = items[i].closest<HTMLElement>("[data-entry]")?.dataset.entry
    if (id) void removeRecent(id, true)
    return ev.preventDefault()
  }
  const top = items[0].offsetTop
  const cols = grid ? Math.max(1, items.filter((x) => x.offsetTop === top).length) : 1
  const step: Record<string, number> = { ArrowDown: cols, ArrowUp: -cols, ...(grid ? { ArrowRight: 1, ArrowLeft: -1 } : {}) }
  let next = -1
  if (ev.key in step) next = Math.min(items.length - 1, Math.max(0, i + step[ev.key]))
  else if (ev.key === "Home") next = 0
  else if (ev.key === "End") next = items.length - 1
  if (next < 0) return
  ev.preventDefault()
  ev.stopPropagation()
  items[next].focus()
}

/** How many documents show before "Show more", so the tools stay in reach. */
const FIRST = 10

type Filter = "all" | "saved" | "unexported"

/** Name, Location, Status and Opened, in the list and its header. A narrow list leaves out Location, so the name
 * and the status keep their room. */
const LIST_COLS = isNative
  ? "grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_164px_84px] @max-[600px]/files:grid-cols-[minmax(0,1fr)_164px_84px]"
  : // A browser downloads exports and can't know where they went, so it shows no export status.
    "grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)_84px]"
const WIDE_ONLY = isNative ? "@max-[600px]/files:hidden" : ""
type View = "list" | "grid"

function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: React.ReactNode; tip?: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="flex items-center gap-0.5 rounded-lg border bg-card p-0.5">
      {options.map((o) => {
        const button = (
          <button
            key={o.value}
            type="button"
            aria-pressed={value === o.value}
            aria-label={o.tip}
            onClick={() => onChange(o.value)}
            className="flex h-6 min-w-6 items-center justify-center gap-1.5 rounded-md px-2 outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring active:bg-press aria-pressed:bg-accent aria-pressed:font-medium [&_svg]:size-3.5"
          >
            {o.label}
          </button>
        )
        return o.tip ? (
          <Tip key={o.value} label={o.tip}>
            {button}
          </Tip>
        ) : (
          button
        )
      })}
    </div>
  )
}

function SearchField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const input = useRef<HTMLInputElement>(null)
  // ⌘F finds a document, as it does in Finder.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.key.toLowerCase() !== "f") return
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return
      e.preventDefault()
      input.current?.focus()
      input.current?.select()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])
  return (
    <div className="relative min-w-[120px] flex-[0_1_200px]">
      <MagnifyingGlassIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2" />
      <Input
        ref={input}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return
          e.stopPropagation()
          if (value) onChange("")
          else input.current?.blur()
        }}
        placeholder="Search files"
        aria-label="Search files"
        className="h-8 w-full bg-card pr-7 pl-7.5"
      />
      {value ? (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => {
            onChange("")
            input.current?.focus()
          }}
          className="absolute top-1/2 right-1.5 grid size-5 -translate-y-1/2 place-items-center rounded outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring active:bg-press"
        >
          <XIcon className="size-3.5" />
        </button>
      ) : null}
    </div>
  )
}

function Recent({ recent }: { recent: LibEntry[] }) {
  const tabs = useApp((s) => s.tabs)
  const [query, setQuery] = useState("")
  const [filter, setFilter] = useState<Filter>("all")
  const [view, setView] = useState<View>(() => (load<string>("filesView", "grid") === "list" ? "list" : "grid"))
  const [all, setAll] = useState(false)
  const openIds = useMemo(() => new Set(tabs.map((t) => t.docId)), [tabs])

  const none = !recent.length
  const q = query.trim().toLowerCase()
  const kept = (e: LibEntry) => filter === "all" || (filter === "saved" ? e.savedAt > 0 : exportStatus(e).kind === "none")
  const matching = recent.filter((e) => kept(e) && (!q || docName(e).toLowerCase().includes(q) || e.name.toLowerCase().includes(q) || tildePath(e.source).toLowerCase().includes(q)))
  const shown = q || all ? matching : matching.slice(0, FIRST)
  const Item = view === "grid" ? RecentCard : RecentRow

  return (
    <section aria-labelledby="files-heading" className="flex flex-col gap-3">
      <header data-drag className="enter flex flex-wrap items-center gap-2">
        <h1 id="files-heading" className="text-[15px] font-semibold tracking-[-0.01em]">
          Files
        </h1>
        {none ? null : (
          <Segmented
            label="Show"
            value={filter}
            onChange={setFilter}
            options={[
              { value: "all", label: "All" },
              { value: "saved", label: "Saved" },
              ...(isNative ? [{ value: "unexported" as const, label: "Not exported yet" }] : []),
            ]}
          />
        )}
        <div className="ml-auto flex min-w-0 flex-[1_1_auto] items-center justify-end gap-2">
          {none ? null : (
            <>
              <SearchField value={query} onChange={setQuery} />
              <Segmented
                label="View"
                value={view}
                onChange={(v) => {
                  setView(v)
                  save("filesView", v)
                }}
                options={[
                  { value: "grid", label: <SquaresFourIcon />, tip: "Pages" },
                  { value: "list", label: <RowsIcon />, tip: "List" },
                ]}
              />
            </>
          )}
          <OpenButton label="Open file" />
        </div>
      </header>

      {none ? (
        <div className="enter-fade rounded-lg border border-dashed px-6 py-10 text-center" style={{ "--i": 1 } as CSSProperties}>
          Documents you open show up here.
        </div>
      ) : shown.length ? (
        <ContextMenuList recent={shown}>
          <div
            onKeyDown={(ev) => moveFocus(ev, view === "grid")}
            className={
              view === "grid"
                ? "grid grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-3"
                : "@container/files flex flex-col overflow-hidden rounded-lg border bg-card"
            }
          >
            {view === "list" ? (
              <div aria-hidden="true" className={cn("grid h-8 items-center gap-4 border-b pr-11 pl-3 text-xs font-medium", LIST_COLS)}>
                <span className="pl-[38px]">Name</span>
                <span className={WIDE_ONLY}>Location</span>
                {isNative ? <span>Status</span> : null}
                <span>Opened</span>
              </div>
            ) : null}
            {shown.map((e, i) => (
              <Item key={e.id} e={e} i={i} isOpen={openIds.has(e.id)} />
            ))}
          </div>
        </ContextMenuList>
      ) : (
        <div className="enter-fade flex flex-col items-center gap-3 rounded-lg border border-dashed px-6 py-10 text-center">
          <p>
            {q
              ? `No files match “${query.trim()}”.`
              : filter === "unexported"
                ? "Every document here has been exported."
                : "Nothing is saved in Files yet. A document you change saves here as you go, still editable."}
          </p>
          <Button variant="outline" size="sm" onClick={() => (q ? setQuery("") : setFilter("all"))}>
            {q ? "Clear search" : "Show all"}
          </Button>
        </div>
      )}

      {!q && !all && matching.length > FIRST ? (
        <Button variant="ghost" size="sm" className="self-start" onClick={() => setAll(true)}>
          Show {matching.length - FIRST} more
        </Button>
      ) : null}
    </section>
  )
}

/** One right-click menu for every document in the list, for whichever one was clicked. */
function ContextMenuList({ recent, children }: { recent: LibEntry[]; children: React.ReactElement }) {
  const [target, setTarget] = useState<string | null>(null)
  const e = recent.find((x) => x.id === target)
  return (
    <ContextMenu>
      <ContextMenuTrigger
        render={children}
        onContextMenuCapture={(ev: React.MouseEvent) => {
          setTarget((ev.target as HTMLElement).closest<HTMLElement>("[data-entry]")?.dataset.entry || null)
        }}
      />
      <ContextMenuContent className="w-60">{e ? <RecentMenuItems e={e} /> : <OpenFileItem />}</ContextMenuContent>
    </ContextMenu>
  )
}

function OpenFileItem() {
  return (
    <DropdownMenuItem data-panel="open" onClick={() => void openDialog()}>
      <FolderOpenIcon />
      Open file…
      <DropdownMenuShortcut>⌘O</DropdownMenuShortcut>
    </DropdownMenuItem>
  )
}

// ---------- PDF tools ----------
function ToolButton({ id, i }: { id: ToolKey; i: number }) {
  const t = TOOLS.find((x) => x.id === id)!
  const [busy, run] = useBusy()
  return (
    <button
      type="button"
      disabled={busy}
      aria-busy={busy}
      // Combine and Convert open a dialog first; the others ask for a PDF straight away.
      data-panel={id === "combine" || id === "convert" ? undefined : "open"}
      onClick={() => run(() => runTool(t.id))}
      style={{ "--i": i + 6 } as CSSProperties}
      className="enter-seq group/tool flex h-11 items-center gap-3 border-b px-3.5 text-left outline-none transition-colors last:border-b-0 hover:bg-accent focus-visible:bg-accent active:bg-press"
    >
      {busy ? <Spinner className="size-4 shrink-0" /> : <t.icon className="size-4 shrink-0" />}
      <span className="font-medium">{t.name}</span>
      <span className="min-w-0 flex-1 truncate text-muted-foreground">{t.about}</span>
      <CaretRightIcon className="size-4 shrink-0 opacity-0 transition-opacity group-hover/tool:opacity-100" />
    </button>
  )
}

// ---------- The page ----------
/** On launch and after the last tab closes: one place to drop or open a PDF, and the PDF tools. */
function Start({ late }: { late: boolean }) {
  const dropping = useApp((s) => s.dropping)
  // Fixed at mount, so the sequence never shifts while it plays.
  const [held] = useState(late)
  const at = (i: number) => ({ "--i": i }) as CSSProperties
  return (
    // The page scrolls when it is taller than the window. Its content is centred only when it fits
    // (auto margins); otherwise it starts at the top, so the drawing and the first button are never cut.
    <div
      data-drag
      className="flex min-h-0 flex-1 flex-col overflow-y-auto p-8 [@media(max-height:700px)]:px-6 [@media(max-height:700px)]:py-5"
      style={held ? ({ "--enter-base": "220ms" } as CSSProperties) : undefined}
    >
      <div data-drag className="m-auto flex w-full max-w-[420px] flex-col items-center gap-6 [@media(max-height:700px)]:gap-4">
        <div
          className={cn(
            "enter-seq flex w-full flex-col items-center rounded-lg border border-dashed px-8 pt-9 pb-8 text-center transition-colors duration-150 [@media(max-height:700px)]:pt-6 [@media(max-height:700px)]:pb-6",
            dropping ? "border-brand bg-brand-soft" : "border-input"
          )}
        >
          <Art />
          <h1 className="enter-seq text-[15px] font-semibold tracking-[-0.01em]" style={at(1)}>
            Open a PDF to sign
          </h1>
          <p className="enter-seq mt-1 mb-5 [@media(max-height:700px)]:mb-4" style={at(2)}>
            Drop PDFs or images here.
          </p>
          <div className="enter-seq" style={at(3)}>
            <OpenButton label="Open files" />
          </div>
        </div>
        <DefaultAppPrompt />
        <div className="w-full">
          <h2 className="enter-seq mb-2 px-1 text-xs font-semibold" style={at(5)}>
            PDF tools
          </h2>
          <div className="enter-seq flex flex-col overflow-hidden rounded-lg border bg-card" style={at(5)}>
            {TOOLS.map((t, i) => (
              <ToolButton key={t.id} id={t.id} i={i} />
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}

function Files({ recent }: { recent: LibEntry[] }) {
  const dropping = useApp((s) => s.dropping)
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[960px] flex-col gap-6 px-8 pt-6 pb-10">
          <Recent recent={recent} />
        </div>
      </div>
      {dropping ? (
        <div className="enter-fade pointer-events-none absolute inset-2 grid place-items-center rounded-lg border-2 border-dashed border-brand bg-brand-soft/60">
          <span className="rounded-md bg-card px-3 py-1.5 font-medium">Drop to open</span>
        </div>
      ) : null}
    </div>
  )
}

/** What the browser can open again: saved copies, and in the Mac app any file opened before. */
const reopenable = (e: LibEntry) => e.savedAt > 0 || (isNative && !!e.source)

/** What shows when no document is: Files when it's open, otherwise the start page. */
export function StartPage() {
  const files = useFilesView()
  const library = useApp((s) => s.library)
  const recent = useMemo(() => library.filter(reopenable), [library])
  // The welcome covers this page, so its entrance plays unseen. When the welcome folds
  // away, play it again, held back a beat until the fold has uncovered the middle.
  const welcome = useApp((s) => s.welcome)
  const [covered, setCovered] = useState(welcome)
  const [reveal, setReveal] = useState(0)
  const [late, setLate] = useState(false)
  if (welcome !== covered) {
    setCovered(welcome)
    if (!welcome) {
      setReveal((n) => n + 1)
      setLate(true)
    }
  }
  // Opening Files and coming back later should not wait for a fold that is long over.
  useEffect(() => {
    if (!reveal) return
    const t = window.setTimeout(() => setLate(false), 1200)
    return () => window.clearTimeout(t)
  }, [reveal])
  return files ? <Files recent={recent} /> : <Start key={reveal} late={late} />
}
