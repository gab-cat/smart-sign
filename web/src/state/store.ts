import { useSyncExternalStore } from "react"
import { loadSets, loadTheme } from "@/lib/persist"
import type { Mode, SigSet, Slot, Tab, Theme } from "@/lib/types"

export type ToolId = "combine" | "convert" | "compress" | "split" | "images" | "text"

export type Confirm = {
  title: string
  body: string
  action: string
  destructive?: boolean
  resolve: (ok: boolean) => void
}

/** Where a drawn or imported signature goes: the set in use, or the set dialog's draft. */
export type DrawTarget = { slot: Slot; into: "active" | "draft" }

export type AppState = {
  sets: SigSet[]
  activeSetId: string
  theme: Theme
  dark: boolean
  tabs: Tab[]
  activeTabId: string | null
  mode: Mode | null
  selected: number | null
  editingText: number | null
  pageSel: number[]
  filling: boolean
  saving: boolean
  pageBusy: boolean
  aiState: string
  updateVersion: string | null
  flash: number[]
  setDialog: { id: string | null; focus?: "name" | "details" } | null
  draft: SigSet | null
  draw: DrawTarget | null
  keysOpen: boolean
  tool: { id: ToolId; tabId?: string } | null
  confirm: Confirm | null
  renameOpen: boolean
  /** Files are being dragged over the window. */
  dropping: boolean
}

const { sets, activeSetId } = loadSets()

let state: AppState = {
  sets,
  activeSetId,
  theme: loadTheme(),
  dark: false,
  tabs: [],
  activeTabId: null,
  mode: null,
  selected: null,
  editingText: null,
  pageSel: [],
  filling: false,
  saving: false,
  pageBusy: false,
  aiState: "none",
  updateVersion: null,
  flash: [],
  setDialog: null,
  draft: null,
  draw: null,
  keysOpen: false,
  tool: null,
  confirm: null,
  renameOpen: false,
  dropping: false,
}

const listeners = new Set<() => void>()

export const getState = () => state

export function setState(update: Partial<AppState> | ((s: AppState) => Partial<AppState>)) {
  const patch = typeof update === "function" ? update(state) : update
  state = { ...state, ...patch }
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

export function updateTab(id: string, update: Partial<Tab> | ((t: Tab) => Partial<Tab>)) {
  setState((s) => ({
    tabs: s.tabs.map((t) => (t.id === id ? { ...t, ...(typeof update === "function" ? update(t) : update) } : t)),
  }))
}

/** Asks a yes-or-no question in a dialog. */
export function ask(q: Omit<Confirm, "resolve">): Promise<boolean> {
  return new Promise((resolve) => {
    setState({ confirm: { ...q, resolve } })
  })
}
