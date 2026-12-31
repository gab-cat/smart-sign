// Smart Fill: reads a PDF's text, drawn lines and form fields, finds the places that ask for the signer's
// details, and works out where each value goes from the layout around the label: a blank after it, a line
// above a caption, a table cell, a box or a field. Nothing is placed over printed words. What a label means
// is lib/labels' job; whose it is, in a document two people sign, is lib/parties'.
import { clamp, formatDate, LINE_HEIGHT } from "./constants"
import { fillable, hiddenFields, onField, type Field } from "./fields"
import { askOf, askOfTip, bare, canFill, conceptOf, dateHint, dateOrder, datePieces, detailFor, forCells, forSome, headingOf, isSignKind, joinAnswers, namedRole, OTHER_NAME, plain, readDate, ROLE_ONLY, roleOf, splitAddress, type Ask } from "./labels"
import { barePages } from "./native-pages"
import { releaseUnseen } from "./page-objects"
import { partiesOf, type Head, type Parties, type Print, type Spot } from "./parties"
import { annoHeight, annoWidth, baselineRatio, textWidth } from "./pdf"
import type { Anno, NewAnno, PageInfo, SigSet } from "./types"

export type { Side } from "./parties"
export type Seg = { str: string; x: number; baseline: number; fs: number; width: number; start: number; end: number }
export type Line = { id: string; page: number; text: string; segs: Seg[]; baseline: number; fs: number }
/** A horizontal stroke: underscores or dot leaders in the text ("text"), or a drawn line ("drawn"). y is the stroke. */
type HRule = { page: number; x0: number; x1: number; y: number; src: "text" | "drawn"; open?: boolean; dots?: boolean; thick?: boolean }
type VRule = { page: number; x: number; y0: number; y1: number }
/** Printed words, as boxes. Blanks (underscores, dot leaders) are not ink. */
type Ink = { page: number; x0: number; x1: number; y0: number; y1: number; baseline: number; fs: number; line: Line }
export type Rect = { page: number; x0: number; y0: number; x1: number; y1: number }
/**
 * `dark` is where a page is filled in a dark colour, such as a section's bar: nobody writes there. `shade` is
 * the small shaded cells that divide a row of character boxes, as in "12■25■2026", and `band` the tinted
 * strips that hold a section's title. `slash` is a "/" drawn as a line, as in a date's box.
 */
export type Layout = { lines: Line[]; h: HRule[]; v: VRule[]; ink: Ink[]; dark: Rect[]; shade: Rect[]; band: Rect[]; slash: Rect[]; pages: PageInfo[] }
type TextNew = Extract<NewAnno, { type: "text" }>

const BLANK_RE = /_{3,}|…+|\.{4,}/g

// ---------- Reading the page ----------

/** Groups the PDF's text into lines with positions (PDF points, top-left origin). */
export async function collectLines(pages: PageInfo[]): Promise<Line[]> {
  const lines: Line[] = []
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i]
    const content = await p.page.getTextContent()
    const items: Omit<Seg, "start" | "end">[] = []
    // The same words drawn twice in one place, for bold or for screen readers, count once.
    const drawn = new Map<string, Omit<Seg, "start" | "end">[]>()
    for (const item of content.items) {
      if (!item.str || !item.str.trim()) continue
      const tx = pdfjsLib.Util.transform(p.vp1.transform, item.transform)
      const fs = Math.abs(tx[3])
      // Only text that reads left to right on screen. Slanted letters still do: that's how some files draw italics.
      if (fs < 4 || tx[0] <= 0 || Math.abs(tx[1]) > 0.05 * fs || Math.abs(tx[2]) > 0.5 * fs) continue
      const seg = { str: item.str as string, x: tx[4], baseline: tx[5], fs, width: item.width }
      const same = drawn.get(seg.str.trim()) || []
      const twin = same.find((o) => Math.abs(o.x - seg.x) < Math.max(3, 0.4 * Math.min(o.width, seg.width)) && Math.abs(o.baseline - seg.baseline) < 4)
      if (twin) {
        if (seg.fs < twin.fs) Object.assign(twin, seg)
        continue
      }
      drawn.set(seg.str.trim(), [...same, seg])
      items.push(seg)
    }
    items.sort((a, b) => a.baseline - b.baseline || a.x - b.x)
    const groups: { baseline: number; fs: number; parts: typeof items }[] = []
    for (const it of items) {
      const g = groups[groups.length - 1]
      if (g && it.baseline - g.baseline < Math.max(1.5, Math.min(g.fs, it.fs) * 0.3)) g.parts.push(it)
      else groups.push({ baseline: it.baseline, fs: it.fs, parts: [it] })
    }
    for (const g of groups) {
      g.parts.sort((a, b) => a.x - b.x)
      let text = ""
      const segs: Seg[] = []
      g.parts.forEach((pt, k) => {
        if (k > 0) {
          const prev = g.parts[k - 1]
          const gap = pt.x - (prev.x + prev.width)
          if (gap > pt.fs * 0.12 && !/\s$/.test(text) && !/^\s/.test(pt.str)) text += gap > pt.fs * 1.5 ? "   " : " "
        }
        segs.push({ ...pt, start: text.length, end: text.length + pt.str.length })
        text += pt.str
      })
      lines.push({ id: "L" + (lines.length + 1), page: i, text, segs, baseline: g.baseline, fs: Math.max(...g.parts.map((x) => x.fs)) })
    }
  }
  return lines
}

/** x position (PDF points) of a character index in a line. */
function xAtChar(line: Line, idx: number) {
  for (const s of line.segs) {
    if (idx < s.start) return s.x
    if (idx <= s.end) {
      const full = textWidth(s.str, s.fs)
      return s.x + (full > 0 ? (s.width * textWidth(s.str.slice(0, idx - s.start), s.fs)) / full : 0)
    }
  }
  const last = line.segs[line.segs.length - 1]
  return last.x + last.width
}

/** The size of the words between two characters of a line: a big "Here" can share its line with small captions. */
const sizeAt = (L: Line, a: number, b: number) => Math.max(0, ...L.segs.filter((s) => s.end > a && s.start < b).map((s) => s.fs)) || L.fs

function inkOf(lines: Line[]): Ink[] {
  const out: Ink[] = []
  for (const L of lines) {
    const re = /[^\s_…]+(?:\s[^\s_…]+)*/g
    let m
    while ((m = re.exec(L.text))) {
      let a = m.index
      let b = m.index + m[0].length
      // Dot leaders are blanks: trim them off words such as "Name......".
      const lead = /^\.{4,}/.exec(m[0])
      if (lead) a += lead[0].length
      const tail = /\.{4,}.*$/.exec(m[0])
      if (tail) b = m.index + tail.index
      while (b > a && /\s/.test(L.text[b - 1])) b--
      if (b <= a) continue
      const fs = sizeAt(L, a, b)
      out.push({
        page: L.page,
        x0: xAtChar(L, a),
        x1: xAtChar(L, b),
        y0: L.baseline - 0.72 * fs,
        y1: L.baseline + 0.2 * fs,
        baseline: L.baseline,
        fs,
        line: L,
      })
    }
  }
  return out
}

function textRules(lines: Line[]): HRule[] {
  const out: HRule[] = []
  for (const L of lines) {
    BLANK_RE.lastIndex = 0
    let m
    while ((m = BLANK_RE.exec(L.text))) {
      const dots = m[0][0] === "."
      out.push({ page: L.page, x0: xAtChar(L, m.index), x1: xAtChar(L, m.index + m[0].length), y: L.baseline + (dots ? 0 : 0.12 * L.fs), src: "text", dots })
    }
  }
  return out
}

/** A colour at least this light (each of red, green and blue out of 255) is taken for white. */
const WHITE = 250
/** An opacity at or under this is taken for invisible. */
const CLEAR = 0.05

/** A line this thick, in points, is drawn to divide a page rather than to write on. */
const THICK = 2.2

/** A fill with every channel at or under this is dark: printed words on it are white. */
const DARK = 96

function rgbOf(color: unknown): ArrayLike<number> | null {
  if (typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color)) return [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16))
  return color && typeof color !== "string" && typeof (color as ArrayLike<number>).length === "number" && (color as ArrayLike<number>).length >= 3 ? (color as ArrayLike<number>) : null
}
/** Whether a colour from pdf.js would show on a white page: anything but white. */
function shows(color: unknown) {
  const rgb = rgbOf(color)
  return !rgb || !(rgb[0] >= WHITE && rgb[1] >= WHITE && rgb[2] >= WHITE)
}
function isDark(color: unknown) {
  const rgb = rgbOf(color)
  return !!rgb && rgb[0] <= DARK && rgb[1] <= DARK && rgb[2] <= DARK
}

/**
 * Horizontal and vertical lines drawn on a page: underlined blanks, signature lines, table borders and boxes.
 * Lines nobody can see are left out: some exporters draw every table border in white or fully transparent, and
 * taking those for boxes made every table cell with room after its text a blank.
 */
async function drawnRules(p: PageInfo, page: number): Promise<Pick<Layout, "h" | "v" | "dark" | "shade" | "band" | "slash">> {
  const h: HRule[] = []
  const v: VRule[] = []
  const dark: Rect[] = []
  const shade: Rect[] = []
  const band: Rect[] = []
  const slash: Rect[] = []
  // Tinted areas painted so far: a white box on one is a box to write in, with or without a border.
  const tints: number[][] = []
  let list
  try {
    list = await p.page.getOperatorList()
  } catch {
    return { h, v, dark, shade, band, slash }
  }
  const OPS = pdfjsLib.OPS
  const U = pdfjsLib.Util
  const vt = p.vp1.transform
  let ctm = [1, 0, 0, 1, 0, 0]
  const stack: number[][] = []
  // Whether the stroke and the fill would show, kept with the transform through save and restore.
  // Black until the page says otherwise.
  let ink = { stroke: true, fill: true, dark: true, strokeAlpha: 1, fillAlpha: 1 }
  const inks: (typeof ink)[] = []
  const strokeShows = () => ink.stroke && ink.strokeAlpha > CLEAR
  const fillShows = () => ink.fill && ink.fillAlpha > CLEAR
  let segs: number[][] = [] // [x0, y0, x1, y1] on the page
  let rects: number[][] = [] // [x0, y0, x1, y1] on the page
  let polys: number[][][] = [] // points of each subpath, for filled shapes drawn as paths
  const dev = (x: number, y: number) => U.applyTransform(U.applyTransform([x, y], ctm), vt)
  const scale = () => Math.sqrt(Math.abs(ctm[0] * ctm[3] - ctm[1] * ctm[2])) || 1
  let lineWidth = 1
  const widths: number[] = []
  const addLine = (a: number[], b: number[]) => {
    const dx = Math.abs(a[0] - b[0])
    const dy = Math.abs(a[1] - b[1])
    if (dy < 1 && dx >= 12) h.push({ page, x0: Math.min(a[0], b[0]), x1: Math.max(a[0], b[0]), y: (a[1] + b[1]) / 2, src: "drawn", thick: lineWidth * scale() >= THICK })
    else if (dx < 1 && dy >= 4.5) v.push({ page, x: (a[0] + b[0]) / 2, y0: Math.min(a[1], b[1]), y1: Math.max(a[1], b[1]) })
    else if (dy >= 6 && dy <= 20 && dx < 0.8 * dy && (a[0] - b[0]) * (a[1] - b[1]) < 0) slash.push({ page, x0: Math.min(a[0], b[0]), x1: Math.max(a[0], b[0]), y0: Math.min(a[1], b[1]), y1: Math.max(a[1], b[1]) })
  }
  const box = (r: number[]) => {
    addLine([r[0], r[1]], [r[2], r[1]])
    addLine([r[0], r[3]], [r[2], r[3]])
    addLine([r[0], r[1]], [r[0], r[3]])
    addLine([r[2], r[1]], [r[2], r[3]])
  }
  const paint = (stroke: boolean, seen: boolean) => {
    if (!seen) {
      // Painted, but in white or fully transparent.
      if (!stroke && ink.fillAlpha > 0.5)
        for (const r of rects) {
          if (r[2] - r[0] < 24 || r[3] - r[1] < 9 || r[3] - r[1] > 60) continue
          if (tints.some((t) => t[0] < r[0] - 1 && t[1] < r[1] - 1 && t[2] > r[2] + 1 && t[3] > r[3] + 1)) box(r)
        }
    } else if (stroke) {
      for (const s of segs) addLine([s[0], s[1]], [s[2], s[3]])
      rects.forEach(box)
    } else {
      // Thin filled rectangles are how many exporters draw rules and table borders.
      for (const pts of polys) {
        if (pts.length < 3) continue
        const xs = pts.map((q) => q[0])
        const ys = pts.map((q) => q[1])
        rects.push([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)])
        // A thin slanted shape, taking up little of its own box, is a slash.
        const [x0, y0, x1, y1] = rects[rects.length - 1]
        if (pts.length > 5 || y1 - y0 < 6 || y1 - y0 > 20 || x1 - x0 < 2 || x1 - x0 > 0.8 * (y1 - y0)) continue
        const size = Math.abs(pts.reduce((sum, q, i) => sum + q[0] * pts[(i + 1) % pts.length][1] - q[1] * pts[(i + 1) % pts.length][0], 0)) / 2
        if (size < 0.4 * (x1 - x0) * (y1 - y0) && xs[ys.indexOf(y0)] > xs[ys.indexOf(y1)]) slash.push({ page, x0, y0, x1, y1 })
      }
      for (const r of rects) {
        const w = r[2] - r[0]
        const ht = r[3] - r[1]
        if (ht <= 3 && w >= 12) h.push({ page, x0: r[0], x1: r[2], y: (r[1] + r[3]) / 2, src: "drawn", thick: ht >= THICK })
        else if (w <= 3 && ht >= 4.5) v.push({ page, x: (r[0] + r[2]) / 2, y0: r[1], y1: r[3] })
        else if (ink.fillAlpha > 0.5) {
          const z = { page, x0: r[0], y0: r[1], x1: r[2], y1: r[3] }
          if (ink.dark && w >= 24 && ht >= 6) dark.push(z)
          if (w >= 6 && w <= 34 && ht >= 6 && ht <= 34) shade.push(z)
          if (w >= 60 && ht >= 14) tints.push(r)
          if (w >= 0.4 * p.w && ht >= 9 && ht <= 34) band.push(z)
        }
      }
    }
    segs = []
    rects = []
    polys = []
  }
  const { fnArray, argsArray } = list
  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i]
    const args = argsArray[i]
    switch (fn) {
      case OPS.save:
        stack.push(ctm)
        inks.push({ ...ink })
        widths.push(lineWidth)
        break
      case OPS.restore:
        ctm = stack.pop() || ctm
        ink = inks.pop() || ink
        lineWidth = widths.pop() ?? lineWidth
        break
      case OPS.setLineWidth:
        lineWidth = args[0]
        break
      case OPS.transform:
        ctm = U.transform(ctm, args)
        break
      case OPS.paintFormXObjectBegin:
        stack.push(ctm)
        inks.push({ ...ink })
        if (Array.isArray(args?.[0]) && args[0].length === 6) ctm = U.transform(ctm, args[0])
        break
      case OPS.paintFormXObjectEnd:
        ctm = stack.pop() || ctm
        ink = inks.pop() || ink
        break
      // pdf.js hands every plain colour over as RGB. Patterns and the like count as showing.
      case OPS.setStrokeRGBColor:
        ink.stroke = shows(args)
        break
      case OPS.setFillRGBColor:
        ink.fill = shows(args)
        ink.dark = isDark(args)
        break
      case OPS.setStrokeColorN:
      case OPS.setStrokeColor:
        ink.stroke = true
        break
      case OPS.setFillColorN:
      case OPS.setFillColor:
        ink.fill = true
        ink.dark = false
        break
      case OPS.setGState:
        for (const [key, value] of (args?.[0] as [string, unknown][]) || []) {
          if (key === "CA" && typeof value === "number") ink.strokeAlpha = value
          else if (key === "ca" && typeof value === "number") ink.fillAlpha = value
        }
        break
      case OPS.constructPath: {
        const [ops, nums] = args
        let cur: number[] | null = null
        let start: number[] | null = null
        let n = 0
        for (const op of ops) {
          if (op === OPS.rectangle) {
            const [x, y, w, ht] = nums.slice(n, n + 4)
            n += 4
            const c = [dev(x, y), dev(x + w, y), dev(x, y + ht), dev(x + w, y + ht)]
            const xs = c.map((q) => q[0])
            const ys = c.map((q) => q[1])
            rects.push([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)])
          } else if (op === OPS.moveTo) {
            const q = dev(nums[n], nums[n + 1])
            cur = start = q
            polys.push([q])
            n += 2
          } else if (op === OPS.lineTo) {
            const q = dev(nums[n], nums[n + 1])
            n += 2
            if (cur) segs.push([cur[0], cur[1], q[0], q[1]])
            polys[polys.length - 1]?.push(q)
            cur = q
          } else if (op === OPS.curveTo) {
            const q = dev(nums[n + 4], nums[n + 5])
            cur = q
            polys[polys.length - 1]?.push(q)
            n += 6
          } else if (op === OPS.curveTo2 || op === OPS.curveTo3) {
            const q = dev(nums[n + 2], nums[n + 3])
            cur = q
            polys[polys.length - 1]?.push(q)
            n += 4
          } else if (op === OPS.closePath) {
            if (cur && start) segs.push([cur[0], cur[1], start[0], start[1]])
            cur = start
          }
        }
        break
      }
      case OPS.stroke:
      case OPS.closeStroke:
        paint(true, strokeShows())
        break
      case OPS.fillStroke:
      case OPS.eoFillStroke:
      case OPS.closeFillStroke:
      case OPS.closeEOFillStroke:
        // A thin shape whose outline doesn't show can still be a line by its fill.
        if (strokeShows()) paint(true, true)
        else paint(false, fillShows())
        break
      case OPS.fill:
      case OPS.eoFill:
        paint(false, fillShows())
        break
      case OPS.endPath:
        segs = []
        rects = []
        polys = []
        break
    }
  }
  return { h, v, dark, shade, band, slash }
}

/**
 * Joins pieces of one line: strokes at about the same height (or the same x) that touch or overlap. Pieces a
 * hair apart are sorted along the line first, or a box above another at the same x would lose its side.
 */
