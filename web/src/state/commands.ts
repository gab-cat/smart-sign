/**
 * Every command in Smart Sign, in one list. It feeds the command menu (⌘K), the right-click menus,
 * the Mac menu bar, the key handler and the shortcuts sheet, so a command can't exist in only one.
 *
 * To add a command, add one entry to COMMANDS:
 *
 *   {
 *     id: "print",                          // unique; signApp.command("print") runs it
 *     label: "Print…",                      // as ⌘K, menus and the sheet show it
 *     group: "This document",               // its ⌘K group (GROUPS); the sheet section follows from it
 *     keys: "⌘ P",                          // optional; "⇧ ⌘ D", "S", "⌫". Bare keys never fire while typing
 *     icon: PrinterIcon,                    // optional Phosphor icon
 *     words: "paper printer",               // optional extra search words
 *     when: (c) => !!c.tab,                 // optional: when it applies (hidden in ⌘K, greyed in the menu bar)
 *     run: (c) => printActive(c.tab!),      // gets the context: tab, selected ids, right-click point, blank
 *     search: "typing",                     // optional: ⌘K shows it only once something is typed (default always)
 *     bar: { menu: "File" },                // optional: menu-bar menu, with a title-case label if it differs
 *     menus: ["page"],                      // optional: right-click menus "item", "items", "page", "blank"
 *     mac: true,                            // optional: hidden in the browser build
 *   }
 *
 * One entry per open document, detail or stamp: add a function `(c) => Command[]` to COMMANDS instead.
 * Old menu names (`open`, `autofill`, `closeTab`, …) stay as `aliases`, for the Mac menu and test scripts.
 */
import {
  ArrowRightIcon,
  ArrowUpRightIcon,
  CircleIcon,
  LineSegmentIcon,
  SquareIcon,
  TextBIcon,
  CalendarBlankIcon,
  CheckIcon,
  ClipboardTextIcon,
  CopyIcon,
  StackPlusIcon,
  DownloadSimpleIcon,
  FileArrowUpIcon,
  FileTextIcon,
  FolderIcon,
  FolderOpenIcon,
  ImageIcon,
  InfoIcon,
  TextItalicIcon,
  KeyboardIcon,
  SquaresFourIcon,
  MinusIcon,
  MonitorIcon,
  MoonIcon,
  PenNibIcon,
  PencilSimpleIcon,
  PlusIcon,
  ArrowUUpRightIcon,
  FloppyDiskIcon,
  ArrowsHorizontalIcon,
  MagnifyingGlassIcon,
  SlidersHorizontalIcon,
  SignatureIcon,
  SelectionAllIcon,
  StampIcon,
  SidebarSimpleIcon,
  MagnetIcon,
  SunIcon,
  TextboxIcon,
  TrashIcon,
  TextTIcon,
  TextUnderlineIcon,
  ArrowUUpLeftIcon,
  UserIcon,
  IdentificationCardIcon,
  XIcon,
  type Icon as PhosphorIcon,
  LockIcon,
  PrinterIcon,
  ExportIcon,
} from "@phosphor-icons/react"
import { toast } from "sonner"
import { detailIcon } from "@/components/sidebar"
import { showInFinder } from "@/components/doc-menus"
import type { Blank } from "@/lib/autofill"
import { clamp, formatDate } from "@/lib/constants"
import type { LibEntry } from "@/lib/library"
import { isNative } from "@/lib/native"
import { exportWithPassword, printActive, shareActive } from "./docs"
import { SHAPES } from "@/lib/shapes"
import { docName } from "@/lib/signature"
import { MAX_CUSTOM_STAMPS, STAMPS } from "@/lib/stamps"
import { toolLabel, TOOLS } from "@/lib/tools"
import type { Anno, Mode, ShapeKind, Tab, TextAnno } from "@/lib/types"
import { isCommandOpen, setCommandOpen } from "./command"
import {
  closeTab,
  commitEditing,
  copyToAllPages,
  copyAnnosToAllPages,
  duplicateAnno,
  duplicateAnnos,
  exportActive,
  getPageInView,
  goToPage,
  openDialog,
  pickPicture,
  placeAt,
  placeSlot,
  redo,
  removeAnno,
  removeAnnos,
  restyleAnnos,
  selectAllOnPage,
  selectedIds,
  setMode,
  setView,
  showFiles,
  smartFill,
  stepTab,
  switchTab,
  toggleMode,
  undo,
  zoomFit,
  zoomIn,
  zoomOut,
} from "./docs"
import { isFilesView } from "./files-view"
import { askMissing, canChangeSide, changeSide, dismissBlank, endReview, fillCurrent, focusOnPage, lastFilled, leaveBlank, missingNow, reviewing, reviewRemove, reviewStep, startReview, stepBlank } from "./finish"
import { copyItems, pasteHereAt, saveAsDetail, detailLabelFor } from "./item-clipboard"
import { openRecent, saveActive } from "./library"
import { changeStyle, openSetDialog, selectSet, someoneElseSigns } from "./sets"
import { openNewStamp, removeStamp } from "./stamps"
import { activeSet, activeTab, getState, setState, type AppState } from "./store"
import { pickSkyArt, SKY_ARTS } from "./sky"
import { setSnapBlanks } from "./snapping"
import { applyTheme } from "./theme"
import { runTool } from "./tools"

// ---------- Types ----------

/** Right-click menus: one item, several selected items, the page, an empty blank. */
export type MenuKind = "item" | "items" | "page" | "blank"

/** Menus in the Mac menu bar. "App" is the Smart Sign menu. */
export type BarMenu = "App" | "File" | "Edit" | "Format" | "Insert" | "View" | "Window" | "Help"

/** ⌘K groups, in the order ⌘K shows them. */
export const GROUPS = [
  "Documents",
  "Place on the page",
  "This document",
  "Selected item",
  "Tools",
  "Signature sets",
  "Smart Sign",
  "Tabs",
  "Pages view",
] as const
export type Group = (typeof GROUPS)[number]

/** Where the command was started from. */
export type Via = "keys" | "search" | "menu" | "bar"

/** What a command gets when it runs, and what `when` decides on. */
export type CommandContext = {
  state: AppState
  /** The document on screen, or null on the start page and in Files. */
  tab: Tab | null
  /** A document is on screen in Sign view. */
  sign: boolean
  /** The items it acts on: the selection, or the item that was right-clicked. */
  ids: number[]
  annos: Anno[]
  /** For a right-click on the page: the page and point, in PDF points from the page's top left. */
  at?: { page: number; x: number; y: number }
  /** For a right-click on an empty blank: that blank. */
  blank?: Blank
  /** Focus is in a text field or a text item. */
  typing: boolean
  via: Via
  /** What is typed in ⌘K, when it runs from there. */
  query?: string
}

