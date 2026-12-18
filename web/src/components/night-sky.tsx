import { starField } from "@/assets/brand/sky.js"

/**
 * A crop of the brand sky behind the top of the sidebar (assets/brand: the .sky gradient and the shared star
 * field). Decoration only: it takes no clicks and is hidden from screen readers.
 */

const W = 280
const H = 250

/** The same sky every launch, so it reads as part of the design rather than noise. */
const STARS = starField(W, H)
const BRIGHT = [
  { x: 146, y: 13 },
  { x: 92, y: 47 },
  { x: 178, y: 49 },
]

/** A few stars breathe a few times after launch, then hold still so the app does no animation work at rest. */
function pickTwinkles() {
  let n = 0
  return STARS.map((s, i) => !s.faint && s.r < 0.9 && i % 3 === 0 && n++ < 11)
}
const TWINKLES = pickTwinkles()

export function NightSky() {
  return (
    <div aria-hidden className="night-sky pointer-events-none absolute inset-x-0 top-0 -z-10 h-[250px]">
      <div className="sky absolute inset-0" />
      <svg className="absolute inset-0 size-full" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMin slice">
        <defs>
          <radialGradient id="sky-band">
            <stop offset="0" stopColor="var(--sky-band)" stopOpacity="0.55" />
            <stop offset="1" stopColor="var(--sky-band)" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="sky-glow">
            <stop offset="0" stopColor="var(--star-1)" stopOpacity="0.55" />
            <stop offset="0.35" stopColor="var(--star-2)" stopOpacity="0.18" />
            <stop offset="1" stopColor="var(--star-2)" stopOpacity="0" />
          </radialGradient>
        </defs>
        <ellipse className="night-sky-band" cx={W / 2} cy={72} rx={190} ry={30} fill="url(#sky-band)" transform={`rotate(-19 ${W / 2} 72)`} />
        <g className="night-sky-stars">
          {STARS.map((s, i) =>
            TWINKLES[i] ? null : (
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
          {BRIGHT.map((b, i) => (
            <g key={i} className="star-bright">
              <circle cx={b.x} cy={b.y} r={7} fill="url(#sky-glow)" />
              <circle cx={b.x} cy={b.y} r={1.15} fill="var(--star-1)" />
            </g>
          ))}
        </g>
      </svg>
      {/* Their own layers, so the GPU fades them and nothing is repainted. */}
      {STARS.map((s, i) =>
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
    </div>
  )
}