function merged<T extends { page: number }>(rules: T[], at: (r: T) => number, from: (r: T) => number, to: (r: T) => number, join: (a: T, b: T) => T, same: (a: T, b: T) => boolean) {
  const sorted = [...rules].sort((a, b) => a.page - b.page || at(a) - at(b))
  const out: T[] = []
  for (let i = 0; i < sorted.length; ) {
    let j = i + 1
    while (j < sorted.length && sorted[j].page === sorted[i].page && at(sorted[j]) - at(sorted[i]) < 0.8) j++
    const row = sorted.slice(i, j).sort((a, b) => from(a) - from(b))
    const lasts: T[] = []
    for (const r of row) {
      const k = lasts.findIndex((l) => same(l, r) && from(r) <= to(l) + 1.5)
      if (k >= 0) lasts[k] = join(lasts[k], r)
      else lasts.push({ ...r })
    }
    out.push(...lasts)
    i = j
  }
  return out
}
const mergeH = (rules: HRule[]) => merged(rules, (r) => r.y, (r) => r.x0, (r) => r.x1, (a, b) => ({ ...a, x1: Math.max(a.x1, b.x1) }), (a, b) => a.src === b.src)
const mergeV = (rules: VRule[]) => merged(rules, (r) => r.x, (r) => r.y0, (r) => r.y1, (a, b) => ({ ...a, y1: Math.max(a.y1, b.y1) }), () => true)

/** Puts words on either side of a drawn vertical line apart, however close they are: they're in different cells. */
function walled(lines: Line[], walls: VRule[]) {
  const by = new Map<number, VRule[]>()
  for (const v of walls) by.set(v.page, [...(by.get(v.page) || []), v])
  for (const L of lines) {
    if (L.segs.length < 2) continue
    const y = L.baseline - 0.3 * L.fs
    const across = (by.get(L.page) || []).filter((v) => v.y0 < y && v.y1 > y)
    if (!across.length) continue
    let text = ""
    let from = 0
    L.segs = L.segs.map((s, k) => {
      const prev = L.segs[k - 1]
      let gap = L.text.slice(from, s.start)
      from = s.end
      if (prev && gap.length < 3 && across.some((v) => v.x > prev.x + prev.width - 1.5 && v.x < s.x + 1.5)) gap = "   "
      text += gap
      const start = text.length
      text += L.text.slice(s.start, s.end)
      return { ...s, start, end: text.length }
    })
    L.text = text
  }
}

/** Text lines, blanks, drawn lines and printed words for every page. */
export async function collectLayout(pages: PageInfo[]): Promise<Layout> {
  const lines = await collectLines(pages)
  const h: HRule[] = textRules(lines)
  const v: VRule[] = []
  const dark: Rect[] = []
  const shade: Rect[] = []
  const band: Rect[] = []
  const slash: Rect[] = []
  // A page with no words is a scan or a picture: nothing on it can be read as a label, and going through its
  // drawing would only unpack its pictures.
  const worded = new Set(lines.map((L) => L.page))
  // Nor can it add a line to a scan with recognised text that draws none.
  const bare = await barePages(pages)
  for (const i of worded) {
    if (bare.has(i)) continue
    const g = await drawnRules(pages[i], i)
    releaseUnseen(pages[i])
    h.push(...g.h)
    v.push(...g.v)
    dark.push(...g.dark)
    shade.push(...g.shade)
    band.push(...g.band)
    slash.push(...g.slash)
  }
  const walls = mergeV(v)
  walled(lines, walls)
  return { lines, h: mergeH(h), v: walls, ink: inkOf(lines), dark, shade, band, slash, pages }
}

// ---------- Finding labels ----------

type Cell = { start: number; end: number; text: string }
const cellCache = new WeakMap<Line, Cell[]>()
/** Splits a line into cells at wide gaps, blanks and captions in brackets: "Name: ____  Date: ____" has two label cells. */
function cellsOf(L: Line): Cell[] {
  const hit = cellCache.get(L)
  if (hit) return hit
  const out: Cell[] = []
  const re = /\s{3,}|_{2,}|…+|\.{4,}|(?<=\))\s+(?=\()/g
  let pos = 0
  let m
  const push = (a: number, b: number) => {
    const raw = L.text.slice(a, b)
    const text = raw.trim()
    const lead = raw.length - raw.trimStart().length
    if (text) out.push({ start: a + lead, end: a + lead + text.length, text })
  }
  while ((m = re.exec(L.text))) {
    push(pos, m.index)
    pos = m.index + m[0].length
  }
  push(pos, L.text.length)
  cellCache.set(L, out)
  return out
}

/** A label: one cell of a line, or a cell and the one right under it that finishes it. */
type Label = { line: Line; last: Line; start: number; end: number; x0: number; x1: number; text: string; colon: boolean; fs: number; cut?: boolean }

const labelCache = new WeakMap<Layout, Label[]>()
/** Every short run of words that could be a label, in reading order. */
function labelsOf(layout: Layout): Label[] {
  const hit = labelCache.get(layout)
  if (hit) return hit
  const out: Label[] = []
  for (const L of layout.lines) {
    for (const c of cellsOf(L)) {
      if (!/[a-z]/i.test(c.text)) continue
      // "1 Name of entity/individual. An entry is required. (For a sole proprietor …" is named by its first sentence.
      const cut = c.text.length > 90 ? /^(?:\d{1,2}[a-z]?\s+)?[A-Z][^.]{3,70}(?=\.\s)/.exec(c.text)?.[0] : c.text
      if (!cut) continue
      out.push({ line: L, last: L, start: c.start, end: c.start + cut.length, x0: xAtChar(L, c.start), x1: xAtChar(L, c.end), text: cut, colon: /:\W*$/.test(cut), fs: sizeAt(L, c.start, c.start + cut.length), cut: cut !== c.text })
    }
  }
  labelCache.set(layout, out)
  return out
}

/** A label joined with the one right under it at the same left edge: "Signature of" and "U.S. person". */
function joined(a: Label, labels: Label[]): Label | null {
  if (a.colon || a.text.length > 50) return null
  const { fs } = a
  const { page, baseline } = a.line
  const b = labels.find((x) => x.line.page === page && x.line.baseline > baseline + 0.5 * fs && x.line.baseline < baseline + 1.5 * fs && Math.abs(x.x0 - a.x0) < 3 && Math.abs(x.fs - fs) < 1)
  return b ? { ...a, last: b.line, x1: Math.max(a.x1, b.x1), text: `${a.text} ${b.text}`, colon: b.colon } : null
}

// ---------- Where values go ----------

/** How a place was found, which decides what it may hold and what to try when it can't be used. */
type How = "inline" | "cell" | "above" | "below" | "free"
type LineTarget = { type: "line"; page: number; x0: number; x1: number; y: number; align: "left" | "center"; key: string; cells?: number; how?: How; via?: string; parts?: { x0: number; x1: number }[] }
type BoxTarget = { type: "box"; page: number; x0: number; y0: number; x1: number; y1: number; baseline?: number; key: string; cells?: number; combs?: Comb[]; how?: How }
/** A form field's box: text sits inside it, sized to its height. */
type FieldTarget = { type: "field"; page: number; x0: number; y0: number; x1: number; y1: number; key: string; field: Field }
type Target = LineTarget | BoxTarget | FieldTarget

const overlapArea = (a: Rect, b: Rect) =>
  a.page !== b.page ? 0 : Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0))
const area = (z: Rect) => Math.max(0, z.x1 - z.x0) * Math.max(0, z.y1 - z.y0)
const rectOnly = ({ page, x0, y0, x1, y1 }: Rect): Rect => ({ page, x0, y0, x1, y1 })
/** The room a target's answer takes: a line's is the band above it. */
const roomOf = (t: Target): Rect => (t.type === "line" ? { page: t.page, x0: t.x0, x1: t.x1, y0: t.y - 14, y1: t.y + 2 } : t)

/** The number a form gives an item: 5 for "5. Authorized individual" and for "5a. Last name". */
const numberOf = (text: string) => /^\s*(\d{1,2})(?:\s?[a-z])?[.)]?\s/.exec(text)?.[1] || ""
const PART = /^(?:part|section|step|schedule)\s+(?:\d{1,2}|[ivx]{1,4}|[a-h])\W*$/i
const geometries = new WeakMap<Layout, Geometry>()
/** A layout's lines and words by page, with the questions placing asks of them. */
class Geometry {
  layout: Layout
  pages: PageInfo[]
  h: HRule[][]
  v: VRule[][]
  ink: Ink[][]
  labels: Label[][]
  constructor(layout: Layout) {
    this.layout = layout
    this.pages = layout.pages
    const split = <T extends { page: number }>(list: T[]) => {
      const by: T[][] = layout.pages.map(() => [])
      for (const x of list) by[x.page]?.push(x)
      return by
    }
    this.v = split(layout.v)
    this.h = split(layout.h).map((list) => list.flatMap((r) => this.pieces(r, list)))
    this.ink = split(layout.ink)
    this.labels = layout.pages.map(() => [])
    for (const m of labelsOf(layout)) this.labels[m.line.page].push(m)
  }
  static of(layout: Layout) {
    let g = geometries.get(layout)
    if (!g) geometries.set(layout, (g = new Geometry(layout)))
    return g
  }

  inkIn(r: Rect, except?: Line) {
    return this.ink[r.page].filter((k) => k.line !== except && overlapArea(k, r) > 0.5)
  }

  onDark(r: Rect) {
    return this.layout.dark.some((d) => overlapArea(d, r) > 0.3 * area(r))
  }

  /**
   * A signature line cut by short ticks, as in "Your signature | Date", is a line to write on for each part.
   * One with a line over it too is the bottom of a row of boxes, and stays whole.
   */
  private pieces(r: HRule, list: HRule[]): HRule[] {
    if (r.src !== "drawn" || r.x1 - r.x0 < 90) return [r]
    const cuts = this.v[r.page].filter((v) => v.x > r.x0 - 2 && v.x < r.x1 + 2 && v.y0 < r.y + 1.5 && v.y1 > r.y - 1.5)
    if (!cuts.length || cuts.some((v) => v.y1 > r.y + 2 || r.y - v.y0 < 8 || r.y - v.y0 > 40)) return [r]
    const top = Math.min(...cuts.map((v) => v.y0))
    if (list.some((o) => o !== r && o.src === "drawn" && o.y < r.y - 6 && o.y > top - 2 && Math.min(o.x1, r.x1) - Math.max(o.x0, r.x0) > 20)) return [r]
    const xs = [r.x0, ...cuts.map((v) => v.x).filter((x) => x > r.x0 + 4 && x < r.x1 - 4), r.x1].sort((a, b) => a - b)
    return xs.slice(1).map((x, i) => ({ ...r, x0: xs[i] + (i ? 2 : 0), x1: x - 1, open: true }))
  }

  /** A drawn line that is part of a box or table border, rather than a line to write on. */
  attached(r: HRule) {
    if (r.src !== "drawn" || r.open) return false
    return this.v[r.page].some((v) => v.x > r.x0 - 2 && v.x < r.x1 + 2 && v.y0 < r.y + 1.5 && v.y1 > r.y - 1.5)
  }

  /** Dots that lead the eye to a number, a box or an answer to tick, as in "Total tax ........ 24", aren't a blank. */
  leads(r: HRule) {
    if (!r.dots) return false
    const next = this.ink[r.page].filter((k) => Math.abs(k.baseline - r.y) < 0.6 * k.fs && k.x0 >= r.x1 - 2).sort((a, b) => a.x0 - b.x0)[0]
    if (next && next.x0 - r.x1 < 60 && /^\W*(?:\d{1,3}[a-z]?|[a-z]|yes|no)?\W*$/i.test(textOf(next))) return true
    return this.v[r.page].some((v) => v.x > r.x1 - 2 && v.x < r.x1 + 24 && v.y0 < r.y - 2 && v.y1 > r.y - 4)
  }

  /** The words right before a blank on its own row, as in "Date: ____": the blank belongs to them. */
  owner(r: HRule) {
    return this.ink[r.page].find((k) => Math.abs(k.baseline - r.y) < 0.7 * k.fs && k.x1 <= r.x0 + 2 && k.x1 >= r.x0 - 3 * k.fs)
  }

  /**
   * The table cell or box around a point: the smallest one whose four sides are all drawn. Lines of a smaller
   * box inside it, which don't reach from side to side, are looked past.
   */
  cellAround(page: number, x: number, y: number): Rect | null {
    const nearest = <T>(list: T[], far: (r: T) => number) => list.sort((a, b) => far(a) - far(b)).slice(0, 5)
    const over: HRule[] = []
    const under: HRule[] = []
    for (const r of this.h[page]) if (r.src === "drawn" && r.x0 - 1.5 <= x && r.x1 + 1.5 >= x && r.y !== y) (r.y < y ? over : under).push(r)
    if (!over.length || !under.length) return null
    const before: VRule[] = []
    const after: VRule[] = []
    for (const r of this.v[page]) if (r.y0 - 1.5 <= y && r.y1 + 1.5 >= y && r.x !== x) (r.x < x ? before : after).push(r)
    const tops = nearest(over, (r) => y - r.y)
    const bottoms = nearest(under, (r) => r.y - y)
    // Many forms leave the page's own edge of a row undrawn: where both lines start or end together, that's a side.
    const [t0, b0] = [tops[0], bottoms[0]]
    if (after.length && Math.abs(t0.x0 - b0.x0) < 1.5 && !before.some((v) => v.x > t0.x0 - 2)) before.push({ page, x: t0.x0, y0: t0.y, y1: b0.y })
    else if (before.length && Math.abs(t0.x1 - b0.x1) < 1.5 && !after.some((v) => v.x < t0.x1 + 2)) after.push({ page, x: t0.x1, y0: t0.y, y1: b0.y })
    let best: Rect | null = null
    for (const l of nearest(before, (r) => x - r.x))
      for (const r of nearest(after, (r) => r.x - x)) {
        const spans = (h: HRule) => h.x0 <= l.x + 2 && h.x1 >= r.x - 2
        const top = tops.find(spans)
        const bottom = bottoms.find(spans)
        if (!top || !bottom || Math.max(l.y0, r.y0) > top.y + 2 || Math.min(l.y1, r.y1) < bottom.y - 2) continue
        const cell = { page, x0: l.x, y0: top.y, x1: r.x, y1: bottom.y }
        if (!best || area(cell) < area(best)) best = cell
      }
    return best && best.y1 - best.y0 >= 8 && best.x1 - best.x0 >= 16 ? best : null
  }

  /**
   * The cell a label sits in, as one with room for its answer. A caption far down a tall box, such as under a
   * signature line in a box around the whole declaration, isn't answered in the box.
   */
  cellOf(m: Label): Rect | null {
    const { fs } = m
    const { page, baseline } = m.line
    const cell = this.cellAround(page, m.x0 + 1, baseline - fs * 0.3)
    return cell && baseline - cell.y0 > 4 * fs && cell.y1 - cell.y0 > 6 * fs ? null : cell
  }

  /** The title of a part, such as "Part II   Signature", or words on a tinted strip across the page. */
  isTitle(m: Label) {
    if (!m.colon && this.onBand(m)) return true
    const cells = cellsOf(m.line)
    const i = cells.findIndex((c) => c.start === m.start)
    return i > 0 && !m.colon && PART.test(cells[i - 1].text)
  }

  /** Whether a label sits on a tinted strip that holds nothing to write in. */
  onBand(m: Label) {
    const { fs } = m
    const { page, baseline } = m.line
    const words = { page, x0: m.x0, x1: m.x1, y0: baseline - 0.7 * fs, y1: baseline }
    return this.layout.band.some((d) => d.y1 - d.y0 < 2.6 * fs && overlapArea(d, words) > 0.8 * area(words) && !this.v[page].some((v) => v.x > d.x0 + 3 && v.x < d.x1 - 3 && v.y0 < baseline && v.y1 > baseline - 0.5 * fs))
  }

  /** Whether words finish the line right above them, as "Signature" does in "Not for / Signature". */
  continues(m: Label) {
    const { fs } = m
    const { page, baseline } = m.line
    return this.labels[page].some(
      (o) => o.line.baseline < baseline - 0.5 * fs && o.line.baseline > baseline - 1.7 * fs && o.x0 < m.x1 && o.x1 > m.x0 && Math.abs(o.fs - fs) < 1 && /\b(?:not|for|of|the|and|to|with|a|an|your|this|in|no|if)$/i.test(o.text) && !/^\w+$/.test(o.text)
    )
  }

  /** An empty box drawn right under a label, starting where the label starts. */
  boxUnder(m: Label): Rect | null {
    const { fs } = m
    const { page } = m.line
    for (const r of this.h[page]) {
      const dy = r.y - m.last.baseline
      if (r.src !== "drawn" || dy < 0.1 * fs || dy > 1.8 * fs || r.x0 > m.x0 + 8 || r.x1 < Math.min(m.x1, m.x0 + 24)) continue
      const box = this.cellAround(page, Math.max(m.x0, r.x0) + 3, r.y + 3)
      if (box && Math.abs(box.y0 - r.y) < 2 && !this.inkIn({ ...box, y0: box.y0 + 1.5 }).length) return box
    }
    return null
  }

  /** Where the next printed word to the right starts, on the same row. */
  rightStop(L: Line, x: number) {
    const row = { page: L.page, x0: x + 1, x1: this.pages[L.page].w, y0: L.baseline - 0.7 * L.fs, y1: L.baseline + 0.2 * L.fs }
    const xs = this.inkIn(row)
      .map((k) => k.x0)
      .filter((x0) => x0 > x - 0.5)
    return xs.length ? Math.min(...xs) : this.pages[L.page].w - 24
  }

  /**
   * The empty room in a label's own cell: under the label when it's a caption at the top, else after it on its
   * row. Captions that share a cell ("Last name   First name") each get the part under them.
   */
  roomIn(cell: Rect, m: Label): BoxTarget[] {
    const { fs } = m
    const b = m.last.baseline
    const page = cell.page
    const top = b + 0.25 * fs
    // Another caption on this row ends the room.
    const next = Math.min(cell.x1, ...this.inkIn({ page, x0: m.x1 + 1, x1: cell.x1, y0: b - 0.7 * fs, y1: b + 0.2 * fs }).map((k) => k.x0 - 2))
    const first = !this.inkIn({ page, x0: cell.x0, x1: m.x0 - 1, y0: b - 0.7 * fs, y1: b + 0.2 * fs }).length
    const span = { x0: first ? cell.x0 : m.x0 - 2, x1: next }
    // A line to write on in the cell is where the room ends.
    const lines = this.h[page].filter((r) => r.y > top + 8 && r.y < cell.y1 - 2 && r.x0 < span.x1 - 20 && r.x1 > span.x0 + 20 && !this.attached(r)).map((r) => r.y)
    const floor = Math.min(cell.y1, ...lines, ...this.inkIn({ page, ...span, y0: top, y1: cell.y1 }).map((k) => k.y0 - 1))
    const out: BoxTarget[] = []
    const under: BoxTarget = { type: "box", page, ...span, y0: top, y1: floor, how: "cell", key: `${page}:${Math.round(span.x0)}:${Math.round(top)}` }
    const row = floor < cell.y1 ? { y0: b - 1.05 * fs, y1: b + 0.45 * fs } : { y0: cell.y0, y1: cell.y1 }
    const side: BoxTarget = { type: "box", page, x0: m.x1 + 2, x1: next, ...row, baseline: b, how: "cell", key: `${page}:${Math.round(m.x1 + 2)}:${Math.round(row.y0)}` }
    // Words in the middle of their box are its heading, and a row of captions is answered under each one.
    const lead = m.x0 - cell.x0
    if (first && lead > 30 && Math.abs(lead - (cell.x1 - m.x1)) < 0.2 * (cell.x1 - cell.x0) && !m.colon) return out
    const shared = !first || next < cell.x1
    const canSide = next - m.x1 >= (shared && !m.colon ? 90 : 48)
    const room = floor - top
    const canUnder = room >= 9 && span.x1 - span.x0 >= 16
    if (canUnder && b - cell.y0 < 2.2 * fs + (m.last === m.line ? 0 : 1.3 * fs) && (lines.length || room >= 1.2 * fs + 3)) out.push(under, ...(canSide ? [side] : []))
    else out.push(...(canSide ? [side] : []), ...(canUnder ? [under] : []))
    return out
  }

