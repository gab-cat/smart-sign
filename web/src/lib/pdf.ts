import { FONT_CSS, LINE_HEIGHT, MARKS, MARK_STROKE, PDF_FONTS } from "./constants"
import { stampBorderPath, stampLayout, STAMP_BORDER } from "./stamps"
import { dataUrlToBytes } from "./native"
import { pdfWorker } from "./pdf-worker"
import { arrowWings, FILL_OPACITY, lineEnds } from "./shapes"
import { drawHidden, flattenFields, RENDER_MODE, type Field } from "./fields"
import type { Anno, Any, PageInfo, TextAnno } from "./types"

// pdf.js 3.11 and pdf-lib 1.17, loaded as plain scripts. pdf.js works in a background worker; see pdf-worker.ts.
declare global {
  var PDFLib: Any
}

export class PdfError extends Error {
  kind: "password" | "unreadable"
  /** A password was given, and it was not the right one. */
  wrong: boolean
  constructor(kind: "password" | "unreadable", wrong = false) {
    super(kind === "password" ? "This PDF is protected with a password. Open it on its own first to unlock it." : "Could not read this PDF.")
    this.kind = kind
    this.wrong = wrong
  }
}

/**
 * Passwords typed in this session, for the bytes they open, so undo and the page tools can read a
 * protected document again. Held in memory only and never written anywhere.
 */
const passwords = new WeakMap<Uint8Array, string>()

export async function openPdf(bytes: Uint8Array, password?: string): Promise<{ doc: Any; pages: PageInfo[] }> {
  const worker = await pdfWorker()
  const pw = password ?? passwords.get(bytes)
  let doc
  try {
    // pdf.js may detach the buffer it gets, so it gets a copy.
    doc = await pdfjsLib.getDocument({ data: bytes.slice(), isEvalSupported: false, worker, password: pw }).promise
  } catch (err) {
    const e = err as { name?: string; code?: number }
    // pdf.js says 2 (INCORRECT_PASSWORD) when a password was given and was wrong.
    throw e?.name === "PasswordException" ? new PdfError("password", pw != null && e.code === 2) : new PdfError("unreadable")
  }
  if (pw != null) passwords.set(bytes, pw)
  const pages: PageInfo[] = []
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i)
    const vp1 = page.getViewport({ scale: 1 })
    pages.push({ page, vp1, w: vp1.width, h: vp1.height })
  }
  return { doc, pages }
}

export const isImageName = (name: string) => /\.(png|jpe?g)$/i.test(name)
export const isPdfName = (name: string) => /\.pdf$/i.test(name)

export async function imageToPdf(bytes: Uint8Array, isPng: boolean): Promise<Uint8Array> {
  const pdf = await PDFLib.PDFDocument.create()
  const img = isPng ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes)
  // Treat the image as 96 dpi, and keep pages no wider than US Letter.
  let w = img.width * 0.75
  let h = img.height * 0.75
  if (w > 612) {
    h = (h * 612) / w
    w = 612
  }
  const page = pdf.addPage([w, h])
  page.drawImage(img, { x: 0, y: 0, width: w, height: h })
  return pdf.save()
}

/** Any PDF or PNG/JPEG as PDF bytes. */
export async function asPdfBytes(bytes: Uint8Array, name: string): Promise<{ bytes: Uint8Array; name: string }> {
  if (isImageName(name)) {
    return { bytes: await imageToPdf(bytes, /\.png$/i.test(name)), name: name.replace(/\.[^.]+$/, "") + ".pdf" }
  }
  return { bytes, name }
}

// ---------- Text measuring ----------
const measureCtx = document.createElement("canvas").getContext("2d")!
export function textWidth(str: string, size: number, s?: { font: keyof typeof FONT_CSS; bold: boolean; italic: boolean }) {
  measureCtx.font = s
    ? `${s.italic ? "italic " : ""}${s.bold ? 700 : 400} ${size}px ${FONT_CSS[s.font]}`
    : `${size}px Helvetica, Arial, sans-serif`
  return measureCtx.measureText(str).width
}

const baselineCache = new Map<string, number>()
/**
 * Distance from the top of a line box to the text baseline, as a share of the font size,
 * measured from how the browser lays out the text on screen.
 */