export type Command = {
  id: string
  label: string
  group: Group
  /** "⌘ D", "⇧ ⌘ D", "S", "⌫", "?". The sheet also takes "|" between alternatives and "@" before plain words. */
  keys?: string
  icon?: PhosphorIcon
  /** What ⌘K shows in place of the label, when it says more there (today's date for Date). */
  searchLabel?: (c: CommandContext) => string
  /** Said on the right in ⌘K: what kind of thing it is ("Recent", "Stamp"). */
  hint?: string | ((c: CommandContext) => string)
  /** Other words that find it in ⌘K, besides its label, hint and group. */
  words?: string
  when?: (c: CommandContext) => boolean
  /** Left out for a row that only documents keys handled elsewhere (the sheet shows it). */
  run?: (c: CommandContext) => unknown
  /** In ⌘K always (the default when it can run), only once something is typed, or never. */
  search?: "always" | "typing" | false
  /**
   * Its place in the Mac menu bar: the menu, a title-case label if it differs, a submenu, and `after`
   * another command's id to sit right below it (otherwise it goes at the end of the menu).
   * `native` items keep AppKit's own action (text fields need them).
   */
  bar?: { menu: BarMenu; label?: string; sub?: string; after?: string; native?: NativeItem }
  /** Ticked in the menu bar. */
  checked?: (c: CommandContext) => boolean
  menus?: MenuKind[]
  /** Needs macOS: hidden in the browser build. */
  mac?: boolean
  /** Its section in the shortcuts sheet, when it differs from its group's; false leaves it out. */
  sheet?: string | false
  /** Its line in the shortcuts sheet, when it differs from its label. */
  sheetLabel?: string
  /** Earlier names that signApp.command still accepts. */
  aliases?: string[]
  /** Where its keys work: anywhere (also in text fields), on the page and in text items, or only on the page. */
  keysIn?: "anywhere" | "items" | "page"
  /** Runs even while a dialog or menu is open (⌘K closes itself). */
  overDialogs?: boolean
  /** Needs a document: its key without one says so. */
  doc?: boolean
  destructive?: boolean
  /** Prepares a file panel on press, see native.ts. */
  panel?: "open" | "save"
}

export type NativeItem = "cut" | "copy" | "paste" | "selectAll" | "recent" | "closeWindow" | "importDevice"

/** An entry in COMMANDS: a command, or a function that makes several (one per document, detail…). */
export type CommandEntry = Command | ((c: CommandContext) => Command[])

// ---------- Helpers the entries share ----------

const pick = (mode: Mode, c: CommandContext) => {
  if (c.at) {
    // A right-click on the page places it there at once: into the blank right-clicked, or near one when snapping is on.
    setMode(mode)
    placeAt(c.at.page, c.at.x, c.at.y, { blank: c.blank, free: !c.blank && !getState().snapBlanks })
    if (getState().mode?.id === mode.id) setMode(null)
    return
  }
  if (c.via === "keys") toggleMode(mode)
  else setMode(mode)
}

const needDoc = (c: CommandContext) => {
  if (c.tab) return true
  toast("Open a PDF first.")
  return false
}

const slot = (which: "signature" | "initials") => (c: CommandContext) => {
  const set = activeSet(c.state)
  if (!set[which] || !c.tab) return placeSlot(which)
  pick({ id: "sig:" + which, type: "sig", slot: which }, c)
}

const SHAPE_ICONS: Record<ShapeKind, PhosphorIcon> = { rect: SquareIcon, ellipse: CircleIcon, line: LineSegmentIcon, arrow: ArrowUpRightIcon }

const reopenable = (e: LibEntry) => e.savedAt > 0 || (isNative && !!e.source)
/** How many Recent documents ⌘K offers; typing narrows them. */
const RECENT = 30

const sign = (c: CommandContext) => c.sign
const some = (c: CommandContext) => c.sign && c.ids.length > 0
const one = (c: CommandContext) => c.sign && c.ids.length === 1
const texts = (c: CommandContext) => c.annos.filter((a): a is TextAnno => a.type === "text")
const libEntry = (c: CommandContext) => (c.tab ? c.state.library.find((e) => e.id === c.tab!.docId) : undefined)

function styleOf(c: CommandContext, key: "bold" | "italic" | "underline") {
  const list = texts(c)
  if (!list.length) return
  const on = !list.every((a) => a[key])
  restyleAnnos(
    list.map((a) => a.id),
    { [key]: on }
  )
}

function sizeStep(c: CommandContext, dir: 1 | -1) {
  const list = texts(c)
  const step = (size: number) => clamp(dir > 0 ? Math.floor(size) + 1 : Math.ceil(size) - 1, 5, 96)
  if (list.length > 1) {
    restyleAnnos(
      list.map((a) => a.id),
      (a) => ({ size: step(a.size) })
    )
    return
  }
  const size = list[0]?.size ?? activeSet(c.state).style.size
  changeStyle({ size: step(size) })
}

// ---------- The list ----------

