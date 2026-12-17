// Typed signatures: a name written out in a handwriting font that ships with macOS, drawn to a
// picture like a drawn signature. Nothing is downloaded.
import { cleanSignature } from "./signature"
import type { Img, SigSet, Slot } from "./types"

export const SCRIPT_FONTS = [
  { family: "Snell Roundhand", weight: 400 },
  { family: "Savoye LET", weight: 400, scale: 1.25 },
  { family: "Bradley Hand", weight: 700 },
  { family: "Brush Script MT", weight: 400, italic: true },
  { family: "Apple Chancery", weight: 400 },
  { family: "Zapfino", weight: 400, scale: 0.8 },
] as const

export type ScriptFont = (typeof SCRIPT_FONTS)[number]

export const fontCss = (f: ScriptFont, px: number) => `${"italic" in f && f.italic ? "italic " : ""}${f.weight} ${px}px "${f.family}"`

/** The handwriting fonts this Mac has, found by measuring: a missing font falls back and measures the same. */
let available: ScriptFont[] | null = null
export function availableScriptFonts(): ScriptFont[] {
  if (available) return available
  const ctx = document.createElement("canvas").getContext("2d")!
  const sample = "Alex Rivera signs 0123"
  const width = (font: string) => {
    ctx.font = font
    return ctx.measureText(sample).width
  }
  available = SCRIPT_FONTS.filter((f) =>
    ["monospace", "serif"].some((fallback) => {
      const base = width(`${f.weight} 40px ${fallback}`)
      return Math.abs(width(`${"italic" in f && f.italic ? "italic " : ""}${f.weight} 40px "${f.family}", ${fallback}`) - base) > 0.5
    })
  )
  if (!available.length) available = [SCRIPT_FONTS[0]]
  return available
}

/** The person's name from the set's details, else the set's own name. */
export function nameFor(set: SigSet) {
  const named = set.details.find((d) => /\bname\b/i.test(d.key) && !/company|organi[sz]ation|business|employer|firm/i.test(d.key) && d.value.trim())
  return (named?.value || "").trim()
}

/** "Alex J. Rivera" → "AJR"; at most three letters. */
export function initialsOf(name: string) {
  const words = name
    .replace(/[^\p{L}\s'-]/gu, " ")
    .split(/\s+/)
    .filter(Boolean)
  return words
    .map((w) => w[0].toUpperCase())
    .join("")
    .slice(0, 3)
}

/** Draws the text in the font, fitted to a signature-shaped canvas, and trims it like a drawn one. */
export function renderTyped(text: string, font: ScriptFont, slot: Slot, color: string): Img | null {
  const value = text.trim()
  if (!value) return null
  const W = 1400
  const H = 460
  const c = document.createElement("canvas")
  c.width = W
  c.height = H
  const ctx = c.getContext("2d")!
  const scale = "scale" in font ? font.scale : 1
  let px = (slot === "initials" ? 230 : 190) * scale
  // Shrink until the inked box fits with room for the font's swashes.
  for (let i = 0; i < 24; i++) {
    ctx.font = fontCss(font, px)
    const m = ctx.measureText(value)
    const w = m.actualBoundingBoxLeft + m.actualBoundingBoxRight
    const h = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent
    if (w <= W * 0.9 && h <= H * 0.82) break
    px *= Math.min(0.94, Math.max(0.6, Math.min((W * 0.9) / w, (H * 0.82) / h)))
  }
  ctx.font = fontCss(font, px)
  const m = ctx.measureText(value)
  const x = (W + m.actualBoundingBoxLeft - m.actualBoundingBoxRight) / 2
  const y = (H + m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2
  ctx.fillStyle = color
  ctx.textBaseline = "alphabetic"
  ctx.fillText(value, x, y)
  return cleanSignature(c, W, H)
}
