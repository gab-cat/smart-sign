// The message after an export: the file's name, which can be dragged out of the window as the file, and
// Share and Show in Finder. In a browser the file downloads, so it only says so.
import { FolderIcon, ExportIcon } from "@phosphor-icons/react"
import { useState } from "react"
import { toast } from "sonner"
import { Spinner } from "@/components/ui/spinner"
import { Tip } from "@/components/tip"
import { dragOutProps, isNative, reveal, shareFile } from "@/lib/native"
import { cn } from "@/lib/utils"
import { tildePath } from "@/components/doc-menus"

const BUTTON =
  "inline-flex h-6 items-center gap-1 rounded-md px-2 text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 [&_svg]:size-3.5"

/** Shares a file already on disk, saying plainly when it has gone. */
export async function shareExported(path: string, anchor?: Element | null) {
  try {
    if (await shareFile(path, anchor)) return
    toast.error("The exported PDF isn’t where it was", { description: `It was at ${tildePath(path)}. It may have been moved or deleted.` })
  } catch (err) {
    toast.error("Could not share the PDF. " + ((err as Error)?.message || ""))
  }
}

function ShareButton({ path }: { path: string }) {
  const [busy, setBusy] = useState(false)
  return (
    <button
      type="button"
      data-export-share
      disabled={busy}
      aria-busy={busy}
      className={cn(BUTTON, "border bg-card hover:bg-accent active:bg-press")}
      onClick={async (e) => {
        const anchor = e.currentTarget
        setBusy(true)
        await shareExported(path, anchor)
        setBusy(false)
      }}
    >
      {busy ? <Spinner /> : <ExportIcon />}
      Share
    </button>
  )
}

function Exported({ name, path, note }: { name: string; path: string; note: string }) {
  const drag = dragOutProps(() => path)
  return (
    <div className="flex flex-col gap-2">
      <p>
        Exported{" "}
        <Tip label="Drag into Mail, Slack or Finder">
          <span
            data-export-name
            {...drag}
            // The notice swipes away when dragged; dragging the name drags the file instead.
            onPointerDown={(e) => {
              e.stopPropagation()
              drag.onPointerDown(e)
            }}
            onMouseDown={(e) => e.preventDefault()}
            className="cursor-grab rounded-sm font-medium underline decoration-foreground/30 decoration-dotted underline-offset-2 select-none hover:decoration-foreground active:cursor-grabbing"
          >
            {name}
          </span>
        </Tip>
        .{note}
      </p>
      <div className="flex items-center gap-1.5">
        <ShareButton path={path} />
        <button type="button" className={cn(BUTTON, "text-inherit-icons bg-primary text-primary-foreground hover:bg-primary/90 active:bg-primary/80")} onClick={() => reveal(path)}>
          <FolderIcon />
          Show in Finder
        </button>
      </div>
    </div>
  )
}

/** Says a PDF was exported. `note` follows the first sentence ("It has no password.", with a leading space). */
export function showExported(r: { name: string; path: string }, note = "") {
  if (!isNative || !r.path) {
    toast(`Exported ${r.name}.${note}`)
    return
  }
  // Longer than a plain notice: there is a file to drag and two things to do with it.
  toast(<Exported name={r.name} path={r.path} note={note} />, { duration: 10000 })
}