export const COMMANDS: CommandEntry[] = [
  // Documents
  (c) => {
    const searching = c.via === "search" && !!c.query?.trim()
    // The tab you're on only shows once you type, so an empty search starts on another document.
    return c.state.tabs
      .filter((t) => t.id !== c.state.activeTabId || searching)
      .map((t) => ({
        id: "tab:" + t.id,
        label: docName(t),
        hint: t.id === c.state.activeTabId ? "This tab" : "Open tab",
        group: "Documents",
        icon: FileTextIcon,
        run: () => switchTab(t.id),
      }))
  },
  (c) => {
    const open = new Set(c.state.tabs.map((t) => t.docId))
    return c.state.library
      .filter((e) => !open.has(e.id) && reopenable(e))
      .slice(0, RECENT)
      .map((e) => ({ id: "recent:" + e.id, label: docName(e), hint: "Recent", group: "Documents", icon: FileTextIcon, run: () => openRecent(e) }))
  },
  {
    id: "newTab",
    label: "New tab",
    group: "Tabs",
    keys: "⌘ T",
    icon: PlusIcon,
    search: false,
    bar: { menu: "File", label: "New Tab" },
    panel: "open",
    run: () => openDialog(),
  },
  {
    id: "open",
    label: "Open file…",
    group: "Documents",
    keys: "⌘ O",
    icon: FolderOpenIcon,
    words: "pdf document",
    bar: { menu: "File", label: "Open…" },
    sheet: "Document",
    sheetLabel: "Open",
    panel: "open",
    run: () => openDialog(),
  },
  { id: "recentMenu", label: "Open Recent", group: "Documents", search: false, sheet: false, bar: { menu: "File", native: "recent" } },
  {
    id: "files",
    label: "Files",
    group: "Documents",
    keys: "⇧ ⌘ O",
    icon: FolderIcon,
    words: "recent documents home",
    sheet: "Document",
    when: () => !isFilesView(),
    bar: { menu: "File" },
    run: showFiles,
  },
  {
    id: "search",
    label: "Search…",
    group: "Smart Sign",
    keys: "⌘ K",
    icon: MagnifyingGlassIcon,
    search: false,
    sheet: "Document",
    sheetLabel: "Search documents, tools and details",
    bar: { menu: "File" },
    overDialogs: true,
    run: () => (isCommandOpen() ? setCommandOpen(false) : setCommandOpen(true)),
  },

  // Place on the page. Paste comes first in the page's right-click menu.
  {
    id: "paste",
    label: "Paste",
    group: "This document",
    keys: "⌘ V",
    icon: ClipboardTextIcon,
    search: false,
    sheet: "Place",
    sheetLabel: "Paste items, a picture or text",
    menus: ["page"],
    when: sign,
    bar: { menu: "Edit", native: "paste" },
    run: (c) => pasteHereAt(c.at),
  },
  // ---------- Blanks and Smart Fill's review (state/finish.ts) ----------
  // Before Signature and the other place keys: on a current blank S, I, D, C and X fill it instead,
  // and while reviewing, Return, Tab and ⌫ step through what Smart Fill placed.
  ...((): Command[] => {
    const onBlank = (c: CommandContext) => c.sign && c.state.blank?.tabId === c.tab?.id && (c.via !== "keys" || focusOnPage())
    const inReview = (c: CommandContext) => c.sign && reviewing(c.state) && (c.via !== "keys" || focusOnPage())
    const fillKey = (id: "signature" | "initials" | "date" | "check" | "cross" | "enter", label: string, keys: string): Command => ({
      id: "blank:" + id,
      label,
      group: "Place on the page",
      keys,
      search: false,
      sheet: "Blanks",
      when: onBlank,
      run: () => fillCurrent(id),
    })
    const reviewKey = (id: string, label: string, keys: string, run: () => unknown, sheet = true): Command => ({
      id: "review:" + id,
      label,
      group: "This document",
      keys,
      search: false,
      sheet: sheet ? "Reviewing Smart Fill" : false,
      keysIn: keys.includes("Tab") ? "items" : undefined,
      when: inReview,
      run,
    })
    return [
      reviewKey("keep", "Keep it and go on", "↩", () => reviewStep(1)),
      reviewKey("keepTab", "Keep it and go on", "Tab", () => reviewStep(1), false),
      reviewKey("back", "Go back", "⇧ Tab", () => reviewStep(-1)),
      reviewKey("remove", "Remove it and go on", "⌫", () => reviewRemove()),
      reviewKey("stop", "Stop reviewing", "Esc", () => endReview()),
      {
        id: "nextBlank",
        label: "Next blank",
        group: "This document",
        keys: "Tab",
        icon: TextboxIcon,
        words: "empty field fill tab",
        search: "typing",
        keysIn: "items",
        sheet: "Blanks",
        when: (c) => c.sign && (c.via !== "keys" || focusOnPage()),
        bar: { menu: "Edit", label: "Next Blank", after: "smartFill" },
        run: () => stepBlank(1),
      },
      {
        id: "prevBlank",
        label: "Previous blank",
        group: "This document",
        keys: "⇧ Tab",
        icon: TextboxIcon,
        words: "empty field fill back",
        search: "typing",
        keysIn: "items",
        sheet: "Blanks",
        when: (c) => c.sign && (c.via !== "keys" || focusOnPage()),
        bar: { menu: "Edit", label: "Previous Blank", after: "nextBlank" },
        run: () => stepBlank(-1),
      },
      { id: "blank:type", label: "Type to fill it", group: "Place on the page", keys: "@Any other key", sheet: "Blanks" },
      fillKey("enter", "Start empty text", "↩"),
      fillKey("signature", "Your signature, sized to it", "S"),
      fillKey("initials", "Your initials, sized to it", "I"),
      fillKey("date", "Today's date", "D"),
      fillKey("check", "Checkmark", "C"),
      fillKey("cross", "Cross", "X"),
      { ...fillKey("enter", "Leave the blank", "Esc"), id: "blank:leave", run: () => leaveBlank() },
      {
        id: "notBlank",
        label: "Not a blank",
        group: "This document",
        icon: XIcon,
        words: "dismiss ignore remove still blank",
        search: false,
        menus: ["blank"],
        when: (c) => !!c.blank && !!c.tab,
        run: (c) => dismissBlank(c.tab!.id, c.blank!),
      },
    ]
  })(),
  {
    id: "signature",
    label: "Signature",
    group: "Place on the page",
    keys: "S",
    icon: SignatureIcon,
    menus: ["page"],
    doc: true,
    when: sign,
    bar: { menu: "Insert" },
    run: slot("signature"),
  },
  {
    id: "initials",
    label: "Initials",
    group: "Place on the page",
    keys: "I",
    icon: PenNibIcon,
    menus: ["page"],
    doc: true,
    when: sign,
    bar: { menu: "Insert" },
    run: slot("initials"),
  },
  (c) =>
    activeSet(c.state)
      .details.map((d, i) => ({ d, i }))
      .filter(({ d }) => d.key.trim() && d.value.trim())
      .map(({ d, i }) => ({
        id: "detail:" + i,
        label: d.value.trim(),
        hint: d.key.trim(),
        group: "Place on the page" as const,
        icon: detailIcon(d.key),
        when: sign,
        bar: { menu: "Insert" as const, sub: "Details", label: d.key.trim() },
        run: (x: CommandContext) => pick({ id: `detail:${i}`, type: "text", text: d.value.trim(), label: d.key.trim().toLowerCase() }, x),
      })),
  {
    id: "date",
    label: "Date",
    group: "Place on the page",
    keys: "D",
    icon: CalendarBlankIcon,
    words: "today",
    searchLabel: (c) => formatDate(activeSet(c.state).dateFormat),
    hint: "Date",
    menus: ["page"],
    doc: true,
    when: sign,
    bar: { menu: "Insert" },
    run: (c) => pick({ id: "detail:date", type: "text", text: formatDate(activeSet(c.state).dateFormat), label: "date" }, c),
  },
  {
    id: "text",
    label: "Text",
    group: "Place on the page",
    keys: "T",
    icon: TextTIcon,
    words: "type write box",
    menus: ["page"],
    doc: true,
    when: sign,
    bar: { menu: "Insert" },
    run: (c) => pick({ id: "text", type: "text" }, c),
  },
  {
    id: "check",
    label: "Checkmark",
    group: "Place on the page",
    keys: "C",
    icon: CheckIcon,
    words: "tick mark box",
    search: "typing",
    menus: ["page"],
    doc: true,
    when: sign,
    bar: { menu: "Insert" },
    run: (c) => pick({ id: "mark:check", type: "mark", kind: "check" }, c),
  },
  {
    id: "cross",
    label: "Cross",
    group: "Place on the page",
    keys: "X",
    icon: XIcon,
    words: "mark box x",
    search: "typing",
    doc: true,
    when: sign,
    bar: { menu: "Insert" },
    run: (c) => pick({ id: "mark:cross", type: "mark", kind: "cross" }, c),
  },
  {
    id: "picture",
    label: "Picture…",
    group: "Place on the page",
    keys: "P",
    icon: ImageIcon,
    words: "image photo logo png jpg",
    search: "typing",
    doc: true,
    when: sign,
    bar: { menu: "Insert" },
    panel: "open",
    run: (c) => (c.state.mode?.type === "image" && c.via === "keys" ? setMode(null) : pickPicture()),
  },
  ...SHAPES.map(
    (sh): Command => ({
      id: "shape:" + sh.kind,
      label: sh.name,
      group: "Place on the page",
      keys: sh.key.toUpperCase(),
      icon: SHAPE_ICONS[sh.kind],
      words: "shape draw",
      search: "typing",
      sheet: "Shapes",
      doc: true,
      when: sign,
      bar: { menu: "Insert" },
      run: (c) => pick({ id: `shape:${sh.kind}`, type: "shape", kind: sh.kind }, c),
    })
  ),
  {
    id: "shapes:straight",
    label: "Square, circle, straight",
    group: "Place on the page",
    keys: "⇧|@while drawing",
    sheet: "Shapes",
  },
  // The built-in stamps, then the person's own (custom stamps belong to the app, not a set).
  (c) =>
    [...STAMPS, ...c.state.customStamps].map(
      (st): Command => ({
        id: "stamp:" + st.label,
        label: st.label,
        hint: "Stamp",
        group: "Place on the page",
        icon: StampIcon,
        when: sign,
        bar: { menu: "Insert", sub: "Stamps" },
        run: (x) => pick({ id: "stamp:" + st.label, type: "stamp", label: st.label, dated: st.dated }, x),
      })
    ),
  {
    id: "newStamp",
    label: "New stamp…",
    group: "Place on the page",
    icon: PlusIcon,
    words: "custom stamp word make add",
    search: "typing",
    when: (c) => c.state.customStamps.length < MAX_CUSTOM_STAMPS,
    bar: { menu: "Insert", sub: "Stamps" },
    run: () => openNewStamp(),
  },
  (c) =>
    c.state.customStamps.map(
      (st): Command => ({
        id: "removeStamp:" + st.label,
        label: `Remove the ${st.label} stamp`,
        group: "Place on the page",
        icon: TrashIcon,
        words: "delete custom stamp",
        search: "typing",
        destructive: true,
        run: () => removeStamp(st.label),
      })
    ),
  { id: "textAnywhere", label: "Text anywhere", group: "Place on the page", keys: "@Double-click", sheet: "Place" },
  { id: "liftPicture", label: "Move a picture in the PDF", group: "Place on the page", keys: "@Drag or double-click it", sheet: "Place" },

  // This document
  {
    id: "smartFill",
    label: "Smart Fill",
    group: "This document",
    keys: "⇧ ⌘ F",
    icon: TextboxIcon,
    words: "autofill fill details",
    aliases: ["autofill"],
    sheet: "Document",
    when: (c) => !!c.tab,
    bar: { menu: "Edit" },
    run: () => smartFill(),
  },
  // The same two actions as the buttons on Smart Fill's result, for the keyboard and for after the notice has gone.
  {
    id: "reviewSmartFill",
    label: "Review Smart Fill",
    group: "This document",
    icon: TextboxIcon,
    words: "check filled places step",
    search: "typing",
    sheet: false,
    when: (c) => !!c.tab && lastFilled(c.tab.id).length > 0,
    bar: { menu: "Edit", after: "smartFill" },
    run: (c) => c.tab && startReview(c.tab.id, lastFilled(c.tab.id)),
  },
  {
    id: "changeSide",
    label: "Change side…",
    group: "This document",
    icon: SignatureIcon,
    words: "agreement contract client contractor landlord tenant which side sign as",
    search: "typing",
    sheet: false,
    when: (c) => !!c.tab && canChangeSide(c.tab.id),
    bar: { menu: "Edit", after: "reviewSmartFill" },
    run: (c) => c.tab && changeSide(c.tab.id),
  },
  {
    id: "addMissing",
    label: "Add missing details…",
    group: "This document",
    icon: IdentificationCardIcon,
    words: "form asks for details add them",
    search: "typing",
    sheet: false,
    when: (c) => !!c.tab && missingNow(c.tab.id).length > 0,
    bar: { menu: "Edit", after: "changeSide" },
    run: (c) => c.tab && askMissing(c.tab.id),
  },
  {
    // Documents save themselves; this saves the editable copy in Files at once and answers "Saved".
    id: "save",
    label: "Save now",
    hint: "Editable copy in Files",
    group: "This document",
    keys: "⌘ S",
    icon: FloppyDiskIcon,
    words: "keep",
    sheet: "Document",
    when: (c) => !!c.tab,
    bar: { menu: "File", label: "Save" },
    run: () => saveActive(),
  },
  {
    id: "export",
    label: "Export PDF…",
    hint: "Signed PDF",
    group: "This document",
    keys: "⌘ E",
    icon: DownloadSimpleIcon,
    words: "signed save download",
    sheet: "Document",
    sheetLabel: "Export the signed PDF",
    when: (c) => !!c.tab,
    bar: { menu: "File" },
    panel: "save",
    run: () => exportActive(),
  },
  {
    id: "rename",
    label: "Rename…",
    group: "This document",
    icon: PencilSimpleIcon,
    words: "name title",
    search: "typing",
    when: (c) => !!c.tab,
    bar: { menu: "File" },
    run: () => setState({ renameOpen: true }),
  },
  {
    id: "showOriginal",
    label: "Show original in Finder",
    group: "This document",
    icon: FolderIcon,
    words: "reveal file folder",
    search: "typing",
    mac: true,
    when: (c) => !!(libEntry(c)?.source || c.tab?.path),
    bar: { menu: "File", label: "Show Original in Finder" },
    run: (c) => showInFinder(libEntry(c)?.source || c.tab!.path, "original"),
  },
  {
    id: "showExported",
    label: "Show exported PDF in Finder",
    group: "This document",
    icon: FileArrowUpIcon,
    words: "reveal file folder",
    search: "typing",
    mac: true,
    when: (c) => !!libEntry(c)?.exported,
    bar: { menu: "File", label: "Show Exported PDF in Finder" },
    run: (c) => showInFinder(libEntry(c)!.exported, "export"),
  },
  // Sending (Mac only): Export with a password, Share, Print, and the system's Import from iPhone or iPad.
  {
    id: "exportPassword",
    label: "Export with a password…",
    group: "This document",
    icon: LockIcon,
    words: "protect encrypt lock signed pdf",
    search: "typing",
    mac: true,
    when: (c) => !!c.tab,
    bar: { menu: "File", label: "Export with Password…", after: "export" },
    run: () => exportWithPassword(),
  },
  {
    id: "share",
    label: "Share…",
    group: "This document",
    icon: ExportIcon,
    words: "send mail messages airdrop signed pdf",
    search: "typing",
    mac: true,
    when: (c) => !!c.tab,
    bar: { menu: "File", after: "export" },
    run: () => shareActive(),
  },
  {
    id: "print",
    label: "Print…",
    group: "This document",
    keys: "⌘ P",
    icon: PrinterIcon,
    words: "paper printer signed pdf",
    search: "typing",
    mac: true,
    sheet: "Document",
    when: (c) => !!c.tab,
    bar: { menu: "File", after: "export" },
    run: () => printActive(),
  },
  { id: "importDevice", label: "Import from iPhone or iPad", group: "Documents", search: false, sheet: false, mac: true, bar: { menu: "File", native: "importDevice", after: "recentMenu" } },
  ...TOOLS.map(
    (t): Command => ({
      id: "tool:" + t.id,
      label: toolLabel(t),
      group: "Tools",
      icon: t.icon,
      words: t.words,
      bar: { menu: "File", sub: "PDF Tools" },
      run: () => runTool(t.id),
    })
  ),
  {
    id: "closeTab",
    label: "Close tab",
    group: "Tabs",
    keys: "⌘ W",
    icon: XIcon,
    words: "document",
    search: "typing",
    when: (c) => !!c.tab,
    bar: { menu: "File", label: "Close Tab" },
    run: () => {
      commitEditing()
      return closeTab()
    },
  },
  { id: "closeWindow", label: "Close Window", group: "Tabs", keys: "⇧ ⌘ W", search: false, sheet: false, bar: { menu: "File", native: "closeWindow" } },

  // Edit
  {
    id: "undo",
    label: "Undo",
    group: "This document",
    keys: "⌘ Z",
    icon: ArrowUUpLeftIcon,
    search: "typing",
    keysIn: "page",
    sheet: "Document",
    when: (c) => (c.typing ? true : !!c.tab?.undo.length && !c.state.pageBusy),
    bar: { menu: "Edit" },
    run: (c) => (c.typing ? document.execCommand("undo") : undo()),
  },
  {
    id: "redo",
    label: "Redo",
    group: "This document",
    keys: "⇧ ⌘ Z",
    icon: ArrowUUpRightIcon,
    search: "typing",
    keysIn: "page",
    sheet: "Document",
    when: (c) => (c.typing ? true : !!c.tab?.redo.length && !c.state.pageBusy),
    bar: { menu: "Edit" },
    run: (c) => (c.typing ? document.execCommand("redo") : redo()),
  },
  { id: "cut", label: "Cut", group: "Selected item", keys: "⌘ X", search: false, sheet: false, bar: { menu: "Edit", native: "cut" } },
  {
    id: "editText",
    label: "Edit text",
    group: "Selected item",
    keys: "↩",
    icon: PencilSimpleIcon,
    search: false,
    menus: ["item"],
    when: (c) => one(c) && c.annos[0].type === "text",
    run: (c) => setState({ selected: c.ids[0], editingText: c.ids[0] }),
  },
  {
    id: "duplicate",
    label: "Duplicate",
    group: "Selected item",
    keys: "⌘ D",
    icon: CopyIcon,
    menus: ["item", "items"],
    when: some,
    bar: { menu: "Edit" },
    run: (c) => (c.ids.length === 1 ? duplicateAnno(c.ids[0]) : duplicateAnnos(c.ids)),
  },
  {
    id: "copyToAll",
    label: "Copy to every page",
    group: "Selected item",
    keys: "⇧ ⌘ D",
    icon: StackPlusIcon,
    words: "all pages repeat each",
    menus: ["item"],
    when: (c) => some(c) && (c.tab?.pages.length ?? 0) > 1,
    bar: { menu: "Edit", label: "Copy to Every Page" },
    run: (c) => (c.ids.length === 1 ? copyToAllPages(c.ids[0]) : copyAnnosToAllPages(c.ids)),
  },
  {
    id: "copy",
    label: "Copy",
    group: "Selected item",
    keys: "⌘ C",
    icon: CopyIcon,
    words: "clipboard",
    menus: ["item", "items"],
    sheetLabel: "Copy",
    when: some,
    bar: { menu: "Edit", native: "copy" },
    run: (c) => copyItems(c.ids),
  },
  {
    id: "saveDetail",
    label: "Save as detail",
    group: "Selected item",
    icon: IdentificationCardIcon,
    words: "remember set",
    menus: ["item"],
    when: (c) => one(c) && c.annos[0].type === "text" && !!detailLabelFor(c.annos[0]),
    run: (c) => saveAsDetail(c.annos[0] as TextAnno),
  },
  {
    id: "selectAll",
    label: "Select all",
    group: "Selected item",
    keys: "⌘ A",
    icon: SelectionAllIcon,
    words: "every item page",
    search: "typing",
    keysIn: "page",
    sheetLabel: "Select every item on the page",
    when: sign,
    bar: { menu: "Edit", label: "Select All", native: "selectAll" },
    run: () => selectAllOnPage(getPageInView()),
  },
  {
    id: "delete",
    label: "Delete",
    group: "Selected item",
    keys: "⌫",
    icon: TrashIcon,
    words: "remove",
    menus: ["item", "items"],
    destructive: true,
    when: some,
    bar: { menu: "Edit" },
    run: (c) => (c.ids.length === 1 ? removeAnno(c.ids[0]) : removeAnnos(c.ids)),
  },
  { id: "move", label: "Move", group: "Selected item", keys: "← ↑ → ↓", sheet: "Selected item" },
  { id: "moveFar", label: "Move further", group: "Selected item", keys: "⇧|@+ arrows", sheet: "Selected item" },
  { id: "addToSelection", label: "Add to the selection", group: "Selected item", keys: "⇧|@click", sheet: "Selected item" },
  {
    id: "bold",
    label: "Bold",
    group: "Selected item",
    keys: "⌘ B",
    icon: TextBIcon,
    search: "typing",
    when: (c) => texts(c).length > 0,
    checked: (c) => texts(c).length > 0 && texts(c).every((a) => a.bold),
    bar: { menu: "Format" },
    run: (c) => styleOf(c, "bold"),
  },
  {
    id: "italic",
    label: "Italic",
    group: "Selected item",
    keys: "⌘ I",
    icon: TextItalicIcon,
    search: "typing",
    when: (c) => texts(c).length > 0,
    checked: (c) => texts(c).length > 0 && texts(c).every((a) => a.italic),
    bar: { menu: "Format" },
    run: (c) => styleOf(c, "italic"),
  },
  {
    id: "underline",
    label: "Underline",
    group: "Selected item",
    keys: "⌘ U",
    icon: TextUnderlineIcon,
    search: "typing",
    when: (c) => texts(c).length > 0,
    checked: (c) => texts(c).length > 0 && texts(c).every((a) => a.underline),
    bar: { menu: "Format" },
    run: (c) => styleOf(c, "underline"),
  },
  {
    id: "smaller",
    label: "Smaller text",
    group: "Selected item",
    keys: "⌘ [",
    icon: MinusIcon,
    search: "typing",
    keysIn: "items",
    when: sign,
    bar: { menu: "Format", label: "Smaller Text" },
    run: (c) => sizeStep(c, -1),
  },
  {
    id: "larger",
    label: "Larger text",
    group: "Selected item",
    keys: "⌘ ]",
    icon: PlusIcon,
    search: "typing",
    keysIn: "items",
    when: sign,
    bar: { menu: "Format", label: "Larger Text" },
    run: (c) => sizeStep(c, 1),
  },
  { id: "deselect", label: "Deselect", group: "Selected item", keys: "Esc", sheet: "Selected item" },

  // View
  {
    id: "signView",
    label: "Sign view",
    group: "This document",
    icon: SignatureIcon,
    words: "place items",
    search: "typing",
    when: (c) => !!c.tab,
    checked: (c) => c.tab?.view === "sign",
    bar: { menu: "View", label: "Sign" },
    run: () => setView("sign"),
  },
  {
    id: "pagesView",
    label: "Pages view",
    group: "This document",
    icon: SquaresFourIcon,
    words: "organize reorder rotate thumbnails",
    search: "typing",
    when: (c) => !!c.tab,
    checked: (c) => c.tab?.view === "pages",
    bar: { menu: "View", label: "Pages" },
    run: () => setView("pages"),
  },
  {
    id: "zoomIn",
    label: "Zoom in",
    group: "This document",
    keys: "⌘ +",
    icon: PlusIcon,
    words: "larger bigger",
    search: "typing",
    sheet: "View",
    when: sign,
    bar: { menu: "View", label: "Zoom In" },
    run: zoomIn,
  },
  {
    id: "zoomOut",
    label: "Zoom out",
    group: "This document",
    keys: "⌘ −",
    icon: MinusIcon,
    words: "smaller",
    search: "typing",
    sheet: "View",
    when: sign,
    bar: { menu: "View", label: "Zoom Out" },
    run: zoomOut,
  },
  {
    id: "zoomFit",
    label: "Fit width",
    group: "This document",
    keys: "⌘ 0",
    icon: ArrowsHorizontalIcon,
    words: "zoom actual size",
    search: "typing",
    sheet: "View",
    when: sign,
    bar: { menu: "View", label: "Fit Width" },
    run: zoomFit,
  },
  {
    id: "firstPage",
    label: "First page",
    group: "This document",
    keys: "Home",
    icon: ArrowRightIcon,
    search: "typing",
    sheet: "View",
    when: sign,
    run: () => goToPage(0),
  },
  {
    id: "lastPage",
    label: "Last page",
    group: "This document",
    keys: "End",
    icon: ArrowRightIcon,
    search: "typing",
    sheet: "View",
    when: sign,
    run: (c) => goToPage(c.tab!.pages.length - 1),
  },
  { id: "scrollScreen", label: "Scroll a screen", group: "This document", keys: "Space|⇧ Space", sheet: "View" },
  { id: "copyPdf", label: "Copy selected text or picture", group: "This document", keys: "⌘ C", sheet: "View" },
  ...(
    [
      ["themeSystem", "Match Mac", "Match System", MonitorIcon, "system"],
      ["themeLight", "Light", "Light", SunIcon, "light"],
      ["themeDark", "Dark", "Dark", MoonIcon, "dark"],
    ] as const
  ).map(
    ([id, label, barLabel, icon, value]): Command => ({
      id,
      label,
      group: "Smart Sign",
      icon,
      hint: "Appearance",
      words: "theme appearance mode colour color",
      search: "typing",
      checked: (c) => c.state.theme === value,
      bar: { menu: "View", sub: "Appearance", label: barLabel },
      run: () => applyTheme(value, true),
    })
  ),
  ...SKY_ARTS.map(
    ({ id, name }): Command => ({
      id: "sky:" + id,
      label: id === "off" ? "No sidebar sky" : name,
      group: "Smart Sign",
      icon: SidebarSimpleIcon,
      hint: "Sidebar sky",
      words: "sidebar sky picture background stars appearance",
      search: "typing",
      checked: (c) => c.state.skyArt === id,
      bar: { menu: "View", sub: "Sidebar Sky", label: name.replace(/\b\w/g, (ch) => ch.toUpperCase()) },
      run: () => pickSkyArt(id),
    })
  ),
  {
    id: "snapBlanks",
    label: "Snap into blanks",
    group: "Smart Sign",
    icon: MagnetIcon,
    hint: (c) => (c.state.snapBlanks ? "On" : "Off"),
    words: "snap blanks boxes lines place freely magnet",
    search: "typing",
    checked: (c) => c.state.snapBlanks,
    bar: { menu: "View", label: "Snap into Blanks" },
    run: (c) => setSnapBlanks(!c.state.snapBlanks),
  },

  // Signature sets
  (c) =>
    c.state.sets
      .filter((s) => s.id !== c.state.activeSetId)
      .map((s) => ({ id: "set:" + s.id, label: s.name, hint: "Use this set", group: "Signature sets" as const, icon: UserIcon, run: () => selectSet(s.id) })),
  {
    id: "editSet",
    label: "Edit signature set…",
    group: "Signature sets",
    icon: PencilSimpleIcon,
    words: "change details signature initials",
    search: "typing",
    run: (c) => openSetDialog(c.state.activeSetId),
  },
  { id: "newSet", label: "New signature set…", group: "Signature sets", icon: PlusIcon, run: () => openSetDialog(null) },
  {
    id: "someoneElseSigns",
    label: "Someone else signs…",
    group: "Signature sets",
    icon: IdentificationCardIcon,
    words: "guest other person their signature witness",
    search: "typing",
    doc: true,
    when: sign,
    bar: { menu: "Insert", label: "Someone Else Signs…", after: "initials" },
    run: () => someoneElseSigns(),
  },

  // Tabs
  {
    id: "nextTab",
    label: "Next tab",
    group: "Tabs",
    keys: "⌃ Tab",
    search: "typing",
    icon: ArrowRightIcon,
    when: (c) => c.state.tabs.length > 0,
    bar: { menu: "Window", label: "Show Next Tab" },
    run: () => stepTab(1),
  },
  {
    id: "prevTab",
    label: "Previous tab",
    group: "Tabs",
    keys: "⌃ ⇧ Tab",
    search: "typing",
    icon: ArrowRightIcon,
    when: (c) => c.state.tabs.length > 0,
    bar: { menu: "Window", label: "Show Previous Tab" },
    run: () => stepTab(-1),
  },
  { id: "goToTab", label: "Go to tab", group: "Tabs", keys: "⌘ 1|@to 9" },

  // Pages view: its keys are the organizer's own.
  { id: "pages:selectAll", label: "Select all", group: "Pages view", keys: "⌘ A" },
  { id: "pages:turn", label: "Turn right, left", group: "Pages view", keys: "R|⇧ R" },
  { id: "pages:duplicate", label: "Duplicate", group: "Pages view", keys: "⌘ D" },
  { id: "pages:delete", label: "Delete", group: "Pages view", keys: "⌫" },
  { id: "pages:open", label: "Open the page", group: "Pages view", keys: "↩" },

  // Smart Sign
  {
    id: "settings",
    label: "Settings",
    group: "Smart Sign",
    keys: "⌘ ,",
    icon: SlidersHorizontalIcon,
    words: "preferences appearance theme dark light updates",
    sheet: "View",
    bar: { menu: "App", label: "Settings…" },
    run: () => setState({ settingsOpen: true }),
  },
  {
    id: "shortcuts",
    label: "Keyboard shortcuts",
    group: "Smart Sign",
    keys: "?",
    icon: KeyboardIcon,
    words: "keys hotkeys",
    sheet: "View",
    bar: { menu: "Help", label: "Keyboard Shortcuts" },
    run: () => setState({ keysOpen: true }),
  },
  {
    id: "about",
    label: "About Smart Sign",
    group: "Smart Sign",
    icon: InfoIcon,
    words: "version nib",
    bar: { menu: "App" },
    run: () => setState({ aboutOpen: true }),
  },
]

