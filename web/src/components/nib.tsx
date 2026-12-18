import { useId, useMemo } from "react"
import { cn } from "@/lib/utils"

/*
 * Nib, the app's mascot, in a flat mid-century cartoon style: a cream pen nib with a mustard edge, a coral collar,
 * long skinny limbs and a dry, half-lidded look. No outlines and no gradients, so it stays crisp at any size and
 * each part can move on its own. Drawn with its tip at (0, 0) and its feet at y = 772.
 */

export type NibPose = "idle" | "wave" | "cheer"
export type NibWear = "none" | "shades" | "nightcap"

/** The mid-century palette the mascot and its scenes share. */
export const MID = {
  navy: "#151b2f",
  cream: "#f3ead8",
  mustard: "#d9a63c",
  mustardLight: "#ebc777",
  coral: "#e0644f",
}

const HEAD = "M0 4L122 228L76 380L-76 380L-126 224Z"
const EDGE = "M0 4L140 232L90 384L76 380L122 228Z"

type Limbs = {
  back: string
  front: string
  backHand: [number, number]
  frontHand: [number, number]
}
const ARMS: Record<NibPose, Limbs> = {
  // Arms crossed, one hand hanging loose.
  idle: {
    back: "M-74 398L-104 462L40 446",
    front: "M74 398L106 468L-38 454",
    backHand: [46, 444],
    frontHand: [-46, 460],
  },
  // A hand on the hip and a lazy wave.
  wave: {
    back: "M-74 398L-130 452L-68 488",
    front: "M74 398L170 362L196 276",
    backHand: [-62, 490],
    frontHand: [198, 258],
  },
  cheer: {
    back: "M-74 398L-140 336L-150 262",
    front: "M74 398L140 336L150 262",
    backHand: [-150, 250],
    frontHand: [150, 250],
  },
}

/** A pointed shoe at an ankle, facing left or right. */
const foot = (x: number, dir: 1 | -1) =>
  `M${x - dir * 8} 756L${x + dir * 46} 772L${x - dir * 12} 776Z`

function Eye({ cx, id }: { cx: number; id: string }) {
  const cy = 262
  return (
    <g>
      <defs>
        <clipPath id={id}>
          <ellipse cx={cx} cy={cy} rx="25" ry="20" />
        </clipPath>
      </defs>
      <ellipse cx={cx} cy={cy} rx="25" ry="20" fill="#fffaf0" />
      <g clipPath={`url(#${id})`}>
        <g className="nib-look">
          <circle cx={cx + 5} cy={cy + 6} r="8.5" fill={MID.navy} />
        </g>
        {/* The heavy upper lid that makes the look so unimpressed. It drops to blink. */}
        <g className="nib-lid">
          <rect
            x={cx - 30}
            y={cy - 60}
            width="60"
            height="54"
            fill={MID.cream}
          />
          <path
            d={`M${cx - 30} ${cy - 6}L${cx + 30} ${cy - 6}`}
            stroke={MID.navy}
            strokeWidth="6"
          />
        </g>
      </g>
      <ellipse
        cx={cx}
        cy={cy}
        rx="25"
        ry="20"
        fill="none"
        stroke={MID.navy}
        strokeWidth="5"
      />
    </g>
  )
}

