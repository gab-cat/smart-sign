// Pictures added to a page: read from a file or the clipboard, kept as PNG or JPEG for the PDF.
import type { Img } from "./types"

// Big photos are scaled down to this many pixels on the long side: sharp when printed, small to save.
const MAX_SIDE = 2400

const mimeOf = (name: string) => {
  const ext = name.toLowerCase().split(".").pop() || ""
  if (ext === "png") return "image/png"
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg"
  return ""
}

function readAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader()
    r.onload = () => res(String(r.result))
    r.onerror = () => rej(r.error)
    r.readAsDataURL(blob)
  })
}

function decode(url: string): Promise<HTMLImageElement> {
  return new Promise((res, rej) => {
    const im = new Image()
    im.onload = () => res(im)
    im.onerror = () => rej(new Error("Could not read that picture"))
    im.src = url
  })
}

/**
 * A picture as a PNG or JPEG data URL with its pixel size. PNG and JPEG files are kept as they are
 * unless they are very large; other kinds (HEIC, WebP, GIF, TIFF) become PNG, or JPEG for photos.
 */
export async function pictureFromBlob(blob: Blob): Promise<Img> {
  const url = URL.createObjectURL(blob)
  try {
    const im = await decode(url)
    const w = im.naturalWidth
    const h = im.naturalHeight
    if (!w || !h) throw new Error("Empty picture")
    const keep = blob.type === "image/png" || blob.type === "image/jpeg"
    if (keep && Math.max(w, h) <= MAX_SIDE) return { src: await readAsDataUrl(blob), w, h }
    const k = Math.min(1, MAX_SIDE / Math.max(w, h))
    const c = document.createElement("canvas")
    c.width = Math.max(1, Math.round(w * k))
    c.height = Math.max(1, Math.round(h * k))
    const ctx = c.getContext("2d")!
    ctx.imageSmoothingQuality = "high"
    ctx.drawImage(im, 0, 0, c.width, c.height)
    const photo = blob.type === "image/jpeg" || /hei[cf]/i.test(blob.type)
    const src = c.toDataURL(photo ? "image/jpeg" : "image/png", 0.9)
    const out = { src, w: c.width, h: c.height }
    c.width = c.height = 0
    return out
  } finally {
    URL.revokeObjectURL(url)
  }
}

export function pictureFromBytes(bytes: Uint8Array, name: string): Promise<Img> {
  return pictureFromBlob(new Blob([bytes as BlobPart], { type: mimeOf(name) || "application/octet-stream" }))
}

/** Size on the page in points: as at 96 dpi, but no bigger than about half the page. */
export function pictureSize(pic: { w: number; h: number }, page: { w: number; h: number }) {
  let w = pic.w * 0.75
  let h = pic.h * 0.75
  const k = Math.min(1, (page.w * 0.5) / w, (page.h * 0.4) / h)
  w *= k
  h *= k
  return { w: Math.max(12, w), h: Math.max(12, h) }
}
