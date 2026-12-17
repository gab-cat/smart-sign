import { ImageUpIcon } from "lucide-react"
import { useCallback, useRef, useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { clamp } from "@/lib/constants"
import { cleanSignature, isSignatureImage, signatureFromFile } from "@/lib/signature"
import { useLast } from "@/lib/use-last"
import { cn } from "@/lib/utils"
import { setSlot } from "@/state/sets"
import { activeSet, setState, useApp } from "@/state/store"

const INK = "#17224f"

/** Drawing pad for a signature or initials, for the set in use ("active") or the set dialog's draft. */
export function DrawDialog({ into }: { into: "active" | "draft" }) {
  const draw = useApp((s) => (s.draw?.into === into ? s.draw : null))
  const holder = useApp((s) => (into === "draft" ? s.draft : activeSet(s)))
  const manySets = useApp((s) => s.sets.length > 1)
  const target = useLast(draw)
  const canvas = useRef<HTMLCanvasElement | null>(null)
  const stroke = useRef<{ last: { x: number; y: number; t: number }; width: number } | null>(null)
  const [inked, setInked] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)

  const close = () => setState({ draw: null })
  const clear = useCallback(() => {
    const c = canvas.current
    if (c) c.getContext("2d")!.clearRect(0, 0, c.width, c.height)
    setInked(false)
  }, [])
  const setCanvas = useCallback(
    (el: HTMLCanvasElement | null) => {
      canvas.current = el
      if (el) clear()
    },
    [clear]
  )

  if (!target || !holder) return null
  const slot = target.slot
  const what = slot === "initials" ? "Initials" : "Signature"
  const name = holder.name.trim()
  const title = what + (name && (into === "draft" || manySets) ? `, ${name}` : "")

  const point = (e: { clientX: number; clientY: number; timeStamp: number }) => {
    const c = canvas.current!
    const r = c.getBoundingClientRect()
    return { x: ((e.clientX - r.left) * c.width) / r.width, y: ((e.clientY - r.top) * c.height) / r.height, t: e.timeStamp }
  }

  const onDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = canvas.current!
    try {
      c.setPointerCapture(e.pointerId)
    } catch {
      /* not capturable */
    }
    const p = point(e)
    stroke.current = { last: p, width: 5 }
    const ctx = c.getContext("2d")!
    ctx.fillStyle = INK
    ctx.beginPath()
    ctx.arc(p.x, p.y, 2.6, 0, Math.PI * 2)
    ctx.fill()
    setInked(true)
  }
  const onMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const s = stroke.current
    if (!s) return
    const ctx = canvas.current!.getContext("2d")!
    const native = e.nativeEvent
    const events = native.getCoalescedEvents ? native.getCoalescedEvents() : [native]
    for (const ev of events.length ? events : [native]) {
      const p = point(ev)
      const dist = Math.hypot(p.x - s.last.x, p.y - s.last.y)
      if (dist < 1) continue
      // Faster strokes draw thinner, like a pen.
      const speed = dist / Math.max(1, p.t - s.last.t)
      const target = clamp(7 - speed * 1.6, 2.4, 7)
      s.width = s.width * 0.75 + target * 0.25
      ctx.strokeStyle = INK
      ctx.lineCap = "round"
      ctx.lineJoin = "round"
      ctx.lineWidth = s.width
      ctx.beginPath()
      ctx.moveTo(s.last.x, s.last.y)
      ctx.lineTo(p.x, p.y)
      ctx.stroke()
      s.last = p
    }
  }
  const onUp = () => {
    stroke.current = null
  }

  const save = () => {
    const c = canvas.current
    if (!c || !inked) return
    const img = cleanSignature(c, c.width, c.height)
    if (!img) {
      toast.error("That drawing looks empty.")
      return
    }
    setSlot(target, img)
    close()
  }

  const importFile = async (file: File | undefined) => {
    if (!file) return
    if (!isSignatureImage(file)) {
      toast.error("Choose a PNG or JPG image.")
      return
    }
    try {
      const img = await signatureFromFile(file)
      if (!img) {
        toast.error("That image looks empty.")
        return
      }
      setSlot(target, img)
      close()
    } catch {
      toast.error("Could not read that image.")
    }
  }

  return (
    <Dialog open={!!draw} onOpenChange={(o) => !o && close()}>
      <DialogContent className="gap-4 sm:max-w-[600px]">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <div className="relative overflow-hidden rounded-lg border bg-card">
          <canvas
            ref={setCanvas}
            width={1132}
            height={400}
            aria-label={`Draw your ${what.toLowerCase()}`}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
            className="sig-ink block aspect-[1132/400] w-full touch-none"
            style={{ cursor: "crosshair" }}
          />
          <div className="pointer-events-none absolute inset-x-10 bottom-[22%] border-b border-dashed border-foreground/20" />
          <p
            className={cn(
              "pointer-events-none absolute inset-x-0 bottom-[10%] text-center text-xs transition-opacity duration-200",
              inked ? "opacity-0" : "opacity-100"
            )}
          >
            Sign here with your trackpad or mouse
          </p>
        </div>
        <DialogFooter>
          <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => importFile(e.target.files?.[0])} />
          <Button variant="outline" onClick={() => fileInput.current?.click()}>
            <ImageUpIcon />
            Import image
          </Button>
          <Button variant="ghost" onClick={clear} disabled={!inked}>
            Clear
          </Button>
          {holder[slot] ? (
            <Button
              variant="ghost"
              className="text-destructive hover:text-destructive"
              onClick={() => {
                setSlot(target, null)
                close()
              }}
            >
              Remove
            </Button>
          ) : null}
          <span className="flex-1" />
          <Button variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button onClick={save} disabled={!inked}>
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
