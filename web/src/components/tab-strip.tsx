import { FileTextIcon, PlusIcon, XIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Tip } from "@/components/tip"
import { baseName } from "@/lib/signature"
import type { Tab } from "@/lib/types"
import { cn } from "@/lib/utils"
import { activateTab, closeTab, openDialog } from "@/state/docs"
import { useApp } from "@/state/store"
import { useEffect, useRef, useState } from "react"

/** The open tabs, plus ones just closed, kept in place for a moment so they can fold away. */
function useTabsWithClosing(tabs: Tab[]) {
  const [gone, setGone] = useState<{ tab: Tab; after: string | null }[]>([])
  const prev = useRef(tabs)
  useEffect(() => {
    const before = prev.current
    prev.current = tabs
    const ids = new Set(tabs.map((t) => t.id))
    const closed = before.flatMap((t, i): { tab: Tab; after: string | null }[] => (ids.has(t.id) ? [] : [{ tab: t, after: before[i - 1]?.id ?? null }]))
    if (!closed.length || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return
    setGone((g) => [...g, ...closed])
    setTimeout(() => setGone((g) => g.filter((x) => !closed.includes(x))), 170)
  }, [tabs])
  const out = tabs.map((tab) => ({ tab, leaving: false }))
  for (const g of gone) {
    if (out.some((x) => x.tab.id === g.tab.id)) continue
    const i = g.after ? out.findIndex((x) => x.tab.id === g.after) + 1 : 0
    out.splice(i, 0, { tab: g.tab, leaving: true })
  }
  return out
}

function TabItem({ tab, active, leaving }: { tab: Tab; active: boolean; leaving?: boolean }) {
  const title = baseName(tab.name)
  return (
    <div
      role="tab"
      tabIndex={0}
      aria-selected={active}
      data-active={active ? "" : undefined}
      data-leaving={leaving ? "" : undefined}
      aria-hidden={leaving || undefined}
      onPointerDown={(e) => {
        if (e.button === 0) activateTab(tab.id)
      }}
      onAuxClick={(e) => {
        if (e.button === 1) closeTab(tab.id)
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") activateTab(tab.id)
      }}
      title={tab.name}
      className="group/tab enter-pop relative flex h-7 min-w-[92px] flex-[0_1_200px] items-center gap-1.5 rounded-md pr-1 pl-2.5 outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring data-[active]:bg-panel data-[active]:shadow-[0_0_0_1px_var(--border)]"
    >
      <FileTextIcon className="size-3.5 shrink-0" />
      <span className="min-w-0 flex-1 truncate">{title}</span>
      <span className="relative grid size-5 shrink-0 place-items-center">
        {tab.dirty ? <span aria-label="Not saved" className="size-1.5 rounded-full bg-brand transition-opacity group-hover/tab:opacity-0" /> : null}
        <button
          type="button"
          aria-label={`Close ${title}`}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => closeTab(tab.id)}
          className={cn(
            "absolute inset-0 grid place-items-center rounded outline-none transition-opacity hover:bg-press focus-visible:opacity-100 group-hover/tab:opacity-100",
            active && !tab.dirty ? "opacity-100" : "opacity-0"
          )}
        >
          <XIcon className="size-3.5" />
        </button>
      </span>
    </div>
  )
}

export function TabStrip() {
  const tabs = useTabsWithClosing(useApp((s) => s.tabs))
  const activeId = useApp((s) => s.activeTabId)
  return (
    <div data-drag role="tablist" aria-label="Open documents" className="flex h-10 min-w-0 shrink-0 items-center gap-1 pr-1">
      {tabs.map(({ tab, leaving }) => (
        <TabItem key={tab.id} tab={tab} active={!leaving && tab.id === activeId} leaving={leaving} />
      ))}
      <Tip label="Open" keys="⌘ T">
        <Button variant="ghost" size="icon-sm" aria-label="Open in a new tab" onClick={openDialog} className="shrink-0">
          <PlusIcon />
        </Button>
      </Tip>
    </div>
  )
}