export function baselineRatio(a: { font: keyof typeof FONT_CSS; bold: boolean; italic: boolean }) {
  const key = `${a.font}|${a.bold}|${a.italic}`
  const hit = baselineCache.get(key)
  if (hit != null) return hit
  const box = document.createElement("div")
  box.style.cssText = `position:absolute;left:-9999px;top:0;visibility:hidden;white-space:pre;padding:0;margin:0;
    font-family:${FONT_CSS[a.font]};font-size:100px;line-height:${100 * LINE_HEIGHT}px;
    font-weight:${a.bold ? 700 : 400};font-style:${a.italic ? "italic" : "normal"}`
  const text = document.createElement("span")
  text.textContent = "Hg"
  const mark = document.createElement("span")
  mark.style.cssText = "display:inline-block;width:1px;height:0;vertical-align:baseline"
  box.append(text, mark)
  document.body.append(box)
  const ratio = (mark.getBoundingClientRect().top - box.getBoundingClientRect().top) / 100
  box.remove()
  baselineCache.set(key, ratio)
  return ratio
}

function hexToRgb(hex: string) {
  const n = parseInt(hex.replace("#", ""), 16)
  return PDFLib.rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255)
}

// The 14 standard PDF fonts only cover Latin characters, so anything else becomes a close match or "?".
function fitToFont(line: string, font: Any) {
  const set: Set<number> = font.__charset || (font.__charset = new Set(font.getCharacterSet()))
  let out = ""
  for (const ch of line.replace(/\t/g, "    ")) {
    if (set.has(ch.codePointAt(0)!)) {
      out += ch
      continue
    }
    const base = ch.normalize("NFKD").replace(/[̀-ͯ]/g, "")
    out += base && [...base].every((c) => set.has(c.codePointAt(0)!)) ? base : "?"
  }
  return out
}

/** Protected PDFs can't be edited, so they are redrawn from page images instead. */
type Form = { fields: Field[]; hidden: Set<string>; doc?: Any }

async function rasterizedCopy(pages: PageInfo[], form?: Form) {
  const out = await PDFLib.PDFDocument.create()
  for (const p of pages) {
    const vp = p.page.getViewport({ scale: 2 })
    const c = document.createElement("canvas")
    c.width = Math.ceil(vp.width)
    c.height = Math.ceil(vp.height)
    const ctx = c.getContext("2d")!
    ctx.fillStyle = "#fff"
    ctx.fillRect(0, 0, c.width, c.height)
    // Fields whose value the person replaced are drawn empty (see lib/fields).
    const start = () => p.page.render({ canvasContext: ctx, viewport: vp, annotationMode: RENDER_MODE })
    await (form ? drawHidden(form.doc, form.fields, form.hidden, start) : start()).promise
    const img = await out.embedJpg(dataUrlToBytes(c.toDataURL("image/jpeg", 0.9)))
    const page = out.addPage([p.w, p.h])
    page.drawImage(img, { x: 0, y: 0, width: p.w, height: p.h })
    c.width = c.height = 0
  }
  return out
}

const isEncryptedError = (err: unknown) => /encrypt/i.test((err as Error)?.message || "")

/** Loads bytes for editing with pdf-lib; protected files are redrawn from page images. */
async function loadEditable(bytes: Uint8Array, pages?: PageInfo[], form?: Form): Promise<{ pdf: Any; flattened: boolean }> {
  try {
    return { pdf: await PDFLib.PDFDocument.load(bytes, { updateMetadata: false }), flattened: false }
  } catch (err) {
    if (!isEncryptedError(err)) throw err
    const info = pages || (await openPdf(bytes)).pages
    return { pdf: await rasterizedCopy(info, pages && form), flattened: true }
  }
}

/**
 * Draws the placed items into a copy of the document. With `form`, the fields in `hidden` (the
 * ones the person filled) become part of the page first; the others stay live.
 */
