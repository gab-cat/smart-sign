// Pictures inside a PDF page: where they are, and a copy of one as PNG.
import type { PageInfo } from "./types"

/** A box on a page in PDF points, from the top-left corner as the page is shown. */
export type Box = { x: number; y: number; w: number; h: number }

/**
 * A picture on a page. `liftable` when it is drawn by the page itself (not inside a drawing
 * or a form field), so it can be taken off the page and placed again as an item.
 */
export type Pic = Box & { full: Box; id: string | null; inline: unknown; ctm: number[]; liftable: boolean }

/** Where a page's pictures are. Good for as long as the document is open, even after pdf.js lets the page go. */
const cache = new WeakMap<object, Promise<Pic[]>>()
/** Pages on screen that pdf.js drew. It draws them again on every zoom, so what it read stays. */
const drawn = new WeakSet<object>()

/**
 * Pictures painted on a page, from its drawing instructions. Tiny ones (bullets, rules) and
 * ones that fill the page (scans, backgrounds) are left out: those are not what people pick.
 */
export function imageBoxes(p: PageInfo): Promise<Pic[]> {
  let hit = cache.get(p.page)
  if (!hit) {
    // Without an inline picture's own pixels, which would stay in memory with it: `readPic` gets them.
    hit = findImages(p).then(
      (list) => list.map((b) => ({ ...b, inline: !!b.inline })),
      () => []
    )
    cache.set(p.page, hit)
  }
  return hit
}

/**
 * The same picture with what it takes to read its pixels. pdf.js forgets those when it lets a page go, and gives
 * the picture another id when it reads the page again.
 */
export async function readPic(p: PageInfo, pic: Pic): Promise<Pic> {
  const list = await findImages(p).catch(() => [])
  return list.find((b) => sameBox(b, pic)) || pic
}

/** Marks a page as drawn by pdf.js and on screen, until `releasePage`. */
export function holdPage(p: PageInfo) {
  drawn.add(p.page)
}

/**
 * Lets pdf.js drop what it read of a page: its drawing instructions and unpacked pictures (about 25 MB for a scan),
 * which it otherwise keeps until the document closes. It reads them again when they're needed.
 */
export function releasePage(p: PageInfo) {
  drawn.delete(p.page)
  p.page.cleanup?.()
}

/** The same, after reading a page that may not be on screen. */
export function releaseUnseen(p: PageInfo) {
  if (!drawn.has(p.page)) releasePage(p)
}

/** Where a picture drawn with this transform lands on the page as shown, clipped to the page. */
export function boxOf(p: PageInfo, ctm: number[]): Box {
  const U = pdfjsLib.Util
  const pts = [
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 1],
  ].map(([x, y]) => U.applyTransform(U.applyTransform([x, y], ctm), p.vp1.transform))
  const xs = pts.map((q: number[]) => q[0])
  const ys = pts.map((q: number[]) => q[1])
  const x0 = Math.max(0, Math.min(...xs))
  const y0 = Math.max(0, Math.min(...ys))
  return { x: x0, y: y0, w: Math.min(p.w, Math.max(...xs)) - x0, h: Math.min(p.h, Math.max(...ys)) - y0 }
}

/** The box around a rectangle in user space, as shown on the page. */
function shownBox(p: PageInfo, ctm: number[], r: number[]): Box {
  const U = pdfjsLib.Util
  const pts = [
    [r[0], r[1]],
    [r[2], r[1]],
    [r[0], r[3]],
    [r[2], r[3]],
  ].map(([x, y]) => U.applyTransform(U.applyTransform([x, y], ctm), p.vp1.transform))
  const xs = pts.map((q: number[]) => q[0])
  const ys = pts.map((q: number[]) => q[1])
  return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }
}

function overlap(a: Box, b: Box): Box {
  const x = Math.max(a.x, b.x)
  const y = Math.max(a.y, b.y)
  return { x, y, w: Math.max(0, Math.min(a.x + a.w, b.x + b.w) - x), h: Math.max(0, Math.min(a.y + a.h, b.y + b.h) - y) }
}

export const sameBox = (a: Box, b: Box) => Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1 && Math.abs(a.w - b.w) < 1 && Math.abs(a.h - b.h) < 1