// ---------- Reading the list ----------

const isEditable = (el: Element | null) =>
  !!el && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || (el as HTMLElement).isContentEditable)

/** The context for the selection and focus right now. */
export function contextNow(via: Via, extra: Partial<CommandContext> = {}): CommandContext {
  const state = getState()
  const tab = activeTab(state)
  const ids = extra.ids ?? selectedIds(state)
  const annos = tab ? ids.map((id) => tab.annos.find((a) => a.id === id)).filter((a): a is Anno => !!a) : []
  return {
    state,
    tab,
    sign: !!tab && tab.view === "sign" && !isFilesView(),
    ids,
    annos,
    // ⌘K's own field and a menu's focus don't count: the command acts on the page behind them.
    typing: (via === "keys" || via === "bar") && typeof document !== "undefined" && isEditable(document.activeElement),
    via,
    ...extra,
  }
}

/** Every command for a context, dynamic entries made, Mac-only ones left out of the browser build. */
export function commandsFor(c: CommandContext): Command[] {
  const out: Command[] = []
  for (const e of COMMANDS) {
    for (const cmd of typeof e === "function" ? e(c) : [e]) if (!cmd.mac || isNative) out.push(cmd)
  }
  return out
}

export const applies = (cmd: Command, c: CommandContext) => !!cmd.run && (!cmd.when || cmd.when(c))

