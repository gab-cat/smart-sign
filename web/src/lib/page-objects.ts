// Pictures inside a PDF page: where they are, and a copy of one as PNG.
import type { PageInfo } from "./types"

/** A box on a page in PDF points, from the top-left corner as the page is shown. */
export type Box = { x: number; y: number; w: number; h: number }

const cache = new WeakMap<object, Promise<Box[]>>()

/**
 * Pictures painted on a page, from its drawing instructions. Tiny ones (bullets, rules) and
 * ones that fill the page (scans, backgrounds) are left out: those are not what people pick.
 */
export function imageBoxes(p: PageInfo): Promise<Box[]> {
  let hit = cache.get(p.page)
  if (!hit) {
    hit = findImages(p).catch(() => [])
    cache.set(p.page, hit)
  }
  return hit
}

async function findImages(p: PageInfo): Promise<Box[]> {
  const list = await p.page.getOperatorList()
  const OPS = pdfjsLib.OPS
  const U = pdfjsLib.Util
  const paints = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageXObjectRepeat, OPS.paintImageMaskXObject, OPS.paintJpegXObject].filter((x) => x != null))
  let ctm = [1, 0, 0, 1, 0, 0]
  const stack: number[][] = []
  const out: Box[] = []
  const { fnArray, argsArray } = list
  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i]
    const args = argsArray[i]
    if (fn === OPS.save) stack.push(ctm)
    else if (fn === OPS.restore) ctm = stack.pop() || ctm
    else if (fn === OPS.transform) ctm = U.transform(ctm, args)
    else if (fn === OPS.paintFormXObjectBegin) {
      stack.push(ctm)
      if (Array.isArray(args?.[0]) && args[0].length === 6) ctm = U.transform(ctm, args[0])
    } else if (fn === OPS.paintFormXObjectEnd) ctm = stack.pop() || ctm
    else if (paints.has(fn)) {
      // An image fills the unit square of the current transform.
      const pts = [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1],
      ].map(([x, y]) => U.applyTransform(U.applyTransform([x, y], ctm), p.vp1.transform))
      const xs = pts.map((q) => q[0])
      const ys = pts.map((q) => q[1])
      const x0 = Math.max(0, Math.min(...xs))
      const y0 = Math.max(0, Math.min(...ys))
      const x1 = Math.min(p.w, Math.max(...xs))
      const y1 = Math.min(p.h, Math.max(...ys))
      const w = x1 - x0
      const h = y1 - y0
      if (w < 18 || h < 18) continue
      if (w * h > p.w * p.h * 0.8) continue
      if (out.some((b) => Math.abs(b.x - x0) < 1 && Math.abs(b.y - y0) < 1 && Math.abs(b.w - w) < 1 && Math.abs(b.h - h) < 1)) continue
      out.push({ x: x0, y: y0, w, h })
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
