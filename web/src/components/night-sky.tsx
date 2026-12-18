import { useId, type CSSProperties, type ReactNode } from "react"
import { seeded, starField } from "@/assets/brand/sky.js"
import { Marble } from "@/components/cosmos"
import type { SkyArt } from "@/lib/types"
import { cn } from "@/lib/utils"
import { useApp } from "@/state/store"

/**
 * The picture behind the top of the sidebar, picked in Settings: a crop of the brand sky (the .sky gradient in
 * assets/brand/tokens.css) with one of six scenes on it, or nothing. Night in dark mode, the sky before dawn in
 * light mode. Decoration only: it takes no clicks and is hidden from screen readers. Every scene is still at rest;
 * only the starry night's few twinkles breathe a few times after launch.
 */

const W = 280
const H = 250

/** The same sky every launch, so it reads as part of the design rather than noise. */
const STARS = starField(W, H)
/** Fewer stars, for scenes with something else to look at. */
const SPARSE = starField(W, H, { seed: 41, count: 46, dust: 0 })

/** A few stars breathe a few times after launch, then hold still so the app does no animation work at rest. */
function pickTwinkles() {
  let n = 0
  return STARS.map((s, i) => !s.faint && s.r < 0.9 && i % 3 === 0 && n++ < 11)
}
const TWINKLES = pickTwinkles()

/** The sidebar's sky, in the scene picked in Settings. Switching scenes fades the new one in. */
export function NightSky() {
  const art = useApp((s) => s.skyArt)
  if (art === "off") return null
  return <SkyScene key={art} art={art} className="absolute inset-x-0 top-0 -z-10 h-[250px]" />
}

/** A small copy of a scene for the picker in Settings: the top of the sidebar, scaled down and still. */
export function SkyPreview({ art, width }: { art: SkyArt; width: number }) {
  const scale = width / W
  return (
    <span className="relative block overflow-hidden rounded-md bg-background" style={{ width, height: Math.round(width * 0.62) }}>
      {art !== "off" ? (
        <span className="absolute top-0 left-0 block origin-top-left" style={{ width: W, height: H, transform: `scale(${scale})` }}>
          <SkyScene art={art} still className="sky-preview absolute inset-0" />
        </span>
      ) : null}
    </span>
  )
}

function SkyScene({ art, still = false, className }: { art: Exclude<SkyArt, "off">; still?: boolean; className?: string }) {
  // Several skies can be on screen at once (the sidebar and the previews), so each gets its own gradient ids.
  const uid = "sky" + useId().replace(/[^a-zA-Z0-9]/g, "")
  const Scene = SCENES[art]
  return (
    <div aria-hidden data-art={art} className={cn("night-sky sky pointer-events-none", className)}>
      <Scene id={uid} still={still} />
    </div>
  )
}

type SceneProps = { id: string; still: boolean }

function Svg({ children }: { children: ReactNode }) {
  return (
    <svg className="absolute inset-0 size-full" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMin slice">
      {children}
    </svg>
  )
}

/** The glow around a bright star. */
function GlowDef({ id }: { id: string }) {
  return (
    <radialGradient id={id}>
      <stop offset="0" stopColor="var(--star-1)" stopOpacity="0.55" />
      <stop offset="0.35" stopColor="var(--star-2)" stopOpacity="0.18" />
      <stop offset="1" stopColor="var(--star-2)" stopOpacity="0" />
    </radialGradient>
  )
}

function Bright({ x, y, glow, r = 1.15 }: { x: number; y: number; glow: string; r?: number }) {
  return (
    <g className="star-bright">
      <circle cx={x} cy={y} r={r * 6} fill={`url(#${glow})`} />
      <circle cx={x} cy={y} r={r} fill="var(--star-1)" />
    </g>
  )
}

function Dots({ stars, skip }: { stars: typeof STARS; skip?: boolean[] }) {
  return (
    <>
      {stars.map((s, i) =>
        skip?.[i] ? null : (
          <circle
            key={i}
            cx={s.x.toFixed(1)}
            cy={s.y.toFixed(1)}
            r={s.r.toFixed(2)}
            fill={`var(--star-${s.tone})`}
            opacity={s.o.toFixed(2)}
            className={s.faint ? "star-faint" : undefined}
          />
        )
      )}
    </>
  )
}

