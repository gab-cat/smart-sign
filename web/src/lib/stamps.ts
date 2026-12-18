/** Rubber stamps: a word in a rounded box, some with today's date under it. */

export type StampKind = { label: string; dated: boolean; tip: string }

export const STAMPS: StampKind[] = [
  { label: "N/A", dated: false, tip: "Mark a field that doesn't apply" },
  { label: "Approved", dated: true, tip: "Approved, with today's date" },
  { label: "Received", dated: true, tip: "Received, with today's date" },
  { label: "Paid", dated: true, tip: "Paid, with today's date" },
]

/** Stamps the person made. They belong to the app, not to a set. */
export type CustomStamp = { label: string; dated: boolean }

/** At most this many custom stamps, so the Stamps section stays short. */
export const MAX_CUSTOM_STAMPS = 6
/** The longest word a custom stamp takes. Longer words make a stamp too wide for most forms. */
export const STAMP_WORD_MAX = 24

export const cleanStampWord = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, STAMP_WORD_MAX)

export const stampTip = (s: CustomStamp) => (s.dated ? `${s.label}, with today's date` : `Place the ${s.label} stamp`)

/** Saved custom stamps, cleaned: words trimmed, no empty or repeated ones, at most six. */
export function cleanCustomStamps(v: unknown): CustomStamp[] {
  if (!Array.isArray(v)) return []
  const out: CustomStamp[] = []
  for (const x of v) {
    const label = cleanStampWord(String(x?.label ?? ""))
    if (!label || sameStamp(label, out) || out.length >= MAX_CUSTOM_STAMPS) continue
    out.push({ label, dated: !!x?.dated })
  }
  return out
}

/** The stamp, built-in or custom, that prints the same word. Stamps print in capitals, so case doesn't count. */
export function sameStamp(word: string, custom: CustomStamp[]): { label: string } | undefined {
  const w = stampWords(cleanStampWord(word))
  return [...STAMPS, ...custom].find((s) => stampWords(s.label) === w)
}

// The stamp's natural size, in PDF points. Placed stamps scale all of it together.
const LABEL = 12
const DATE = 6.5
const CAP = 0.72 // Helvetica's capital height, as a share of the font size
const PAD_X = 8
const PAD_Y = 6
const GAP = 3.6
const DESCENT = 0.21 // room under the baseline for commas and the like
export const STAMP_BORDER = 1.4
const RADIUS = 2.6

let ctx: CanvasRenderingContext2D | null = null
function boldWidth(text: string, size: number) {
  ctx ??= document.createElement("canvas").getContext("2d")
  ctx!.font = `700 ${size}px Helvetica, Arial, sans-serif`
  return ctx!.measureText(text).width
}

/** What a stamp says on the page. Stamps are printed in capitals, like the rubber ones. */
export const stampWords = (label: string) => label.toUpperCase()

export type StampLayout = {
  w: number
  h: number
  label: { text: string; size: number; baseline: number }
  date: { text: string; size: number; baseline: number } | null
}

export function stampLayout(label: string, date?: string): StampLayout {
  const words = stampWords(label)
  const lw = boldWidth(words, LABEL)
  const dw = date ? boldWidth(date, DATE) : 0
  const w = Math.max(lw, dw) + PAD_X * 2
  const labelBase = PAD_Y + LABEL * CAP
  const dateBase = labelBase + GAP + DATE * CAP
  return {
    w,
    h: (date ? dateBase + DATE * DESCENT : labelBase) + PAD_Y,
    label: { text: words, size: LABEL, baseline: labelBase },
    date: date ? { text: date, size: DATE, baseline: dateBase } : null,
  }
}

/** The border as an SVG path in the stamp's natural units, inset by half the stroke. */
export function stampBorderPath(w: number, h: number) {
  const s = STAMP_BORDER / 2
  const r = RADIUS
  const x0 = s
  const y0 = s
  const x1 = w - s
  const y1 = h - s
  return [
    `M ${x0 + r} ${y0}`,
    `H ${x1 - r}`,
    `Q ${x1} ${y0} ${x1} ${y0 + r}`,
    `V ${y1 - r}`,
    `Q ${x1} ${y1} ${x1 - r} ${y1}`,
    `H ${x0 + r}`,
    `Q ${x0} ${y1} ${x0} ${y1 - r}`,
    `V ${y0 + r}`,
    `Q ${x0} ${y0} ${x0 + r} ${y0}`,
    "Z",
  ].join(" ")
}
