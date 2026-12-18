import type { Img, Ink } from "./types"

/**
 * Makes a signature image transparent (white paper becomes see-through), trims it to the ink
 * and caps its size. Returns null when there is no ink.
 */
export function cleanSignature(source: CanvasImageSource, width: number, height: number): Img | null {
  const c = document.createElement("canvas")
  c.width = width
  c.height = height
  const ctx = c.getContext("2d", { willReadFrequently: true })!
  ctx.drawImage(source, 0, 0)
  const data = ctx.getImageData(0, 0, c.width, c.height)
  const d = data.data
  let hasAlpha = false
  for (let i = 3; i < d.length; i += 4)
    if (d[i] < 250) {
      hasAlpha = true
      break
    }
  if (!hasAlpha) {
    for (let i = 0; i < d.length; i += 4) {
      const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]
      if (lum >= 235) d[i + 3] = 0
      else if (lum > 175) d[i + 3] = Math.round((255 * (235 - lum)) / 60)
    }
    ctx.putImageData(data, 0, 0)
  }
  let minX = c.width
  let minY = c.height
  let maxX = -1
  let maxY = -1
  for (let y = 0; y < c.height; y++) {
    for (let x = 0; x < c.width; x++) {
      if (d[(y * c.width + x) * 4 + 3] > 12) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }
  if (maxX < 0) return null
  const pad = 2
  minX = Math.max(0, minX - pad)
  minY = Math.max(0, minY - pad)
  maxX = Math.min(c.width - 1, maxX + pad)
  maxY = Math.min(c.height - 1, maxY + pad)
  const w = maxX - minX + 1
  const h = maxY - minY + 1
  const k = Math.min(1, 1200 / w, 600 / h)
  const out = document.createElement("canvas")
  out.width = Math.max(1, Math.round(w * k))
  out.height = Math.max(1, Math.round(h * k))
  const octx = out.getContext("2d")!
  octx.imageSmoothingQuality = "high"
  octx.drawImage(c, minX, minY, w, h, 0, 0, out.width, out.height)
  return { src: out.toDataURL("image/png"), w: out.width, h: out.height }
}

export const isSignatureImage = (file: File) => /^image\//.test(file.type) || /\.(png|jpe?g|webp)$/i.test(file.name)

/** Reads an image file as a cleaned signature, marked as imported. Throws when it can't be read; null when it's empty. */
export async function signatureFromFile(file: File): Promise<Img | null> {
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => {
      const im = new Image()
      im.onload = () => res(im)
      im.onerror = rej
      im.src = url
    })
    const sig = cleanSignature(img, img.naturalWidth, img.naturalHeight)
    // Kept as it came in, so its ink can be changed and changed back.
    return sig && { ...sig, raw: sig.src }
  } finally {
    URL.revokeObjectURL(url)
  }
}

export function defaultImageSize(sig: Img, slot: "signature" | "initials") {
  const ratio = sig.w / sig.h
  if (slot === "initials") {
    let h = 28
    let w = h * ratio
    if (w > 80) {
      w = 80
      h = w / ratio
    }
    return { w, h }
  }
  let w = 150
  let h = w / ratio
  if (h > 60) {
    h = 60
    w = h * ratio
  }
  return { w, h }
}

export const baseName = (n: string) => n.replace(/\.pdf$/i, "")

/** What a document is called in the app: the name it was given here, or else its file's name. No .pdf. */
export const docName = (d: { name: string; outName: string | null }) => baseName(d.outName || d.name)

export function cleanFileName(s: string) {
  return s
    // eslint-disable-next-line no-control-regex
    .replace(/[/:\\\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "")
    .replace(/\.pdf$/i, "")
    .trim()
    .slice(0, 200)
}

/**
 * The saved copy's file name. A document opened from disk saves as "<name>-signed.pdf" unless
 * it was renamed; one made here (combined, converted, extracted) saves under its own name.
 */
export function outputName(tab: { name: string; outName: string | null; kind: "file" | "new" }, typed?: string) {
  const v = cleanFileName(typed != null ? typed : tab.outName || "")
  const base = baseName(tab.name)
  if (!v || v === cleanFileName(base)) return tab.kind === "new" ? base + ".pdf" : base + "-signed.pdf"
  return v + ".pdf"
}

// ---------- Ink ----------

/** The inks a signature can be in. Navy is the ink signatures always had. */
export const INKS: { id: Exclude<Ink, "imported">; name: string; color: string }[] = [
  { id: "navy", name: "Navy", color: "#17224f" },
  { id: "black", name: "Black", color: "#141414" },
  { id: "blue", name: "Blue", color: "#1f45c4" },
]

export const inkColor = (ink: Ink | undefined) => (INKS.find((i) => i.id === ink) || INKS[0]).color

const rgbOf = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))

/** Paints every inked pixel of a canvas in one colour, keeping how see-through each pixel is. */
export function recolorCanvas(c: HTMLCanvasElement, color: string) {
  const ctx = c.getContext("2d", { willReadFrequently: true })!
  const data = ctx.getImageData(0, 0, c.width, c.height)
  const d = data.data
  const [r, g, b] = rgbOf(color)
  for (let i = 0; i < d.length; i += 4) {
    if (!d[i + 3]) continue
    d[i] = r
    d[i + 1] = g
    d[i + 2] = b
  }
  ctx.putImageData(data, 0, 0)
}

function loadImage(src: string) {
  return new Promise<HTMLImageElement>((res, rej) => {
    const im = new Image()
    im.onload = () => res(im)
    im.onerror = rej
    im.src = src
  })
}

async function canvasOf(src: string, w: number, h: number) {
  const im = await loadImage(src)
  const c = document.createElement("canvas")
  c.width = w
  c.height = h
  c.getContext("2d", { willReadFrequently: true })!.drawImage(im, 0, 0, w, h)
  return c
}

/**
 * The picture in an ink. An imported one is recoloured from the picture as it came in, and
 * "imported" gives that back; a drawn or typed one has no other colours, so it keeps its own.
 */
export async function inInk(img: Img, ink: Ink): Promise<Img> {
  if (ink === "imported") return img.raw ? { ...img, src: img.raw } : img
  const c = await canvasOf(img.raw || img.src, img.w, img.h)
  recolorCanvas(c, inkColor(ink))
  return { ...img, src: c.toDataURL("image/png") }
}

/**
 * A picture and the ink it is in. A signature saved before inks has no record of being imported:
 * one whose ink is all one colour was drawn or typed here and is in the nearest ink; any other was
 * imported, and keeps its pixels as the way it came in.
 */
export async function inkOf(img: Img): Promise<{ img: Img; ink: Ink }> {
  if (img.raw) return { img, ink: "imported" }
  const c = await canvasOf(img.src, img.w, img.h)
  const d = c.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, c.width, c.height).data
  let first: number[] | null = null
  for (let i = 0; i < d.length; i += 4) {
    // Faint edge pixels carry rounded colour, so only solid ones are compared.
    if (d[i + 3] < 200) continue
    if (!first) first = [d[i], d[i + 1], d[i + 2]]
    else if (Math.abs(d[i] - first[0]) + Math.abs(d[i + 1] - first[1]) + Math.abs(d[i + 2] - first[2]) > 24) return { img: { ...img, raw: img.src }, ink: "imported" }
  }
  const at = first || rgbOf(INKS[0].color)
  const far = (hex: string) => rgbOf(hex).reduce((sum, v, k) => sum + Math.abs(v - at[k]), 0)
  return { img, ink: INKS.reduce((a, b) => (far(b.color) < far(a.color) ? b : a)).id }
}