/** The starry night: the brand star field, a faint Milky Way and three bright stars, a few of them twinkling. */
function Stars({ id, still }: SceneProps) {
  return (
    <>
      <Svg>
        <defs>
          <radialGradient id={`${id}-band`}>
            <stop offset="0" stopColor="var(--sky-band)" stopOpacity="0.55" />
            <stop offset="1" stopColor="var(--sky-band)" stopOpacity="0" />
          </radialGradient>
          <GlowDef id={`${id}-glow`} />
        </defs>
        <ellipse className="night-sky-band" cx={W / 2} cy={72} rx={190} ry={30} fill={`url(#${id}-band)`} transform={`rotate(-19 ${W / 2} 72)`} />
        <g className="night-sky-stars">
          <Dots stars={STARS} skip={still ? undefined : TWINKLES} />
          <Bright x={146} y={13} glow={`${id}-glow`} />
          <Bright x={92} y={47} glow={`${id}-glow`} />
          <Bright x={178} y={49} glow={`${id}-glow`} />
        </g>
      </Svg>
      {/* Their own layers, so the GPU fades them and nothing is repainted. */}
      {still
        ? null
        : STARS.map((s, i) =>
            TWINKLES[i] ? (
              <span
                key={i}
                className="star-twinkle absolute rounded-full"
                style={{
                  left: s.x - s.r,
                  top: s.y - s.r,
                  width: s.r * 2,
                  height: s.r * 2,
                  background: `var(--star-${s.tone})`,
                  animationDelay: `${((i * 0.37) % 6).toFixed(1)}s`,
                  animationDuration: `${(3.5 + ((i * 0.53) % 4)).toFixed(1)}s`,
                }}
              />
            ) : null
          )}
    </>
  )
}

const TINTS = ["255,246,232", "255,222,178", "200,212,255", "255,255,255"]

/**
 * The brand's star stream, held still: points along the same curve as the welcome's (sky.js mountStream), from
 * the lower left to the upper right, widening as it rises.
 */
function makeStream(w: number, h: number, count: number) {
  const rand = seeded(3)
  const gauss = () => (rand() + rand() + rand() - 1.5) / 1.5
  const at = (t: number, off: number) => {
    const [x0, y0, cx, cy, x1, y1] = [-0.08 * w, 1.02 * h, 0.42 * w, 0.5 * h, 1.08 * w, -0.04 * h]
    const u = 1 - t
    const x = u * u * x0 + 2 * u * t * cx + t * t * x1
    const y = u * u * y0 + 2 * u * t * cy + t * t * y1
    const dx = 2 * u * (cx - x0) + 2 * t * (x1 - cx)
    const dy = 2 * u * (cy - y0) + 2 * t * (y1 - cy)
    const len = Math.hypot(dx, dy) || 1
    const spread = Math.min(w, h) * (0.06 + 0.16 * t)
    return [x - (dy / len) * off * spread, y + (dx / len) * off * spread]
  }
  return Array.from({ length: count }, () => {
    const t = rand()
    const off = gauss() * (0.5 + rand() * 0.5)
    const big = rand() < 0.04
    const r = big ? 0.9 + rand() * 0.7 : 0.25 + rand() * 0.55
    const tint = TINTS[Math.floor(rand() * TINTS.length)]
    const ends = Math.min(1, t * 6, (1 - t) * 6)
    const core = 1 - Math.min(1, Math.abs(off) * 0.7)
    const a = ends * (0.5 + 0.5 * rand()) * (0.35 + 0.65 * core)
    const [x, y] = at(t, off)
    return { x, y, r, tint, a, big }
  })
}
const STREAM = makeStream(W, 190, 340)

function Stream({ id }: SceneProps) {
  return (
    <Svg>
      <defs>
        <radialGradient id={`${id}-band`}>
          <stop offset="0" stopColor="var(--sky-band)" stopOpacity="0.6" />
          <stop offset="1" stopColor="var(--sky-band)" stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse className="night-sky-band" cx={150} cy={88} rx={210} ry={34} fill={`url(#${id}-band)`} transform="rotate(-33 150 88)" />
      <g className="night-sky-stars">
        <Dots stars={SPARSE} />
        {STREAM.map((m, i) => (
          <g key={i}>
            {m.big ? <circle cx={m.x.toFixed(1)} cy={m.y.toFixed(1)} r={(m.r * 4).toFixed(2)} fill={`rgb(${m.tint})`} opacity={(m.a * 0.16).toFixed(3)} /> : null}
            <circle cx={m.x.toFixed(1)} cy={m.y.toFixed(1)} r={m.r.toFixed(2)} fill={`rgb(${m.tint})`} opacity={m.a.toFixed(3)} />
          </g>
        ))}
      </g>
    </Svg>
  )
}

/** The welcome's painted planets, small and far off, among sparse stars. */
function Planets({ id }: SceneProps) {
  const at = (left: number, top: number, size: number): CSSProperties => ({ left, top, width: size, height: size })
  return (
    <>
      <Svg>
        <defs>
          <GlowDef id={`${id}-glow`} />
        </defs>
        <g className="night-sky-stars">
          <Dots stars={SPARSE} />
          <Bright x={112} y={78} glow={`${id}-glow`} r={0.9} />
          <Bright x={20} y={46} glow={`${id}-glow`} r={0.9} />
        </g>
      </Svg>
      {/* Below the Search field and the window's buttons, between the heading and its edit button. */}
      <Marble kind="blue" className="absolute" style={at(150, 40, 34)} />
      <Marble kind="pearl" className="absolute" style={at(222, 44, 12)} />
      <Marble kind="ember" className="absolute" style={at(58, 38, 8)} />
    </>
  )
}

