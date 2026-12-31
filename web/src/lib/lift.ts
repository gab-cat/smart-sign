// Taking a picture off a PDF page so it can be moved and resized like a placed item: its pixels
// as the page shows them, and the page without the instruction that draws it.
import { boxOf, cropPage, readPic, sameBox, type Pic } from "./page-objects"
import { readPdf, writePdf } from "./pdf-lib"
import type { Any, PageInfo } from "./types"

export class LiftError extends Error {}

// ---------- The picture's pixels ----------
async function imageObject(p: PageInfo, found: Pic): Promise<Any | null> {
  const { inline, id } = await readPic(p, found)
  if (inline && typeof inline === "object") return inline
  if (!id) return null
  const objs = id.startsWith("g_") ? p.page.commonObjs : p.page.objs
  return new Promise((resolve) => {
    try {
      objs.get(id, resolve)
    } catch {
      resolve(null)
    }
    setTimeout(() => resolve(null), 3000)
  })
}

/** The decoded image as a canvas at its own size. */
function imageCanvas(img: Any): HTMLCanvasElement | null {
  const { width: w, height: h } = img
  if (!(w > 0 && h > 0)) return null
  const c = document.createElement("canvas")
  c.width = w
  c.height = h
  const ctx = c.getContext("2d")!
  if (img.bitmap) {
    ctx.drawImage(img.bitmap, 0, 0)
    return c
  }
  if (!img.data) return null
  const out = ctx.createImageData(w, h)
  const d = out.data
  const src: Uint8Array = img.data
  const K = pdfjsLib.ImageKind
  if (img.kind === K.RGBA_32BPP) d.set(src.subarray(0, d.length))
  else if (img.kind === K.RGB_24BPP) {
    for (let i = 0, j = 0; i < d.length; i += 4, j += 3) {
      d[i] = src[j]
      d[i + 1] = src[j + 1]
      d[i + 2] = src[j + 2]
      d[i + 3] = 255
    }
  } else if (img.kind === K.GRAYSCALE_1BPP) {
    const row = (w + 7) >> 3
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const v = src[y * row + (x >> 3)] & (128 >> (x & 7)) ? 255 : 0
        const i = (y * w + x) * 4
        d[i] = d[i + 1] = d[i + 2] = v
        d[i + 3] = 255
      }
  } else return null
  ctx.putImageData(out, 0, 0)
  return c
}

/**
 * The picture as it appears on the page (turned or flipped as the page draws it), at about its
 * own resolution, as a data URL: JPEG when it has no see-through parts, PNG otherwise.
 * Falls back to a copy of that part of the page if the image itself can't be read.
 */
export async function picturePixels(p: PageInfo, pic: Pic): Promise<string> {
  const img = await imageObject(p, pic)
  const source = img ? imageCanvas(img) : null
  if (!source) {
    const blob = await cropPage(p, pic)
    return await new Promise((resolve) => {
      const r = new FileReader()
      r.onload = () => resolve(String(r.result))
      r.readAsDataURL(blob)
    })
  }
  // Pixels per point, so the copy keeps the image's own detail but stays a sensible size.
  const k = Math.min(8, Math.max(1, Math.sqrt((source.width * source.height) / Math.max(1, pic.w * pic.h))), 4096 / Math.max(pic.w, pic.h))
  const c = document.createElement("canvas")
  c.width = Math.max(1, Math.round(pic.w * k))
  c.height = Math.max(1, Math.round(pic.h * k))
  const ctx = c.getContext("2d")!
  // Page view = image unit square through the picture's transform, then the page's own.
  const U = pdfjsLib.Util
  const m = U.transform(p.vp1.transform, pic.ctm)
  ctx.setTransform(k, 0, 0, k, -pic.x * k, -pic.y * k)
  ctx.transform(m[0], m[1], m[2], m[3], m[4], m[5])
  // Image rows run top to bottom; the unit square's y runs bottom to top.
  ctx.transform(1 / source.width, 0, 0, -1 / source.height, 0, 1)
  ctx.imageSmoothingQuality = "high"
  ctx.drawImage(source, 0, 0)
  const px = ctx.getImageData(0, 0, c.width, c.height).data
  let opaque = true
  for (let i = 3; i < px.length; i += 16) {
    if (px[i] < 255) {
      opaque = false
      break
    }
  }
  const url = opaque ? c.toDataURL("image/jpeg", 0.92) : c.toDataURL("image/png")
  source.width = source.height = c.width = c.height = 0
  return url
}

// ---------- The page without it ----------
const WS = new Set([0, 9, 10, 12, 13, 32])
const DELIM = new Set([0x28, 0x29, 0x3c, 0x3e, 0x5b, 0x5d, 0x7b, 0x7d, 0x2f, 0x25])
const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)$/

type Hit = { start: number; end: number; ctm: number[]; name: string | null }
type Operand = { v: number | string | { name: string }; start: number }

