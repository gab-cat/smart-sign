import { useEffect, useId, useRef } from "react"
import { cn } from "@/lib/utils"

/** The welcome's colours: warm paper and dark blue ink by day, blue silk by night, with blue, copper and pearl planets. */
export const COSMOS = {
  paper: "#faf8f5",
  ink: "#0f1b4d",
  night: "#050a1c",
  starlight: "#f4efe6",
} as const

export type MarbleKind = "blue" | "ember" | "pearl"

const MARBLES: Record<
  MarbleKind,
  { stops: string[]; seed: number; freq: string; tilt: number; swirl: number }
> = {
  blue: {
    stops: [
      "#0a1130",
      "#1c2b66",
      "#4a62b4",
      "#b6c3ec",
      "#3b53a3",
      "#121c4c",
      "#25377f",
      "#8a9fdc",
      "#0e163c",
    ],
    seed: 4,
    freq: "0.005 0.014",
    tilt: -34,
    swirl: 110,
  },
  ember: {
    stops: [
      "#3b2116",
      "#b45a28",
      "#e9a166",
      "#f6cf9f",
      "#2d4ca0",
      "#17244f",
      "#c9682f",
      "#8ca6e4",
      "#8a3f1f",
    ],
    seed: 11,
    freq: "0.006 0.018",
    tilt: 24,
    swirl: 100,
  },
  pearl: {
    stops: [
      "#f6eee6",
      "#e2c3b2",
      "#fbf6f1",
      "#b9877a",
      "#efe0d4",
      "#fdf9f5",
      "#cfa594",
    ],
    seed: 7,
    freq: "0.007 0.02",
    tilt: -14,
    swirl: 80,
  },
}

/**
 * A small painted planet: soft bands of colour swirled by noise, lit from the upper left like glass.
 * It never animates inside, so the filter is painted once.
 */