export async function buildPdf(bytes: Uint8Array, pages: PageInfo[], annos: Anno[], form?: Form) {
  const { pdf, flattened } = await loadEditable(bytes, pages, form)
  if (form && !flattened) flattenFields(pdf, form.fields, form.hidden)
  const { StandardFonts, degrees, LineCapStyle } = PDFLib
  const docPages = pdf.getPages()
  const fonts: Record<string, Any> = {}
  const images: Record<string, Any> = {}
  for (const a of annos) {
    const page = docPages[a.page]
    const vp = pages[a.page].vp1
    const rot = flattened ? 0 : ((page.getRotation().angle % 360) + 360) % 360
    const pt = flattened ? (x: number, y: number) => [x, vp.height - y] : (x: number, y: number) => vp.convertToPdfPoint(x, y)
    if (a.type === "sig" || a.type === "image") {
      const jpeg = /^data:image\/jpe?g/i.test(a.src)
      const img = images[a.src] || (images[a.src] = await (jpeg ? pdf.embedJpg(dataUrlToBytes(a.src)) : pdf.embedPng(dataUrlToBytes(a.src))))
      const [x, y] = pt(a.x, a.y + a.h) // bottom-left corner as seen on screen
      page.drawImage(img, { x, y, width: a.w, height: a.h, rotate: degrees(rot) })
    } else if (a.type === "shape") {
      const color = hexToRgb(a.color)
      const s = a.stroke
      if (a.kind === "rect") {
        const [x, y] = pt(a.x + s / 2, a.y + a.h - s / 2)
        page.drawRectangle({
          x,
          y,
          width: Math.max(0, a.w - s),
          height: Math.max(0, a.h - s),
          borderColor: color,
          borderWidth: s,
          color: a.fill ? color : undefined,
          opacity: a.fill ? FILL_OPACITY : undefined,
          rotate: degrees(rot),
        })
      } else if (a.kind === "ellipse") {
        const [x, y] = pt(a.x + a.w / 2, a.y + a.h / 2)
        const rx = Math.max(0, a.w / 2 - s / 2)
        const ry = Math.max(0, a.h / 2 - s / 2)
        const turned = rot === 90 || rot === 270
        page.drawEllipse({
          x,
          y,
          xScale: turned ? ry : rx,
          yScale: turned ? rx : ry,
          borderColor: color,
          borderWidth: s,
          color: a.fill ? color : undefined,
          opacity: a.fill ? FILL_OPACITY : undefined,
        })
      } else {
        const { start, end } = lineEnds(a.w, a.h, a.from)
        const at = (q: { x: number; y: number }) => {
          const [x, y] = pt(a.x + q.x, a.y + q.y)
          return { x, y }
        }
        const opts = (p1: { x: number; y: number }, p2: { x: number; y: number }) => {
          const o: Any = { start: at(p1), end: at(p2), thickness: s, color }
          if (LineCapStyle) o.lineCap = LineCapStyle.Round
          return o
        }
        page.drawLine(opts(start, end))
        if (a.kind === "arrow") for (const w of arrowWings(start, end, s)) page.drawLine(opts(end, w))
      }
    } else if (a.type === "mark") {
      const [x, y] = pt(a.x, a.y) // top-left; SVG paths draw downward from here
      const opts: Any = { x, y, scale: a.w / 24, borderColor: hexToRgb(a.color), borderWidth: MARK_STROKE, rotate: degrees(rot) }
      if (LineCapStyle) opts.borderLineCap = LineCapStyle.Round
      page.drawSvgPath(MARKS[a.kind], opts)
    } else if (a.type === "stamp") {
      const l = stampLayout(a.label, a.date)
      const k = a.w / l.w
      const color = hexToRgb(a.color)
      const [x, y] = pt(a.x, a.y) // top-left; the path draws downward from here
      page.drawSvgPath(stampBorderPath(l.w, l.h), { x, y, scale: k, borderColor: color, borderWidth: STAMP_BORDER, rotate: degrees(rot) })
      const font = fonts.HelveticaBold || (fonts.HelveticaBold = await pdf.embedFont(StandardFonts.HelveticaBold))
      for (const line of [l.label, l.date]) {
        if (!line) continue
        const text = fitToFont(line.text, font)
        const size = line.size * k
        const tw = font.widthOfTextAtSize(text, size)
        const [tx, ty] = pt(a.x + (a.w - tw) / 2, a.y + line.baseline * k)
        page.drawText(text, { x: tx, y: ty, size, font, color, rotate: degrees(rot) })
      }
    } else if (a.type === "text") {
      const fontName = PDF_FONTS[a.font][(a.bold ? 1 : 0) + (a.italic ? 2 : 0)]
      const font = fonts[fontName] || (fonts[fontName] = await pdf.embedFont(StandardFonts[fontName]))
      const color = hexToRgb(a.color)
      const ratio = baselineRatio(a)
      textLines(a).forEach((raw, i) => {
        const line = fitToFont(raw, font)
        if (!line.trim()) return
        const by = a.y + ratio * a.size + i * LINE_HEIGHT * a.size
        if (a.cell) {
          // Character boxes: one character centred in each box.
          ;[...line].forEach((ch, k) => {
            if (!ch.trim()) return
            const [cx, cy] = pt(a.x + k * a.cell! + (a.cell! - font.widthOfTextAtSize(ch, a.size)) / 2, by)
            page.drawText(ch, { x: cx, y: cy, size: a.size, font, color, rotate: degrees(rot) })
          })
          return
        }
        const [x, y] = pt(a.x, by)
        page.drawText(line, { x, y, size: a.size, font, color, rotate: degrees(rot) })
        if (a.underline) {
          const w = font.widthOfTextAtSize(line, a.size)
          const uy = by + a.size * 0.12
          const [x1, y1] = pt(a.x, uy)
          const [x2, y2] = pt(a.x + w, uy)
          page.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness: Math.max(0.5, a.size * 0.06), color })
        }
      })
    }
  }
  return { bytes: (await pdf.save()) as Uint8Array, flattened }
}