  /** The size of most of a page's words. */
  bodySize(page: number) {
    const sizes = this.ink[page].map((k) => k.fs).sort((a, b) => a - b)
    return sizes[sizes.length >> 1] || 10
  }

  /** The label right over a line to write on, starting at its left end: "Address" over ______. */
  labelOver(r: HRule) {
    let best: Label | null = null
    for (const m of this.labels[r.page]) {
      const d = r.y - m.line.baseline
      if (d < 0.62 * m.fs || d > 2.4 * m.fs || m.x0 < r.x0 - 4 || m.x0 > r.x0 + 8 || m.x1 > r.x1 + 4) continue
      if (m.text.length > MAX_LABEL || /[.,;]$/.test(m.text)) continue
      if (!best || m.line.baseline > best.line.baseline) best = m
    }
    return best
  }

  /** The line a label could be the caption of. */
  lineOver(m: Label) {
    let best: HRule | null = null
    // A line across the page between the two keeps them apart.
    const wide = (r: HRule) => r.x1 - r.x0 > this.pages[r.page].w * 0.85
    const wall = Math.max(0, ...this.h[m.line.page].filter((r) => wide(r) && r.y < m.line.baseline - 0.45 * m.fs).map((r) => r.y))
    for (const r of this.h[m.line.page]) {
      const d = m.line.baseline - r.y
      if (d < 0.45 * m.fs || d > 2.4 * m.fs || r.x1 < m.x0 + 8 || r.x0 > m.x0 + 8 || r.y < wall || wide(r) || this.attached(r)) continue
      if (!best || r.y > best.y) best = r
    }
    return best
  }

  /**
   * In a stack of labels and lines, each label could be over its line or under it. Whichever comes first at
   * the top of the stack says which: a label first means every label is over its line.
   */
  labelsFirst(r: HRule): boolean {
    let line: HRule = r
    for (let i = 0; i < 40; i++) {
      const m = this.labelOver(line)
      if (!m) return false
      const up = this.lineOver(m)
      if (!up || up === line) return true
      line = up
    }
    return true
  }

  /** The part of a line a caption under it is for, when one line has several: "Signature        Date". */
  share(r: HRule, m: Label): [number, number] {
    const row = this.labels[r.page].filter((o) => o.line === m.line && o.x0 > r.x0 - 6 && o.x0 < r.x1 - 10)
    const i = row.indexOf(m)
    if (i < 0 || row.length < 2) return [r.x0, r.x1]
    // Captions run together at the start of the line leave no room between them: each gets an equal part.
    const w = r.x1 - r.x0
    if (row[row.length - 1].x1 - row[0].x0 < 0.6 * w) return [r.x0 + (w * i) / row.length + (i ? 4 : 0), r.x0 + (w * (i + 1)) / row.length - 4]
    return [i ? row[i].x0 - 4 : r.x0, i < row.length - 1 ? row[i + 1].x0 - 8 : r.x1]
  }

  /** An empty cell with another empty one under it is a column to list things in, not one answer. */
  isColumn(box: Rect) {
    const next = this.cellAround(box.page, (box.x0 + box.x1) / 2, box.y1 + 4)
    return !!next && Math.abs(next.x0 - box.x0) < 3 && Math.abs(next.x1 - box.x1) < 3 && !this.inkIn(next).length
  }

  /** Places to put the answer to a label, best first. */
  targets(m: Label): Target[] {
    const { fs } = m
    const { page } = m.line
    const b = m.last.baseline
    const pageW = this.pages[page].w
    const stop = Math.min(this.rightStop(m.line, m.x1), m.last === m.line ? Infinity : this.rightStop(m.last, m.x1))
    const hs = this.h[page]
    const key = (x: number, y: number) => `${page}:${Math.round(x)}:${Math.round(y)}`
    const inline: LineTarget[] = []
    const cells: BoxTarget[] = []
    const above: LineTarget[] = []
    const late: LineTarget[] = []
    const below: Target[] = []
    const free: LineTarget[] = []
    let short = false
    let through = false

    // A blank after the label on its row: "Name: ______", a line further along, or one drawn under both.
    for (const r of hs) {
      if (this.attached(r)) continue
      if (r.y < m.line.baseline - 0.35 * fs || r.y > b + 0.62 * fs) continue
      if (r.x0 > m.x1 + 0.45 * pageW || r.x0 >= stop - 2 || r.x1 < m.x1 + 8) continue
      const x0 = Math.max(r.x0, m.x1 + 2)
      const x1 = Math.min(r.x1, stop - 2)
      if (x1 - x0 < 24) {
        short ||= r.x0 > m.x1 - 2 && r.x0 < m.x1 + fs
        continue
      }
      through ||= r.x0 < m.x0 + 4
      inline.push({ type: "line", page, x0, x1, y: r.y, align: "left", how: "inline", key: key(r.x0 < m.x1 ? m.x1 : r.x0, r.y) })
    }
    inline.sort((a, c) => a.x0 - c.x0)
    // "___-__-____" is one number in parts.
    if (inline.length && /^[\s:]*_+\s*-\s*_/.test(m.last.text.slice(m.last === m.line ? m.end : 0))) {
      const run: HRule[] = []
      for (const r of hs.filter((o) => o.src === "text" && Math.abs(o.y - inline[0].y) < 1 && o.x0 > inline[0].x0 - 3).sort((a, c) => a.x0 - c.x0)) if (!run.length || r.x0 - run[run.length - 1].x1 < 1.4 * fs) run.push(r)
      inline.splice(0, inline.length, { ...inline[0], x1: run[run.length - 1].x1, parts: run.map(({ x0, x1 }) => ({ x0, x1 })) })
    }
    // "Date: ____" with too little room has its answer's place, and it isn't the box around it all.
    if (short && !inline.length) return []
    const far = inline.length > 0 && inline[0].x0 > m.x1 + 3 * fs

    // Inside a table cell or a box.
    const cell = this.cellOf(m)
    const drawn = this.boxUnder(m)
    if (drawn && !this.isColumn(drawn)) {
      const t: BoxTarget = { type: "box", ...drawn, how: cell ? "cell" : "below", key: key(drawn.x0, drawn.y0) }
      // Headings that share one low strip are each answered in the box under them.
      const strip = !!cell && cell.y1 - cell.y0 < 2.2 * fs && this.labels[page].some((o) => o !== m && o.line === m.line && o.x0 > cell.x0 && o.x1 < cell.x1)
      if (cell && (strip || overlapArea(cell, drawn) > 0.5 * area(drawn))) cells.push(t)
      else below.push(t)
    }
    // "First name | Last name" with one row of empty cells under them is answered there. More rows are a list.
    const next = cell && !cells.length && cell.y1 - cell.y0 < 2.2 * fs && this.isColumn(cell) ? this.cellAround(page, (cell.x0 + cell.x1) / 2, cell.y1 + 4) : null
    if (next && !this.isColumn(next) && next.y1 - next.y0 >= 10) cells.push({ type: "box", ...next, how: "cell", key: key(next.x0, next.y0) })
    // The heading of an empty column isn't answered beside itself.
    if (cell && !cells.length && !this.isColumn(cell)) {
      const right = this.cellAround(page, cell.x1 + 2, b - fs * 0.3)
      const own = this.roomIn(cell, m)
      const beside: BoxTarget[] =
        right && Math.abs(right.y0 - cell.y0) < 3 && right.x1 - right.x0 >= 36 && !this.inkIn(right).length
          ? [{ type: "box", ...right, baseline: b, how: "cell", key: key(right.x0, right.y0) }]
          : []
      // A caption at the top of its own box is answered under it, not in the next box along.
      const boxed = own.length > 0 && own[0].y0 > b && !(beside.length && cell.y1 - b < 1.5 * (b - 0.7 * fs - cell.y0) + 3)
      cells.push(...(boxed ? own : beside), ...(boxed ? beside : own))
    }

    // A box drawn beside the label, a little apart: "Your signature  [        ]".
    if (!cell && !cells.length && !inline.length) {
      const side = this.v[page].filter((v) => v.x > m.x1 && v.x < Math.min(m.x1 + 160, stop) && v.y0 < b - 0.3 * fs && v.y1 > b - 0.3 * fs).sort((p, q) => p.x - q.x)[0]
      const box = side && this.cellAround(page, side.x + 3, b - 0.3 * fs)
      if (box && box.y1 - box.y0 < 5 * fs && box.x1 - box.x0 >= 36 && !this.inkIn(box).length) cells.push({ type: "box", ...box, baseline: b, how: "cell", key: key(box.x0, box.y0) })
    }

    // A caption under a line to write on: "Signature over printed name" under ______.
    const bracketed = /^\(.*\)$/.test(m.text)
    if (!cell || !cells.length || bracketed) {
      const top = m.line.baseline
      const capW = Math.max(m.x1 - m.x0, 8)
      // A line right across the page is a border, unless "Signature" and "Date" share it.
      const row = this.labels[page].filter((o) => o.line === m.line)
      const wide = row.some((o) => /\bsignature\W*$/i.test(o.text)) && row.some((o) => /^\W*date\W*$/i.test(o.text)) ? 0.9 : 0.75
      for (const r of hs) {
        if (this.attached(r) || r.x1 - r.x0 > pageW * wide || r.x1 - r.x0 < (/^\W*initials?\W*$/i.test(m.text) ? 14 : 30)) continue
        const dy = top - r.y
        if (dy < 0.45 * fs || dy > 4.2 * fs) continue
        // A border between the two puts the line in the cell above.
        if (hs.some((o) => o !== r && o.src === "drawn" && o.y > r.y + 1 && o.y < top - 0.6 * fs && o.x0 <= m.x0 + 2 && o.x1 >= m.x1 - 2)) continue
        const ov = Math.min(r.x1, m.x1) - Math.max(r.x0, m.x0)
        const mid = (m.x0 + m.x1) / 2
        if (ov < Math.min(10, capW * 0.3) && !(mid > r.x0 && mid < r.x1)) continue
        // Words between the line and the caption name who writes there, as "Employer/Authorized Representative".
        const gap = { page, x0: Math.max(r.x0, Math.min(m.x0, r.x1 - 20)), x1: Math.min(r.x1, m.x1), y0: r.y + 1, y1: top - 0.75 * fs }
        const words = gap.y1 > gap.y0 ? this.inkIn(gap, m.line) : []
        const via = [...new Set(words.map((k) => cellsOf(k.line).find((c) => xAtChar(k.line, c.start) <= k.x0 + 1 && xAtChar(k.line, c.end) >= k.x1 - 1)?.text || ""))]
        if (dy > 3.4 * fs && !via.length) continue
        if (via.length > 2 || via.some((t) => t.length > 60 || /[_:]/.test(t))) continue
        const [x0, x1] = this.share(r, m)
        const t: LineTarget = { type: "line", page, x0, x1, y: r.y, align: "center", how: "above", via: via.join(" ") || undefined, key: key(x0, r.y) }
        if (this.owner(r)) late.push(t)
        else above.push(t)
      }
      above.sort((a, c) => c.y - a.y)
      late.sort((a, c) => c.y - a.y)
    }

    // A label over a line to write on.
    for (const r of hs) {
      const dy = r.y - b
      if (dy < 0.1 * fs || dy > 2.4 * fs || r.x0 > m.x0 + 4 || r.x1 < m.x0 + 24 || r.thick) continue
      if (dy > 0.62 * fs && r.x1 >= m.x1 && !this.attached(r) && !this.owner(r) && !cell && !this.inkIn({ page, x0: r.x0, x1: r.x1, y0: b + 0.3 * fs, y1: r.y - 0.5 }).length)
        below.push({ type: "line", page, x0: r.x0, x1: r.x1, y: r.y, align: "left", how: "below", key: key(r.x0, r.y) })
    }

    // Free space after "Name:", or after a label whose row has a line drawn under all of it.
    if (stop - m.x1 >= 40 && !cell) {
      const ruled = hs.find((r) => r.src === "drawn" && r.y > b && r.y < b + 1.4 * fs && r.x0 <= m.x0 + 4 && r.x1 >= m.x1 + 60)
      const wall = Math.min(Infinity, ...this.v[page].filter((v) => v.x > m.x1 && v.y0 < b - 0.3 * fs && v.y1 > b - 0.3 * fs).map((v) => v.x - 2))
      if ((m.colon || ruled) && Math.min(stop, wall) - m.x1 >= 40) free.push({ type: "line", page, x0: m.x1 + 0.45 * fs, x1: Math.min(stop - 4, wall, ruled ? ruled.x1 : Infinity), y: b + 0.1 * fs, align: "left", how: "free", key: `${page}:free:${m.line.id}:${m.start}` })
    }

    // A caption at the top of a ruled space with no line over it, as in "Your signature | Date" on a tax return.
    const around = this.cellAround(page, m.x0 + 1, b - fs * 0.3)
    if (!cell && !(around && this.isColumn(around)) && !inline.length && !above.length && !below.length)
      for (const r of hs) {
        const dy = r.y - b
        if (dy < 0.9 * fs || dy > 4.2 * fs || !this.attached(r) || r.x0 > m.x0 + 3 || r.x1 < m.x1) continue
        const wall = this.v[page].filter((v) => v.x > m.x1 && v.y0 < r.y - 3 && v.y1 > r.y - 5).map((v) => v.x)
        const box = { page, x0: m.x0 - 2, y0: b + 0.25 * fs, x1: Math.min(r.x1, stop - 4, ...wall), y1: r.y }
        // A box along the row is where it's answered.
        const next = Math.min(Infinity, ...this.v[page].filter((v) => v.x > m.x1 && v.y0 < b - 0.5 * fs && v.y1 > b).map((v) => v.x))
        const beside = next < m.x1 + 200 ? this.cellAround(page, next + 3, b - fs * 0.3) : null
        if (beside && beside.x0 > m.x1 && beside.y1 - beside.y0 < 4 * fs && !this.inkIn(beside).length) below.push({ type: "box", ...beside, baseline: b, how: "cell", key: key(beside.x0, beside.y0) })
        else if (box.x1 - box.x0 >= 28 && box.y1 - box.y0 >= 9 && !this.inkIn(box).length) below.push({ type: "box", ...box, how: "below", key: key(box.x0, box.y0) })
        break
      }

    // A line drawn under the caption too is the next section's border when the caption has a line over it.
    if (inline.length && !((far || through) && !m.colon && above.length)) return [...inline, ...cells]
    if (cells.length) return bracketed ? [...above, ...cells] : cells
    const stacked = this.lineOver(m)
    if (stacked && below.length && this.labelsFirst(stacked)) return [...below, ...free]
    const spare = [...inline, ...(free.length || below.length ? [] : late)]
    // Under the caption's own line first; a line right under "Name:" beats the space after it.
    return m.colon ? [...below, ...free, ...above, ...spare] : [...above, ...late.filter((t) => t.via === undefined && m.line.baseline - t.y < 2 * fs), ...below, ...free, ...spare]
  }

  /** "__/__/____" after a label: the room for the month, the day and the year. */
  dateParts(m: Label): LineTarget | null {
    const L = m.last
    const tail = /^[\s:]*(_{1,}|\s{2,})?\s*([/-])\s*(_{1,}|\s{2,})\s*\2\s*(_{2,}|\s*$|\s{2,})/.exec(L.text.slice(m.last === m.line ? m.end : cellsOf(L)[0].end))
    if (!tail) return null
    const from = m.last === m.line ? m.end : cellsOf(L)[0].end
    const marks = [...tail[0].matchAll(/[/-]/g)].map((x) => from + x.index)
    if (marks.length < 2) return null
    const [a, b] = [xAtChar(L, marks[0]), xAtChar(L, marks[1])]
    const gap = b - a
    const w = xAtChar(L, marks[0] + 1) - a
    if (gap < 1.1 * L.fs) return null
    const last = /_+$/.exec(tail[0])
    const end = last ? xAtChar(L, from + tail[0].length) : b + 1.6 * gap
    return {
      type: "line",
      page: L.page,
      x0: Math.max(m.x1, a - gap),
      x1: end,
      y: L.baseline + 0.12 * L.fs,
      align: "left",
      how: "inline",
      key: `${L.page}:date:${L.id}:${from}`,
      parts: [
        { x0: Math.max(m.x1, a - gap + w), x1: a },
        { x0: a + w, x1: b },
        { x0: b + w, x1: end },
      ],
    }
  }
}

/** What goes in a place: typed text, the signature or initials, today's date, or a checkmark or cross. */
export type FillWhat = { text: string } | { slot: "signature" | "initials" } | { date: true } | { mark: "check" | "cross" }

type Placed = Anno | NewAnno
const rectOf = (a: Placed): Rect => ({ page: a.page, x0: a.x, y0: a.y, x1: a.x + annoWidth(a as Anno), y1: a.y + annoHeight(a as Anno) })
const half = (n: number) => Math.round(n * 2) / 2

/**
 * Where values go and how big they are. This is the one placement implementation: Smart Fill,
 * clicking a field, and anything else that fills a blank all place through it. `existing` is what
 * is already on the pages; with `check`, a value never lands on it, and each value placed joins it.
 */
