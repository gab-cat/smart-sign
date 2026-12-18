import { useEffect, useId, useMemo, useRef } from "react"
import { mountStream, signatureSVG } from "@/assets/brand/sky.js"
import blue from "@/assets/planets/blue.webp"
import ember from "@/assets/planets/ember.webp"
import pearl from "@/assets/planets/pearl.webp"
import { cn } from "@/lib/utils"

/** The welcome's colours: warm paper and dark blue ink by day, blue silk by night, with blue, copper and pearl planets. */
export const COSMOS = {
  paper: "#faf8f5",
  ink: "#0f1b4d",
  night: "#050a1c",
  starlight: "#f4efe6",
} as const

export type MarbleKind = "blue" | "ember" | "pearl"

/*
 * Each planet is a picture, baked once from the SVG recipe this file had in 1.5.0 (soft colour bands swirled by
 * feTurbulence noise, lit like glass). Drawn live, that filter cost about 300 ms a frame whenever a planet changed
 * size, so the welcome stuttered. The picture is 1.5 times the planet, so its soft shadow fits around it.
 */
const PICTURES: Record<MarbleKind, string> = { blue, ember, pearl }

/** A small painted planet: soft bands of colour swirled together, lit from the upper left like glass. */
export function Marble({
  kind,
  className,
  style,
}: {
  kind: MarbleKind
  className?: string
  style?: React.CSSProperties
}) {
  return (
    <span aria-hidden className={cn("relative block", className)} style={style}>
      <img
        src={PICTURES[kind]}
        alt=""
        decoding="async"
        draggable={false}
        className="absolute -top-1/4 -left-1/4 size-[150%] max-w-none select-none"
      />
    </span>
  )
}

/** Dark blue silk: a few soft folds of light that drift very slowly. */
export function Silk({ className }: { className?: string }) {
  return (
    <div
      aria-hidden
      className={cn("silk absolute inset-0 overflow-hidden", className)}
    >
      <i className="silk-fold silk-a" />
      <i className="silk-fold silk-b" />
      <i className="silk-fold silk-c" />
    </div>
  )
}

const BURST = ["#f4efe6", "#e9a166", "#8ea8ff"]

/** A small burst of light from the middle of its box, for a finished moment. */
export function Burst({ count = 12 }: { count?: number }) {
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute inset-0 grid place-items-center"
    >
      {Array.from({ length: count }, (_, i) => (
        <span
          key={i}
          className="ink-dot absolute size-1.5 rounded-full"
          style={
            {
              "--a": `${(360 / count) * i + (i % 2 ? 12 : 0)}deg`,
              "--d": `${34 + (i % 3) * 12}px`,
              background: BURST[i % BURST.length],
            } as React.CSSProperties
          }
        />
      ))}
    </span>
  )
}

/**
 * The star stream across the sky from the lower left to the upper right, like a long exposure of the Milky Way
 * (assets/brand/sky.js, shared with the website). `pour` makes it sweep in from one end first. It only draws while
 * `running` and on screen, and draws one still frame with reduced motion.
 */
export function Stardust({
  className,
  count = 620,
  pour = false,
  seed = 3,
  running = true,
}: {
  className?: string
  count?: number
  pour?: boolean
  seed?: number
  running?: boolean
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  const stream = useRef<ReturnType<typeof mountStream> | null>(null)

  useEffect(() => {
    if (!ref.current) return
    const s = mountStream(ref.current, { count, seed, pour })
    stream.current = s
    return () => {
      s.stop()
      stream.current = null
    }
  }, [count, pour, seed])

  useEffect(() => {
    stream.current?.setRunning(running)
  }, [running])

  return (
    <canvas
      ref={ref}
      aria-hidden
      className={cn(
        "pointer-events-none absolute inset-0 size-full",
        className
      )}
    />
  )
}

/**
 * The signature stroke (assets/brand/sky.js): one tapered ink line with a loop, lifting to the upper right into a
 * point of light. It draws itself once after `delay` ms, and is finished and still with reduced motion.
 */
export function SignatureStroke({
  className,
  ink = COSMOS.starlight,
  head = "#ffffff",
  delay = 0,
  duration = 1600,
}: {
  className?: string
  ink?: string
  head?: string
  delay?: number
  duration?: number
}) {
  const id = "sig" + useId().replace(/[^a-zA-Z0-9]/g, "")
  const html = useMemo(() => signatureSVG({ ink, head, id }), [ink, head, id])
  return (
    <span
      aria-hidden
      className={cn("block [&>svg]:size-full [&>svg]:overflow-visible", className)}
      style={
        {
          "--sig-delay": `${delay}ms`,
          "--sig-dur": `${duration}ms`,
        } as React.CSSProperties
      }
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}
