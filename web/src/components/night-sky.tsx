/** A night sky behind the top of the sidebar. Decoration only: it takes no clicks and is hidden from screen readers. */

const W = 280
const H = 250

/** The same sky every launch, so it reads as part of the design rather than noise. */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

type Star = { x: number; y: number; r: number; o: number; tone: 1 | 2 | 3; faint: boolean; twinkle?: { delay: number; length: number } }

function makeStars(): { stars: Star[]; bright: { x: number; y: number }[] } {
  const rnd = random(20261218)
  const stars: Star[] = []
  const tone = () => {
    const t = rnd()
    return t < 0.7 ? 1 : t < 0.88 ? 2 : 3
  }
  // The field: more stars near the top, thinning toward where the sky fades out.
  for (let i = 0; i < 95; i++) {
    const size = rnd() ** 5
    stars.push({
      x: rnd() * W,
      y: rnd() ** 1.5 * H * 0.85,
      r: 0.35 + size * 0.85,
      o: 0.35 + size * 0.45 + rnd() * 0.2,
      tone: tone(),
      faint: size < 0.02,
    })
  }
  // Dust along the Milky Way: tiny dim stars close to its line.
  for (let i = 0; i < 70; i++) {
    const along = rnd()
    const off = (rnd() + rnd() + rnd() - 1.5) * 16
    stars.push({
      x: along * W + off * 0.4,
      y: 120 - along * 95 + off,
      r: 0.3 + rnd() * 0.25,
      o: 0.2 + rnd() * 0.3,
      tone: 1,
      faint: true,
    })
  }
  // A few stars breathe slowly. Never the brightest, so nothing flashes.
  let twinkling = 0
  for (const s of stars) {
    if (twinkling < 11 && !s.faint && s.r < 0.9 && rnd() < 0.3) {
      s.twinkle = { delay: rnd() * 6, length: 3.5 + rnd() * 4 }
      twinkling++
    }
  }
  return { stars, bright: [{ x: 146, y: 13 }, { x: 92, y: 47 }, { x: 178, y: 49 }] }
}

const SKY = makeStars()
const STILL = SKY.stars.filter((s) => !s.twinkle)
const TWINKLING = SKY.stars.filter((s) => s.twinkle)

export function NightSky() {
  return (
    <div aria-hidden className="night-sky pointer-events-none absolute inset-x-0 top-0 -z-10 h-[250px]">
      <div className="night-sky-air absolute inset-0" />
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
          {STILL.map((s, i) => (
            <circle
              key={i}
              cx={s.x.toFixed(1)}
              cy={s.y.toFixed(1)}
              r={s.r.toFixed(2)}
              fill={`var(--star-${s.tone})`}
              opacity={s.o.toFixed(2)}
              className={s.faint ? "star-faint" : undefined}
            />
          ))}
          {SKY.bright.map((b, i) => (
            <g key={i} className="star-bright">
              <circle cx={b.x} cy={b.y} r={7} fill="url(#sky-glow)" />
              <circle cx={b.x} cy={b.y} r={1.15} fill="var(--star-1)" />
            </g>
          ))}
        </g>
      </svg>
      {/* Their own layers, so the GPU fades them and nothing is repainted while the app sits open. */}
      {TWINKLING.map((s, i) => (
        <span
          key={i}
          className="star-twinkle absolute rounded-full"
          style={{
            left: s.x - s.r,
            top: s.y - s.r,
            width: s.r * 2,
            height: s.r * 2,
            background: `var(--star-${s.tone})`,
            animationDelay: `${s.twinkle!.delay.toFixed(1)}s`,
            animationDuration: `${s.twinkle!.length.toFixed(1)}s`,
          }}
        />
      ))}
    </div>
  )
}
