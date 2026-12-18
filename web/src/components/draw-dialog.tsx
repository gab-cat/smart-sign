import { ImageUpIcon, KeyboardIcon, PenLineIcon } from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { clamp } from "@/lib/constants"
import { load, save as persist } from "@/lib/persist"
import { cleanSignature, isSignatureImage, signatureFromFile } from "@/lib/signature"
import { availableScriptFonts, fontCss, initialsOf, nameFor, renderTyped, type ScriptFont } from "@/lib/typed-signature"
import type { SigSet, Slot } from "@/lib/types"
import { useLast } from "@/lib/use-last"
import { cn } from "@/lib/utils"
import { setSlot } from "@/state/sets"
import { activeSet, setState, useApp } from "@/state/store"

const INK = "#17224f"

type How = "draw" | "type"

/** Writes the name in each handwriting font; one is picked. */
function TypePanel({
  holder,
  slot,
  text,
  setText,
  font,
  setFont,
  onSubmit,
}: {
  holder: SigSet
  slot: Slot
  text: string
  setText: (v: string) => void
  font: ScriptFont
  setFont: (f: ScriptFont) => void
  onSubmit: () => void
}) {
  const fonts = availableScriptFonts()
  const label = slot === "initials" ? "Your initials" : "Your name"
  return (
    <div className="flex flex-col gap-3">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          onSubmit()
        }}
      >
        <Input
          autoFocus
          aria-label={label}
          placeholder={slot === "initials" ? initialsOf(nameFor(holder)) || "Initials" : "Full name"}
          spellCheck={false}
          autoComplete="off"
          maxLength={slot === "initials" ? 6 : 60}
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="h-9"
        />
      </form>
      <div role="radiogroup" aria-label="Handwriting" className="grid grid-cols-2 gap-2">
        {fonts.map((f, i) => {
          const on = f.family === font.family
          return (
            <button
              key={f.family}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={f.family}
              onClick={() => setFont(f)}
              style={{ "--i": i, color: INK } as React.CSSProperties}
              className={cn(
                "enter flex h-[76px] items-center justify-center overflow-hidden rounded-lg border bg-card px-3 outline-none transition-[border-color,box-shadow,background-color] hover:bg-accent/60 active:bg-press focus-visible:ring-2 focus-visible:ring-ring",
                on && "border-brand ring-1 ring-brand"
              )}
            >
              <span className="sig-ink truncate leading-[1.6]" style={{ font: fontCss(f, slot === "initials" ? 34 : 28 * ("scale" in f ? f.scale : 1)) }}>
                {text.trim() || (slot === "initials" ? "AR" : "Your name")}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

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
  // Import image shows it is busy while its file dialog is up. The dialog ends with a choice
  // (change), a cancel, or, where cancel isn't sent, the page getting focus or a click again.
  const [picking, setPicking] = useState(false)
  useEffect(() => {
    const input = fileInput.current
    if (!picking || !input) return
    const done = () => setPicking(false)
    const onFocus = () => setTimeout(() => input.files?.length || done(), 1000)
    input.addEventListener("cancel", done)
    window.addEventListener("focus", onFocus)
    document.addEventListener("pointerdown", done, true)
    return () => {
      input.removeEventListener("cancel", done)
      window.removeEventListener("focus", onFocus)
      document.removeEventListener("pointerdown", done, true)
    }
  }, [picking])
  const [how, setHow] = useState<How>(() => (load<string>("signHow", "draw") === "type" ? "type" : "draw"))
  const [typed, setTyped] = useState<{ key: string; text: string } | null>(null)
  const [font, setFont] = useState<ScriptFont>(() => {
    const fonts = availableScriptFonts()
    const saved = load<string>("signFont", "")
    return fonts.find((f) => f.family === saved) || fonts[0]
  })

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
  // What to type starts as the name in the set's details (or its initials); it resets for another slot or set.
  const typeKey = `${holder.id}:${slot}`
  const suggested = slot === "initials" ? initialsOf(nameFor(holder)) : nameFor(holder)
  const text = typed?.key === typeKey ? typed.text : suggested
  const setText = (v: string) => setTyped({ key: typeKey, text: v })
  const pickHow = (v: How) => {
    setHow(v)
    persist("signHow", v)
  }
  const pickFont = (f: ScriptFont) => {
    setFont(f)
    persist("signFont", f.family)
  }
  const canSave = how === "draw" ? inked : !!text.trim()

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
    if (how === "type") {
      const img = renderTyped(text, font, slot, INK)
      if (!img) {
        toast.error(`Type your ${slot === "initials" ? "initials" : "name"} first.`)
        return
      }
      setSlot(target, img)
      close()
      return
    }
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
        <DialogHeader className="flex-row items-center justify-between gap-3">
          <DialogTitle>{title}</DialogTitle>
          <div role="tablist" aria-label="How to sign" className="mr-8 flex rounded-lg border bg-card p-0.5">
            {(
              [
                ["draw", "Draw", PenLineIcon],
                ["type", "Type", KeyboardIcon],
              ] as const
            ).map(([v, label, Icon]) => (
              <button
                key={v}
                type="button"
                role="tab"
                aria-selected={how === v}
                onClick={() => pickHow(v)}
                className="flex h-6 items-center gap-1.5 rounded-md px-2 text-sm font-medium outline-none transition-colors hover:bg-accent active:bg-press focus-visible:ring-2 focus-visible:ring-ring aria-selected:bg-brand-soft"
              >
                <Icon className="size-3.5" />
                {label}
              </button>
            ))}
          </div>
        </DialogHeader>
        {how === "type" ? (
          <TypePanel key="type" holder={holder} slot={slot} text={text} setText={setText} font={font} setFont={pickFont} onSubmit={save} />
        ) : null}
        <div className={cn("relative overflow-hidden rounded-lg border bg-card", how === "type" && "hidden")}>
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
          <input
            ref={fileInput}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            hidden
            onChange={(e) => {
              setPicking(false)
              importFile(e.target.files?.[0])
            }}
          />
          {how === "draw" ? (
            <>
              <Button
                variant="outline"
                aria-busy={picking}
                onClick={() => {
                  setPicking(true)
                  fileInput.current?.click()
                }}
              >
                {picking ? <Spinner /> : <ImageUpIcon />}
                Import image
              </Button>
              <Button variant="ghost" onClick={clear} disabled={!inked}>
                Clear
              </Button>
            </>
          ) : null}
          {holder[slot] ? (
            <Button
              variant="destructive"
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
          <Button onClick={save} disabled={!canSave}>
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
