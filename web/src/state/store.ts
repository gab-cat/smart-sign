import { useSyncExternalStore } from "react"
import { cleanLibrary, type LibEntry } from "@/lib/library"
import { load, loadSets, loadTheme } from "@/lib/persist"
import { inOrder } from "@/lib/session"
import { DEFAULT_SHAPE_STYLE } from "@/lib/shapes"
import { cleanCustomStamps, type CustomStamp } from "@/lib/stamps"
import type { Blank, Side } from "@/lib/autofill"
import type { Mode, ShapeKind, ShapeStyle, SigSet, SkyArt, Slot, Tab, Theme, Waiting } from "@/lib/types"

export type ToolId = "combine" | "convert" | "compress" | "split" | "images" | "text"

export type Confirm = {
  title: string
  body: string
  action: string
  /** A third answer that throws work away, such as "Don’t save". It shows in red. */
  alt?: string
  destructive?: boolean
  resolve: (answer: Answer) => void
}
export type Answer = "ok" | "alt" | "cancel"

/** Where a drawn or imported signature goes: the set in use, the set dialog's draft, or someone else's signature to place once. */
export type DrawTarget = { slot: Slot; into: "active" | "draft" | "guest" }

export type AppState = {
  sets: SigSet[]
  activeSetId: string
  theme: Theme
  dark: boolean
  tabs: Tab[]
  activeTabId: string | null
  /** Tabs from last time that haven't been read yet (state/session.ts). In the strip like the rest; see stripTabs. */
  waiting: Waiting[]
  /** The waiting tab being read now, by its id: it shows as the selected tab. */
  opening: string | null
  mode: Mode | null
  /** The one selected item, or null when nothing or several items are selected. */
  selected: number | null
  /** Every selected item. Kept in step with `selected` by setState, so either can be set alone. */
  selection: number[]
  editingText: number | null
  pageSel: number[]
  filling: boolean
  /** Writing the signed PDF (Export). */
  exporting: boolean
  /** Documents opened before, newest first, and which of them have a saved copy. */
  library: LibEntry[]
  pageBusy: boolean
  updateVersion: string | null
  /** This app's version, and whether it can update itself. Only in the Mac app. */
  appInfo: { version: string; updates: boolean; autoUpdate?: boolean } | null
  flash: number[]
  /** An empty blank being pointed out, from the "Still blank" list. */
  spot: { page: number; x0: number; x1: number; y0: number; y1: number; at: number } | null
  setDialog: { id: string | null; focus?: "name" | "details" } | null
  draft: SigSet | null
  draw: DrawTarget | null
  keysOpen: boolean
  settingsOpen: boolean
  aboutOpen: boolean
  /** The welcome screens, shown once on first launch and again from Settings. */
  welcome: boolean
  /** The guided tour's current stop, from 0. */
  tour: number | null
  tool: { id: ToolId; tabId?: string } | null
  confirm: Confirm | null
  renameOpen: boolean
  /** Files are being dragged over the window. */
  dropping: boolean
  /** A sidebar item is being dragged onto the pages. */
  dragging: boolean
  /** Line width and fill for new shapes. */
  shapeStyle: ShapeStyle
  /** What the Shapes button shows: the shape or mark used last. */
  lastShape: ShapeKind | "check" | "cross"
  /** Sidebar sections folded shut, remembered between launches. */
  folded: Record<string, boolean>
  /** Where the Sign and Pages switch sits in the toolbar. */
  switchAt: "middle" | "right"
  /** The picture behind the top of the sidebar, chosen in Settings. */
  skyArt: SkyArt
  /** Placing or dragging an item near a blank snaps it in (state/snapping.ts), unless turned off in Settings. */
  snapBlanks: boolean
  /** Whether this app opens PDFs by default (null until the Mac app answers). */
  pdfDefault: boolean | null
  /** The person said not now to opening PDFs with this app. */
  defaultAskDismissed: boolean
  /** A picture inside the PDF that was clicked, to copy or save. */
  pdfImage: { page: number; index: number } | null
  /** A protected PDF waiting for its password. `submit` answers an error to show, or null once it opened. */
  password: { name: string; submit: (password: string) => Promise<string | null>; cancel: () => void } | null
  /** Stamps the person made, after the built-in four. */
  customStamps: CustomStamp[]
  /** The new-stamp popover in the Stamps section is open. */
  newStamp: boolean
  /** The tab Export with a password is asking about, while its dialog is open. */
  exportPassword: string | null
  /** The blank Tab is on (state/finish.ts): outlined on the page, filled by the next key. */
  blank: { tabId: string; blank: Blank } | null
  /** Stepping through what Smart Fill placed: the items in reading order and the one shown. */
  review: { tabId: string; ids: number[]; at: number } | null
  /** Labels the form asks for that the active set has no detail for, to ask in a dialog. */
  missing: { tabId: string; labels: string[] } | null
  /**
   * The sides of an agreement to choose from, while the dialog asks. `now` is the one Smart Fill took, when
   * changing it, and `rest` whether there's more to fill than the signature blocks.
   */
  sides: { tabId: string; sides: Side[]; now: string | null; rest: boolean } | null
}

