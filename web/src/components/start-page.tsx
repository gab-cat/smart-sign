import { ChevronRightIcon, FileCheck2Icon, FileTextIcon, FolderOpenIcon, XIcon } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { Kbd, KbdGroup } from "@/components/ui/kbd"
import { Tip } from "@/components/tip"
import { TOOLS } from "@/components/tools-menu"
import type { LibEntry } from "@/lib/library"
import { callNative, isNative } from "@/lib/native"
import { baseName } from "@/lib/signature"
import { save } from "@/lib/persist"
import { cn } from "@/lib/utils"
import { openDialog } from "@/state/docs"
import { setState, useApp } from "@/state/store"
import { openRecent, removeRecent } from "@/state/library"
import { runTool } from "@/state/tools"

function Art() {
  return (
    <svg width="84" height="100" viewBox="0 0 84 100" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="mb-4 text-foreground">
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
function DefaultAppPrompt() {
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
      className="enter flex w-full max-w-[420px] items-center gap-2 rounded-lg border bg-card py-2 pr-2 pl-3.5"
      style={{ "--i": 1 } as React.CSSProperties}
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
        {busy ? <Spinner /> : <FileCheck2Icon />}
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

function RecentRow({ e, i }: { e: LibEntry; i: number }) {
  const [busy, setBusy] = useState(false)
  const name = baseName(e.name)
  const items = e.items === 1 ? "1 item" : `${e.items} items`
  return (
    <div
      style={{ "--i": i + 2 } as React.CSSProperties}
      className="enter group/recent relative flex h-11 items-center border-b transition-colors last:border-b-0 hover:bg-accent has-[button:active]:bg-press"
    >
      <button
        type="button"
        disabled={busy}
        aria-busy={busy}
        onClick={async () => {
          setBusy(true)
          await openRecent(e)
          setBusy(false)
        }}
        title={e.source || e.name}
        className="flex h-full min-w-0 flex-1 items-center gap-3 pr-10 pl-3.5 text-left outline-none focus-visible:bg-accent"
      >
        {busy ? <Spinner className="size-4 shrink-0" /> : <FileTextIcon className="size-4 shrink-0" />}
        <span className="min-w-0 flex-1 truncate font-medium">{name}</span>
        <span className="shrink-0 text-muted-foreground tabular-nums">
          {e.savedAt ? `${e.items ? `${items}, saved` : "Saved"} ${when(e.savedAt)}` : `Opened ${when(e.openedAt)}`}
        </span>
      </button>
      <Tip label="Remove from Recent" side="left">
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={`Remove ${name} from Recent`}
          onClick={() => removeRecent(e.id, true)}
          className="absolute right-2 opacity-0 transition-opacity group-hover/recent:opacity-100 focus-visible:opacity-100"
        >
          <XIcon />
        </Button>
      </Tip>
    </div>
  )
}

/** Documents opened before. The ones with saved items reopen with them, still editable. */
function RecentList() {
  const library = useApp((s) => s.library)
  // A browser can only reopen what was saved here; the Mac app can also read the file again.
  const list = library.filter((e) => e.savedAt > 0 || (isNative && e.source)).slice(0, 8)
  if (!list.length) return null
  return (
    <div className="w-full max-w-[420px]">
      <h2 className="enter mb-2 px-1 text-xs font-semibold" style={{ "--i": 1 } as React.CSSProperties}>
        Recent
      </h2>
      <div className="flex flex-col overflow-hidden rounded-lg border bg-card">
        {list.map((e, i) => (
          <RecentRow key={e.id} e={e} i={i} />
        ))}
      </div>
    </div>
  )
}

export function StartPage() {
  const dropping = useApp((s) => s.dropping)
  return (
    <div data-drag className="flex min-h-0 flex-1 flex-col items-center justify-center gap-6 overflow-y-auto p-8">
      <div
        className={cn(
          "enter flex w-full max-w-[420px] flex-col items-center rounded-lg border border-dashed px-8 pt-9 pb-8 text-center transition-colors duration-150",
          dropping ? "border-brand bg-brand-soft" : "border-input"
        )}
      >
        <Art />
        <h1 className="text-[15px] font-semibold tracking-[-0.01em]">Open a PDF to sign</h1>
        <p className="mt-1 mb-5">Drop PDFs or images here.</p>
        <Button onClick={openDialog}>
          <FolderOpenIcon />
          Open files
          <KbdGroup className="ml-1">
            <Kbd className="bg-white/15 text-inherit">⌘</Kbd>
            <Kbd className="bg-white/15 text-inherit">O</Kbd>
          </KbdGroup>
        </Button>
      </div>
      <DefaultAppPrompt />
      <RecentList />
      <div className="w-full max-w-[420px]">
        <h2 className="enter mb-2 px-1 text-xs font-semibold" style={{ "--i": 1 } as React.CSSProperties}>
          PDF tools
        </h2>
        <div className="flex flex-col overflow-hidden rounded-lg border bg-card">
          {TOOLS.map((t, i) => (
            <button
              key={t.id}
              type="button"
              onClick={() => runTool(t.id)}
              style={{ "--i": i + 2 } as React.CSSProperties}
              className="enter group/tool flex h-11 items-center gap-3 border-b px-3.5 text-left outline-none transition-colors last:border-b-0 hover:bg-accent focus-visible:bg-accent active:bg-press"
            >
              <t.icon className="size-4 shrink-0" />
              <span className="font-medium">{t.name}</span>
              <span className="min-w-0 flex-1 truncate text-muted-foreground">{t.about}</span>
              <ChevronRightIcon className="size-4 shrink-0 opacity-0 transition-opacity group-hover/tool:opacity-100" />
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