/** Curtains of light, brightest at their lower edge and fading upward. */
function curtain(base: number, amp: number, phase: number, height: number) {
  const pts: [number, number][] = []
  for (let x = -20; x <= W + 20; x += 10) pts.push([x, base + amp * Math.sin(x / 38 + phase) + amp * 0.4 * Math.sin(x / 13 + phase * 2)])
  const top = pts.map(([x, y]) => [x, y - height * (0.75 + 0.25 * Math.sin(x / 21 + phase))] as const)
  return `M${pts.map((p) => p.join(" ")).join("L")}L${top.reverse().map((p) => p.join(" ")).join("L")}Z`
}
const CURTAINS = [
  { d: curtain(92, 10, 0.4, 64), from: "var(--aurora-1)", y0: 102, y1: 18 },
  { d: curtain(66, 8, 2.2, 52), from: "var(--aurora-2)", y0: 74, y1: 8 },
  { d: curtain(118, 7, 4.1, 46), from: "var(--aurora-3)", y0: 126, y1: 66 },
]

function Aurora({ id }: SceneProps) {
  return (
    <Svg>
      <defs>
        <filter id={`${id}-soft`} x="-10%" y="-30%" width="120%" height="160%">
          <feGaussianBlur stdDeviation="4" />
        </filter>
        {CURTAINS.map((c, i) => (
          <linearGradient key={i} id={`${id}-c${i}`} gradientUnits="userSpaceOnUse" x1="0" y1={c.y0} x2="0" y2={c.y1}>
            <stop offset="0" stopColor={c.from} stopOpacity="0" />
            <stop offset="0.12" stopColor={c.from} stopOpacity="0.85" />
            <stop offset="1" stopColor={c.from} stopOpacity="0" />
          </linearGradient>
        ))}
      </defs>
      <g className="aurora" filter={`url(#${id}-soft)`}>
        {CURTAINS.map((c, i) => (
          <path key={i} d={c.d} fill={`url(#${id}-c${i})`} />
        ))}
      </g>
      <g className="night-sky-stars">
        <Dots stars={SPARSE} />
      </g>
    </Svg>
  )
}

/**
 * Made-up constellations: each a few brighter stars joined by hairlines. They sit in the band between the Search
 * field and the first card, clear of the window's buttons.
 */
const FIGURES: { stars: [number, number][]; lines: [number, number][] }[] = [
  {
    stars: [[108, 50], [128, 43], [148, 51], [163, 63], [187, 58], [194, 77], [170, 81]],
    lines: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 3]],
  },
  {
    stars: [[12, 40], [26, 48], [40, 39], [54, 47], [68, 38]],
    lines: [[0, 1], [1, 2], [2, 3], [3, 4]],
  },
  {
    stars: [[214, 36], [234, 44], [222, 58]],
    lines: [[0, 1], [1, 2], [2, 0]],
  },
]

function Constellations({ id }: SceneProps) {
  return (
    <Svg>
      <defs>
        <GlowDef id={`${id}-glow`} />
      </defs>
      <g className="night-sky-stars">
        <Dots stars={SPARSE} />
        {FIGURES.map((f, k) => (
          <g key={k}>
            {f.lines.map(([a, b], i) => (
              <line key={i} x1={f.stars[a][0]} y1={f.stars[a][1]} x2={f.stars[b][0]} y2={f.stars[b][1]} stroke="var(--star-1)" strokeOpacity="0.32" strokeWidth="0.6" />
            ))}
            {f.stars.map(([x, y], i) => (
              <Bright key={i} x={x} y={y} glow={`${id}-glow`} r={i % 3 === 0 ? 1.15 : 0.85} />
            ))}
          </g>
        ))}
      </g>
    </Svg>
  )
}

/** A crescent moon with a soft halo, the rest of its disc faintly lit, among sparse stars. */
function Moon({ id }: SceneProps) {
  const [x, y, r] = [178, 52, 15]
  return (
    <Svg>
      <defs>
        <radialGradient id={`${id}-halo`}>
          <stop offset="0" stopColor="var(--moon)" stopOpacity="0.32" />
          <stop offset="0.4" stopColor="var(--moon)" stopOpacity="0.1" />
          <stop offset="1" stopColor="var(--moon)" stopOpacity="0" />
        </radialGradient>
        <mask id={`${id}-crescent`}>
          <circle cx={x} cy={y} r={r} fill="#fff" />
          <circle cx={x - 7} cy={y - 4} r={r} fill="#000" />
        </mask>
      </defs>
      <g className="night-sky-stars">
        <Dots stars={SPARSE} />
      </g>
      <circle cx={x} cy={y} r={r * 4.2} fill={`url(#${id}-halo)`} />
      <circle cx={x} cy={y} r={r} fill="var(--moon)" opacity="0.1" />
      <circle cx={x} cy={y} r={r} fill="var(--moon)" mask={`url(#${id}-crescent)`} />
    </Svg>
  )
}

const SCENES: Record<Exclude<SkyArt, "off">, (p: SceneProps) => ReactNode> = {
  stars: Stars,
  stream: Stream,
  planets: Planets,
  aurora: Aurora,
  constellations: Constellations,
  moon: Moon,
}