/** Finds a command by id or by an earlier name. */
export function findCommand(name: string, c: CommandContext): Command | undefined {
  const list = commandsFor(c)
  return list.find((x) => x.id === name) || list.find((x) => x.aliases?.includes(name))
}

/** A command's keys, for a tooltip: keysOf("duplicate") is "⌘ D". */
export function keysOf(id: string): string | undefined {
  for (const e of COMMANDS) if (typeof e !== "function" && e.id === id) return e.keys
  return undefined
}

/** Runs a command now, if it applies. Returns what it returned. */
export function runCommand(cmd: Command, c: CommandContext) {
  if (!applies(cmd, c)) {
    if (cmd.doc && !c.tab) needDoc(c)
    return undefined
  }
  return cmd.run!(c)
}

// ---------- Keys ----------

export type KeyCombo = { key: string; cmd: boolean; shift: boolean; alt: boolean; ctrl: boolean }

const KEY_NAMES: Record<string, string> = { "−": "-", "+": "=", Tab: "Tab", "⌫": "Backspace", Esc: "Escape", "↩": "Enter", Space: " " }

/** "⇧ ⌘ D" as a key combination; null for sheet-only spellings with alternatives. */
export function parseKeys(keys: string | undefined): KeyCombo | null {
  if (!keys || keys.includes("|") || keys.includes("@") || keys.includes("←")) return null
  const parts = keys.split(" ")
  const last = parts[parts.length - 1]
  const mods = new Set(parts.slice(0, -1))
  return {
    key: KEY_NAMES[last] ?? last.toLowerCase(),
    cmd: mods.has("⌘"),
    shift: mods.has("⇧"),
    alt: mods.has("⌥"),
    ctrl: mods.has("⌃"),
  }
}