function makePlacer(layout: Layout | null, pages: PageInfo[], set: SigSet, existing: Placed[]) {
  const geo = layout ? Geometry.of(layout) : null
  const taken = existing.map(rectOf)
  const hitsTaken = (r: Rect) => taken.some((t) => overlapArea(t, r) > 2)

  /** Text inside a box: a form field sized to its height, a multi-line field that wraps, or character boxes. */
  const boxedText = (value: string, t: BoxTarget | FieldTarget, cells: number, multiline: boolean): TextNew => {
    const h = t.y1 - t.y0
    const w = t.x1 - t.x0
    const pg = pages[t.page]
    const max = set.style.size
    let st = { ...set.style }
    let item: TextNew
    if (cells > 1) {
      const cell = w / cells
      // A character fits its box: about 0.7 of the font size wide, and a little shorter than the box.
      st.size = clamp(half(Math.min(max, h * 0.72, cell * 1.3)), 5, Math.max(5, max))
      item = { type: "text", text: value, page: t.page, x: t.x0, y: t.y0 + (h - st.size * LINE_HEIGHT) / 2, cell, ...st }
    } else if (multiline && h >= max * LINE_HEIGHT * 1.6) {
      st.size = max
      item = { type: "text", text: value, page: t.page, x: t.x0 + 2, y: t.y0 + 2, wrap: Math.max(10, w - 4), ...st }
    } else {
      // Sized to the field's height, never larger than the set's text size; shrinks to fit a long value.
      st.size = clamp(Math.floor(((h - 2) / LINE_HEIGHT) * 2) / 2, Math.max(5, half(Math.min(6.5, h * 0.72))), Math.max(5, max))
      while (value && textWidth(value, st.size, st) > w - 4 && st.size > 6.5) st = { ...st, size: st.size - 0.5 }
      item = { type: "text", text: value, page: t.page, x: t.x0 + 2, y: t.y0 + (h - st.size * LINE_HEIGHT) / 2, ...st }
    }
    item.x = clamp(item.x, 0, Math.max(0, pg.w - 4))
    item.y = clamp(item.y, 0, Math.max(0, pg.h - st.size))
    return item
  }

  // Text sits on the line, shrinking to fit. Returns null if it would cover printed words.
  const text = (value: string, t: Target, fs: number, except?: Line, check = true): TextNew | null => {
    if (t.type === "field" || t.cells) {
      const item =
        t.type === "field" ? boxedText(value, t, t.field.cells, t.field.multiline) : boxedText(value, t as BoxTarget, t.cells || 0, false)
      return check && hitsTaken(rectOf(item)) ? null : item
    }
    const pg = pages[t.page]
    let size = clamp(Math.round(fs * 2) / 2, 8, 14)
    if (t.type === "box") size = clamp(Math.max(size, 9), 6.5, Math.max(6.5, (t.y1 - t.y0) * 0.62))
    const room = t.x1 - t.x0 - (t.type === "box" ? 8 : 4)
    let st = { ...set.style, size }
    while (textWidth(value, size, st) > room && size > 6.5) {
      size -= 0.5
      st = { ...set.style, size }
    }
    const w = textWidth(value, size, st)
    // A value too long for its box, such as a phone number in the box for a country code, goes elsewhere.
    if (check && t.type === "box" && w > t.x1 - t.x0) return null
    let x: number
    let baseline: number
    if (t.type === "line") {
      baseline = t.y - Math.max(1.5, size * 0.14)
      x = t.align === "center" ? (t.x0 + t.x1) / 2 - w / 2 : t.x0 + 2
    } else {
      x = t.x0 + 4
      const mid = (t.y0 + t.y1) / 2 + size * 0.35
      baseline = t.baseline != null && t.baseline > t.y0 + size * 0.75 && t.baseline < t.y1 - size * 0.2 ? t.baseline : mid
    }
    x = clamp(x, 0, Math.max(0, pg.w - w))
    const y = clamp(baseline - baselineRatio(st) * size, 0, pg.h - size)
    const item: TextNew = { type: "text", text: value, page: t.page, x, y, ...st }
    const box = { page: t.page, x0: x, x1: x + w, y0: baseline - 0.72 * size, y1: baseline + 0.18 * size }
    if (check && geo && geo.inkIn(box, except).some((k) => overlapArea(k, box) > 1.5)) return null
    if (check && hitsTaken(rectOf(item))) return null
    return item
  }

  /** Free space above and below a writing line, between the printed words and lines around it. */
  const band = (page: number, x0: number, x1: number, y: number) => {
    let top = y - 90
    let bottom = y + 50
    for (const k of geo?.ink[page] || []) {
      if (k.x1 < x0 + 2 || k.x0 > x1 - 2) continue
      if (k.baseline < y - 0.5 * k.fs) top = Math.max(top, k.baseline + 0.5)
      else if (k.y0 > y - 1) bottom = Math.min(bottom, k.y0 + 1)
    }
    for (const r of geo?.h[page] || []) {
      if (r.x1 < x0 + 2 || r.x0 > x1 - 2) continue
      if (r.y < y - 4) top = Math.max(top, r.y + 1)
      else if (r.y > y + 4) bottom = Math.min(bottom, r.y - 1)
    }
    // Values already placed nearby, such as the date on the line above.
    for (const t of taken) {
      if (t.page !== page || t.x1 < x0 + 2 || t.x0 > x1 - 2) continue
      if (t.y1 <= y + 1) top = Math.max(top, t.y1 + 1.5)
      else if (t.y0 >= y - 1) bottom = Math.min(bottom, t.y0 - 1.5)
    }
    return { top, bottom }
  }

  const sig = (slot: "signature" | "initials", t: Target, over?: { x: number; w: number; mid: number }, check = true): NewAnno | null => {
    const img = set[slot]
    if (!img) return null
    const ratio = img.w / img.h
    const pg = pages[t.page]
    const big = slot === "signature"
    // Size: as wide as most of the line or box, as tall as the free space allows.
    let h: number
    const fit = (hh: number, maxW: number) => (hh * ratio > maxW ? maxW / ratio : hh)
    const where = t.type === "line" ? band(t.page, t.x0, t.x1, t.y) : null
    if (t.type === "line") {
      const lineW = t.x1 - t.x0
      const { top, bottom } = where!
      // The line runs through the lower part of the signature, as when signing on paper.
      const maxH = over ? bottom - top : Math.min(bottom - top, (t.y - top) / 0.55)
      const wantW = big ? clamp(lineW * 0.8, 70, 220) : clamp(lineW * 0.8, 24, 70)
      h = Math.max(Math.min(wantW / ratio, maxH, big ? 72 : 30), big ? 20 : 14)
      if (lineW >= 40) h = fit(h, lineW * 0.98)
    } else if (t.type === "field") {
      // A signature field: as large as the field allows.
      h = fit(clamp(t.y1 - t.y0 - 2, 8, big ? 72 : 30), Math.max(8, t.x1 - t.x0 - 4))
    } else {
      h = fit(Math.min(t.y1 - t.y0 - 6, big ? 72 : 30), Math.min(t.x1 - t.x0 - 8, big ? 220 : 80))
    }
    const place = (hh: number): NewAnno => {
      const w = hh * ratio
      let x: number
      let y: number
      if (t.type === "line") {
        const { top, bottom } = where!
        if (over) {
          x = over.x + over.w / 2 - w / 2
          y = clamp(over.mid - hh / 2, top, Math.max(top, bottom - hh))
        } else {
          x = t.align === "center" ? (t.x0 + t.x1) / 2 - w / 2 : t.x0 + 4
          y = t.y - 0.8 * hh
          if (y + hh > bottom) y = bottom - hh
          if (y < top) y = top
        }
      } else {
        x = t.x0 + (t.type === "field" ? 2 : 4)
        y = (t.y0 + t.y1) / 2 - hh / 2
      }
      // In a box too low to sign in, the signature runs over its top edge, clear of the caption.
      if (t.type !== "line" && hh > t.y1 - t.y0) {
        y = t.y1 + 1 - hh
        const near = (geo?.inkIn({ page: t.page, x0: t.x0, x1: t.x1, y0: y, y1: t.y1 }) || []).map((k) => k.x1)
        const clear = Math.max(x, ...near.map((r) => r + 4))
        if (clear + w <= t.x1) x = clear
      }
      return { type: "sig", slot, src: img.src, page: t.page, w, h: hh, x: clamp(x, 0, Math.max(0, pg.w - w)), y: clamp(y, 0, Math.max(0, pg.h - hh)) }
    }
    if (big && t.type !== "line" && h < 18) h = fit(18, t.x1 - t.x0 - 4)
    if (!check) return place(h)
    // Shrink a little rather than land on something already placed.
    for (let i = 0; i < 6; i++, h *= 0.85) {
      const item = place(h)
      if (!hitsTaken(rectOf(item))) return item
    }
    return null
  }

  /** A checkmark or cross: centred in a box, or at the start of a line. */
  const mark = (kind: "check" | "cross", t: Target): NewAnno => {
    const pg = pages[t.page]
    const usual = Math.max(10, Math.round(set.style.size * 1.15))
    let size: number
    let x: number
    let y: number
    if (t.type === "line") {
      size = usual
      x = t.x0 + 2
      y = t.y - size - 1
    } else {
      const side = Math.min(t.x1 - t.x0, t.y1 - t.y0)
      size = t.type === "field" ? Math.max(4, side * 0.86) : Math.min(usual, Math.max(4, side - 2))
      x = t.type === "field" ? (t.x0 + t.x1) / 2 - size / 2 : t.x0 + 3
      y = (t.y0 + t.y1) / 2 - size / 2
    }
    return { type: "mark", kind, page: t.page, w: size, h: size, color: set.style.color, x: clamp(x, 0, Math.max(0, pg.w - size)), y: clamp(y, 0, Math.max(0, pg.h - size)) }
  }

  const add = (item: Placed) => taken.push(rectOf(item))
  return { text, sig, mark, add, hitsTaken }
}

// ---------- What asks for what, and whose it is ----------

/** A label or a form field that asks for something Smart Fill knows, and where the answer can go, best first. */
export type Place = Spot & { label: string; targets: Target[]; fs: number; line?: Line }

/** Words that mean something only right before a place to write: "By ____", "X ____", "I, ____, agree". */
const NEEDS_BLANK = /^(?:by|x|i|print|printed|sign|signed|first|last|middle|title|role|position|city|town|state|states|country|sex|address)$/i

