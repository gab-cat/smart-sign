import { ArrowLeftIcon, ArrowRightIcon, PenLineIcon } from "lucide-react"
import { useEffect, useId, useMemo, useRef, useState } from "react"
import { Marble, Silk, Stardust } from "@/components/cosmos"
import { ThemePreview } from "@/components/settings-dialog"
import { Spinner } from "@/components/ui/spinner"
import { save } from "@/lib/persist"
import {
  availableScriptFonts,
  fontCss,
  initialsOf,
  nameFor,
  renderTyped,
  type ScriptFont,
} from "@/lib/typed-signature"
import type { Theme } from "@/lib/types"
import { cn } from "@/lib/utils"
import { patchActiveSet } from "@/state/sets"
import { activeSet, getState, setState, useApp } from "@/state/store"
import { applyTheme } from "@/state/theme"
import { startTour } from "@/state/tour"

const INK = "#17224f"
const STEPS = 3
/** The intro before the first step. */
const INTRO = -1
const stagger = (i: number) => ({ "--i": i }) as React.CSSProperties
/** Some handwriting fonts run large or small; this evens them out. */
const sized = (f: ScriptFont, px: number) =>
  fontCss(f, Math.round(px * ("scale" in f ? f.scale : 1)))
const reducedMotion = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches
/** The look that is actually showing, so the welcome can turn to night when Dark is picked. */
const looksDark = (t: Theme) =>
  t === "dark" ||
  (t === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches)

/** The first-launch welcome: a short intro under the night sky, then hello, your name and signature, and the look. Shown again from Settings. */
export function Welcome() {
  const open = useApp((s) => s.welcome)
  // Stays on screen a moment after closing so it can fold away into the sidebar.
  const [leaving, setLeaving] = useState(false)
  if (open && leaving) setLeaving(false)
  if (!open && !leaving) return null
  const finish = (tour: boolean) => {
    save("welcomed", true)
    setState({ welcome: false })
    setLeaving(true)
    window.setTimeout(
      () => {
        setLeaving(false)
        if (tour) void startTour()
      },
      reducedMotion() ? 0 : 640
    )
  }
  return <WelcomeView leaving={leaving} onFinish={finish} />
}