export function Marble({
  kind,
  className,
  style,
}: {
  kind: MarbleKind
  className?: string
  style?: React.CSSProperties
}) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, "")
  const m = MARBLES[kind]
  const last = m.stops.length - 1
  return (
    <svg
      aria-hidden
      viewBox="-100 -100 200 200"
      className={cn("overflow-visible", className)}
      style={style}
    >
      <defs>
        <linearGradient id={`${id}g`} x1="0" y1="0" x2="0" y2="1">
          {m.stops.map((c, i) => (
            <stop key={i} offset={i / last} stopColor={c} />
          ))}
        </linearGradient>
        <filter id={`${id}s`} x="-40%" y="-40%" width="180%" height="180%">
          <feTurbulence
            type="fractalNoise"
            baseFrequency={m.freq}
            numOctaves="4"
            seed={m.seed}
            result="n"
          />
          <feDisplacementMap
            in="SourceGraphic"
            in2="n"
            scale={m.swirl}
            xChannelSelector="R"
            yChannelSelector="G"
          />
          <feGaussianBlur stdDeviation="1.6" />
        </filter>
        <radialGradient id={`${id}l`} cx="30%" cy="24%" r="85%">
          <stop offset="0" stopColor="#fff" stopOpacity="0.62" />
          <stop offset="0.22" stopColor="#fff" stopOpacity="0.12" />
          <stop offset="0.5" stopColor="#fff" stopOpacity="0" />
          <stop offset="0.8" stopColor="#000" stopOpacity="0.2" />
          <stop offset="1" stopColor="#000" stopOpacity="0.62" />
        </radialGradient>
        <filter id={`${id}d`} x="-60%" y="-60%" width="220%" height="220%">
          <feGaussianBlur stdDeviation="12" />
        </filter>
        <clipPath id={`${id}c`}>
          <circle r="100" />
        </clipPath>
      </defs>
      {/* A soft shadow on whatever is behind */}
      <circle
        cx="14"
        cy="26"
        r="92"
        fill="#0f1b4d"
        opacity="0.16"
        filter={`url(#${id}d)`}
      />
      <g clipPath={`url(#${id}c)`}>
        <g filter={`url(#${id}s)`}>
          <rect
            x="-170"
            y="-170"
            width="340"
            height="340"
            fill={`url(#${id}g)`}
            transform={`rotate(${m.tilt})`}
          />
        </g>
        <circle r="100" fill={`url(#${id}l)`} />
      </g>
    </svg>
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

/** A tiny repeatable random number source, so the stars land in the same places every time. */
function seeded(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const TINTS = ["255,246,232", "255,222,178", "200,212,255", "255,255,255"]

type Mote = {
  t: number
  off: number
  r: number
  speed: number
  phase: number
  rate: number
  tint: string
}

/**
 * A stream of stars across the sky from the lower left to the upper right, like a long exposure of the Milky Way.
 * Drawn on a canvas so hundreds of points cost one layer. `pour` makes it sweep in from one end first.
 */
export function Stardust({
  className,
  count = 620,
  pour = false,
  seed = 3,
}: {
  className?: string
  count?: number
  pour?: boolean
  seed?: number
}) {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext("2d")
    if (!canvas || !ctx) return
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    const rand = seeded(seed)
    const gauss = () => (rand() + rand() + rand() - 1.5) / 1.5
    const motes: Mote[] = Array.from({ length: count }, () => {
      const big = rand() < 0.05
      return {
        t: rand(),
        off: gauss() * (0.5 + rand() * 0.5),
        r: big ? 1.1 + rand() * 1.1 : 0.3 + rand() * 0.8,
        speed: 0.006 + rand() * 0.016,
        phase: rand() * Math.PI * 2,
        rate: 0.5 + rand() * 2,
        tint: TINTS[Math.floor(rand() * TINTS.length)],
      }
    })

    let w = 0
    let h = 0
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const resize = () => {
      const r = canvas.getBoundingClientRect()
      w = r.width
      h = r.height
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    resize()
    const ro = new ResizeObserver(resize)
    ro.observe(canvas)

    // The band follows a gentle curve; its width grows towards the upper right.
    const at = (t: number, off: number) => {
      const x0 = -0.08 * w
      const y0 = 1.02 * h
      const cx = 0.42 * w
      const cy = 0.5 * h
      const x1 = 1.08 * w
      const y1 = -0.04 * h
      const u = 1 - t
      const x = u * u * x0 + 2 * u * t * cx + t * t * x1
      const y = u * u * y0 + 2 * u * t * cy + t * t * y1
      const dx = 2 * u * (cx - x0) + 2 * t * (x1 - cx)
      const dy = 2 * u * (cy - y0) + 2 * t * (y1 - cy)
      const len = Math.hypot(dx, dy) || 1
      const spread = Math.min(w, h) * (0.06 + 0.16 * t)
      return [x - (dy / len) * off * spread, y + (dx / len) * off * spread]
    }

    const start = performance.now()
    let last = start
    let raf = 0
    const draw = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      const reveal = pour && !still ? Math.min(1.15, (now - start) / 1700) : 2
      ctx.clearRect(0, 0, w, h)
      ctx.globalCompositeOperation = "lighter"
      for (const m of motes) {
        if (!still) m.t = (m.t + m.speed * dt) % 1
        if (m.t > reveal) continue
        const [x, y] = at(m.t, m.off)
        const ends = Math.min(1, m.t * 6, (1 - m.t) * 6)
        const core = 1 - Math.min(1, Math.abs(m.off) * 0.7)
        const twinkle = still
          ? 0.8
          : 0.55 + 0.45 * Math.sin(m.phase + (now / 1000) * m.rate)
        const a = ends * twinkle * (0.35 + 0.65 * core)
        if (m.r > 1.05) {
          ctx.fillStyle = `rgba(${m.tint},${(a * 0.16).toFixed(3)})`
          ctx.beginPath()
          ctx.arc(x, y, m.r * 4, 0, Math.PI * 2)
          ctx.fill()
        }
        ctx.fillStyle = `rgba(${m.tint},${a.toFixed(3)})`
        ctx.beginPath()
        ctx.arc(x, y, m.r, 0, Math.PI * 2)
        ctx.fill()
      }
      if (!still) raf = requestAnimationFrame(draw)
    }
    raf = requestAnimationFrame(draw)
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
    }
  }, [count, pour, seed])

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