async function findImages(p: PageInfo): Promise<Pic[]> {
  const list = await p.page.getOperatorList()
  const OPS = pdfjsLib.OPS
  const U = pdfjsLib.Util
  const paints = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageXObjectRepeat, OPS.paintImageMaskXObject, OPS.paintJpegXObject].filter((x) => x != null))
  let ctm = [1, 0, 0, 1, 0, 0]
  const stack: number[][] = []
  // A picture cropped in its source app is stored whole and clipped on the page; the clip's
  // bounding box (as shown) says what part of it is visible.
  let clip: Box | null = null
  let path: Box | null = null
  const clips: (Box | null)[] = []
  const out: Pic[] = []
  let forms = 0
  let annots = 0
  const { fnArray, argsArray } = list
  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i]
    const args = argsArray[i]
    if (fn === OPS.save) {
      stack.push(ctm)
      clips.push(clip)
    } else if (fn === OPS.restore) {
      ctm = stack.pop() || ctm
      clip = clips.length ? clips.pop()! : clip
    } else if (fn === OPS.transform) ctm = U.transform(ctm, args)
    else if (fn === OPS.constructPath) {
      // pdf.js gives a path's bounds as [minX, maxX, minY, maxY], or infinities for curves.
      const mm = args?.[2]
      path = mm && mm.length === 4 && Array.from(mm as number[]).every(Number.isFinite) ? shownBox(p, ctm, [mm[0], mm[2], mm[1], mm[3]]) : null
    } else if (fn === OPS.clip || fn === OPS.eoClip) {
      if (path) clip = clip ? overlap(clip, path) : path
    } else if (fn === OPS.paintFormXObjectBegin) {
      stack.push(ctm)
      clips.push(clip)
      forms++
      if (Array.isArray(args?.[0]) && args[0].length === 6) ctm = U.transform(ctm, args[0])
    } else if (fn === OPS.paintFormXObjectEnd) {
      ctm = stack.pop() || ctm
      clip = clips.length ? clips.pop()! : clip
      forms--
    } else if (fn === OPS.beginAnnotation) annots++
    else if (fn === OPS.endAnnotation) annots--
    else if (paints.has(fn)) {
      // An image fills the unit square of the current transform.
      const full = boxOf(p, ctm)
      const b = clip ? overlap(full, clip) : full
      if (b.w < 18 || b.h < 18) continue
      if (b.w * b.h > p.w * p.h * 0.8) continue
      if (out.some((o) => sameBox(o, b))) continue
      const own = forms === 0 && annots === 0
      const xobject = fn === OPS.paintImageXObject && typeof args?.[0] === "string"
      const inline = fn === OPS.paintInlineImageXObject ? args?.[0] : null
      out.push({ ...b, full, id: xobject ? args[0] : null, inline, ctm, liftable: own && (xobject || !!inline) })
    }
  }
  return out
}

/** The part of a page inside a box, drawn sharp enough to reuse, as a PNG blob. */
export async function cropPage(p: PageInfo, b: Box): Promise<Blob> {
  // About 3x the size on the page, but no canvas past ~16 million pixels.
  const scale = Math.min(4, Math.max(2, Math.sqrt(14_000_000 / Math.max(1, p.w * p.h))))
  const vp = p.page.getViewport({ scale })
  const full = document.createElement("canvas")
  full.width = Math.ceil(vp.width)
  full.height = Math.ceil(vp.height)
  const ctx = full.getContext("2d")!
  ctx.fillStyle = "#fff"
  ctx.fillRect(0, 0, full.width, full.height)
  await p.page.render({ canvasContext: ctx, viewport: vp }).promise
  const out = document.createElement("canvas")
  out.width = Math.max(1, Math.round(b.w * scale))
  out.height = Math.max(1, Math.round(b.h * scale))
  out.getContext("2d")!.drawImage(full, b.x * scale, b.y * scale, b.w * scale, b.h * scale, 0, 0, out.width, out.height)
  full.width = full.height = 0
  const blob: Blob = await new Promise((res, rej) => out.toBlob((x) => (x ? res(x) : rej(new Error("Could not copy the picture"))), "image/png"))
  out.width = out.height = 0
  return blob
}