export function Nib({
  pose = "idle",
  wear = "none",
  bust = false,
  className,
  style,
  float = true,
}: {
  pose?: NibPose
  wear?: NibWear
  /** Only the head and collar, for small spots on light backgrounds: it gets a navy edge so the cream still reads. */
  bust?: boolean
  className?: string
  style?: React.CSSProperties
  float?: boolean
}) {
  const id = useId().replace(/:/g, "")
  const arms = ARMS[pose]
  const crossed = pose === "idle"
  const happy = pose === "cheer"
  return (
    <svg
      viewBox={bust ? "-150 -30 300 460" : "-260 -40 520 830"}
      aria-hidden
      className={cn(
        "nib",
        bust ? "overflow-hidden" : "overflow-visible",
        `nib-${pose}`,
        className
      )}
      style={style}
    >
      <g className={float ? "nib-float" : undefined}>
        {/* Legs, crossed at the shins when it is leaning about */}
        {bust ? null : (
          <>
            <g
              fill="none"
              stroke={MID.mustard}
              strokeWidth="16"
              strokeLinejoin="miter"
            >
              {crossed ? (
                <>
                  <path d="M30 522L6 648L-30 764" />
                  <path d="M-30 522L-8 648L26 764" />
                </>
              ) : (
                <>
                  <path d="M-30 522L-44 648L-36 764" />
                  <path d="M30 522L46 648L38 764" />
                </>
              )}
            </g>
            <g fill={MID.mustard}>
              {crossed ? (
                <>
                  <path d={foot(-30, -1)} />
                  <path d={foot(26, 1)} />
                </>
              ) : (
                <>
                  <path d={foot(-36, -1)} />
                  <path d={foot(38, 1)} />
                </>
              )}
            </g>

            {/* The arm that goes behind */}
            <g className="nib-arm-left">
              <path
                d={arms.back}
                fill="none"
                stroke={MID.mustard}
                strokeWidth="14"
                strokeLinejoin="miter"
              />
              <ellipse
                cx={arms.backHand[0]}
                cy={arms.backHand[1]}
                rx="13"
                ry="16"
                fill={MID.cream}
              />
            </g>
          </>
        )}

        {/* Body: the shank, the coral collar, then the nib itself */}
        {bust ? (
          <path
            d="M0 -22L146 232L94 400L84 420L-84 420L-80 400L-134 224Z"
            fill={MID.navy}
            stroke={MID.navy}
            strokeWidth="18"
            strokeLinejoin="round"
          />
        ) : null}
        <path d="M-70 414L70 414L54 526L-54 526Z" fill={MID.mustard} />
        <path d="M-52 414L-36 414L-30 526L-42 526Z" fill={MID.mustardLight} />
        <path d="M-80 380L80 380L78 414L-78 414Z" fill={MID.coral} />
        <path d="M-80 389L80 389" stroke={MID.cream} strokeWidth="5" />
        <path d={EDGE} fill={MID.mustard} />
        <path d={HEAD} fill={MID.cream} />
        <circle cx="0" cy="2" r="15" fill={MID.cream} />
        <path d="M0 -8L0 128" stroke={MID.navy} strokeWidth="6" />
        <circle cx="0" cy="148" r="17" fill={MID.navy} />
        <path d="M-9 152A9 9 0 0 0 9 152Z" fill={MID.mustard} />

        {/* The face */}
        {happy ? (
          <g
            fill="none"
            stroke={MID.navy}
            strokeWidth="6"
            strokeLinecap="round"
          >
            <path d="M-70 268Q-46 250 -22 268" />
            <path d="M22 268Q46 250 70 268" />
          </g>
        ) : (
          <>
            <Eye cx={-46} id={`${id}l`} />
            <Eye cx={46} id={`${id}r`} />
          </>
        )}
        <g fill="none" stroke={MID.navy} strokeWidth="7" strokeLinecap="round">
          <path d={happy ? "M-72 222Q-48 210 -24 220" : "M-76 228L-24 238"} />
          <path className="nib-brow" d="M20 222Q46 200 76 212" />
        </g>
        {happy ? (
          <path d="M-26 306Q0 336 30 302Q2 314 -26 306Z" fill={MID.navy} />
        ) : (
          <path
            d={pose === "wave" ? "M-18 316Q4 324 24 308" : "M-14 318L16 314"}
            fill="none"
            stroke={MID.navy}
            strokeWidth="6"
            strokeLinecap="round"
          />
        )}

        {/* The arm in front */}
        <g className="nib-arm-right" display={bust ? "none" : undefined}>
          <path
            d={arms.front}
            fill="none"
            stroke={MID.mustard}
            strokeWidth="14"
            strokeLinejoin="miter"
          />
          <ellipse
            cx={arms.frontHand[0]}
            cy={arms.frontHand[1]}
            rx="13"
            ry="16"
            fill={MID.cream}
          />
          {pose === "wave" ? (
            <ellipse
              cx={arms.frontHand[0] - 14}
              cy={arms.frontHand[1] + 10}
              rx="6"
              ry="9"
              fill={MID.cream}
              transform={`rotate(-30 ${arms.frontHand[0] - 14} ${arms.frontHand[1] + 10})`}
            />
          ) : null}
        </g>

        <g className={cn("nib-wear", wear === "shades" && "nib-wear-on")}>
          <path
            d="M-82 246L-12 246L-16 278Q-18 284 -26 284L-70 284Q-78 284 -80 276Z"
            fill={MID.navy}
          />
          <path
            d="M82 246L12 246L16 278Q18 284 26 284L70 284Q78 284 80 276Z"
            fill={MID.navy}
          />
          <path d="M-14 252L14 252" stroke={MID.navy} strokeWidth="6" />
          <path
            d="M-66 256L-50 256M30 256L46 256"
            stroke={MID.cream}
            strokeWidth="4"
            opacity="0.8"
          />
        </g>
        <g
          className={cn(
            "nib-wear nib-cap",
            wear === "nightcap" && "nib-wear-on"
          )}
        >
          <path
            d="M-48 80C-44 20 -10 -40 40 -56C80 -68 112 -44 122 -12C98 -24 78 -16 66 6C56 26 52 52 50 80Z"
            fill={MID.coral}
          />
          <path
            d="M-30 30L40 -30M-12 66L70 -2"
            stroke={MID.cream}
            strokeWidth="6"
            opacity="0.5"
          />
          <rect
            x="-58"
            y="68"
            width="116"
            height="26"
            rx="4"
            fill={MID.cream}
          />
          <circle cx="124" cy="-10" r="16" fill={MID.cream} />
        </g>
      </g>
    </svg>
  )
}

