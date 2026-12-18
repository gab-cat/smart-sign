import { ArrowLeftIcon, ArrowRightIcon } from "@phosphor-icons/react"
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import { createPortal } from "react-dom"
import { toast } from "sonner"
import { Burst, Marble, Silk, Stardust } from "@/components/cosmos"
import { Button } from "@/components/ui/button"
import { getState, setState, useApp } from "@/state/store"
import { endTour, STOPS } from "@/state/tour"

type Box = { x: number; y: number; w: number; h: number }

const PAD = 6
const GAP = 14
const EDGE = 12
const CARD_W = 300

/** The part of the target that is on screen, padded, or null when there is nothing to point at. */
function measure(selector: string): Box | null {
  const el = document.querySelector(selector)
  if (!el) return null
  const r = el.getBoundingClientRect()
  const x0 = Math.max(r.left - PAD, EDGE / 2)
  const y0 = Math.max(r.top - PAD, EDGE / 2)
  const x1 = Math.min(r.right + PAD, window.innerWidth - EDGE / 2)
  const y1 = Math.min(r.bottom + PAD, window.innerHeight - EDGE / 2)
  if (x1 - x0 < 4 || y1 - y0 < 4) return null
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

/** Puts the card beside the target where it fits: right, below, above, left, or inside a big target. */
function place(box: Box | null, ch: number) {
  const vw = window.innerWidth
  const vh = window.innerHeight
  const clampX = (x: number) => Math.min(Math.max(x, EDGE), vw - CARD_W - EDGE)
  const clampY = (y: number) => Math.min(Math.max(y, EDGE), vh - ch - EDGE)
  if (!box) return { x: (vw - CARD_W) / 2, y: (vh - ch) / 2 }
  // A big target such as the page: sit inside its lower right, above the floating page bar.
  if (box.w > vw * 0.45 && box.h > vh * 0.5)
    return {
      x: clampX(box.x + box.w - CARD_W - 24),
      y: clampY(Math.min(box.y + box.h, vh) - ch - 76),
    }
  if (box.x + box.w + GAP + CARD_W < vw - EDGE)
    return { x: box.x + box.w + GAP, y: clampY(box.y) }
  if (box.y + box.h + GAP + ch < vh - EDGE)
    return { x: clampX(box.x + box.w - CARD_W), y: box.y + box.h + GAP }
  if (box.y - GAP - ch > EDGE)
    return { x: clampX(box.x + box.w - CARD_W), y: box.y - GAP - ch }
  return { x: clampX(box.x - GAP - CARD_W), y: clampY(box.y) }
}

/** The guided tour: a spotlight that glides between parts of the app, and a card explaining each one. */
export function Tour() {
  const step = useApp((s) => s.tour)
  if (step === null) return null
  return createPortal(<TourView step={step} />, document.body)
}

function TourView({ step }: { step: number }) {
  const stop = STOPS[step]
  const last = step === STOPS.length - 1
  const [box, setBox] = useState<Box | null>(null)
  const [cardH, setCardH] = useState(180)
  const [cheer, setCheer] = useState(false)
  const card = useRef<HTMLDivElement>(null)

  const remeasure = useCallback(
    () => setBox(measure(stop.target)),
    [stop.target]
  )

  // Measure each frame for a moment while the layout settles (pages still drawing, a tab opening).
  useLayoutEffect(() => {
    let frame = 0
    const until = performance.now() + 600
    const tick = () => {
      remeasure()
      if (performance.now() < until) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    window.addEventListener("resize", remeasure)
    document.addEventListener("scroll", remeasure, true)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener("resize", remeasure)
      document.removeEventListener("scroll", remeasure, true)
    }
  }, [remeasure])

  useLayoutEffect(() => {
    if (card.current) setCardH(card.current.offsetHeight)
  }, [step, box])

  useEffect(() => {
    card.current
      ?.querySelector<HTMLButtonElement>("[data-primary]")
      ?.focus({ preventScroll: true })
  }, [step])

  // Escape ends the tour, unless the app has something of its own to let go of first.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return
      const s = getState()
      if (s.selected || s.mode || s.editingText) return
      e.preventDefault()
      endTour()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  const finish = () => {
    setCheer(true)
    window.setTimeout(() => {
      endTour()
      toast("You’re all set.")
    }, 650)
  }

  const pos = place(box, cardH)

  return (
    <div
      className={
        "tour pointer-events-none fixed inset-0 z-[45]" +
        (cheer ? " tour-out" : "")
      }
    >
      <div
        aria-hidden
        className="tour-spot fixed rounded-lg"
        style={
          box
            ? { left: box.x, top: box.y, width: box.w, height: box.h }
            : {
                left: window.innerWidth / 2,
                top: window.innerHeight / 2,
                width: 0,
                height: 0,
              }
        }
      />
      <div
        ref={card}
        role="dialog"
        aria-modal="false"
        aria-labelledby="tour-title"
        className="tour-card pointer-events-auto fixed flex flex-col overflow-hidden rounded-lg border bg-popover text-popover-foreground"
        style={{ left: pos.x, top: pos.y, width: CARD_W }}
      >
        {last ? <Party /> : null}
        <div key={step} className="flex flex-col gap-2 p-4">
          <span className="enter text-[13px] text-muted-foreground tabular-nums">
            {step + 1} of {STOPS.length}
          </span>
          <h2
            id="tour-title"
            className="enter font-serif text-[20px] leading-snug font-medium tracking-[-0.01em]"
            style={{ "--i": 1 } as React.CSSProperties}
          >
            {stop.title}
          </h2>
          <p
            className="enter leading-relaxed"
            style={{ "--i": 2 } as React.CSSProperties}
          >
            {stop.body}
          </p>
          <div
            className="flex enter items-center gap-1.5 pt-2"
            style={{ "--i": 3 } as React.CSSProperties}
          >
            <Button
              variant="ghost"
              size="sm"
              className="-ml-2"
              onClick={endTour}
            >
              End tour
            </Button>
            <div className="flex-1" />
            {step > 0 ? (
              <Button
                variant="outline"
                size="icon-sm"
                aria-label="Back"
                onClick={() => setState({ tour: step - 1 })}
              >
                <ArrowLeftIcon />
              </Button>
            ) : null}
            <span className="relative">
              <Button
                data-primary
                size="sm"
                disabled={cheer}
                onClick={last ? finish : () => setState({ tour: step + 1 })}
              >
                {last ? "Finish" : "Next"}
                {last ? null : <ArrowRightIcon />}
              </Button>
              {cheer ? <Burst count={16} /> : null}
            </span>
          </div>
        </div>
      </div>
      <div aria-live="polite" className="sr-only">
        {stop.title}. {stop.body}
      </div>
    </div>
  )
}

/** The last stop: a strip of night sky, with the star stream pouring across and two planets. */
function Party() {
  return (
    <div aria-hidden className="relative h-[128px] enter-fade overflow-hidden">
      <Silk />
      <Stardust count={200} seed={5} pour />
      <Marble
        kind="ember"
        className="planet-art absolute -bottom-7 left-6 size-[88px]"
      />
      <Marble
        kind="pearl"
        className="planet-art absolute top-6 right-12 size-[22px]"
      />
    </div>
  )
}