/** Whether a key event is this combination. Letters ignore Caps Lock; "?" and "+" carry their own Shift. */
export function matchesKey(k: KeyCombo, e: KeyboardEvent) {
  const key = e.key === "Delete" ? "Backspace" : e.key === "+" ? "=" : e.key.length === 1 ? e.key.toLowerCase() : e.key
  if (key !== k.key && !(k.key === "?" && key === "/" && e.shiftKey)) return false
  // Outside the Mac, Ctrl stands in for ⌘.
  const cmd = e.metaKey || (!isNative && e.ctrlKey && !k.ctrl)
  if (cmd !== k.cmd || e.altKey !== k.alt) return false
  if (k.ctrl !== (e.ctrlKey && (k.ctrl || isNative))) return false
  if (k.key === "?" || k.key === "=") return true
  return e.shiftKey === k.shift
}

/** A bare key (a letter, ⌫, ?) that must never fire while typing, nor come from the Mac menu. */
export const isBare = (k: KeyCombo) => !k.cmd && !k.ctrl

/**
 * The command a key press runs, if any. In the Mac app the menu bar handles its ⌘ shortcuts, so the
 * page leaves those keys for it (a key the page doesn't take goes on to the menu bar).
 */
export function commandForKey(e: KeyboardEvent, c: CommandContext, inText: boolean, inField: boolean): Command | null {
  for (const cmd of commandsFor(c)) {
    const k = parseKeys(cmd.keys)
    if (!k || !cmd.run || !matchesKey(k, e)) continue
    // Copy, cut and paste arrive as clipboard events (and from the Mac's Edit menu), not as keys.
    if (cmd.bar?.native && cmd.bar.native !== "selectAll") continue
    if (isNative && cmd.bar && !cmd.bar.native && !isBare(k)) continue
    const where = cmd.keysIn ?? (isBare(k) ? "page" : "anywhere")
    if (where === "page" && (inText || inField)) continue
    if (where === "items" && inField) continue
    if (!cmd.when || cmd.when(c) || (cmd.doc && !c.tab)) return cmd
  }
  return null
}