function WelcomeView({
  leaving,
  onFinish,
}: {
  leaving: boolean
  onFinish: (tour: boolean) => void
}) {
  const [step, setStep] = useState(() => (reducedMotion() ? 0 : INTRO))
  // The star stream pours in only on the very first scene.
  const [pour] = useState(() => step === INTRO)
  const [busy, setBusy] = useState(false)
  const set = useApp(activeSet)
  const theme = useApp((s) => s.theme)
  const [name, setName] = useState(() => nameFor(set))
  // Someone who already has a signature keeps it unless they ask for a typed one.
  const [keep, setKeep] = useState(() => !!set.signature)
  const fonts = useMemo(() => availableScriptFonts(), [])
  const [font, setFont] = useState<ScriptFont>(fonts[0])
  const root = useRef<HTMLDivElement>(null)

  useEffect(() => {
    root.current?.focus()
  }, [])

  useEffect(() => {
    if (step !== INTRO) return
    const t = window.setTimeout(() => setStep(0), 4600)
    return () => window.clearTimeout(t)
  }, [step])

  const saveSignature = async () => {
    const value = name.trim()
    const s = activeSet(getState())
    const patch: Parameters<typeof patchActiveSet>[0] = {}
    if (value) {
      const i = s.details.findIndex((d) => /^(full )?name$/i.test(d.key.trim()))
      patch.details =
        i >= 0
          ? s.details.map((d, j) => (j === i ? { ...d, value } : d))
          : [{ key: "Name", value }, ...s.details]
      if (!keep) {
        // Fonts can load late; wait so the first picture isn't drawn in a fallback face.
        await document.fonts.load(fontCss(font, 40), value).catch(() => [])
        patch.signature = renderTyped(value, font, "signature", INK)
        const initials = initialsOf(value)
        if (initials)
          patch.initials = renderTyped(initials, font, "initials", INK)
      }
    }
    if (Object.keys(patch).length) patchActiveSet(patch)
  }

  const next = async () => {
    if (step === 1) {
      setBusy(true)
      try {
        await saveSignature()
      } finally {
        setBusy(false)
      }
    }
    setStep((n) => Math.min(STEPS - 1, n + 1))
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault()
      onFinish(false)
    } else if (step === INTRO && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault()
      setStep(0)
    } else if (
      e.key === "Enter" &&
      !e.defaultPrevented &&
      !(e.target as HTMLElement).closest("button")
    ) {
      e.preventDefault()
      if (step < STEPS - 1) void next()
      else onFinish(true)
    }
  }

  const night = step === INTRO || (step === 2 && looksDark(theme))
  const first = name.trim().split(/\s+/)[0]

  return (
    <div
      ref={root}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label="Welcome to Smart Sign"
      data-step={step}
      data-night={night ? "" : undefined}
      onKeyDown={onKeyDown}
      onClick={step === INTRO ? () => setStep(0) : undefined}
      className={cn(
        "welcome fixed inset-0 z-40 outline-none select-none",
        leaving && "welcome-leave"
      )}
    >
      <div aria-hidden className="welcome-day absolute inset-0" />
      <div aria-hidden className="welcome-night absolute inset-0">
        <Silk />
        <Stardust pour={pour} />
        {pour ? <Intro /> : null}
      </div>
      <Planets step={step} />
      <div data-drag className="absolute inset-x-0 top-0 h-10" />

      {step === INTRO ? (
        <>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              setStep(0)
            }}
            className="absolute right-6 bottom-6 h-9 enter-fade rounded-full px-4 text-[14px] font-medium text-(--w-fg) transition-colors duration-150 outline-none hover:bg-(--w-soft) focus-visible:ring-2 focus-visible:ring-(--w-fg)/50"
          >
            Skip intro
          </button>
        </>
      ) : (
        <div className="relative z-10 flex h-full flex-col items-center justify-center overflow-y-auto px-8 py-16 text-center">
          <div
            key={step}
            className="flex w-full max-w-[560px] flex-col items-center gap-5"
          >
            {step === 0 ? (
              <>
                <h1
                  className="enter font-serif text-[clamp(44px,5.2vw,64px)] leading-[1.02] font-medium tracking-[-0.02em] text-balance"
                  style={stagger(0)}
                >
                  Sign PDFs without the printer
                </h1>
                <p
                  className="max-w-[460px] enter text-[17px] leading-relaxed"
                  style={stagger(1)}
                >
                  Fill in forms and sign them on this Mac. Your files never
                  leave it. First, your signature. It takes a minute.
                </p>
                <div
                  className="flex enter items-center gap-2 pt-2"
                  style={stagger(2)}
                >
                  <Primary onClick={next} autoFocus>
                    Set up my signature
                    <ArrowRightIcon />
                  </Primary>
                  <Ghost onClick={() => onFinish(false)}>Skip</Ghost>
                </div>
              </>
            ) : step === 1 ? (
              <>
                <h1
                  className="enter font-serif text-[44px] leading-[1.05] font-medium tracking-[-0.02em]"
                  style={stagger(0)}
                >
                  What’s your name?
                </h1>
                <input
                  autoFocus
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Alex Rivera"
                  aria-label="Your name"
                  spellCheck={false}
                  autoComplete="name"
                  className="h-12 w-full max-w-[420px] enter rounded-lg border border-(--w-line) bg-white/80 px-4 text-center text-[18px] transition-[border-color,background-color] duration-150 outline-none select-text placeholder:text-(--w-fg)/35 hover:border-(--w-fg)/30 focus:border-(--w-fg)/60 focus:bg-white"
                  style={stagger(1)}
                />
                {keep ? (
                  <button
                    type="button"
                    onClick={() => setKeep(false)}
                    className="enter text-[14px] font-medium underline decoration-(--w-fg)/30 underline-offset-4 transition-colors outline-none hover:decoration-(--w-fg) focus-visible:decoration-(--w-fg)"
                    style={stagger(2)}
                  >
                    Type a new signature instead
                  </button>
                ) : (
                  <FontPicker
                    fonts={fonts}
                    font={font}
                    onPick={setFont}
                    sample={first || "Alex"}
                  />
                )}
                <Paper
                  name={name}
                  font={font}
                  keep={keep}
                  existing={set.signature?.src}
                />
                <div
                  className="flex enter items-center gap-2 pt-1"
                  style={stagger(4)}
                >
                  <Ghost onClick={() => setStep(0)} aria-label="Back">
                    <ArrowLeftIcon />
                  </Ghost>
                  <Primary onClick={next} disabled={busy}>
                    {busy ? <Spinner /> : null}
                    {name.trim() || keep ? "Next" : "Skip for now"}
                    {busy ? null : <ArrowRightIcon />}
                  </Primary>
                </div>
              </>
            ) : (
              <>
                <h1
                  className="enter font-serif text-[44px] leading-[1.05] font-medium tracking-[-0.02em]"
                  style={stagger(0)}
                >
                  {first ? `Nice to meet you, ${first}` : "Nice to meet you"}
                </h1>
                <p
                  className="enter text-[17px] leading-relaxed"
                  style={stagger(1)}
                >
                  Pick a look. You can change it later in Settings.
                </p>
                <LookPicker />
                <div
                  className="flex enter items-center gap-2 pt-2"
                  style={stagger(3)}
                >
                  <Ghost onClick={() => setStep(1)} aria-label="Back">
                    <ArrowLeftIcon />
                  </Ghost>
                  <Primary onClick={() => onFinish(true)} autoFocus>
                    <PenLineIcon />
                    Try it on a practice form
                  </Primary>
                  <Ghost onClick={() => onFinish(false)}>Start signing</Ghost>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {step === INTRO ? null : (
        <div
          className="absolute bottom-7 left-1/2 flex -translate-x-1/2 items-center gap-1.5"
          aria-label={`Step ${step + 1} of ${STEPS}`}
        >
          {Array.from({ length: STEPS }, (_, i) => (
            <span
              key={i}
              className={cn(
                "h-1.5 rounded-full transition-all duration-300 ease-out",
                i === step ? "w-6 bg-(--w-fg)" : "w-1.5 bg-(--w-fg)/25"
              )}
            />
          ))}
        </div>
      )}
    </div>
  )
}

/** The night opens on a stream of stars; "Smart Sign" settles out of it letter by letter and a signature line is drawn underneath. */
type Pt = readonly [number, number]
type Curve = readonly [Pt, Pt, Pt, Pt]

/** The underline's path: a low sweep that lifts off at the end, like a pen leaving the paper. */
const SWASH: Curve[] = [
  [
    [10, 15],
    [72, 7],
    [140, 19],
    [214, 13],
  ],
  [
    [214, 13],
    [262, 9],
    [300, 6],
    [334, 2],
  ],
]

/**
 * Outlines a curve as a pen stroke: a hairline where the pen lands, swelling
 * through the first third, then a long taper to a hairline as it lifts. Strokes
 * that turn upward come out thinner, as with a broad nib.
 */
function penStroke(curves: Curve[], widest = 3.6, finest = 0.3) {
  const at = (c: Curve, t: number, i: 0 | 1) => {
    const u = 1 - t
    return (
      u * u * u * c[0][i] +
      3 * u * u * t * c[1][i] +
      3 * u * t * t * c[2][i] +
      t * t * t * c[3][i]
    )
  }
  const slope = (c: Curve, t: number, i: 0 | 1) => {
    const u = 1 - t
    return (
      3 * u * u * (c[1][i] - c[0][i]) +
      6 * u * t * (c[2][i] - c[1][i]) +
      3 * t * t * (c[3][i] - c[2][i])
    )
  }
  const pts: { x: number; y: number; nx: number; ny: number; run: number }[] =
    []
  let run = 0
  curves.forEach((c, k) => {
    for (let j = k ? 1 : 0; j <= 60; j++) {
      const t = j / 60
      const x = at(c, t, 0)
      const y = at(c, t, 1)
      const dx = slope(c, t, 0)
      const dy = slope(c, t, 1)
      const len = Math.hypot(dx, dy) || 1
      const last = pts.at(-1)
      if (last) run += Math.hypot(x - last.x, y - last.y)
      pts.push({ x, y, nx: -dy / len, ny: dx / len, run })
    }
  })
  const edge = (side: 1 | -1) =>
    pts.map(({ x, y, nx, ny, run: r }) => {
      const swell = Math.pow(Math.sin(Math.PI * Math.pow(r / run, 0.72)), 1.15)
      const half =
        ((finest + (widest - finest) * swell) * (0.72 + 0.28 * Math.abs(ny))) /
        2
      return `${(x + side * nx * half).toFixed(2)} ${(y + side * ny * half).toFixed(2)}`
    })
  return {
    outline: `M${edge(1).join("L")}L${edge(-1).reverse().join("L")}Z`,
    centre: curves
      .map((c, k) => `${k ? "" : `M${c[0]} `}C${c[1]} ${c[2]} ${c[3]}`)
      .join(" "),
  }
}

const PEN = penStroke(SWASH)

function Intro() {
  const id = useId()
  return (
    <div
      aria-hidden
      className="intro pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 text-[#f4efe6]"
    >
      <span className="intro-word font-serif text-[clamp(60px,8vw,96px)] leading-none font-medium tracking-[-0.025em]">
        {Array.from("Smart Sign", (c, i) => (
          <span key={i} style={stagger(i)}>
            {c === " " ? " " : c}
          </span>
        ))}
      </span>
      {/* The underline: an ink stroke revealed behind a travelling light, then one slow gleam along it. */}
      <div className="relative h-5 w-[344px]">
        <svg
          className="intro-pen absolute inset-0 size-full overflow-visible"
          viewBox="0 0 344 20"
        >
          <defs>
            <linearGradient id={`${id}ink`} x1="0" x2="1" y1="0" y2="0">
              <stop offset="0" stopColor="#f4efe6" stopOpacity="0.4" />
              <stop offset="0.38" stopColor="#ffffff" stopOpacity="0.74" />
              <stop offset="1" stopColor="#dfe6ff" stopOpacity="0.5" />
            </linearGradient>
            <linearGradient id={`${id}gleam`} x1="0" x2="1" y1="0" y2="0">
              <stop offset="0" stopColor="#ffffff" stopOpacity="0" />
              <stop offset="0.5" stopColor="#ffffff" stopOpacity="0.95" />
              <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
            </linearGradient>
            <clipPath id={`${id}clip`}>
              <path d={PEN.outline} />
            </clipPath>
          </defs>
          <path d={PEN.outline} fill={`url(#${id}ink)`} />
          <g clipPath={`url(#${id}clip)`}>
            <rect
              x="-90"
              y="-6"
              width="90"
              height="32"
              fill={`url(#${id}gleam)`}
              opacity="0"
            >
              <animate
                attributeName="opacity"
                values="0;1;1;0"
                keyTimes="0;0.1;0.8;1"
                begin="2.85s"
                dur="1.1s"
                fill="freeze"
              />
              <animateTransform
                attributeName="transform"
                type="translate"
                from="0 0"
                to="450 0"
                begin="2.85s"
                dur="1.1s"
                calcMode="spline"
                keyTimes="0;1"
                keySplines="0.4 0 0.2 1"
                fill="freeze"
              />
            </rect>
          </g>
        </svg>
        <svg
          className="absolute inset-0 size-full overflow-visible"
          viewBox="0 0 344 20"
        >
          <defs>
            <radialGradient id={`${id}glow`}>
              <stop offset="0" stopColor="#ffffff" stopOpacity="0.7" />
              <stop offset="0.4" stopColor="#c8d4ff" stopOpacity="0.3" />
              <stop offset="1" stopColor="#c8d4ff" stopOpacity="0" />
            </radialGradient>
            <linearGradient id={`${id}tail`} x1="0" x2="1" y1="0" y2="0">
              <stop offset="0" stopColor="#ffffff" stopOpacity="0" />
              <stop offset="1" stopColor="#ffffff" stopOpacity="0.75" />
            </linearGradient>
          </defs>
          <g opacity="0">
            <ellipse
              cx="-13"
              cy="0"
              rx="14"
              ry="1.1"
              fill={`url(#${id}tail)`}
            />
            <circle r="9" fill={`url(#${id}glow)`} />
            <circle r="1.9" fill="#ffffff" />
            <animateMotion
              path={PEN.centre}
              rotate="auto"
              begin="1.6s"
              dur="1.1s"
              calcMode="spline"
              keyPoints="0;1"
              keyTimes="0;1"
              keySplines="0.45 0 0.25 1"
              fill="freeze"
            />
            <animate
              attributeName="opacity"
              values="0;1;1;0"
              keyTimes="0;0.04;0.86;1"
              begin="1.6s"
              dur="1.1s"
              fill="freeze"
            />
          </g>
        </svg>
      </div>
      <span className="intro-line text-[17px]">
        Fill in and sign PDFs on this Mac.
      </span>
    </div>
  )
}

/** Three painted planets that drift to new places on every step. */
function Planets({ step }: { step: number }) {
  return (
    <div
      aria-hidden
      className="planets pointer-events-none absolute inset-0"
      data-step={step}
    >
      <div className="planet planet-blue">
        <Marble kind="blue" className="planet-art size-full" />
      </div>
      <div className="planet planet-ember">
        <Marble kind="ember" className="planet-art size-full" />
      </div>
      <div className="planet planet-pearl">
        <Marble kind="pearl" className="planet-art size-full" />
      </div>
    </div>
  )
}

/** Your name written across a card as you type, with your initials in the corner. */
function Paper({
  name,
  font,
  keep,
  existing,
}: {
  name: string
  font: ScriptFont
  keep: boolean
  existing?: string
}) {
  const value = name.trim()
  const initials = initialsOf(value)
  return (
    <div
      className="relative flex h-[168px] w-full max-w-[460px] enter flex-col justify-end rounded-lg border border-[#0f1b4d]/12 bg-white px-6 pb-6 text-left text-[#17224f]"
      style={stagger(3)}
    >
      <div className="flex min-w-0 items-end">
        {keep && existing ? (
          <img
            src={existing}
            alt="Your signature"
            className="max-h-[84px] max-w-[78%] object-contain"
          />
        ) : value ? (
          <span key={value + font.family} className="relative min-w-0">
            <span
              className="signature-ink block truncate pb-1"
              style={{ font: sized(font, 46) }}
            >
              {value}
            </span>
            <i aria-hidden className="ink-tip" />
          </span>
        ) : (
          <span className="pb-3 text-[15px] text-[#0f1b4d]/50">
            Your signature goes here
          </span>
        )}
      </div>
      {!keep && initials ? (
        <span
          key={initials + font.family}
          className="signature-ink absolute top-4 right-6 min-w-12 border-b border-[#17224f]/25 pl-2 text-right"
          style={{ font: sized(font, 28) }}
        >
          {initials}
        </span>
      ) : null}
      <div aria-hidden className="flex items-center gap-2 text-[#0f1b4d]/35">
        <span className="text-[15px] leading-none">×</span>
        <span className="flex-1 border-b border-[#0f1b4d]/20" />
      </div>
    </div>
  )
}

function Primary({
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className={cn(
        "inline-flex h-11 items-center gap-2 rounded-full bg-(--w-fg) px-5 text-[15px] font-medium text-(--w-bg) transition-[transform,opacity,background-color,color] duration-150 outline-none hover:opacity-90 focus-visible:ring-2 focus-visible:ring-(--w-fg)/45 focus-visible:ring-offset-2 focus-visible:ring-offset-(--w-bg) active:scale-[0.97] disabled:opacity-60 [&_svg]:size-4 [&_svg]:text-current",
        className
      )}
      {...props}
    />
  )
}

function Ghost({
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className={cn(
        "inline-flex h-11 items-center gap-2 rounded-full px-4 text-[15px] font-medium text-(--w-fg) transition-[transform,background-color] duration-150 outline-none hover:bg-(--w-soft) focus-visible:ring-2 focus-visible:ring-(--w-fg)/45 active:scale-[0.97] [&_svg]:size-4 [&_svg]:text-current",
        className
      )}
      {...props}
    />
  )
}

function FontPicker({
  fonts,
  font,
  onPick,
  sample,
}: {
  fonts: ScriptFont[]
  font: ScriptFont
  onPick: (f: ScriptFont) => void
  sample: string
}) {
  if (fonts.length < 2) return null
  return (
    <div
      role="radiogroup"
      aria-label="Handwriting"
      className="flex enter flex-wrap justify-center gap-1.5"
      style={stagger(2)}
    >
      {fonts.map((f) => (
        <button
          key={f.family}
          type="button"
          role="radio"
          aria-checked={f.family === font.family}
          aria-label={f.family}
          onClick={() => onPick(f)}
          className="h-9 max-w-[132px] truncate rounded-md border border-(--w-line) px-2.5 transition-[background-color,border-color,transform] duration-150 outline-none hover:border-(--w-fg)/35 hover:bg-(--w-soft) focus-visible:ring-2 focus-visible:ring-(--w-fg)/45 active:scale-[0.97] aria-checked:border-(--w-fg) aria-checked:bg-(--w-soft)"
          style={{ font: sized(f, 19) }}
        >
          {sample}
        </button>
      ))}
    </div>
  )
}

function LookPicker() {
  const theme = useApp((s) => s.theme)
  const opts: [Theme, string][] = [
    ["system", "Match Mac"],
    ["light", "Light"],
    ["dark", "Dark"],
  ]
  return (
    <div
      role="radiogroup"
      aria-label="Look"
      className="flex enter justify-center gap-3"
      style={stagger(2)}
    >
      {opts.map(([v, label]) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={theme === v}
          onClick={() => applyTheme(v, true)}
          className="group flex flex-col items-center gap-2 rounded-lg transition-transform duration-150 outline-none focus-visible:ring-2 focus-visible:ring-(--w-fg)/45 active:scale-[0.97]"
        >
          <span className="rounded-lg bg-(--w-bg) p-1 ring-1 ring-(--w-line) transition-[box-shadow] duration-150 group-hover:ring-(--w-fg)/40 group-aria-checked:ring-2 group-aria-checked:ring-(--w-fg)">
            <span
              className="block origin-top-left scale-[1.25]"
              style={{ width: 120, height: 70 }}
            >
              <ThemePreview kind={v} />
            </span>
          </span>
          <span className="text-[14px] group-aria-checked:font-medium">
            {label}
          </span>
        </button>
      ))}
    </div>
  )
}