function loadShapeStyle(): ShapeStyle {
  const v = load<Partial<ShapeStyle> | null>("shapeStyle", null) || {}
  return {
    stroke: [1, 2, 4].includes(Number(v.stroke)) ? Number(v.stroke) : DEFAULT_SHAPE_STYLE.stroke,
    fill: !!v.fill,
  }
}

const SKY_ARTS: readonly SkyArt[] = ["stars", "stream", "planets", "aurora", "constellations", "moon", "off"]

/** The starry night unless another sky was picked. */
function loadSkyArt(): SkyArt {
  const v = load<string>("skyArt", "stars")
  return (SKY_ARTS as readonly string[]).includes(v) ? (v as SkyArt) : "stars"
}

const { sets, activeSetId } = loadSets()

let state: AppState = {
  sets,
  activeSetId,
  theme: loadTheme(),
  dark: false,
  tabs: [],
  activeTabId: null,
  waiting: [],
  opening: null,
  mode: null,
  selected: null,
  selection: [],
  editingText: null,
  pageSel: [],
  filling: false,
  exporting: false,
  library: cleanLibrary(load("library", [])),
  pageBusy: false,
  updateVersion: null,
  appInfo: null,
  flash: [],
  spot: null,
  setDialog: null,
  draft: null,
  draw: null,
  keysOpen: false,
  settingsOpen: false,
  aboutOpen: false,
  welcome: !load<boolean>("welcomed", false),
  tour: null,
  tool: null,
  confirm: null,
  renameOpen: false,
  dropping: false,
  dragging: false,
  shapeStyle: loadShapeStyle(),
  lastShape: "rect",
  folded: load<Record<string, boolean>>("folded", {}),
  switchAt: load<string>("switchAt", "middle") === "right" ? "right" : "middle",
  skyArt: loadSkyArt(),
  snapBlanks: load<boolean>("snapBlanks", true) !== false,
  pdfDefault: null,
  defaultAskDismissed: !!load<boolean>("defaultAskDismissed", false),
  pdfImage: null,
  password: null,
  customStamps: cleanCustomStamps(load("customStamps", [])),
  newStamp: false,
  exportPassword: null,
  blank: null,
  review: null,
  missing: null,
  sides: null,
}

const listeners = new Set<() => void>()

const NO_SELECTION: number[] = []
/**
 * Code that sets only `selected` (most of the app) or only `selection` (several items) leaves the
 * other in step: one selected item is in both, several are only in `selection`.
 */
function selectionPatch(patch: Partial<AppState>): Partial<AppState> {
  const one = "selected" in patch
  const many = "selection" in patch
  if (one && !many) {
    const id = patch.selected
    if (id == null) return { selection: NO_SELECTION }
    return state.selection.length === 1 && state.selection[0] === id ? { selection: state.selection } : { selection: [id] }
  }
  if (many && !one) {
    const list = patch.selection || NO_SELECTION
    return { selection: list.length ? list : NO_SELECTION, selected: list.length === 1 ? list[0] : null }
  }
  return {}
}

export const getState = () => state

export function setState(update: Partial<AppState> | ((s: AppState) => Partial<AppState>)) {
  const patch = typeof update === "function" ? update(state) : update
  state = { ...state, ...patch, ...selectionPatch(patch) }
  listeners.forEach((l) => l())
}

export function subscribe(l: () => void) {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

/** Reads part of the state. The selector must return a value already in the state, or a primitive. */
export function useApp<T>(selector: (s: AppState) => T): T {
  return useSyncExternalStore(subscribe, () => selector(state))
}

export const activeSet = (s: AppState = state) => s.sets.find((x) => x.id === s.activeSetId) || s.sets[0]
export const activeTab = (s: AppState = state) => s.tabs.find((t) => t.id === s.activeTabId) || null

/** Every tab in the strip, in order: open documents and ones not read yet. Makes a new list, so not for useApp. */
export const stripTabs = (s: Pick<AppState, "tabs" | "waiting"> = state): (Tab | Waiting)[] => (s.waiting.length ? inOrder<Tab | Waiting>([...s.tabs, ...s.waiting]) : s.tabs)
/** The documents that have a tab, read or not. */
export const openDocIds = (s: Pick<AppState, "tabs" | "waiting"> = state) => new Set([...s.tabs, ...s.waiting].map((t) => t.docId))

export function updateTab(id: string, update: Partial<Tab> | ((t: Tab) => Partial<Tab>)) {
  setState((s) => ({
    tabs: s.tabs.map((t) => (t.id === id ? { ...t, ...(typeof update === "function" ? update(t) : update) } : t)),
  }))
}

/** Asks a question in a dialog with up to three answers. */
export function choose(q: Omit<Confirm, "resolve">): Promise<Answer> {
  return new Promise((resolve) => {
    setState({ confirm: { ...q, resolve } })
  })
}

/** Asks a yes-or-no question in a dialog. */
export const ask = (q: Omit<Confirm, "resolve" | "alt">) => choose(q).then((a) => a === "ok")
