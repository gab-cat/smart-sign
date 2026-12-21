import { useEffect, useRef } from "react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import type { Side } from "@/lib/autofill"
import type { PageInfo } from "@/lib/types"
import { useLast } from "@/lib/use-last"
import { cn } from "@/lib/utils"
import { fillAsSide } from "@/state/finish"
import { setState, useApp } from "@/state/store"

/** How wide a signature block's picture is for its height. */
const SHAPE = 1.9

/** A signature block as it looks on the page, with some of the page around it. */
function BlockPicture({ side, sides, pages }: { side: Side; sides: Side[]; pages: PageInfo[] }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    const info = pages[side.page]
    if (!canvas || !info) return
    const { x0, x1, y0, y1 } = side.box
    const w = Math.min(info.w, Math.max(x1 - x0 + 24, (y1 - y0 + 32) * SHAPE, 180))
    const h = w / SHAPE
    const left = Math.max(0, Math.min(info.w - w, (x0 + x1 - w) / 2))
    const top = Math.max(0, Math.min(info.h - h, (y0 + y1 - h) / 2 - 4))
    const scale = (canvas.clientWidth * (window.devicePixelRatio || 1)) / w
    canvas.width = Math.round(w * scale)
    canvas.height = Math.round(h * scale)
    const canvasContext = canvas.getContext("2d")!
    canvasContext.fillStyle = "#fff"
    canvasContext.fillRect(0, 0, canvas.width, canvas.height)
    const task = info.page.render({ canvasContext, viewport: info.page.getViewport({ scale, offsetX: -left * scale, offsetY: -top * scale }) })
    task.promise.then(
      () => {
        // Another side's block close by fades back.
        canvasContext.fillStyle = "rgb(255 255 255 / 0.78)"
        for (const { box, page } of sides) {
          if (box === side.box || page !== side.page) continue
          canvasContext.fillRect((box.x0 - 4 - left) * scale, (box.y0 - 2 - top) * scale, (box.x1 - box.x0 + 8) * scale, (box.y1 - box.y0 + 8) * scale)
        }
        canvas.style.opacity = "1"
      },
      () => {}
    )
    return () => task.cancel()
  }, [side, sides, pages])
  return (
    <span className="block w-full overflow-hidden rounded-t-[7px] border-b bg-white" style={{ aspectRatio: SHAPE }}>
      <canvas ref={ref} aria-hidden className="size-full opacity-0 transition-opacity duration-150" />
    </span>
  )
}

/**
 * Smart Fill in an agreement with a signature block for each side: which one is this person's. Each choice
 * shows its block from the page, and picking one fills it at once.
 */
export function SideDialog() {
  // It's about one document, so it waits there while another is on screen.
  const live = useApp((s) => (s.sides?.tabId === s.activeTabId ? s.sides : null))
  // Keep the choices while the dialog animates closed.
  const ask = useLast(live)
  const pages = useApp((s) => s.tabs.find((t) => t.id === ask?.tabId)?.pages)
  const close = () => setState({ sides: null })
  const many = (ask?.sides.length || 0) > 2
  const spread = new Set(ask?.sides.map((s) => s.page)).size > 1

  return (
    <Dialog open={!!live} onOpenChange={(o) => !o && close()}>
      <DialogContent className="sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle>Which side are you signing?</DialogTitle>
          <DialogDescription>
            {ask?.now != null
              ? "Smart Fill takes back what it placed and fills the side you pick."
              : `Smart Fill fills the side you pick and leaves the ${many ? "others" : "other"} blank.`}
          </DialogDescription>
        </DialogHeader>
        <div
          className="grid max-h-[60vh] grid-cols-2 gap-3 overflow-y-auto p-0.5"
          onKeyDown={(e) => {
            const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 2, ArrowUp: -2 }[e.key]
            if (!step) return
            const all = [...e.currentTarget.querySelectorAll("button")]
            all[all.indexOf(e.target as HTMLButtonElement) + step]?.focus()
            e.preventDefault()
          }}
        >
          {ask?.sides.map((side, i) => {
            const now = side.id === ask.now
            return (
              <button
                key={side.id}
                type="button"
                autoFocus={i === 0}
                aria-current={now || undefined}
                onClick={() => fillAsSide(side.id)}
                className={cn(
                  "enter flex min-w-0 flex-col rounded-lg border text-left transition-colors outline-none hover:border-foreground/40 hover:bg-muted focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-accent",
                  now && "border-foreground/40"
                )}
                style={{ "--i": i } as React.CSSProperties}
              >
                {pages && <BlockPicture side={side} sides={ask.sides} pages={pages} />}
                <span className="flex w-full items-baseline justify-between gap-2 px-3 py-2">
                  <span className="truncate text-sm font-medium" title={side.name}>
                    {side.name}
                  </span>
                  {(now || spread) && <span className="shrink-0 text-xs">{now ? "Filled now" : `Page ${side.page + 1}`}</span>}
                </span>
              </button>
            )
          })}
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={close}>
            Cancel
          </Button>
          {ask?.rest && (
            <Button type="button" variant="outline" onClick={() => fillAsSide(null)}>
              {many ? "Leave them all blank" : "Leave both blank"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