/** A field's own name as words: "topmost[0].TaxpayerName[0]" is "Taxpayer Name". */
const fieldWords = (name: string) =>
  name
    .split(".")
    .pop()!
    .replace(/\[\d+\]/g, "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_\s-]+/g, " ")
    .replace(/\s*\d+$/, "")
    .trim()

/** A tooltip somebody wrote, rather than one a form tool made up ("undefined", "Text12"). */
const isSaid = (tip: string) => /[a-z]{3}/i.test(tip) && !/^(?:undefined|untitled|(?:text|fill|form)?[\s_-]*(?:text|fill|field|box)|check\s*box)[\s_\d-]*$/i.test(tip)

const fieldTarget = (f: Field): FieldTarget => ({ type: "field", page: f.page, x0: f.x0, y0: f.y0, x1: f.x1, y1: f.y1, key: "field:" + f.id, field: f })
/** The boxes one answer goes in: a row of them, or several with dashes or shaded cells between. */
function combTarget(combs: Comb[], z: Comb): BoxTarget {
  // A longer tick in the middle of a row doesn't divide it.
  const row = combRow(combs, z).reduce<Comb[]>((out, o) => {
    const last = out[out.length - 1]
    return last && o.x0 - last.x1 < 1 ? [...out.slice(0, -1), { ...last, x1: o.x1, cells: last.cells + o.cells }] : [...out, o]
  }, [])
  const [first, last] = [row[0], row[row.length - 1]]
  return { type: "box", page: z.page, x0: first.x0, y0: z.y0, x1: last.x1, y1: z.y1, cells: row.reduce((n, o) => n + o.cells, 0), combs: row, how: "cell", key: `comb:${z.page}:${Math.round(first.x0)}:${Math.round(z.y0)}` }
}
const canWrite = (f: Field) => (f.kind === "text" || f.kind === "signature") && fillable(f)
/** A text field nobody can type in, which some forms put where they're signed on paper. */
const canSign = (f: Field) => canWrite(f) || (f.kind === "text" && !f.value && !f.signed)

const NAME_PART = /^(?:lastName|firstName|middleName|middleInitial)$/
/** Whether a name or address label only heads the captions printed after it, on its row or the next one down. */
function headsCaptions(p: Place, labels: Label[], set: SigSet) {
  const kind = p.ask.kinds[0]
  const L = p.line
  if (!L || p.ask.kinds.length > 1 || (kind !== "name" && kind !== "address")) return false
  const own = labels.find((m) => m.line === L && m.text === p.label && m.x0 >= p.x0 - 1)
  if (!own) return false
  // "9c. City" across the page isn't part of "4f. Home address".
  const no = numberOf(p.label)
  const next = labels.filter((m) => m.line.page === L.page && m !== own && m.text.length <= 40 && !m.colon && !(no && numberOf(m.text) && numberOf(m.text) !== no))
  if (kind === "name") {
    const parts = next.filter((m) => NAME_PART.test(askOf(m.text, set)?.kinds[0] || ""))
    const right = parts.filter((m) => m.line === L && m.x0 > own.x1).length
    // "(Last name)" can be under a line of its own.
    const down = parts.filter((m) => m.line.baseline > L.baseline + 0.5 * L.fs && m.line.baseline < L.baseline + (/^\(/.test(m.text) ? 4.2 : 2) * L.fs).length
    return right >= 2 || down >= 2
  }
  const caption = (m: Label) => /^\(|\b(?:street|unit|room|rm|building|bldg|lot|house|subdivision|barangay|brgy|municipality|city|province|state|zip|apt|suite)\b/i.test(m.text)
  const right = next.filter((m) => m.line === L && m.x0 > own.x1 && caption(m)).length
  const down = next.filter((m) => m.line.baseline > L.baseline + 0.5 * L.fs && m.line.baseline < L.baseline + 2 * L.fs && m.x0 > own.x0 - 8 && caption(m)).length
  return right >= 2 || down >= 3
}

/** Dates that aren't the day of signing. */
const OTHER_DATE = /\b(?:expir\w*|effective|birth|start\w*|end\w*|(?:re-?)?hired?|issu\w*|due|begin\w*|clos\w*|appoint\w*|return)\b/i

/** A question to answer rather than a detail to copy: "What was your occupation before?" */
const isQuestion = (t: string) => /\?\s*$|^\W*(?:\d{1,2}[a-z]?[.)]?\s+)?(?:enter\s+)?(?:what|when|who|where|why|how|is|are|was|were|do|does|did|have|has)\s/i.test(t)

/** An answer printed beside a box to tick. */
const OPTION = /^\W*(?:male|female|m|f|single|married)\b/i

/** Captions beside a date that aren't somebody's signature: "Place", "Relationship to patient". */
const NO_SIGNER = /\b(?:place|location|city|town|time|amount|number|no|phone|relationship|title|name|address|age|grade|year|total|unit|room|purpose|reason|position|department|office|branch)\b/i

/** Words about a time before today: "Previous address". */
const PAST = /\b(?:previous|former|prior)\b/i

/** Two signatures this close are one: "Sign here" in the margin beside "Your signature". */
const SIGN_HERE = /^\W*sign(?:\s+here)?\W*$/i

/** Every place that asks for something Smart Fill knows, the headings over them, and the other words around. */
function readPlaces(layout: Layout, fields: Field[], set: SigSet) {
  const geo = Geometry.of(layout)
  const labels = labelsOf(layout)
  const { combs } = blankCandidates(layout)
  const places: Place[] = []
  const used = new Set<Line>()
  const usedAt = new Map<Line, Set<number>>()
  const claim = (L: Line, start: number) => {
    used.add(L)
    usedAt.set(L, (usedAt.get(L) || new Set()).add(start))
  }

  // Form fields say what they ask for in a tooltip, in their name, or in the words printed beside them.
  const byLabel = new Map<string, Field[]>()
  const near = new Map<Field, Near | null>()
  const writable = fields.filter(canSign)
  const ticks = fields.filter((f) => f.kind === "check" || f.kind === "radio")
  const options = new Set(labels.filter((m) => ticks.some((t) => t.page === m.line.page && t.y0 < m.line.baseline - 0.3 * m.fs && t.y1 > m.line.baseline - 0.3 * m.fs && m.x0 > t.x1 - 1 && m.x0 < t.x1 + 14)))
  const byTick = (n: Near | null) => !!n && [...options].some((m) => m.line === n.line && m.start === n.start)
  for (const f of writable) {
    const n = nearLabel(layout, f)
    near.set(f, byTick(n) ? findNear(layout, f, options) : n)
  }
  // Words under one field and over another belong to the closer one.
  const spot = (n: Near) => `${n.line.id}:${n.start}`
  // A sentence over the first box of a column doesn't name it when its caption is right under it.
  for (const f of writable) {
    const alt = near.get(f)?.alt
    if (alt && !askOf(near.get(f)!.full, set) && askOf(alt.full, set) && !writable.some((o) => o.page === f.page && o.y0 > f.y1 && o.y0 - alt.line.baseline < Math.max(0, alt.line.baseline - 0.72 * alt.line.fs - f.y1) + 6 && o.x0 < f.x1 && o.x1 > f.x0)) near.set(f, alt)
  }
  // Once one box of a column has its caption under it, so do the ones below it.
  const gapTo = (n: Near, f: Field) => n.line.baseline - 0.72 * n.line.fs - f.y1
  const below = new Set(
    writable.filter((f) => {
      const n = near.get(f)
      return !!n?.under && !!askOf(n.full, set) && !writable.some((o) => o.page === f.page && o.x0 < f.x1 && o.x1 > f.x0 && o.y0 > n.line.baseline - 2 && o.y0 - n.line.baseline < gapTo(n, f))
    })
  )
  for (const f of writable) {
    const n = near.get(f)
    if (!n?.under) continue
    for (const o of writable) {
      const m = near.get(o)
      if (!m || m.under || spot(m) !== spot(n)) continue
      const closer = gapTo(n, f) <= o.y0 - n.line.baseline - 0.5
      const follows = [...below].some((g) => g.page === o.page && g.y1 < o.y0 && Math.abs(o.x0 - g.x0) < 4 && Math.abs(o.x1 - g.x1) < 4) && !!m.alt && !!askOf(m.alt.full, set)
      if (!closer && !follows) continue
      near.set(o, m.alt || null)
      if (m.alt) below.add(o)
    }
  }
  // "Print name" with a field beside it isn't also about the field under that.
  for (const f of writable) {
    const n = near.get(f)
    if (n && !n.under && f.y0 > n.line.baseline && writable.some((o) => o !== f && near.get(o) && spot(near.get(o)!) === spot(n) && o.page === f.page && o.y0 < n.line.baseline && o.y1 > n.line.baseline - n.line.fs && o.x0 > n.x0)) near.set(f, null)
  }
  const headed = new Set([...near.values()].flatMap((n) => (n && !n.under ? [spot(n)] : [])))
  for (const f of writable) {
    let n = near.get(f) || null
    if (n?.under && headed.has(spot(n))) near.set(f, (n = null))
    if (!n) continue
    const k = `${n.line.id}:${n.start}`
    byLabel.set(k, [...(byLabel.get(k) || []), f])
  }
  for (const f of writable) {
    const n = near.get(f) || null
    const said = isSaid(f.tip)
    let ask: Ask | null
    if (said) {
      // "First Name_Row_1" is a table's first row, unless it's the only one.
      const only = /_Row_1$/.test(f.tip) && !fields.some((o) => o.tip === f.tip.replace(/1$/, "2"))
      ask = askOfTip(only ? f.tip.slice(0, -6) : f.tip, set)
      // Tooltips can run on. The words printed by the field say best whose it is.
      const print = n && askOf(n.full, set)
      if (print?.role && ask?.kinds[0] === print.kinds[0]) ask = { ...ask, role: print.role, owner: print.owner }
      if (ask?.kinds[0] === "name" && /^(?:first|last|middle)Name$/.test(print?.kinds[0] || "") && writable.some((o) => o !== f && o.tip === f.tip)) ask = { ...print!, role: print!.role || ask.role }
      if (ask && !ask.role && n && !n.under && ROLE_ONLY.test(bare(n.text).text)) ask = { ...ask, role: roleOf(n.text), owner: n.text }
      // "SOCIAL SECURITY NUMBER* (* If you were ever issued one, …" is the printed label and a note.
      const rest = !ask && print && !forSome(f.tip) && plain(f.tip).toLowerCase().split(bare(n.full).text.toLowerCase())
      if (rest && rest.length > 1 && !rest[0] && /^\W*[(*]/.test(rest[1])) ask = print
      if (ask && !ask.date && print?.date && print.kinds[0] === ask.kinds[0]) ask = { ...ask, date: print.date }
      // "Enter the date the applicant signed this form" beside "Date:".
      if (!ask && print?.kinds[0] === "date" && /\bsign|\bdate\W*$/i.test(f.tip) && !OTHER_DATE.test(f.tip)) ask = { ...print, role: print.role || roleOf(f.tip) }
    } else {
      // Without a tooltip the printed label decides.
      const maybe = !!n && (/\bif\b/i.test(n.full.split(/\.\s/)[0]) || PAST.test(n.full) || OTHER_NAME.test(n.full))
      ask = n && (askOf(n.full, set) || (maybe ? null : askOf(n.text, set)))
      const same = n ? byLabel.get(`${n.line.id}:${n.start}`)! : []
      if (ask && same.length > 1) {
        // "Name and address" over two fields: the name in the first, the address in the second. A column of
        // fields under one heading is a list of other things.
        const i = same.indexOf(f)
        ask = ask.kinds.length === same.length ? { ...ask, kinds: [ask.kinds[i]] } : i === 0 && same.every((o) => Math.abs(o.y0 - f.y0) < 4) ? ask : null
      } else if (!ask) {
        // Then the field's name. Those are often left over from an older form, so one that shares no word with
        // the label it sits by isn't believed.
        const words = fieldWords(f.name)
        // "Address1" to "Address4" are rows of a table.
        if (fields.filter((o) => /\d$/.test(o.name) && fieldWords(o.name) === words).length > 2) continue
        if (!n || (!maybe && words.split(" ").some((w) => w.length > 2 && plain(n.full).toLowerCase().includes(w.toLowerCase())))) ask = askOf(words, set)
      }
    }
    if (!ask && !canWrite(f)) ask = n && askOf(n.full, set)
    if (!ask && f.kind === "signature") ask = (n && askOf(n.full, set)) || { kinds: ["signature"], role: roleOf(f.tip || n?.text || ""), owner: "", date: null, lastFirst: false }
    if (!ask || isQuestion(n?.full || f.tip)) continue
    if (n) claim(n.line, n.start)
    if (!ask.role && !said) ask = { ...ask, role: roleOf(fieldWords(f.name)) }
    if (ask.kinds.includes("city") && !ask.kinds.includes("zip") && /\b(?:zip|postal)\b/i.test(n?.full || "")) ask = { ...ask, kinds: [...ask.kinds, "zip"] }
    // A field a signature belongs in takes no typed name, and a small text field no signature.
    if ((f.kind === "signature" || !canWrite(f)) && !ask.kinds.some(isSignKind)) continue
    const label = said ? f.tip : n?.text || fieldWords(f.name)
    const printed = n ? (askOf(n.text, set)?.role ?? null) : null
    if (!ask.role && printed) ask = { ...ask, role: printed }
    places.push({ page: f.page, x0: Math.min(f.x0, n?.x0 ?? f.x0), x1: f.x1, y0: f.y0, y1: n ? n.line.baseline : f.y1 - 3, foot: f.y1, ask, label, targets: [fieldTarget(f)], fs: set.style.size })
  }
  // A field each for the month, the day and the year, or for the parts of a number, take one answer between them.
  const SPLIT = /^(?:date|birthDate|phone|fax|ssn|tin|ein|zip)$/
  const cellsIn = (p: Place) => (p.targets[0].type === "field" ? p.targets[0].field.cells : 0)
  // From the left: a form can list its year before its month.
  for (const start of [...places].sort((a, b) => a.x0 - b.x0)) {
    const row = [start]
    if (!places.includes(start) || start.ask.kinds.length > 1 || !SPLIT.test(start.ask.kinds[0]) || !cellsIn(start)) continue
    for (;;) {
      const last = row[row.length - 1]
      const box = roomOf(last.targets[0])
      const f = writable.find((o) => o.page === last.page && o.cells > 0 && Math.abs(o.y0 - box.y0) < 3 && o.x0 >= box.x1 - 1 && o.x0 < box.x1 + 45)
      if (!f) break
      // The rest often only say "2 digit day" or "last 4 digits".
      const known = places.find((p) => p.targets[0].key === "field:" + f.id)
      if (known ? known.ask.kinds[0] !== last.ask.kinds[0] : isSaid(f.tip) && !/\b(?:digits?|numbers?|day|month|year|middle|next|last)\b/i.test(f.tip)) break
      row.push(known || { ...last, x0: f.x0, x1: f.x1, y0: f.y0, targets: [fieldTarget(f)] })
    }
    if (row.length < 2) continue
    const combs = row.map((p) => ({ ...rectOnly(roomOf(p.targets[0])), cells: cellsIn(p) }))
    const [first, end] = [row[0], combs[combs.length - 1]]
    first.x1 = end.x1
    first.targets = [{ type: "box", page: first.page, x0: combs[0].x0, y0: combs[0].y0, x1: end.x1, y1: end.y1, cells: combs.reduce((n, c) => n + c.cells, 0), combs, how: "cell", key: first.targets[0].key }]
    for (const p of row.slice(1)) if (places.includes(p)) places.splice(places.indexOf(p), 1)
  }
  const fieldPlaces = places.slice()

  // "(Participant)" under a line with "Date" beside it is where the participant signs, and "Employee: ____" takes a name.
  const roleLine = (m: Label): Ask | null => {
    const { text } = bare(m.text)
    const role = ROLE_ONLY.test(text) ? roleOf(text) : null
    if (!role) {
      // Any other caption with a line of its own and "Date" next along is a signature too: "Management, as agent for landlord".
      const next = labels.filter((o) => o.line === m.line && o.x0 > m.x1).sort((a, b) => a.x0 - b.x0)[0]
      if (text.length < 3 || text.length > 60 || !next || askOf(next.text, set)?.kinds[0] !== "date" || NO_SIGNER.test(text)) return null
      const line = geo.targets(m)[0]
      if (line?.type !== "line" || line.how !== "above" || line.x1 > next.x0) return null
      const me = detailFor(set, "name").toLowerCase()
      return { kinds: ["signature"], role: me && plain(text).toLowerCase().includes(me) ? { id: "signer", prior: 2 } : namedRole(text), owner: text, date: null, lastFirst: false }
    }
    const lines = geo.targets(m).filter((t) => t.type === "line" && (t.how === "above" || t.how === "inline"))
    const dated = labels.some((o) => o.line.page === m.line.page && Math.abs(o.line.baseline - m.line.baseline) < 4 && o.x0 > m.x1 && askOf(o.text, set)?.kinds[0] === "date")
    const kind = !lines.length ? "" : dated ? "signature" : m.colon && role.prior === 2 && lines[0].type === "line" && lines[0].how === "inline" ? "name" : ""
    return kind ? { kinds: [kind], role, owner: text.replace(/\s+if\b.*$/i, ""), date: null, lastFirst: false } : null
  }
  for (const m0 of labels) {
    if (usedAt.get(m0.line)?.has(m0.start) || geo.isTitle(m0) || geo.continues(m0)) continue
    // The field a label is printed by says itself what goes in it.
    if (byLabel.get(`${m0.line.id}:${m0.start}`)?.some((f) => canWrite(f) && isSaid(f.tip) && f.x0 > m0.x1 - 4)) continue
    let m = m0
    let ask = askOf(m.text, set) || roleLine(m)
    if (!ask || /\b(?:of|and|or|&|\/)$/i.test(bare(m.text).text)) {
      const j = joined(m0, labels)
      const both = j && askOf(j.text, set)
      if (j && both) {
        m = j
        ask = both
        for (const c of cellsOf(j.last)) if (Math.abs(xAtChar(j.last, c.start) - j.x0) < 3) claim(j.last, c.start)
      }
    }
    if (!ask) continue
    const words = bare(m.text).text
    if (/^i$/i.test(words) && !/^\W*I,?\s*$/.test(m.text)) continue
    const parts = ask.kinds.includes("date") ? geo.dateParts(m) : null
    let targets: Target[] = parts ? [parts] : geo.targets(m)
    // Letter boxes on the label's own row are its answer: "3   TIN  ▯▯▯-▯▯▯-▯▯▯".
    const row = combs.filter((z) => z.page === m.line.page && z.y0 < m.line.baseline - 0.2 * m.fs && z.y1 > m.line.baseline - 0.5 * m.fs && z.x0 > m.x1 - 2 && z.x0 < m.x1 + 90).sort((a, b) => a.x0 - b.x0)[0]
    if (row && !geo.inkIn({ page: row.page, x0: m.x1 + 2, x1: row.x0 - 1, y0: m.line.baseline - 0.5 * m.fs, y1: m.line.baseline }).length) targets.unshift(combTarget(combs, row))
    // "position" on its own in a box is the end of a sentence.
    if (/^[a-z]{2}/.test(plain(m.text)) && !m.colon) targets = targets.filter((t) => t.type === "line" && t.how !== "free")
    // "(Signature)" is printed under its line, not before it.
    if (/^\W*\(/.test(m.text) && ask.kinds.some(isSignKind)) targets = targets.filter((t) => t.type !== "line" || t.how !== "free")
    if (NEEDS_BLANK.test(words)) targets = targets.filter((t) => t.type !== "line" || (t.how !== "free" && !(/^(?:x|i)$/i.test(words) && t.x0 > m.x1 + 3 * m.fs)))
    // "Sex  ☐ Male  ☐ Female" is ticked, not typed.
    if (/^(?:sex|civilStatus)$/.test(ask.kinds[0]) && geo.labels[m.line.page].some((o) => OPTION.test(o.text) && o.line.baseline > m.line.baseline - 4 && o.line.baseline < m.line.baseline + 45 && o.x0 > m.x0 - 12 && o.x0 < m.x0 + 320)) continue
    // "Date of birth" over a field for each of the month, the day and the year isn't answered beside itself.
    if (SPLIT.test(ask.kinds[0]) && fields.some((f) => f.page === m.line.page && f.y0 > m.line.baseline - 2 && f.y0 < m.last.baseline + 1.6 * m.fs && f.x0 < m.x1 && f.x1 > m.x0)) targets = targets.filter((t) => t.type !== "line" || t.how !== "free")
    // Words between a line and its caption name who signs there; nothing else has words in between.
    targets = targets.filter((t) => t.type !== "line" || !t.via || ask!.kinds.some(isSignKind))
    const via = targets[0]?.type === "line" ? targets[0].via : undefined
    if (via && !ask.role) ask = { ...ask, role: roleOf(via), owner: via }
    // The form's own field at a spot takes its answer.
    let answered = fieldPlaces.some(
      (p) => p.page === m.line.page && p.ask.kinds.some((k) => ask!.kinds.includes(k)) && p.x0 < m.x1 + 250 && p.x1 > m.x0 - 10 && p.y0 < m.last.baseline + 2.4 * m.fs && roomOf(p.targets[0]).y1 > m.line.baseline - 3 * m.fs
    )
    const mapped: Target[] = []
    for (const whole of targets) {
      // A line or box shared with a field further along ends where the field starts.
      const w = roomOf(whole)
      const wall = Math.min(Infinity, ...fields.filter((f) => f.page === w.page && f.x0 > Math.max(w.x0, m.x1) + 60 && f.x0 < w.x1 && f.x1 > w.x1 - 20 && Math.min(f.y1, w.y1) - Math.max(f.y0, w.y0) > 4).map((f) => f.x0))
      const t = wall < Infinity ? { ...whole, x1: wall - 6 } : whole
      const r = roomOf(t)
      const comb = combs.find((z) => overlapArea(z, r) > 0.3 * Math.min(area(z), area(r)))
      if (comb && fields.some((f) => isSaid(f.tip) && overlapArea(f, comb) > 0.3 * Math.min(area(f), area(comb)))) answered = true
      else if (comb) {
        mapped.push(combTarget(combs, comb))
        continue
      }
      let best: Field | null = null
      let most = 0
      for (const f of fields) {
        if (f.kind === "check" || f.kind === "radio") continue
        const a = overlapArea(f, r)
        if (a > 0.35 * Math.min(area(f), area(r)) && a > most) {
          best = f
          most = a
        }
      }
      if (!best) mapped.push(t)
      else if (!mapped.length) {
        // The field knows what it asks for, or can't be written in.
        if (fieldPlaces.some((p) => p.targets[0].key === "field:" + best!.id) || !canWrite(best) || isSaid(best.tip)) answered = true
        else mapped.push(fieldTarget(best))
      }
    }
    // "Sign" beside "Here" isn't a place to sign.
    if (answered || (!mapped.length && ask.kinds.some(isSignKind))) continue
    claim(m0.line, m0.start)
    const r = mapped[0] && roomOf(mapped[0])
    places.push({
      page: m.line.page,
      x0: Math.min(m.x0, r ? r.x0 : Infinity),
      x1: Math.max(m.x1, r ? r.x1 : 0),
      y0: Math.min(m.line.baseline - m.fs, r ? r.y0 : Infinity),
      y1: m.last.baseline,
      foot: r?.y1,
      ask,
      label: m.text,
      targets: mapped,
      fs: m.fs,
      line: m.line,
    })
  }

  // Rows of character boxes named by the words beside them, such as "Postcode".
  for (const z of combs) {
    const t = combTarget(combs, z)
    const near = nearLabel(layout, z)
    // Words that already name another place don't name this one too, and a column of dates is a list.
    if (!near || near.under || places.some((p) => p.line === near.line && p.targets.length && Math.abs(p.x0 - near.x0) < 4)) continue
    if (combs.some((o) => o !== z && o.page === z.page && Math.abs(o.x0 - z.x0) < 2 && Math.abs(o.x1 - z.x1) < 2 && Math.abs(o.y0 - z.y0) < 40)) continue
    const ask = z.label && !places.some((p) => p.targets.some((o) => overlapArea(roomOf(o), t) > 0.3 * area(t))) ? askOf(z.label, set) : null
    if (ask && !ask.kinds.some(isSignKind)) places.push({ page: z.page, x0: z.x0, x1: z.x1, y0: z.y0, y1: z.y1 - 3, ask, label: z.label, targets: [t], fs: set.style.size })
  }

  // "Parent or guardian sign here   X ______": the X marks the place, the words before it say whose.
  for (const x of places.filter((p) => p.ask.kinds[0] === "signature" && /^\W*x\W*$/i.test(p.label))) {
    const i = places.findIndex((p) => p !== x && p.page === x.page && p.ask.kinds[0] === "signature" && Math.abs(p.y1 - x.y1) < 14 && p.x0 < x.x0)
    if (i < 0) continue
    x.ask = { ...x.ask, role: x.ask.role || places[i].ask.role }
    x.y1 = places[i].y1
    places.splice(i, 1)
  }

  // "Name (Last name) (First name)" and "Home address (Unit) (Street) (City)" head a row of captions, each
  // with room of its own: the whole answer goes nowhere.
  const heading: Place[] = []
  for (let i = places.length - 1; i >= 0; i--) if (headsCaptions(places[i], labels, set)) heading.push(...places.splice(i, 1))

  // Three or more fields asking for the same thing down a column are a list of other people or things.
  const stacked = (p: Place) => {
    const like = places.filter((o) => o.targets[0]?.type === "field" && o.page === p.page && o.ask.kinds[0] === p.ask.kinds[0] && Math.abs(o.x0 - p.x0) < 4 && Math.abs(o.x1 - p.x1) < 4).sort((a, b) => a.y0 - b.y0)
    // Unless each row has a signature for someone of their own.
    if (like.filter((o) => places.some((q) => q.page === o.page && q.ask.role && isSignKind(q.ask.kinds[0]) && Math.abs(q.y1 - o.y1) < 14)).length > 1) return false
    const at = like.indexOf(p)
    let from = at
    let to = at
    while (from > 0 && like[from].y0 - like[from - 1].y0 < 40) from--
    while (to < like.length - 1 && like[to + 1].y0 - like[to].y0 < 40) to++
    return to - from >= 2
  }
  const lists = new Set(places.filter((p) => p.targets[0]?.type === "field" && stacked(p)))
  for (const p of places) {
    const on = geo.labels[p.page]
    const by = (o: Place, far: number) => o !== p && o.page === p.page && Math.abs(o.y1 - p.y1) < far
    const signs = p.ask.kinds.some(isSignKind)
    const t = p.targets[0]
    // The same words three times down the page are for three people, unless each has a signature by it.
    const own = p.line && on.find((m) => m.line === p.line && m.text === p.label)
    const rows = own ? on.filter((m) => m.text === own.text && Math.abs(m.x0 - own.x0) < 4).map((m) => m.line.baseline) : []
    const gaps = rows.slice(1).map((y, i) => y - rows[i])
    if (own && !signs && p.ask.kinds[0] !== "date" && gaps.length > 1 && Math.max(...gaps) < 1.4 * Math.min(...gaps) && !places.some((o) => by(o, 40) && o.ask.kinds.some(isSignKind))) lists.add(p)
    // "Name at birth if different" at the start of the row.
    const other = /name$|^middleInitial$/i.test(p.ask.kinds[0]) ? OTHER_NAME : /^(?:address|street)$/.test(p.ask.kinds[0]) ? /^\W*(?:foreign|previous|former)\b/i : null
    if (other && on.some((m) => m.x1 < p.x0 + 6 && m.line.baseline > p.y0 - 14 && m.line.baseline < (p.foot || p.y1) + 6 && other.test(m.text))) lists.add(p)
    // A pet's name, and "Title" between surname and first names, which is Mr or Ms.
    const list = (re: RegExp, far: number) => !!own && on.some((m) => re.test(m.text) && Math.abs(m.x0 - own.x0) < 6 && Math.abs(m.line.baseline - own.line.baseline) < far)
    const at = near.get(t?.type === "field" ? t.field : fields[0])
    const word = own?.text || at?.text || ""
    if (p.ask.kinds[0] === "name" && list(/^\W*(?:breed|species|serial|model|make)\b/i, 50)) lists.add(p)
    if (/^\W*title\W*$/i.test(word) && on.some((m) => /^\W*(?:surname|last\s+name|family\s+name|first\s+names?|forenames?|other\s+names?)\b/i.test(m.text) && Math.abs(m.x0 - (own?.x0 ?? at?.x0 ?? 0)) < 6 && Math.abs(m.line.baseline - p.y1) < 120)) lists.add(p)
    // The job applied for isn't the one the signer has.
    if (p.ask.kinds[0] === "jobTitle" && on.some((m) => /\b(?:appl(?:ied|ying)\s+for|desired|vacancy)\b/i.test(m.text) && !/\?/.test(m.text) && m.line.baseline > p.y1 - 50 && m.line.baseline < p.y1 + 4 && m.x0 < p.x0 + 60)) lists.add(p)
    // The date of a signature this can't place is left for whoever signs there, by hand.
    if (own && p.ask.kinds[0] === "date" && on.some((m) => m.line === own.line && m.x1 < own.x0 && /\bsign(?:ature|ed)\b/i.test(m.text) && !/\bdate\b/i.test(m.text) && !places.some((o) => o.line === m.line && o.label === m.text))) lists.add(p)
    // "Date   Time" is when something else happens.
    if (own && p.ask.kinds[0] === "date" && !p.ask.role && on.some((m) => m.line === own.line && m.x0 > own.x1 && /^\W*time\b/i.test(m.text))) lists.add(p)
    if (signs && SIGN_HERE.test(p.label) && places.some((o) => by(o, 80) && o.x0 > p.x0 && o.ask.kinds.some(isSignKind) && !SIGN_HERE.test(o.label))) lists.add(p)
    // The first row of a table: fields with nothing to tell them apart, one right under the other.
    if (t?.type === "field" && !isSaid(t.field.tip) && !signs) {
      let last = t.field
      let rows = 1
      for (const f of fields) if (f.page === p.page && !isSaid(f.tip) && Math.abs(f.x0 - last.x0) < 1.5 && Math.abs(f.x1 - last.x1) < 1.5 && f.y0 > last.y0 + 2 && f.y0 - last.y1 < 5 && (!near.get(f) || near.get(f)!.line === near.get(t.field)?.line)) [last, rows] = [f, rows + 1]
      if (rows > 2) lists.add(p)
    }
  }
  // Two lines for one address: it goes on the first.
  for (const p of places) if (/^(?:address|street|email)$/.test(p.ask.kinds[0]) && p.targets[0]?.type === "field" && places.some((o) => o !== p && o.targets[0]?.type === "field" && o.page === p.page && o.ask.kinds[0] === p.ask.kinds[0] && Math.abs(o.x0 - p.x0) < 4 && p.y0 > o.y0 && p.y0 - roomOf(o.targets[0]).y1 < 6)) lists.add(p)
  for (let i = places.length - 1; i >= 0; i--) if (lists.has(places[i])) places.splice(i, 1)
  // "Day  Month  Year" over a date's boxes, or "MM/DD/YY" under its line, says how to write it.
  for (const p of places) {
    if (!/^(?:date|birthDate)$/.test(p.ask.kinds[0]) || p.ask.date || !p.targets.length) continue
    const r = roomOf(p.targets[0])
    for (const L of layout.lines) {
      if (L.page !== r.page || L.baseline < r.y0 - 14 || L.baseline > r.y1 + 14) continue
      const hint = dateHint(cellsOf(L).filter((c) => xAtChar(L, c.start) > r.x0 - 6 && xAtChar(L, c.end) < r.x1 + 24).map((c) => c.text).join(" / "))
      if (hint) p.ask = { ...p.ask, date: hint }
    }
  }
  const heads: Head[] = []
  const prints: Print[] = []
  // Where the next numbered line at the same left edge starts.
  // "5a. Last name" is still part of "5. Authorized individual".
  const nextNumber = (L: Line, x0: number) => layout.lines.find((o) => o.page === L.page && o.baseline > L.baseline + 2 && Math.abs(o.segs[0].x - x0) < 6 && /^\s*\d{1,2}(?:\.\d{1,2}|[a-z])?\.?\s+[A-Z(]/.test(o.text) && !(/^\s*\d{1,2}[a-z]/.test(o.text) && numberOf(o.text) === numberOf(L.text)))?.baseline ?? Infinity
  const signRows = places.filter((p) => p.ask.kinds.some(isSignKind))
  /** How far across a section's title reaches, or null for other words: a title has a strip or a row of a table to itself. */
  const titleOver = (L: Line, row: Cell[], c: Cell, box: Rect, bars: Rect[]): [number, number] | null => {
    if (!row.every((o) => o === c || (o.start < c.start && PART.test(o.text)))) {
      // Two columns can each have a title on one line.
      if (row.length > 3) return null
    } else {
      const strip = bars.find((d) => overlapArea(d, box) > 0.5 * area(box))
      if (strip) return [strip.x0, strip.x1]
    }
    const cell = geo.cellAround(L.page, box.x0 + 1, L.baseline - L.fs * 0.3)
    if (!cell || cell.y1 - cell.y0 > 2.4 * L.fs || cell.x1 - cell.x0 < 0.35 * layout.pages[L.page].w) return null
    const [lead, trail] = [box.x0 - cell.x0, cell.x1 - box.x1]
    return lead > 24 && Math.abs(lead - trail) < 0.25 * (cell.x1 - cell.x0) && geo.inkIn(cell).every((k) => k.x0 > box.x0 - 2 && k.x1 < box.x1 + 2) ? [cell.x0, cell.x1] : null
  }
  const strips = [...layout.dark, ...layout.band].filter((d) => d.x1 - d.x0 > 0.4 * layout.pages[d.page].w)
  // "24 Spouse name" over "Last name   First name" says whose those are.
  for (const p of heading) if (p.ask.role) heads.push({ ...rectOnly(p), role: p.ask.role, text: p.label, wide: false, blank: false, until: /^\d/.test(p.label) ? nextNumber(p.line!, p.x0) : undefined })
  for (const L of layout.lines) {
    const bars = strips.filter((d) => d.page === L.page && d.y1 - d.y0 < 2.6 * L.fs)
    const row = cellsOf(L)
    for (const [i, c] of row.entries()) {
      const x0 = xAtChar(L, c.start)
      const x1 = xAtChar(L, c.end)
      const box = { page: L.page, x0, x1, y0: L.baseline - L.fs, y1: L.baseline }
      const over = titleOver(L, row, c, box, bars)
      const at = places.findIndex((p) => p.line === L && p.x0 < x0 + 1 && p.x1 > x0 && p.label === c.text)
      // "2   Representative(s) must sign", with its number apart.
      const number = i > 0 && /^\d{1,2}[a-z]?\.?$/.test(row[i - 1].text) ? row[i - 1] : null
      const said = number ? `${number.text} ${c.text}` : c.text
      // "Number of / employees" is one caption, and "For official use only / This form is not for sale" a notice.
      const own = geo.labels[L.page].find((m) => m.line === L && m.start === c.start)
      const notice = layout.lines.some((o) => o.page === L.page && Math.abs(o.baseline - L.baseline) < 2.4 * L.fs && /\bnot\s+for\s+sale\b/i.test(o.text))
      const h = (own && geo.continues(own)) || notice ? null : headingOf(said)
      if (h) {
        const blank = !over && (layout.h.some((r) => r.page === L.page && Math.abs(r.y - L.baseline) < L.fs * 0.6 && r.x0 >= x1 - 4 && r.x0 < x1 + L.fs * 3) || fields.some((f) => f.page === L.page && f.y0 < L.baseline && f.y1 > L.baseline - L.fs * 0.6 && f.x0 >= x1 - 4 && f.x0 < x1 + L.fs * 3))
        const plainHead = at < 0 || (!blank && places[at].targets.every((t) => (t.type === "line" && t.how === "free") || (t.type === "box" && signRows.some((p) => p !== places[at] && !p.ask.role && p.page === t.page && p.y1 > t.y0 && p.y1 < t.y1 + p.fs * 2 && p.x0 >= t.x0 - 4 && p.x0 < t.x1))) && signRows.some((p) => p.page === L.page && p.y1 > L.baseline && p.y1 < L.baseline + 150 && p.x0 < x1 + 100 && p.x1 > x0))
        if (plainHead) {
          if (at >= 0) places.splice(at, 1)
          const cell = geo.cellAround(L.page, x0 + 1, L.baseline - L.fs * 0.3)
          const narrow = !!cell && cell.x1 - cell.x0 < 0.6 * layout.pages[L.page].w
          const beside = cell && narrow && cell.y1 - cell.y0 < 3.5 * L.fs ? geo.cellAround(L.page, cell.x1 + 3, L.baseline - L.fs * 0.3) : null
          heads.push({
            ...box,
            role: h.role,
            text: c.text,
            until: /^\d/.test(said) ? nextNumber(L, number ? xAtChar(L, number.start) : x0) : undefined,
            wide: h.wide || !!over,
            over,
            part: /^\W*(?:part|section)\b/i.test(c.text),
            blank,
            row: !!cell && !!beside && Math.abs(beside.y0 - cell.y0) < 3 && Math.abs(beside.y1 - cell.y1) < 3 && beside.x1 - beside.x0 > cell.x1 - cell.x0,
            within: cell && narrow && cell.y1 - L.baseline > 1.6 * L.fs ? cell : null,
          })
          continue
        }
      }
      if (at < 0) prints.push({ ...box, text: c.text, prose: c.text.length > 60, over: over && !/^\d/.test(c.text) && !askOf(c.text, set) ? over : PART.test(c.text) ? [0, layout.pages[L.page].w] : null, part: /^\W*(?:part|section)\b/i.test(c.text) })
    }
  }
  // "1c. Previous name" over "Last name", and a section on previous jobs or loans, aren't about the signer today.
  const items = (t: string) => /(?:^|\.\s)\W*(\d{1,2}[a-z])\b/i.exec(t)?.[1].toLowerCase()
  for (let i = places.length - 1; i >= 0; i--) {
    const p = places[i]
    if (!/^(?:name|firstName|middleName|middleInitial|lastName|address|street|company|jobTitle|phone)$/.test(p.ask.kinds[0])) continue
    const bar = prints.filter((b) => b.over && b.page === p.page && b.y1 < p.y1 && p.x0 > b.over[0] - 4 && p.x0 < b.over[1]).sort((a, b) => b.y1 - a.y1)[0]
    const no = items(p.label)
    const over = no && /name|initial/i.test(p.ask.kinds[0]) && geo.labels[p.page].some((m) => items(m.text) === no && OTHER_NAME.test(m.text) && m.line.baseline < p.y1)
    if (over || (bar && PAST.test(bar.text))) places.splice(i, 1)
  }
  return { places, heads, prints }
}

/** The middle of a page that has the same form twice, side by side, to be cut in two. */
function twiceAcross(layout: Layout): Map<number, number> {
  const out = new Map<number, number>()
  layout.pages.forEach((p, page) => {
    if (p.w <= p.h) return
    const all = Geometry.of(layout).labels[page]
    const left = all.filter((m) => m.x0 < p.w / 2)
    const twins = left.filter((m) => all.some((o) => o.text === m.text && Math.abs(o.line.baseline - m.line.baseline) < 2 && Math.abs(o.x0 - m.x0 - p.w / 2) < 0.06 * p.w))
    if (left.length > 9 && twins.length > 0.8 * left.length) out.set(page, p.w / 2)
  })
  return out
}

export type FillPlan = {
  places: Place[]
  parties: Parties
  /** Which target each place takes, so two never take the same one. */
  at: Map<Place, Target>
  /** Where the words for an address are printed, with the place they ask for when it's one this can fill. */
  addresses: { page: number; x0: number; y1: number; no: string; past: boolean; place: Place | null }[]
}

const plans = new WeakMap<Layout, { set: SigSet; fields: Field[]; chosen: string | null; plan: FillPlan }>()
/**
 * What Smart Fill would fill in a document, and whose each place is. `chosen` is the side the person said
 * they sign for. Worked out once per document, set and side.
 */
export function planFill(layout: Layout, fields: Field[], set: SigSet, chosen: string | null = null): FillPlan {
  const hit = plans.get(layout)
  if (hit && hit.set === set && (hit.fields === fields || !(hit.fields.length + fields.length)) && hit.chosen === chosen) return hit.plan
  const { places, heads, prints } = readPlaces(layout, fields, set)
  const known = [detailFor(set, "name"), detailFor(set, "company")].map((s) => plain(s).toLowerCase()).filter((s) => s.length > 3)
  const parties = partiesOf(places, heads, prints, { halves: twiceAcross(layout), mine: (t) => known.some((k) => plain(t).toLowerCase().includes(k)), chosen, usual: set.sides })

  // The surest places choose first. Someone else's place keeps its spot too, so nothing of the signer's lands there.
  const rank = (t?: Target) => (!t ? 9 : t.type === "field" ? 0 : t.how === "inline" ? 1 : t.how === "cell" ? 2 : t.how === "above" ? 3 : t.how === "below" ? 4 : 5)
  const at = new Map<Place, Target>()
  const taken: Target[] = []
  const clash = (t: Target) => taken.some((o) => o.key === t.key || overlapArea(roomOf(o), roomOf(t)) > 0.35 * Math.min(area(roomOf(o)), area(roomOf(t))))
  for (const p of [...places].sort((a, b) => rank(a.targets[0]) - rank(b.targets[0]))) {
    const t = p.targets.find((x) => !clash(x))
    if (!t) continue
    at.set(p, t)
    taken.push(t)
  }
  const addresses = labelsOf(layout)
    .filter((m) => /\baddress\b|\bstreet\b/i.test(m.text.slice(0, 48)) && !/e-?mail/i.test(m.text))
    .map((m) => {
      const [x0, y1] = [m.x0, m.line.baseline]
      const by = places.filter((p) => p.page === m.line.page && /^(?:address|street)$/.test(p.ask.kinds.find((k) => k !== "name") || "") && Math.max(p.y1, (p.foot || 0) + 6) > y1 - 8 && p.y1 < y1 + 28 && p.x0 < m.x1 + 40 && p.x1 > x0 - 4)
      return { page: m.line.page, x0, y1, no: numberOf(m.text), past: /\b(?:previous|former|prior|old|last|employer|business)\b/i.test(m.text), place: by.sort((a, b) => Math.abs(a.y1 - y1) - Math.abs(b.y1 - y1) || Math.abs(a.x0 - x0) - Math.abs(b.x0 - x0))[0] || null }
    })
  const plan = { places, parties, at, addresses }
  plans.set(layout, { set, fields, chosen, plan })
  return plan
}

/** Places that belong to someone else, so nothing offers them to the signer. */
export function othersRooms(plan: FillPlan): Rect[] {
  const out: Rect[] = []
  for (const p of plan.places) {
    const t = plan.at.get(p)
    if (t && !plan.parties.mine.has(p)) out.push(roomOf(t))
  }
  return out
}

/**
 * Turns a plan into items to add, skipping places that already hold something. A place someone filled is
 * done, so running Smart Fill again adds nothing. `cleared` names the fields whose own value the person removed,
 * and `only` picks some of the places. `lacks` are the empty ones that ask for a detail the set doesn't have.
 */
export function fillPlaces(
  plan: FillPlan,
  layout: Layout,
  set: SigSet,
  existing: Anno[],
  fields: Field[] = [],
  cleared: string[] = [],
  only: (p: Place) => boolean = () => true
): { items: NewAnno[]; places: Place[]; lacks: Place[] } {
  const P = makePlacer(layout, layout.pages, set, existing)
  const hidden = hiddenFields(fields, existing.map(rectOf), cleared)
  const showsValue = (f: Field) => !!(f.value || f.on) && !hidden.has(f.id)
  // A field that already holds a value is never written over.
  for (const f of fields) if (showsValue(f)) P.add({ type: "mark", kind: "check", page: f.page, x: f.x0, y: f.y0, w: f.x1 - f.x0, h: f.y1 - f.y0, color: "" })
  const old = existing.map(rectOf)
  const done = (t: Target) => {
    const r = roomOf(t)
    const y0 = t.type === "line" ? r.y0 - 8 : r.y0
    const y1 = t.type === "line" ? r.y1 + 8 : r.y1
    return old.some((a) => a.page === r.page && (a.x0 + a.x1) / 2 > r.x0 - 4 && (a.x0 + a.x1) / 2 < r.x1 + 4 && (a.y0 + a.y1) / 2 > y0 && (a.y0 + a.y1) / 2 < y1)
  }
  const claimed = new Set([...plan.at.values()].map((t) => t.key))
  const items: NewAnno[] = []
  const places: Place[] = []
  const lacks: Place[] = []

  /** Today's date, in figures where there's no room to write it out. */
  const dateFor = (p: Place, t: Target) => {
    const long = detailFor(set, "date", p.ask)
    const size = clamp(p.fs, 8, set.style.size)
    return textWidth(long, size, set.style) <= t.x1 - t.x0 - 4 ? long : datePieces(p.ask.date?.order || dateOrder(set)).join(set.dateFormat === "iso" ? "-" : "/")
  }

  /** The room for the month, the day and the year in a box with its two slashes already drawn. */
  const slashed = (t: BoxTarget) => {
    const [a, b, more] = layout.slash.filter((s) => s.page === t.page && s.x0 > t.x0 && s.x1 < t.x1 && s.y0 > t.y0 - 2 && s.y1 < t.y1 + 2).sort((p, q) => p.x0 - q.x0)
    return a && b && !more ? [{ x0: t.x0, x1: a.x0 }, { x0: a.x1, x1: b.x0 }, { x0: b.x1, x1: t.x1 }] : undefined
  }

  const write = (p: Place, t: Target): NewAnno[] | null => {
    const { ask } = p
    const kinds = ask.kinds.filter((k) => canFill(set, k))
    if (!kinds.length || kinds[0] !== ask.kinds[0]) return null
    if (t.type === "field" && t.field.kind === "signature" && !isSignKind(kinds[0])) return null
    const value = (k: string) => (k === "address" ? addressFor(p) : detailFor(set, k, ask))

    if (t.type === "line" && t.parts && kinds.length === 1 && /^(?:ssn|tin|ein|phone|fax)$/.test(kinds[0])) {
      const digits = value(kinds[0]).replace(/\D/g, "")
      const sizes = digits.length === 9 && t.parts.length === 3 ? [3, 2, 4] : digits.length === 9 && t.parts.length === 2 ? [2, 7] : digits.length === 10 && t.parts.length === 3 ? [3, 3, 4] : null
      if (!sizes) return null
      let from = 0
      const out = t.parts.map((c, i) => P.text(digits.slice(from, (from += sizes[i])), { ...t, ...c, parts: undefined, align: "center" }, p.fs, p.line))
      return out.every((x) => !!x) ? (out as NewAnno[]) : null
    }
    const parts = t.type === "line" ? t.parts : t.type === "box" && /^(?:date|birthDate)$/.test(kinds[0]) ? slashed(t) : undefined
    const day = parts && kinds.length === 1 ? (kinds[0] === "date" ? new Date() : readDate(value(kinds[0]), dateOrder(set))) : null
    if (parts && day) {
      const pieces = datePieces(ask.date?.order || dateOrder(set), ask.date?.year, day)
      const y = t.type === "line" ? t.y : (t.y0 + t.y1) / 2 + 0.5 * clamp(p.fs, 8, 14)
      const out = parts.map((c, i) => P.text(pieces[i], { type: "line", page: t.page, y, ...c, align: "center", key: t.key }, p.fs, p.line))
      return out.every((x) => !!x) ? (out as NewAnno[]) : null
    }
    const cells = t.type === "field" ? t.field.cells : t.type === "box" ? t.cells || 0 : 0
    if (cells > 1) {
      const rows = t.type === "box" && t.combs ? t.combs : [{ ...t, cells }]
      const texts = kinds.length === 1 && !isSignKind(kinds[0]) ? forCells(value(kinds[0]), kinds[0], rows.map((r) => r.cells), set, ask) : null
      const out = texts?.flatMap((text, i) => (text ? [P.text(text, t.type === "box" ? { ...t, ...rows[i] } : t, p.fs, p.line)] : []))
      return out?.length && out.every((x) => !!x) ? (out as NewAnno[]) : null
    }

    // Two answers on one place ("Signature/Date", "Printed name/Date"): the date goes at the right end.
    const dated = kinds.length > 1 && kinds.includes("date") && t.x1 - t.x0 > 180
    const [left, right] = dated ? [{ ...t, x1: t.x0 + (t.x1 - t.x0) * 0.66 }, { ...t, x0: t.x0 + (t.x1 - t.x0) * 0.7 }] : [t, t]
    const main = dated || isSignKind(kinds[0]) ? kinds.filter((k) => k !== "date") : kinds
    const out: NewAnno[] = []
    if (!main.length) return null
    if (main[0] === "signatureOverName" && t.type !== "field") {
      const text = [value("name"), ...kinds.filter((k) => k !== "signatureOverName" && k !== "date").map(value)].filter(Boolean).join(", ")
      const name = text ? P.text(text, left, p.fs, p.line) : null
      if (text && !name) return null
      if (name) {
        out.push(name)
        const mid = name.y + baselineRatio(name) * name.size - 0.35 * name.size
        const s = P.sig("signature", left, { x: name.x, w: textWidth(text, name.size, name), mid })
        if (s) out.push(s)
      } else {
        const s = P.sig("signature", left)
        if (!s) return null
        out.push(s)
      }
    } else if (isSignKind(main[0])) {
      const s = P.sig(main[0] === "initials" ? "initials" : "signature", left)
      if (!s) return null
      out.push(s)
    } else {
      // An answer in parts is whole or not at all, except a name with a title nobody saved, or a city with no state.
      if (kinds.length < ask.kinds.length && !/^(?:name|firstName|city)$/.test(ask.kinds[0])) return null
      const text = main.length === 1 && main[0] === "date" ? dateFor(p, left) : joinAnswers(main, value)
      const item = P.text(text, left, p.fs, p.line)
      if (!item) return null
      out.push(item)
    }
    if (dated) {
      const d = P.text(dateFor(p, right), right, p.fs, p.line)
      if (d) out.push(d)
    }
    return out
  }

  const all = plan.places.filter((p) => plan.parties.mine.has(p) && plan.at.has(p))
  // With one number and a place for each of "Mobile" and "Telephone", it goes under Mobile.
  const isMobile = (p: Place) => /\b(?:mobile|cell)/i.test(p.label)
  // Under "Previous address" and the like, the street isn't today's.
  const past = (p: Place) => /^(?:address|street)$/.test(p.ask.kinds[0]) && !!plan.addresses.filter((a) => a.page === p.page && a.y1 < p.y1 - 4 && a.y1 > p.y1 - 34 && a.x0 < p.x0 + 40).sort((a, b) => b.y1 - a.y1)[0]?.past
  // With a place for the home address too, "Business address" isn't the one address the set has. So for phones.
  const WORK = /\b(?:business|work|office|company)\b/i
  // "7h. Telephone" is the one of "7c. Business address".
  const atWork = (p: Place) => WORK.test(p.label) || (!!numberOf(p.label) && plan.places.some((o) => o.page === p.page && numberOf(o.label) === numberOf(p.label) && !!sort(o) && WORK.test(o.label)))
  const sort = (p: Place) => (/^(?:address|street)$/.test(p.ask.kinds[0]) ? "address" : p.ask.kinds[0] === "phone" ? "phone" : "")
  // Beside "3. Current address", the plain "Street address" of item 5 is somebody else's.
  const NOW = /\b(?:current|present|home|your)\b/i
  const apart = (p: Place, o: Place) => sort(p) === "address" && !!numberOf(p.label) && !!numberOf(o.label) && numberOf(p.label) !== numberOf(o.label) && NOW.test(o.label) && !/\b(?:current|present|home|your|mailing|postal|permanent|residen\w+)\b/i.test(p.label)
  const elsewhere = (p: Place) => !!sort(p) && all.some((o) => sort(o) === sort(p) && ((atWork(p) && !atWork(o)) || apart(p, o)))
  const mine = all.filter((p) => !past(p) && !elsewhere(p)).filter((p) => p.ask.kinds[0] !== "phone" || isMobile(p) || !all.some((o) => o.ask.kinds[0] === "phone" && o.page === p.page && Math.abs(o.y1 - p.y1) < 60 && isMobile(o)))
  // With a place for the city by it, "Address" takes the street only, and with one for the postcode all but that.
  const beside = (p: Place, kind: string) => mine.some((o) => o !== p && o.page === p.page && o.y1 > p.y1 - 6 && o.y1 < p.y1 + 70 && o.ask.kinds[0] === kind)
  const addressFor = (p: Place) => {
    const { street, city, state, zip, country } = splitAddress(detailFor(set, "address"))
    if (street && beside(p, "city")) return street
    if (street && zip && beside(p, "zip")) return [street, city, state, country].filter((s) => s).join(", ")
    return detailFor(set, "address")
  }
  // A city or postcode goes with an address that is the signer's. By an address that isn't filled, such as
  // "Mailing address (if different)", or on its own, as in "State of incorporation", it stays empty.
  const ofAddress = (p: Place) => {
    if (!/^(?:city|state|zip|country)$/.test(p.ask.kinds[0]) || set.details.some((d) => conceptOf(d.key) === p.ask.kinds[0] && d.value.trim())) return true
    const near = plan.addresses.filter((a) => a.page === p.page && a.y1 < p.y1 + 6 && a.y1 > p.y1 - 70).sort((a, b) => b.y1 - a.y1 || Math.abs(a.x0 - p.x0) - Math.abs(b.x0 - p.x0))
    const beside = near.filter((a) => Math.abs(a.y1 - near[0].y1) < 6)
    // "9c. City" goes with "9b. Street address", whatever is on its row.
    const no = numberOf(p.label)
    const own = near.find((a) => no && a.no === no) || beside.filter((a) => a.x0 < p.x0 + 12).sort((a, b) => b.x0 - a.x0)[0] || beside[0]
    return !!own?.place && mine.includes(own.place)
  }
  // Typed values first; signatures then fit the space around them.
  for (const p of [...mine.filter((p) => !isSignKind(p.ask.kinds[0]) && ofAddress(p)), ...mine.filter((p) => isSignKind(p.ask.kinds[0]))]) {
    const first = plan.at.get(p)!
    if (!only(p) || done(first) || (first.type === "field" && showsValue(first.field))) continue
    if (!canFill(set, p.ask.kinds[0])) {
      lacks.push(p)
      continue
    }
    for (const t of [first, ...p.targets.filter((x) => x !== first && !claimed.has(x.key) && x.type !== "field")]) {
      if (t !== first && done(t)) break
      const made = write(p, t)
      if (!made) continue
      claimed.add(t.key)
      made.forEach(P.add)
      items.push(...made)
      places.push(p)
      break
    }
  }
  return { items, places, lacks }
}

// ---------- Blanks still empty ----------

/**
 * An empty place to fill: a form field, a line to write on, the room left in a labelled box, or a
 * row of character boxes. This is the shape every feature that works with blanks builds on
 * (Still blank, click-to-fill, Smart Fill, Tab through blanks, snapping):
 * - `useBlanks(tab)` in state/blanks.ts lists the blanks still empty, fields included, in reading order.
 * - `fillBlank(tabId, blank, what)` in state/docs.ts fills one the way Smart Fill would and returns the new item's id.
 * - `placeInBlank` below is the one placement implementation behind both.
 * - `blankAt(blanks, page, x, y, slack)` finds the blank at or near a page point.
 * - `listedBlanks(blanks)` is what Still blank shows and counts: no checkboxes, one row per radio group.
 */
export type Blank = {
  /** Stable for the same pages across reloads, so a dismissal ("Not a blank") can be saved with the document. */
  id: string
  /** The place, in PDF points from the page's top-left as shown. */
  page: number
  x0: number
  x1: number
  y0: number
  y1: number
  /** What it asks for, such as "Full name". Empty for a field with no name and no printed label. */
  label: string
  /** A detected line or box is "text" unless it is clearly a tick box. */
  kind: "text" | "check" | "radio" | "choice" | "signature"
  source: "field" | "drawn"
  /** Character boxes: how many, when the blank is a row of one-letter cells. */
  cells?: number
  /** A drawn line to write on: its y. Text sits on it. */
  line?: number
  /**
   * The form field, for a field blank: its full name (`field.name`, shared by a radio group's
   * options, which tell apart by `field.option`), `options` for a list, `multiline`, `value`.
   */
  field?: Field
}

const layouts = new WeakMap<PageInfo[], Promise<Layout>>()
/** A document's layout, read once and shared by Smart Fill and the "Still blank" list. */
export function layoutOf(pages: PageInfo[]) {
  let p = layouts.get(pages)
  if (!p) {
    p = collectLayout(pages)
    p.then((l) => laidOut.set(pages, l)).catch(() => layouts.delete(pages))
    layouts.set(pages, p)
  }
  return p
}

const laidOut = new WeakMap<PageInfo[], Layout>()
/** The layout, if it has been read already. */
export const layoutNow = (pages: PageInfo[]) => laidOut.get(pages) || null

const cleanLabel = (s: string) =>
  s
    .replace(/[_…·]{2,}|\.{3,}/g, " ")
    .replace(/\s+/g, " ")
    .replace(/[\s:]+$/, "")
    .replace(/^\(?\d{1,2}[.)]\s+/, "") // "1. Name of employee"
    .trim()
    .slice(0, 60)

const MAX_LABEL = 48 // longer text is a sentence, not a label

/**
 * What a line asks for: the label before it on its row, else the caption under it, or the label over it
 * in forms that put labels first.
 */
function lineLabel(layout: Layout, r: HRule): string | null {
  const geo = Geometry.of(layout)
  let before: string | null = null
  let under: Label | null = null
  let best = 0
  for (const m of geo.labels[r.page]) {
    const { fs } = m
    const { baseline } = m.line
    if (m.text.length > MAX_LABEL) continue
    if (Math.abs(baseline - r.y) <= 0.75 * fs) {
      // The nearest words before the blank, however far: nothing else is printed in between.
      if (m.x1 <= r.x0 + 3 && geo.rightStop(m.line, m.x1) >= r.x0 - 1) before = cleanLabel(m.text)
    } else if (baseline > r.y + 2 && baseline <= r.y + Math.max(16, 1.9 * fs)) {
      const overlap = Math.min(r.x1, m.x1) - Math.max(r.x0, m.x0)
      if (overlap > best) {
        best = overlap
        under = m
      }
    }
  }
  const over = geo.labelOver(r)
  if (!before && over && (!under || geo.labelsFirst(r))) return cleanLabel(over.text)
  // A drawn line over a heading or across the page is decoration.
  if (under && r.src === "drawn" && !before) {
    if (under.fs > geo.bodySize(r.page) * 1.3 || r.x1 - r.x0 > geo.pages[r.page].w * 0.62) return null
    // A short rule over a small number is a footnote's.
    if (/^\W*\d{1,2}\s?\w/.test(under.text) && under.x0 - r.x0 < 6 && /[a-z]{3}.* .* /.test(under.line.text)) return null
  }
  const u = under && cleanLabel(under.text)
  // "By: ______" over "Signature" is better named by the caption.
  if (before && u && before.length <= 4) return u
  return before || u || null
}

type Found = Rect & { label: string; cells?: number }
type Candidates = { lines: { r: HRule; label: string }[]; boxes: Found[]; combs: (Found & { cells: number })[] }
const candidates = new WeakMap<Layout, Candidates>()

/**
 * Every labelled line and box on the pages, filled or not. It depends only on the PDF, so it is
 * worked out once per document; each edit then only checks what covers what.
 */
function blankCandidates(layout: Layout): Candidates {
  const cached = candidates.get(layout)
  if (cached) return cached
  const geo = Geometry.of(layout)
  const lines: { r: HRule; label: string }[] = []
  for (const r of geo.h.flat()) {
    const pg = layout.pages[r.page]
    if (r.x1 - r.x0 < 36 || r.x1 - r.x0 > pg.w * 0.85) continue
    if (r.thick || geo.attached(r) || geo.leads(r)) continue
    if (geo.inkIn({ page: r.page, x0: r.x0 + 2, x1: r.x1 - 2, y0: r.y - 9, y1: r.y - 0.5 }).length) continue
    if (geo.onDark({ page: r.page, x0: r.x0, x1: r.x1, y0: r.y - 9, y1: r.y - 1 })) continue
    const label = lineLabel(layout, r)
    if (label) lines.push({ r, label })
  }
  const boxes: Found[] = []
  // Boxes and table cells, found the way Smart Fill finds them: the empty cells beside a label, the room
  // under or after a label inside its box, an empty box just under a label, or a column under its heading.
  const seen = new Set<string>()
  const add = (z: Rect, label: string) => {
    const key = `${z.page}:${Math.round(z.x0)}:${Math.round(z.y0)}`
    if (seen.has(key) || geo.onDark(z)) return
    seen.add(key)
    boxes.push({ page: z.page, x0: z.x0, y0: z.y0, x1: z.x1, y1: z.y1, label: cleanLabel(label) })
  }
  const empty = (z: Rect) => !geo.inkIn(z).length
  for (const m of labelsOf(layout)) {
    const { fs } = m
    const { page, baseline: b } = m.line
    if (m.text.length > MAX_LABEL || (/[.!?]$/.test(m.text) && m.text.split(" ").length > 3)) continue
    if (geo.onDark({ page, x0: m.x0, x1: m.x1, y0: b - 0.7 * fs, y1: b }) || (!m.colon && geo.onBand(m))) continue
    const cell = geo.cellOf(m)
    const under = geo.boxUnder(m)
    if (under) add(under, m.text)
    if (cell && under && overlapArea(cell, under) > 0.5 * area(under)) continue
    if (cell) {
      const own = geo.roomIn(cell, m)
      if (own.length && own[0].y0 > b) {
        add(own[0], m.text)
        continue
      }
      // A table's row: the label, then empty cells for the answers. A number further along makes it a table to read.
      const row: Rect[] = []
      let at: Rect = cell
      let data = false
      for (let i = 0; i < 24; i++) {
        const next = geo.cellAround(page, at.x1 + 2, b - fs * 0.3)
        if (!next || Math.abs(next.y0 - cell.y0) > 3 || next.x0 < at.x0 + 1) break
        const words = geo.inkIn(next)
        if (words.length) {
          data = words.some((k) => /^[\s$€£₱(]*[\d.,%)]+\s*$/.test(k.line.text.slice(0, 40)) || /\d/.test(textOf(k)))
          break
        }
        row.push(next)
        at = next
      }
      if (row.length && !data) {
        for (const z of row) if (z.x1 - z.x0 >= 24) add(z, m.text)
        continue
      }
      if (data) continue
      // A heading's column, when every cell under it is empty.
      const column: Rect[] = []
      at = cell
      for (let i = 0; i < 60; i++) {
        const next = geo.cellAround(page, (cell.x0 + cell.x1) / 2, at.y1 + 4)
        if (!next || Math.abs(next.x0 - cell.x0) > 3 || Math.abs(next.x1 - cell.x1) > 3 || next.y1 <= at.y1) break
        if (!empty(next)) {
          column.length = 0
          break
        }
        column.push(next)
        at = next
      }
      if (column.length) {
        for (const z of column) add(z, m.text)
        continue
      }
      if (own.length && (m.colon || empty({ ...own[0], y0: cell.y0, y1: cell.y1 }))) add(own[0], m.text)
      continue
    }
    // A box drawn beside its label: "Name  [        ]".
    const stop = geo.rightStop(m.line, m.x1)
    const beside = geo.v[page].filter((v) => v.x > m.x1 && v.x < m.x1 + 160 && v.x < stop && v.y0 < b - 0.3 * fs && v.y1 > b - 0.3 * fs).sort((p, q) => p.x - q.x)[0]
    const box = beside && geo.cellAround(page, beside.x + 3, b - 0.3 * fs)
    if (box && box.y1 - box.y0 < 5 * fs && box.x1 - box.x0 >= 36 && empty(box)) add(box, m.text)
  }
  const combs = charBoxes(layout).map((z) => ({ ...z, label: nearLabel(layout, z)?.text || "" }))
  const inComb = (z: Rect) => combs.some((c) => overlapArea(c, z) > 0.3 * Math.min(area(c), area(z)))
  const found = {
    lines: lines.filter(({ r }) => !inComb({ page: r.page, x0: r.x0, x1: r.x1, y0: r.y - 12, y1: r.y + 1 })),
    boxes: boxes.filter((z) => !inComb(z)),
    combs,
  }
  candidates.set(layout, found)
  return found
}

/** The printed words of one piece of ink. */
const textOf = (k: Ink) => {
  const c = cellsOf(k.line).find((x) => xAtChar(k.line, x.start) <= k.x0 + 1 && xAtChar(k.line, x.end) >= k.x1 - 1)
  return c ? c.text : k.line.text
}

type Comb = Rect & { cells: number }

/**
 * Rows of character boxes: equal, small cells side by side, drawn as a line with ticks or as a row of boxes.
 * Each takes one character. Shaded cells between them only divide a number, as in "12■25■2026", and two
 * cells count when a longer row stands next to them, as in "123-45-6789".
 */
function charBoxes(layout: Layout): Comb[] {
  const out: Comb[] = []
  const { ink } = layout
  const rows = new Map<string, VRule[]>()
  for (const v of layout.v) {
    if (v.y1 - v.y0 < 4.5 || v.y1 - v.y0 > 32) continue
    // Ticks of one row end at about the same height.
    const key = `${v.page}:${Math.round(v.y1 / 2)}`
    rows.set(key, [...(rows.get(key) || []), v])
  }
  for (const row of rows.values()) {
    if (row.length < 4) continue
    row.sort((a, b) => a.x - b.x)
    const page = row[0].page
    const pairs: (Comb & { pitch: number })[] = []
    const found: (Comb & { pitch: number })[] = []
    let run: VRule[] = []
    /** The first or last box can end at the side of the form instead of a tick, and short ticks have more room over them. */
    const roomy = (z: Comb & { pitch: number }) => {
      const mid = (z.y0 + z.y1) / 2
      const free = (x0: number, x1: number) => !ink.some((k) => k.page === page && overlapArea(k, { page, x0: x0 + 1, x1: x1 - 1, y0: z.y0, y1: z.y1 }) > 0.5) && !layout.shade.some((d) => d.page === page && d.x0 < (x0 + x1) / 2 && d.x1 > (x0 + x1) / 2 && d.y0 < mid && d.y1 > mid)
      const side = (x: number) => layout.v.find((v) => v.page === page && Math.abs(v.x - x) < 0.14 * z.pitch && v.y0 < z.y0 + 1 && v.y1 > z.y1 - 1)
      const [l, r] = [side(z.x0 - z.pitch), side(z.x1 + z.pitch)]
      const out = { ...z }
      if (l && free(l.x, z.x0)) [out.x0, out.cells] = [l.x, out.cells + 1]
      if (r && free(z.x1, r.x)) [out.x1, out.cells] = [r.x, out.cells + 1]
      const over = (o: { x0: number; x1: number }) => Math.min(o.x1, z.x1) - Math.max(o.x0, z.x0) > z.pitch
      const top = Math.max(
        z.y1 - Math.min(1.5 * z.pitch, 20),
        ...layout.h.filter((h) => h.page === page && h.src === "drawn" && h.y < z.y1 - 3 && over(h)).map((h) => h.y + 0.5),
        ...layout.shade.filter((d) => d.page === page && d.y1 < z.y0 + 1 && over(d)).map((d) => d.y1),
        ...ink.filter((k) => k.page === page && k.y1 < z.y0 + 1 && over(k)).map((k) => k.y1)
      )
      return { ...out, y0: Math.min(z.y0, top) }
    }
    const flush = () => {
      if (run.length >= 3) {
        // The sides of the box can be taller than the ticks in it.
        const y0 = run.map((v) => v.y0).sort((a, b) => a - b)[run.length >> 1]
        const y1 = Math.max(...run.map((v) => v.y1))
        const xs = run.map((v) => v.x)
        const last = xs[xs.length - 1]
        const pitch = (last - xs[0]) / (xs.length - 1)
        // A line along the bottom joins the cells.
        const base = layout.h.some((h) => h.page === page && h.src === "drawn" && Math.abs(h.y - y1) < 1.8 && h.x0 <= xs[0] + pitch + 1.5 && h.x1 >= Math.min(last, xs[0] + 2 * pitch) - 1.5)
        const mid = (y0 + y1) / 2
        const shaded = (i: number) => layout.shade.some((z) => z.page === page && z.y0 < mid && z.y1 > mid && Math.abs(z.x0 - xs[i]) < 2.5 && Math.abs(z.x1 - xs[i + 1]) < 2.5)
        if (base) {
          let from = 0
          for (let i = 0; i < xs.length; i++) {
            if (i < xs.length - 1 && !shaded(i)) continue
            if (i > from) (run.length >= 4 ? found : pairs).push(roomy({ page, x0: xs[from], x1: xs[i], y0, y1, cells: i - from, pitch }))
            from = i + 1
          }
        }
      }
      run = []
    }
    for (const v of row) {
      const last = run[run.length - 1]
      if (last && v.x - last.x < 1) continue
      const gap = last ? v.x - last.x : 0
      const pitch = run.length > 1 ? run[1].x - run[0].x : gap
      if (last && !(Math.abs(v.y1 - last.y1) < 1.8 && gap >= 7 && gap <= 32)) flush()
      else if (last && Math.abs(gap - pitch) > pitch * 0.14) {
        // A new width: the next row can start where this one ends.
        flush()
        run.push(last)
      }
      run.push(v)
    }
    flush()
    for (const p of pairs) if (found.some((o) => Math.abs(o.pitch - p.pitch) < 0.15 * p.pitch && Math.min(Math.abs(o.x0 - p.x1), Math.abs(p.x0 - o.x1)) < 2.5 * p.pitch)) found.push(p)
    out.push(...found.map(({ page, x0, x1, y0, y1, cells }) => ({ page, x0, x1, y0, y1, cells })))
  }
  return out
}

/** Rows of character boxes that hold one number between them, left to right. */
function combRow(combs: (Comb & { label?: string })[], z: Comb): Comb[] {
  const pitch = (z.x1 - z.x0) / z.cells
  const like = combs.filter((o) => o.page === z.page && Math.abs(o.y1 - z.y1) < 2 && Math.abs((o.x1 - o.x0) / o.cells - pitch) < 0.2 * pitch).sort((a, b) => a.x0 - b.x0)
  let from = like.indexOf(z)
  let to = from
  // "Last name" and "First name" over two rows side by side are two answers.
  const joins = (i: number) => like[i + 1].x0 - like[i].x1 < 1.6 * pitch && !(like[i].label && like[i + 1].label && like[i].label !== like[i + 1].label)
  while (from > 0 && joins(from - 1)) from--
  while (to < like.length - 1 && joins(to)) to++
  return like.slice(from, to + 1)
}

type Near = { text: string; full: string; line: Line; start: number; x0: number; under?: boolean; alt?: Near | null }
const nears = new WeakMap<Layout, Map<string, Near | null>>()

/** What a box or field asks for, from the words printed beside it, over it or under it. Worked out once per place. */
function nearLabel(layout: Layout, z: Rect): Near | null {
  let known = nears.get(layout)
  if (!known) nears.set(layout, (known = new Map()))
  const key = `${z.page}:${z.x0}:${z.y0}:${z.x1}:${z.y1}`
  let n = known.get(key)
  if (n === undefined) known.set(key, (n = findNear(layout, z)))
  return n
}

const DATE_PART = /^\W*(?:\b(?:dd?|mm?|yy(?:yy)?|day|month|year)\b\W*)+$/i

function findNear(layout: Layout, z: Rect, except?: Set<Label>): Near | null {
  const geo = Geometry.of(layout)
  let before: { m: Label; d: number } | null = null
  let above: { m: Label; d: number } | null = null
  let under: { m: Label; d: number } | null = null
  const divided = (x0: number, x1: number, y: number) => geo.v[z.page].some((v) => v.x > x0 && v.x < x1 && v.y0 < y && v.y1 > y)
  for (const m of geo.labels[z.page]) {
    // Dashes and dot leaders between parts of a number are not labels, nor is "Day  Month  Year".
    if (!/[a-z]{2}/i.test(m.text) || DATE_PART.test(m.text) || except?.has(m)) continue
    const { fs } = m
    const { baseline: b } = m.line
    // A sentence of a paragraph beside the field isn't its label.
    if (!m.cut && b >= z.y0 - 1 && b <= z.y1 + 2 && m.x1 <= z.x0 + 3 && m.x1 >= z.x0 - 220 && m.text.length <= MAX_LABEL) {
      const d = z.x0 - m.x1
      if (!before || d < before.d) before = { m, d }
    } else if (b <= z.y0 + Math.max(1, 0.4 * (z.y1 - z.y0)) && b >= z.y0 - 2.2 * fs && m.x0 >= z.x0 - 30 && m.x0 < z.x1) {
      // Over the field, or at the top of one that covers its whole cell.
      const d = Math.abs(z.y0 - b) + (m.x0 < z.x0 - 8 ? 4 : 0)
      if (!above || d < above.d) above = { m, d }
    } else if (b > z.y1 + 2 && b <= z.y1 + Math.max(14, 2 * fs) && Math.min(m.x1, z.x1) - Math.max(m.x0, z.x0) > 4) {
      const d = b - z.y1
      // A caption at the top of a box of its own, with room under it, is about that box.
      const own = geo.cellOf(m)
      if (own && own.y0 > z.y1 - 3 && own.y1 - b > 14) continue
      if (!under || d < under.d) under = { m, d }
    }
  }
  // Words across a drawn line belong to the next cell along.
  if (before && (divided(before.m.x1, z.x0 - 1, before.m.line.baseline - 2) || (above && before.d > 24) || (under && before.d > 72))) before = null
  if (before) {
    // "Signature of" over "person claiming" is one label.
    const { m } = before
    const up = geo.labels[z.page].find((o) => /\b(?:of|the|your|and|or|for)$/i.test(o.text) && joined(o, geo.labels[z.page])?.last === m.line && Math.abs(o.x0 - m.x0) < 3)
    const full = up ? `${up.text} ${m.text}` : m.text
    return { text: shortLabel(full), full, line: m.line, start: m.start, x0: m.x0 }
  }
  // Under a line of its own, the words above are that line's caption, and this place has one under it too.
  const taken = above && under && geo.lineOver(above.m)
  if (above && !(taken && !geo.labelsFirst(taken))) {
    // A label can run over several lines, down to the field: they are read together from the first.
    const lines = [above.m]
    let top = above.m
    for (let k = 0; k < 3; k++) {
      // A numbered line ("1 Name of …") starts its label.
      if (/^\(?\d{1,2}[a-z]?[.)]?\s|^\([a-z]\)/i.test(top.text)) break
      const { baseline: b, fs } = top.line
      const up = geo.labels[z.page].find((m) => m.line.baseline < b - 0.5 * fs && m.line.baseline >= b - 1.45 * fs && Math.abs(m.x0 - top.x0) < 14 && Math.abs(m.fs - fs) < 1 && /[a-z]/i.test(m.text))
      if (!up || geo.h[z.page].some((r) => r.y > up.line.baseline && r.y < b - 0.6 * fs && r.x0 < top.x1 && r.x1 > top.x0)) break
      lines.unshift(up)
      top = up
    }
    const whole = lines.find((m) => m.cut)
    const full = whole ? whole.text : lines.map((m) => m.text).join(" ")
    const text = shortLabel(full)
    return text ? { text, full, line: above.m.line, start: above.m.start, x0: above.m.x0, alt: under && { text: shortLabel(under.m.text), full: under.m.text, line: under.m.line, start: under.m.start, x0: under.m.x0, under: true } } : null
  }
  return under ? { text: shortLabel(under.m.text), full: under.m.text, line: under.m.line, start: under.m.start, x0: under.m.x0, under: true } : null
}

/** A printed label cut to what it names: "1 Name of entity/individual. An entry is required." is "Name of entity/individual". */
function shortLabel(t: string) {
  let s = cleanLabel(t.replace(/^\(?\d{1,2}[a-z]?\)?\s+(?=[A-Za-z])/, ""))
  if (s.length > 28) s = s.split(/\.\s|\s\((?!s\))|;/)[0].trim()
  return s
}

/**
 * Places that nothing has been put on yet: the form's own empty fields, then lines, labelled boxes
 * and character boxes found by reading the page. Skips box and table borders, lines under printed
 * words, and lines with no label, which are usually decoration. One place never yields two blanks:
 * a line or box where a field sits belongs to the field. `cleared` names fields whose own value the
 * person removed, so they count as empty again.
 */
export function emptyBlanks(layout: Layout, annos: Anno[], fields: Field[] = [], cleared: string[] = []): Blank[] {
  const { lines, boxes, combs } = blankCandidates(layout)
  const rects = annos.map((a) => ({ page: a.page, x0: a.x, y0: a.y, x1: a.x + annoWidth(a), y1: a.y + annoHeight(a) }))
  const across = (a: Rect, z: { x0: number; x1: number }) =>
    Math.min(a.x1, z.x1) - Math.max(a.x0, z.x0) > Math.min(12, (z.x1 - z.x0) / 3, (a.x1 - a.x0) / 2)
  const out: Blank[] = []

  // The form's own fields. An option of a radio group is a blank until any option is chosen.
  const hidden = hiddenFields(fields, rects, cleared)
  const holds = (f: Field) => ((f.value || f.on) && !hidden.has(f.id)) || rects.some((a) => onField(f, a))
  const chosen = new Set(fields.filter((f) => f.kind === "radio" && holds(f)).map((f) => f.name))
  for (const f of fields) {
    if (!fillable(f) || holds(f) || (f.kind === "radio" && chosen.has(f.name))) continue
    out.push(fieldBlank(f, (isSaid(f.tip) && cleanLabel(f.tip)) || nearLabel(layout, f)?.text || ""))
  }
  const onAField = (z: Rect) => fields.some((f) => overlapArea(f, z) > 0.3 * Math.min(area(f), area(z)))

  // Each item fills at most one line: the nearest one under its middle. Lines on a form can be
  // closer together than a signature is tall, so a fixed area above each line would misjudge.
  const filled = new Set<HRule>()
  for (const a of rects) {
    const cy = (a.y0 + a.y1) / 2
    let best: HRule | null = null
    for (const { r } of lines) {
      if (r.page !== a.page || !across(a, r)) continue
      const d = r.y - cy
      if (d < -4 || d > 40) continue
      if (!best || d < best.y - cy) best = r
    }
    if (best) filled.add(best)
  }
  for (const { r, label } of lines) {
    const z = { page: r.page, x0: r.x0, x1: r.x1, y0: r.y - 20, y1: r.y + 3 }
    if (filled.has(r) || !label || onAField({ ...z, y0: r.y - 12 })) continue
    out.push({ id: `d:${r.page}:${Math.round(r.x0)}:${Math.round(r.y)}`, ...z, label, kind: "text", source: "drawn", line: r.y })
  }

  const used = (z: Rect) =>
    rects.some((a) => a.page === z.page && across(a, z) && (a.y0 + a.y1) / 2 > z.y0 && (a.y0 + a.y1) / 2 < z.y1)

  for (const z of [...boxes, ...combs]) {
    if (used(z) || onAField(z) || (!z.label && !z.cells)) continue
    out.push({
      id: `d:${z.page}:${Math.round(z.x0)}:${Math.round(z.y0)}:${Math.round(z.x1)}`,
      page: z.page,
      x0: z.x0,
      x1: z.x1,
      y0: z.y0,
      y1: z.y1,
      label: z.label,
      kind: "text",
      source: "drawn",
      cells: z.cells,
    })
  }
  // Reading order: by page, then by row (bottoms within a few points), then left to right.
  return out.sort((a, b) => a.page - b.page || (Math.abs(a.y1 - b.y1) < 5 ? a.x0 - b.x0 : a.y1 - b.y1))
}

/** A form field as a blank. */
export function fieldBlank(f: Field, label = cleanLabel(f.tip)): Blank {
  return {
    id: `f:${f.name}:${f.page}:${Math.round(f.x0)}:${Math.round(f.y0)}`,
    page: f.page,
    x0: f.x0,
    x1: f.x1,
    y0: f.y0,
    y1: f.y1,
    label,
    kind: f.kind,
    source: "field",
    cells: f.cells || undefined,
    field: f,
  }
}

/**
 * Character boxes at a page point, so text placed there by hand spreads one character per box: a
 * form field split into letter cells, or a row of boxes drawn on the page.
 */
export function cellsAt(layout: Layout | null, fields: Field[], page: number, x: number, y: number): Blank | null {
  const f = fields.find((o) => o.page === page && o.cells > 1 && fillable(o) && x >= o.x0 - 3 && x <= o.x1 + 3 && y >= o.y0 - 3 && y <= o.y1 + 3)
  if (f) return fieldBlank(f)
  const z = layout && blankCandidates(layout).combs.find((o) => o.page === page && x >= o.x0 - 3 && x <= o.x1 + 3 && y >= o.y0 - 4 && y <= o.y1 + 4)
  return z ? { id: `d:${z.page}:${Math.round(z.x0)}:${Math.round(z.y0)}:${Math.round(z.x1)}`, ...z, kind: "text", source: "drawn" } : null
}

/** A name for a blank with no label of its own. */
export function blankName(b: Blank) {
  if (b.kind === "signature") return "Signature"
  if (b.kind === "choice") return "List"
  if (b.kind === "radio" || b.kind === "check") return "Choice"
  return b.cells ? "Letter boxes" : "Text field"
}

/** What Still blank lists and counts: checkboxes are often left empty on purpose, and a radio group is one question. */
export function listedBlanks(blanks: Blank[]): Blank[] {
  const groups = new Set<string>()
  return blanks.filter((b) => {
    if (b.kind === "check") return false
    if (b.kind !== "radio" || !b.field) return true
    if (groups.has(b.field.name)) return false
    groups.add(b.field.name)
    return true
  })
}

/** The blank at a page point, or the nearest one within `slack` points of it. The smallest wins when blanks nest. */
export function blankAt(blanks: Blank[], page: number, x: number, y: number, slack = 0): Blank | null {
  let best: Blank | null = null
  let bestD = Infinity
  let bestA = Infinity
  for (const b of blanks) {
    if (b.page !== page) continue
    const dx = Math.max(b.x0 - x, 0, x - b.x1)
    const dy = Math.max(b.y0 - y, 0, y - b.y1)
    const d = Math.hypot(dx, dy)
    if (d > slack) continue
    const a = area(b)
    if (d < bestD || (d === bestD && a < bestA)) {
      best = b
      bestD = d
      bestA = a
    }
  }
  return best
}

/**
 * The item that fills a blank, placed and sized the way Smart Fill places it: text sits on a line or
 * inside a field sized to its height, a signature fits the line or box, a mark centres in a box.
 * Nothing already on the page stops it: the person chose this blank. Null when the set has no
 * signature or initials to place.
 */
export function placeInBlank(blank: Blank, what: FillWhat, ctx: { layout: Layout | null; pages: PageInfo[]; set: SigSet; existing: Anno[] }): NewAnno | null {
  const P = makePlacer(ctx.layout, ctx.pages, ctx.set, ctx.existing)
  const t: Target =
    blank.field
      ? fieldTarget(blank.field)
      : blank.line != null
        ? { type: "line", page: blank.page, x0: blank.x0, x1: blank.x1, y: blank.line, align: "left", key: blank.id }
        : { type: "box", page: blank.page, x0: blank.x0, y0: blank.y0, x1: blank.x1, y1: blank.y1, key: blank.id, cells: blank.cells }
  if ("mark" in what) return P.mark(what.mark, t)
  if ("slot" in what) return P.sig(what.slot, t, undefined, false)
  const value = "date" in what ? formatDate(ctx.set.dateFormat) : what.text
  return P.text(value, t, ctx.set.style.size, undefined, false)
}