// ---------- Page tools ----------

/** One page of the result: a page of this document ("self") or of an inserted file, turned by `rotate` degrees. */
export type PagePlanItem = { src: "self" | number; index: number; rotate: number }

/**
 * Rebuilds the document with pages in a new order, turned, removed, repeated or inserted from
 * other files. The original document object is kept, so its form fields and details stay.
 */
export async function rebuildPdf(bytes: Uint8Array, plan: PagePlanItem[], inserts: Uint8Array[] = [], pages?: PageInfo[]) {
  const { pdf, flattened } = await loadEditable(bytes, pages)
  const { degrees } = PDFLib
  const own: Any[] = pdf.getPages()
  const used = new Set<number>()
  const extra = await Promise.all(inserts.map((b) => loadEditable(b).then((r) => r.pdf)))

  // Copies of pages that appear twice, and pages from other files, are made first.
  const result: Any[] = []
  for (const item of plan) {
    if (item.src === "self") {
      if (!used.has(item.index)) {
        used.add(item.index)
        result.push(own[item.index])
      } else {
        const [copy] = await pdf.copyPages(pdf, [item.index])
        result.push(copy)
      }
    } else {
      const [copy] = await pdf.copyPages(extra[item.src], [item.index])
      result.push(copy)
    }
  }
  for (let i = own.length - 1; i >= 0; i--) pdf.removePage(i)
  result.forEach((p, i) => {
    pdf.insertPage(i, p)
    const turn = plan[i].rotate
    if (turn) p.setRotation(degrees((((p.getRotation().angle + turn) % 360) + 360) % 360))
  })
  return { bytes: (await pdf.save()) as Uint8Array, flattened }
}

/** Joins whole files into one new PDF. */
export async function combinePdfs(files: Uint8Array[]): Promise<Uint8Array> {
  const out = await PDFLib.PDFDocument.create()
  for (const bytes of files) {
    const { pdf } = await loadEditable(bytes)
    const copies = await out.copyPages(pdf, pdf.getPageIndices())
    copies.forEach((p: Any) => out.addPage(p))
  }
  return out.save()
}

/** A new PDF with only the given pages. */
export async function extractPages(bytes: Uint8Array, indices: number[], pages?: PageInfo[]): Promise<Uint8Array> {
  return (await splitPdf(bytes, [indices], pages))[0]
}

/** A new PDF for each group of pages. The source is read once for all of them, which for a file per page is
 * many times faster than reading it again for each. */
export async function splitPdf(bytes: Uint8Array, groups: number[][], pages?: PageInfo[]): Promise<Uint8Array[]> {
  const { pdf } = await loadEditable(bytes, pages)
  const outs: Uint8Array[] = []
  for (const indices of groups) {
    const out = await PDFLib.PDFDocument.create()
    const copies = await out.copyPages(pdf, indices)
    copies.forEach((p: Any) => out.addPage(p))
    outs.push(await out.save())
  }
  return outs
}

