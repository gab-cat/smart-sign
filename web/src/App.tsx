import { ConfirmDialog } from "@/components/confirm-dialog"
import { DocToolbar } from "@/components/doc-toolbar"
import { DrawDialog } from "@/components/draw-dialog"
import { Organizer } from "@/components/organizer"
import { SetDialog } from "@/components/set-dialog"
import { ShortcutsDialog } from "@/components/shortcuts-dialog"
import { Sidebar } from "@/components/sidebar"
import { StartPage } from "@/components/start-page"
import { TabStrip } from "@/components/tab-strip"
import { ToolDialog } from "@/components/tool-dialog"
import { Viewer } from "@/components/viewer"
import { cn } from "@/lib/utils"
import { activeTab, useApp } from "@/state/store"

function Panel() {
  const tab = useApp(activeTab)
  const dropping = useApp((s) => s.dropping)
  return (
    <div
      className={cn(
        "mr-2 mb-2 flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-lg border bg-panel transition-colors duration-150",
        dropping && "border-brand"
      )}
    >
      {tab ? (
        <div key={tab.id + tab.view} className="enter-fade flex min-h-0 flex-1 flex-col">
          <DocToolbar tab={tab} />
          {tab.view === "pages" ? <Organizer tab={tab} /> : <Viewer tab={tab} />}
        </div>
      ) : (
        <StartPage />
      )}
    </div>
  )
}

export default function App() {
  return (
    <div className="flex h-dvh w-dvw overflow-hidden bg-background text-foreground">
      <Sidebar />
      <main className="flex min-w-0 flex-1 flex-col">
        <TabStrip />
        <Panel />
      </main>
      <SetDialog />
      <DrawDialog into="active" />
      <ShortcutsDialog />
      <ToolDialog />
      <ConfirmDialog />
    </div>
  )
}