/** The same random numbers every time, so a sky looks designed rather than noisy. */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const SW = 1000
const SH = 640

/**
 * A flat night sky: small cream and mustard dots, and a few thin cross-shaped stars that twinkle. With `intro`,
 * they pop in one after another.
 */
export function SkyField({
  seed = 20261218,
  count = 110,
  intro = false,
  className,
}: {
  seed?: number
  count?: number
  intro?: boolean
  className?: string
}) {
  const sky = useMemo(() => {
    const rnd = random(seed)
    const dots = Array.from({ length: count }, () => {
      const size = rnd() ** 4
      return {
        x: rnd() * SW,
        y: rnd() ** 1.2 * SH,
        r: 0.9 + size * 1.8,
        o: 0.35 + size * 0.4 + rnd() * 0.2,
        gold: rnd() < 0.18,
        d: rnd() * 1.1,
      }
    })
    const crosses = Array.from({ length: Math.round(count / 14) }, () => ({
      x: 30 + rnd() * (SW - 60),
      y: 20 + rnd() ** 1.3 * (SH - 120),
      s: 5 + rnd() * 6,
      gold: rnd() < 0.4,
      d: 0.2 + rnd() * 1,
      t: 2.5 + rnd() * 3,
    }))
    return { dots, crosses }
  }, [seed, count])
  return (
    <div
      aria-hidden
      className={cn(
        "sky-field pointer-events-none absolute inset-0 overflow-hidden",
        intro && "sky-intro",
        className
      )}
    >
      <svg
        className="absolute inset-0 size-full"
        viewBox={`0 0 ${SW} ${SH}`}
        preserveAspectRatio="xMidYMid slice"
      >
        {sky.dots.map((s, i) => (
          <circle
            key={i}
            className="sky-star"
            cx={s.x.toFixed(1)}
            cy={s.y.toFixed(1)}
            r={s.r.toFixed(2)}
            fill={s.gold ? MID.mustard : MID.cream}
            opacity={s.o.toFixed(2)}
            style={{ "--d": `${s.d.toFixed(2)}s` } as React.CSSProperties}
          />
        ))}
        {sky.crosses.map((c, i) => (
          <g
            key={`c${i}`}
            className="sky-star"
            style={{ "--d": `${c.d.toFixed(2)}s` } as React.CSSProperties}
          >
            <path
              className="sky-twinkle"
              d={`M${c.x - c.s} ${c.y}L${c.x + c.s} ${c.y}M${c.x} ${c.y - c.s * 1.4}L${c.x} ${c.y + c.s * 1.4}`}
              stroke={c.gold ? MID.mustard : MID.cream}
              strokeWidth="1.8"
              style={{ animationDuration: `${c.t.toFixed(1)}s` }}
            />
          </g>
        ))}
      </svg>
    </div>
  )
}

/** The flat navy behind the mascot's scenes. */
export const SKY_BG = MID.navy
