import { AboutDialog } from "@/components/about-dialog"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { PasswordDialog } from "@/components/password-dialog"
import { DocArea } from "@/components/doc-area"
import { DocToolbar } from "@/components/doc-toolbar"
import { Opening } from "@/components/opening"
import { DrawDialog } from "@/components/draw-dialog"
import { Organizer } from "@/components/organizer"
import { SetDialog } from "@/components/set-dialog"
import { CommandMenu } from "@/components/command-menu"
import { SettingsDialog } from "@/components/settings-dialog"
import { ShortcutsDialog } from "@/components/shortcuts-dialog"
import { Sidebar } from "@/components/sidebar"
import { StartPage } from "@/components/start-page"
import { TabStrip } from "@/components/tab-strip"
import { ToolDialog } from "@/components/tool-dialog"
import { Tour } from "@/components/tour"
import { Viewer } from "@/components/viewer"
import { Welcome } from "@/components/welcome"
import { PageTransition } from "@/components/animate-ui/components/page-transition"
import { tellNative } from "@/lib/native"
import { cn } from "@/lib/utils"
import { addTransitionType, startTransition, useEffect, useState } from "react"
import { activeTab, useApp } from "@/state/store"

/**
 * The view shown in the panel. The store updates React synchronously, which can't animate, so a
 * Sign/Pages switch on the same tab is copied into React state inside a transition: the new view
 * pushes in from the right going to Pages and from the left coming back. A tab change is instant.
 */
function useShownView(id: string | undefined, view: string | undefined) {
  const [shown, setShown] = useState({ id, view, switched: false })
  if (shown.id !== id) setShown({ id, view, switched: false })
  useEffect(() => {
    if (shown.id !== id || shown.view === view) return
    startTransition(() => {
      addTransitionType(view === "pages" ? "nav-forward" : "nav-back")
      setShown({ id, view, switched: true })
    })
  }, [id, view, shown])
  return shown.id === id ? shown : { id, view, switched: false }
}

function Panel() {
  const tab = useApp(activeTab)
  const opening = useApp((s) => s.waiting.find((w) => w.id === s.opening))
  const dropping = useApp((s) => s.dropping)
  const { view, switched } = useShownView(tab?.id, tab?.view)
  return (
    <div
      className={cn(
        "mr-2 mb-2 flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-lg border bg-panel transition-colors duration-150",
        dropping && "border-brand"
      )}
    >
      {tab ? (
        <DocArea key={tab.id}>
          <DocToolbar tab={tab} />
          <PageTransition
            effect="push"
            pageKey={view || "sign"}
            // After a switch the pages arrive with the slide, so they skip their own entrance.
            data-switched={switched || undefined}
            className="flex min-h-0 flex-1 flex-col bg-panel"
          >
            {view === "pages" ? <Organizer tab={tab} /> : <Viewer tab={tab} />}
          </PageTransition>
        </DocArea>
      ) : opening ? (
        <Opening key={opening.id} tab={opening} />
      ) : (
        <StartPage />
      )}
    </div>
  )
}

/**
 * macOS starts the helper that draws file panels the first time the app opens one, which made the first
 * Open slower than the rest. Once nothing is animating (no welcome, no tour), the Mac app builds a
 * panel to get that out of the way; it waits there until nobody is clicking or typing.
 */
function useWarmFilePanels() {
  const welcome = useApp((s) => s.welcome)
  const touring = useApp((s) => s.tour !== null)
  useEffect(() => {
    if (welcome || touring) return
    const t = window.setTimeout(() => tellNative("warmPanels"), 2000)
    return () => window.clearTimeout(t)
  }, [welcome, touring])
}

export default function App() {
  useWarmFilePanels()
  return (
    <div className="flex h-dvh w-dvw overflow-hidden bg-background text-foreground">
      <Sidebar />
      <main className="flex min-w-0 flex-1 flex-col">
        <TabStrip />
        <Panel />
      </main>
      <SetDialog />
      <DrawDialog into="active" />
      <CommandMenu />
      <ShortcutsDialog />
      <SettingsDialog />
      <AboutDialog />
      <ToolDialog />
      <ConfirmDialog />
      <PasswordDialog />
      <Welcome />
      <Tour />
    </div>
  )
}