// ---------- Right-click menus ----------

/** Where the built-in entries sit in the right-click menus. Others follow in list order, Delete stays last. */
const MENU_POS: Record<string, number> = {
  editText: 0, duplicate: 1, copyToAll: 2, copy: 3, saveDetail: 4,
  paste: 0, signature: 1, initials: 2, text: 3, date: 4, check: 5,
}

/** The entries of a right-click menu, with a separator (null) between groups and before Delete. */
export function menuEntries(kind: MenuKind, c: CommandContext): (Command | null)[] {
  const all = commandsFor(c)
  const pos = (cmd: Command) => (cmd.destructive ? 1000 : 0) + (MENU_POS[cmd.id] ?? 100 + all.indexOf(cmd))
  const list = all
    .filter((cmd) => {
      const m = cmd.menus || []
      const shown = m.includes(kind) || (kind === "blank" && m.includes("page"))
      return shown && applies(cmd, c)
    })
    .sort((a, b) => pos(a) - pos(b))
  const out: (Command | null)[] = []
  list.forEach((cmd, i) => {
    const prev = list[i - 1]
    if (prev && (prev.group !== cmd.group || (cmd.destructive && !prev.destructive))) out.push(null)
    out.push(cmd)
  })
  return out
}

// ---------- The shortcuts sheet ----------