/** Parses "1-3, 5, 8-" into page groups (zero-based), or returns an error message. */
export function parseRanges(text: string, count: number): number[][] | string {
  const groups: number[][] = []
  for (const part of text.split(/[,;]+/)) {
    const t = part.trim()
    if (!t) continue
    const m = /^(\d+)?\s*(?:[-–]\s*(\d+)?)?$/.exec(t)
    if (!m || (!m[1] && !m[2])) return `“${t}” isn’t a page or a range.`
    const isRange = /[-–]/.test(t)
    const a = m[1] ? +m[1] : 1
    const b = isRange ? (m[2] ? +m[2] : count) : a
    if (a < 1 || b < 1 || a > count || b > count) return `This document has ${count} ${count === 1 ? "page" : "pages"}.`
    if (b < a) return `“${t}” runs backwards.`
    const g: number[] = []
    for (let i = a; i <= b; i++) g.push(i - 1)
    groups.push(g)
  }
  return groups.length ? groups : "Type pages, such as 1-3, 5."
}

/** Saves a copy with object streams, the one size win available without the Mac app. */
export async function repackPdf(bytes: Uint8Array): Promise<Uint8Array> {
  const { pdf } = await loadEditable(bytes)
  return pdf.save({ useObjectStreams: true })
}

export async function pageImage(p: PageInfo, dpi: number, type: "png" | "jpeg"): Promise<Uint8Array> {
  const vp = p.page.getViewport({ scale: dpi / 72 })
  const c = document.createElement("canvas")
  c.width = Math.ceil(vp.width)
  c.height = Math.ceil(vp.height)
  const ctx = c.getContext("2d")!
  ctx.fillStyle = "#fff"
  ctx.fillRect(0, 0, c.width, c.height)
  await p.page.render({ canvasContext: ctx, viewport: vp }).promise
  const blob: Blob = await new Promise((res, rej) =>
    c.toBlob((b) => (b ? res(b) : rej(new Error("Could not draw the page"))), type === "png" ? "image/png" : "image/jpeg", 0.9)
  )
  c.width = c.height = 0
  return new Uint8Array(await blob.arrayBuffer())
}

/** Where a box ends up when its page turns by a multiple of 90 degrees. */
export function turnBox(a: { x: number; y: number }, w: number, h: number, page: { w: number; h: number }, turn: number) {
  const t = ((turn % 360) + 360) % 360
  const cx = a.x + w / 2
  const cy = a.y + h / 2
  let nx = cx
  let ny = cy
  if (t === 90) {
    nx = page.h - cy
    ny = cx
  } else if (t === 180) {
    nx = page.w - cx
    ny = page.h - cy
  } else if (t === 270) {
    nx = cy
    ny = page.w - cx
  }
  return { x: nx - w / 2, y: ny - h / 2 }
}

export const annoHeight = (a: Anno) =>
  a.type === "text" ? a.size * LINE_HEIGHT * Math.max(1, textLines(a).length) : a.h

export const annoWidth = (a: Anno) => (a.type === "text" ? textBlockWidth(a) : a.w)

export function textBlockWidth(a: TextAnno) {
  if (a.cell) return Math.max(a.cell, [...a.text].length * a.cell)
  if (a.wrap) return a.wrap
  return Math.max(6, ...a.text.split("\n").map((l) => textWidth(l, a.size, a)))
}

/**
 * A text item's lines as drawn: the lines typed, each wrapped at its width when it has one (a
 * multi-line form field), breaking between words the way the page shows it.
 */
export function textLines(a: Pick<TextAnno, "text" | "wrap" | "size" | "font" | "bold" | "italic">): string[] {
  const typed = a.text.split("\n")
  if (!a.wrap) return typed
  const fits = (s: string) => textWidth(s, a.size, a) <= a.wrap!
  const out: string[] = []
  for (const raw of typed) {
    let cur = ""
    for (const word of raw.split(/(?<=\s)/)) {
      if (fits((cur + word).trimEnd())) {
        cur += word
        continue
      }
      if (cur) out.push(cur.trimEnd())
      // A word longer than the line breaks where it must.
      let rest = word
      while (rest && !fits(rest.trimEnd())) {
        let n = 1
        while (n < rest.length && fits(rest.slice(0, n + 1))) n++
        out.push(rest.slice(0, n))
        rest = rest.slice(n)
      }
      cur = rest
    }
    out.push(cur.trimEnd())
  }
  return out
}