const latin1 = (d: Uint8Array, a: number, b: number) => String.fromCharCode(...d.subarray(a, Math.min(b, a + 64)))
const decodeName = (s: string) => s.replace(/#([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))

/** Index of "ID" or "EI" as its own word, from `from`. */
function findWord(d: Uint8Array, from: number, a: number, b: number) {
  for (let i = from; i < d.length - 1; i++) {
    if (d[i] === a && d[i + 1] === b && (i === 0 || WS.has(d[i - 1])) && (i + 2 >= d.length || WS.has(d[i + 2]) || DELIM.has(d[i + 2]))) return i
  }
  return -1
}

/**
 * Reads one content stream and lists where pictures are drawn: each `/Name Do` and each inline
 * image, with the transform in force. The transform and its saved copies carry on to the next
 * stream of the same page.
 */
function scan(d: Uint8Array, state: { ctm: number[]; stack: number[][] }): Hit[] {
  const U = pdfjsLib.Util
  const hits: Hit[] = []
  const ops: Operand[] = []
  let i = 0
  const n = d.length
  while (i < n) {
    const c = d[i]
    if (WS.has(c)) {
      i++
      continue
    }
    if (c === 0x25) {
      while (i < n && d[i] !== 10 && d[i] !== 13) i++
      continue
    }
    const start = i
    if (c === 0x2f) {
      i++
      while (i < n && !WS.has(d[i]) && !DELIM.has(d[i])) i++
      ops.push({ v: { name: decodeName(latin1(d, start + 1, i)) }, start })
      continue
    }
    if (c === 0x28) {
      let depth = 1
      i++
      while (i < n && depth) {
        if (d[i] === 0x5c) i++
        else if (d[i] === 0x28) depth++
        else if (d[i] === 0x29) depth--
        i++
      }
      ops.push({ v: "()", start })
      continue
    }
    if (c === 0x3c) {
      if (d[i + 1] === 0x3c) i += 2
      else {
        while (i < n && d[i] !== 0x3e) i++
        i++
      }
      ops.push({ v: "<", start })
      continue
    }
    if (c === 0x3e || c === 0x5b || c === 0x5d || c === 0x7b || c === 0x7d) {
      i += c === 0x3e && d[i + 1] === 0x3e ? 2 : 1
      ops.push({ v: String.fromCharCode(c), start })
      continue
    }
    while (i < n && !WS.has(d[i]) && !DELIM.has(d[i])) i++
    const word = latin1(d, start, i)
    if (NUMBER.test(word)) {
      ops.push({ v: Number(word), start })
      continue
    }
    if (word === "true" || word === "false" || word === "null") {
      ops.push({ v: word, start })
      continue
    }
    if (word === "q") state.stack.push(state.ctm)
    else if (word === "Q") state.ctm = state.stack.pop() || state.ctm
    else if (word === "cm") {
      const a = ops.slice(-6).map((o) => o.v)
      if (a.length === 6 && a.every((x) => typeof x === "number")) state.ctm = U.transform(state.ctm, a)
    } else if (word === "Do") {
      const last = ops[ops.length - 1]
      if (last && typeof last.v === "object") hits.push({ start: last.start, end: i, ctm: state.ctm, name: last.v.name })
    } else if (word === "BI") {
      const id = findWord(d, i, 0x49, 0x44)
      const ei = id < 0 ? -1 : findWord(d, id + 3, 0x45, 0x49)
      if (ei < 0) throw new LiftError("The page’s drawing couldn’t be read.")
      i = ei + 2
      hits.push({ start, end: i, ctm: state.ctm, name: null })
    }
    ops.length = 0
  }
  return hits
}

/**
 * The PDF without the instruction that draws this picture on this page. The picture is found
 * by where it lands, the same way the page view finds it.
 */
export async function removePicture(bytes: Uint8Array, pageIndex: number, p: PageInfo, pic: Pic): Promise<Uint8Array> {
  const L = PDFLib
  let pdf: Any
  try {
    pdf = await readPdf(bytes)
  } catch (err) {
    if (/encrypt/i.test((err as Error)?.message || "")) throw new LiftError("This PDF is protected, so its pictures can’t be moved.")
    throw err
  }
  const node = pdf.getPage(pageIndex).node
  const contents = node.Contents()
  if (!contents) throw new LiftError("This picture couldn’t be found on the page.")
  const isArray = contents instanceof L.PDFArray
  const streams: Any[] = isArray ? Array.from({ length: contents.size() }, (_, k) => contents.lookup(k)) : [contents]
  const xobjects = node.Resources()?.lookupMaybe(L.PDFName.of("XObject"), L.PDFDict)
  const isImage = (name: string) => {
    const x = xobjects?.lookup(L.PDFName.of(name))
    return !!x && x.dict?.get(L.PDFName.of("Subtype")) === L.PDFName.of("Image")
  }

  const state = { ctm: [1, 0, 0, 1, 0, 0], stack: [] as number[][] }
  let found = 0
  const rewritten = streams.map((s) => {
    const data: Uint8Array = s instanceof L.PDFRawStream ? L.decodePDFRawStream(s).decode() : s.getUnencodedContents()
    const drop = scan(data, state).filter((h) => (pic.inline ? h.name === null : h.name !== null && isImage(h.name)) && sameBox(boxOf(p, h.ctm), pic.full))
    if (!drop.length) return null
    found += drop.length
    const parts: Uint8Array[] = []
    let at = 0
    for (const h of drop) {
      parts.push(data.subarray(at, h.start), new Uint8Array([32]))
      at = h.end
    }
    parts.push(data.subarray(at))
    const out = new Uint8Array(parts.reduce((sum, x) => sum + x.length, 0))
    let o = 0
    for (const x of parts) {
      out.set(x, o)
      o += x.length
    }
    return out
  })
  if (!found) throw new LiftError("This picture couldn’t be found on the page.")

  const refs = streams.map((_, k) => {
    const data = rewritten[k]
    if (!data) return isArray ? contents.get(k) : node.get(L.PDFName.of("Contents"))
    return pdf.context.register(pdf.context.flateStream(data))
  })
  node.set(L.PDFName.of("Contents"), isArray ? pdf.context.obj(refs) : refs[0])
  return writePdf(pdf)
}