const SHEET_OF: Record<Group, string> = {
  Documents: "Document",
  "Place on the page": "Place",
  "This document": "Document",
  "Selected item": "Selected item",
  Tools: "Document",
  "Signature sets": "Document",
  "Smart Sign": "View",
  Tabs: "Tabs",
  "Pages view": "Pages view",
}
export const SHEET_ORDER = ["Document", "Place", "Shapes", "Blanks", "Reviewing Smart Fill", "Selected item", "Tabs", "Pages view", "View"]

/** The shortcuts sheet: every command with keys, by section. Static, so README can be checked against it. */
export function sheetSections(): { title: string; rows: { label: string; keys: string }[] }[] {
  const rows = new Map<string, { label: string; keys: string }[]>(SHEET_ORDER.map((t) => [t, []]))
  for (const e of COMMANDS) {
    if (typeof e === "function" || !e.keys || e.sheet === false || (e.mac && !isNative)) continue
    const title = e.sheet || SHEET_OF[e.group]
    rows.get(title)?.push({ label: e.sheetLabel || e.label, keys: e.keys })
  }
  return SHEET_ORDER.map((title) => ({ title, rows: rows.get(title)! })).filter((s) => s.rows.length)
}

// ---------- The Mac menu bar ----------

export type BarItem =
  | { sep: true }
  | { id: string; title: string; key: string; mods: string; hint: boolean; native?: NativeItem }
  | { title: string; items: BarItem[] }

const BAR_ORDER: BarMenu[] = ["App", "File", "Edit", "Format", "Insert", "View", "Window", "Help"]
const BAR_TITLE: Record<BarMenu, string> = { App: "", File: "File", Edit: "Edit", Format: "Format", Insert: "Insert", View: "View", Window: "Window", Help: "Help" }

const SWIFT_KEYS: Record<string, string> = { Backspace: "\b", Tab: "\t", Escape: "\u001b", Enter: "\r", Home: "", End: "" }

function barItem(cmd: Command): BarItem {
  const k = parseKeys(cmd.keys)
  const mods = k ? [k.cmd && "cmd", k.shift && "shift", k.alt && "opt", k.ctrl && "ctrl"].filter(Boolean).join(" ") : ""
  const key = k ? (SWIFT_KEYS[k.key] ?? k.key) : ""
  return { id: cmd.id, title: cmd.bar?.label || cmd.label, key, mods, hint: !!k && isBare(k), native: cmd.bar?.native }
}

/**
 * Where the built-in commands sit in their menu. The whole number is the section: a separator goes
 * between sections. Commands not listed go at the end, or right after the command named in `bar.after`.
 */
const BAR_POS: Record<string, number> = {
  about: 1, settings: 2,
  newTab: 1, open: 1.1, recentMenu: 1.2, files: 1.3, search: 1.4,
  save: 2, export: 2.1,
  rename: 3, showOriginal: 3.1, showExported: 3.2,
  "sub:PDF Tools": 4,
  closeTab: 5, closeWindow: 5.1,
  undo: 1, redo: 1.1,
  cut: 2, copy: 2.1, paste: 2.2, selectAll: 2.3,
  duplicate: 3, copyToAll: 3.1, delete: 3.2,
  smartFill: 4,
  bold: 1, italic: 1.1, underline: 1.2, smaller: 2, larger: 2.1,
  signature: 1, initials: 1.1, "sub:Details": 1.2, date: 1.3, text: 1.4, check: 1.5, cross: 1.6, picture: 1.7,
  "shape:rect": 2, "shape:ellipse": 2.1, "shape:line": 2.2, "shape:arrow": 2.3,
  "sub:Stamps": 3,
  signView: 1, pagesView: 1.1, zoomIn: 2, zoomOut: 2.1, zoomFit: 2.2, "sub:Appearance": 3, "sub:Sidebar Sky": 3.1,
  nextTab: 1, prevTab: 1.1,
  shortcuts: 1,
}

/** The menu bar as the Mac app builds it: menus of items, submenus and separators. */
export function barMenus(c: CommandContext): { title: string; menu: BarMenu; items: BarItem[] }[] {
  const by = new Map<BarMenu, Command[]>()
  for (const cmd of commandsFor(c)) {
    if (!cmd.bar || (!cmd.run && !cmd.bar.native)) continue
    by.set(cmd.bar.menu, [...(by.get(cmd.bar.menu) || []), cmd])
  }
  return BAR_ORDER.filter((m) => by.has(m)).map((menu) => {
    const list = by.get(menu)!
    // One row per command, or per submenu holding several.
    type Row = { key: string; pos: number; item: BarItem }
    const rows: Row[] = []
    const subs = new Map<string, BarItem[]>()
    const posOf = (key: string, i: number): number => {
      if (BAR_POS[key] != null) return BAR_POS[key]
      const after = list.find((x) => x.id === key)?.bar?.after
      const base = after ? posOf(after, -1) : NaN
      return Number.isFinite(base) ? base + 0.001 * (i + 1) : 90 + 0.001 * i
    }
    list.forEach((cmd, i) => {
      const sub = cmd.bar!.sub
      if (sub) {
        if (!subs.has(sub)) {
          subs.set(sub, [])
          rows.push({ key: "sub:" + sub, pos: BAR_POS["sub:" + sub] ?? posOf(cmd.id, i), item: { title: sub, items: subs.get(sub)! } })
        }
        subs.get(sub)!.push(barItem(cmd))
        return
      }
      rows.push({ key: cmd.id, pos: posOf(cmd.id, i), item: barItem(cmd) })
    })
    rows.sort((a, b) => a.pos - b.pos)
    const items: BarItem[] = []
    rows.forEach((r, i) => {
      if (i && Math.floor(rows[i - 1].pos) !== Math.floor(r.pos)) items.push({ sep: true })
      items.push(r.item)
    })
    return { title: BAR_TITLE[menu], menu, items }
  })
}

/** Enabled and ticked, for each menu-bar command, as the Mac app greys and ticks them. */
export function barState(c: CommandContext, overlay: boolean): Record<string, [boolean, boolean]> {
  const out: Record<string, [boolean, boolean]> = {}
  for (const cmd of commandsFor(c)) {
    if (!cmd.bar || cmd.bar.native) continue
    // With a dialog or menu open, menu bar commands would act on the page behind it.
    const blocked = overlay && !cmd.overDialogs && !(c.typing && (cmd.id === "undo" || cmd.id === "redo"))
    out[cmd.id] = [!blocked && applies(cmd, c), !!cmd.checked?.(c)]
  }
  return out
}
