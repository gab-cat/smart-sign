// Smart Fill: reads a PDF's text and drawn lines, finds labels that ask for the signer's details
// (with Apple Intelligence when this Mac has it, plus label rules), and works out where each value
// goes from the layout around the label: a blank after it, a line above a caption, a table cell or
// a box. Nothing is placed over printed words.
import { clamp, formatDate, LINE_HEIGHT } from "./constants"
import { fillable, hiddenFields, onField, type Field } from "./fields"
import { callNative } from "./native"
import { annoHeight, annoWidth, baselineRatio, textWidth } from "./pdf"
import type { Anno, NewAnno, PageInfo, SigSet } from "./types"

export type Seg = { str: string; x: number; baseline: number; fs: number; width: number; start: number; end: number }
export type Line = { id: string; page: number; text: string; segs: Seg[]; baseline: number; fs: number }
/** A horizontal stroke: underscores or dot leaders in the text ("text"), or a drawn line ("drawn"). y is the stroke. */
type HRule = { page: number; x0: number; x1: number; y: number; src: "text" | "drawn" }
type VRule = { page: number; x: number; y0: number; y1: number }
/** Printed words, as boxes. Blanks (underscores, dot leaders) are not ink. */
type Ink = { page: number; x0: number; x1: number; y0: number; y1: number; baseline: number; fs: number; line: Line }
export type Layout = { lines: Line[]; h: HRule[]; v: VRule[]; ink: Ink[]; pages: PageInfo[] }
/** A label on a line: [start, labelEnd) is the label, end includes a note in brackets and a colon, cellEnd ends its cell. */
export type Match = { line: Line; kind: string; start: number; labelEnd: number; end: number; cellEnd: number; colon: boolean }
type TextNew = Extract<NewAnno, { type: "text" }>

const BLANK_RE = /_{3,}|…+|\.{4,}/g
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
const literalPattern = (key: string) => key.trim().split(/\s+/).map(escapeRe).join("\\s+")

// ---------- Labels ----------

// Words that can come before a label and still mean the signer: "Full name", "Employee's signature".
const SELF_WORDS =
  "signer|signatory|signing|employee|applicant|member|customer|client|student|patient|tenant|lessee|borrower|participant|" +
  "guest|buyer|purchaser|contractor|consultant|signee|recipient|user|cardholder|policyholder|trainee|intern|requester|requestor|visitor|attendee"
const QUALIFIER = `(?:full|print|printed|your|legal|complete|today'?s|current|(?:${SELF_WORDS})(?:'?s)?)`
// "Name of employee", "Signature of the applicant".
const SUFFIX = `(?:of\\s+(?:the\\s+)?(?:${SELF_WORDS}))`
// Leading numbering such as "1.", "a)" or "(3)".
const NUMBERING = "(?:\\(?\\d{1,2}[.)]\\s*|\\(?[a-h][.)]\\s+)?"
// Words before a label that mean someone or something else: "Last name", "Company name", "Witness signature".
const OTHER_WORDS =
  /\b(first|last|middle|given|family|sur|maiden|nick|company|business|organi[sz]ation|employer|witness|supervisor|manager|approver|notary|spouse|father|mother|parent|guardian|child|emergency|reference|beneficiary|dependent|agent|representative|vendor|bank|officer|head|director|hr|payee|landlord|lessor|seller|other)('?s)?\b/i

// Words that forms shorten or swap. "Employee number" also matches "Employee No.", "Emp. #" and "Staff no".
const NUMBER = "number|no\\.?|nos?\\.|num\\.?|nbr\\.?|#"
const WORD_ALTS: Record<string, string> = {
  number: NUMBER,
  no: NUMBER,
  "#": NUMBER,
  num: NUMBER,
  identification: "identification|id",
  identifier: "identifier|id",
  id: "id|identification|identifier",
  telephone: "telephone|phone|tel\\.?",
  phone: "phone|telephone|tel\\.?|mobile|cell",
  mobile: "mobile|cell|phone",
  address: "address|addr\\.?",
  employee: "employee|emp\\.?|staff",
  staff: "staff|employee|emp\\.?",
  department: "department|dept\\.?",
  organization: "organi[sz]ation|org\\.?",
  organisation: "organi[sz]ation|org\\.?",
  email: "e-?mail",
  "e-mail": "e-?mail",
  reference: "reference|ref\\.?",
  account: "account|acct\\.?|a/c",
  registration: "registration|reg\\.?",
  license: "licen[cs]e|lic\\.?",
  licence: "licen[cs]e|lic\\.?",
  tax: "tax",
  postal: "postal|post",
  zip: "zip|postal",
  position: "position|designation|job\\s+title",
  designation: "designation|position",
}
const PHONE = "(?:(?:mobile|cell(?:ular)?|contact|tel(?:ephone)?|phone)(?:\\s+phone)?(?:[\\s.]*(?:number|no\\.?|nos?\\.|#))?)"
const EMAIL = "(?:e-?mail(?:\\s+address)?)"

/** A pattern for a detail label that also accepts common abbreviations and synonyms. */
export function labelPattern(key: string) {
  const k = key.trim().toLowerCase()
  if (/^(mobile|cell|phone|telephone|tel\.?|contact)(\s*(number|no\.?|#))?$|^(mobile|phone)\s+number$/.test(k)) return PHONE
  if (/^e-?mail(\s+address)?$/.test(k)) return EMAIL
  const words = k.split(/[\s.:]+|(?=#)/).filter(Boolean)
  if (!words.length) return ""
  return words.map((w) => `(?:${WORD_ALTS[w] || escapeRe(w)})`).join("[\\s.]*")
}

function kindPattern(kind: string) {
  const k = kind.toLowerCase()
  if (k === "signature") return "signature|signed|sign\\s+here"
  if (k === "initials") return "initials|initial\\s+here|initial"
  if (k === "signatureovername")
    return (
      "signature\\s+over\\s+(?:the\\s+)?printed\\s+name|signature\\s+over\\s+name|printed\\s+name\\s+(?:and|&)\\s+signature|" +
      "signature\\s*(?:and|&|/)\\s*printed\\s+name|name\\s+(?:and|&)\\s+signature"
    )
  if (k === "name") return "name|(?:requested|prepared|submitted|filed|completed|accomplished)\\s+by"
  if (k === "date") return "date(?:\\s+signed|\\s+of\\s+signing)?|dated|today'?s\\s+date"
  return labelPattern(kind)
}

export function detailFor(set: SigSet, kind: string) {
  const k = kind.toLowerCase()
  if (k === "date") return formatDate(set.dateFormat)
  const exact = set.details.find((d) => d.value.trim() && d.key.trim().toLowerCase() === k)
  if (exact) return exact.value.trim()
  if (k === "name") {
    const d = set.details.find((x) => x.value.trim() && /\bname\b/i.test(x.key) && !/company|business|org/i.test(x.key))
    return d ? d.value.trim() : ""
  }
  return ""
}

/** The kinds of fields this set can fill. Custom details are kinds too. */
export function fillKinds(set: SigSet) {
  const kinds: string[] = []
  const name = detailFor(set, "name")
  if (name) kinds.push("name")
  if (set.signature) kinds.push("signature")
  if (name || set.signature) kinds.push("signatureOverName")
  if (set.initials) kinds.push("initials")
  kinds.push("date")
  for (const d of set.details) {
    const k = d.key.trim()
    if (k && d.value.trim() && !kinds.some((x) => x.toLowerCase() === k.toLowerCase())) kinds.push(k)
  }
  return kinds
}

// ---------- Reading the page ----------

/** Groups the PDF's text into lines with positions (PDF points, top-left origin). */
export async function collectLines(pages: PageInfo[]): Promise<Line[]> {
  const lines: Line[] = []
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i]
    const content = await p.page.getTextContent()
    const items: Omit<Seg, "start" | "end">[] = []
    for (const item of content.items) {
      if (!item.str || !item.str.trim()) continue
      const tx = pdfjsLib.Util.transform(p.vp1.transform, item.transform)
      const fs = Math.hypot(tx[2], tx[3])
      // Only text that reads left to right on screen.
      if (fs < 4 || tx[0] <= 0 || Math.abs(tx[1]) > 0.05 * fs || Math.abs(tx[2]) > 0.05 * fs) continue
      items.push({ str: item.str, x: tx[4], baseline: tx[5], fs, width: item.width })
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
      out.push({
        page: L.page,
        x0: xAtChar(L, a),
        x1: xAtChar(L, b),
        y0: L.baseline - 0.72 * L.fs,
        y1: L.baseline + 0.2 * L.fs,
        baseline: L.baseline,
        fs: L.fs,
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
      out.push({ page: L.page, x0: xAtChar(L, m.index), x1: xAtChar(L, m.index + m[0].length), y: L.baseline + (dots ? 0 : 0.12 * L.fs), src: "text" })
    }
  }
  return out
}

/** A colour at least this light (each of red, green and blue out of 255) is taken for white. */
const WHITE = 250
/** An opacity at or under this is taken for invisible. */
const CLEAR = 0.05

/** Whether a colour from pdf.js would show on a white page: anything but white. */
function shows(color: unknown) {
  let rgb: ArrayLike<number> | null = null
  if (typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color)) rgb = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16))
  else if (color && typeof (color as ArrayLike<number>).length === "number") rgb = color as ArrayLike<number>
  return !rgb || rgb.length < 3 || !(rgb[0] >= WHITE && rgb[1] >= WHITE && rgb[2] >= WHITE)
}

/**
 * Horizontal and vertical lines drawn on a page: underlined blanks, signature lines, table borders and boxes.
 * Lines nobody can see are left out: some exporters draw every table border in white or fully transparent, and
 * taking those for boxes made every table cell with room after its text a blank.
 */
async function drawnRules(p: PageInfo, page: number): Promise<{ h: HRule[]; v: VRule[] }> {
  const h: HRule[] = []
  const v: VRule[] = []
  let list
  try {
    list = await p.page.getOperatorList()
  } catch {
    return { h, v }
  }
  const OPS = pdfjsLib.OPS
  const U = pdfjsLib.Util
  const vt = p.vp1.transform
  let ctm = [1, 0, 0, 1, 0, 0]
  const stack: number[][] = []
  // Whether the stroke and the fill would show, kept with the transform through save and restore.
  let ink = { stroke: true, fill: true, strokeAlpha: 1, fillAlpha: 1 }
  const inks: (typeof ink)[] = []
  const strokeShows = () => ink.stroke && ink.strokeAlpha > CLEAR
  const fillShows = () => ink.fill && ink.fillAlpha > CLEAR
  let segs: number[][] = [] // [x0, y0, x1, y1] on the page
  let rects: number[][] = [] // [x0, y0, x1, y1] on the page
  let polys: number[][][] = [] // points of each subpath, for filled shapes drawn as paths
  const dev = (x: number, y: number) => U.applyTransform(U.applyTransform([x, y], ctm), vt)
  const addLine = (a: number[], b: number[]) => {
    const dx = Math.abs(a[0] - b[0])
    const dy = Math.abs(a[1] - b[1])
    if (dy < 1 && dx >= 12) h.push({ page, x0: Math.min(a[0], b[0]), x1: Math.max(a[0], b[0]), y: (a[1] + b[1]) / 2, src: "drawn" })
    else if (dx < 1 && dy >= 6) v.push({ page, x: (a[0] + b[0]) / 2, y0: Math.min(a[1], b[1]), y1: Math.max(a[1], b[1]) })
  }
  const paint = (stroke: boolean, seen: boolean) => {
    if (!seen) {
      // Painted, but in white or fully transparent.
    } else if (stroke) {
      for (const s of segs) addLine([s[0], s[1]], [s[2], s[3]])
      for (const r of rects) {
        addLine([r[0], r[1]], [r[2], r[1]])
        addLine([r[0], r[3]], [r[2], r[3]])
        addLine([r[0], r[1]], [r[0], r[3]])
        addLine([r[2], r[1]], [r[2], r[3]])
      }
    } else {
      // Thin filled rectangles are how many exporters draw rules and table borders.
      for (const pts of polys) {
        if (pts.length < 3) continue
        const xs = pts.map((q) => q[0])
        const ys = pts.map((q) => q[1])
        rects.push([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)])
      }
      for (const r of rects) {
        const w = r[2] - r[0]
        const ht = r[3] - r[1]
        if (ht <= 3 && w >= 12) h.push({ page, x0: r[0], x1: r[2], y: (r[1] + r[3]) / 2, src: "drawn" })
        else if (w <= 3 && ht >= 6) v.push({ page, x: (r[0] + r[2]) / 2, y0: r[1], y1: r[3] })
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
        break
      case OPS.restore:
        ctm = stack.pop() || ctm
        ink = inks.pop() || ink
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
        break
      case OPS.setStrokeColorN:
      case OPS.setStrokeColor:
        ink.stroke = true
        break
      case OPS.setFillColorN:
      case OPS.setFillColor:
        ink.fill = true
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
  return { h, v }
}

function mergeH(rules: HRule[]) {
  const sorted = [...rules].sort((a, b) => a.page - b.page || a.y - b.y || a.x0 - b.x0)
  const out: HRule[] = []
  for (const r of sorted) {
    const last = out[out.length - 1]
    if (last && last.page === r.page && last.src === r.src && Math.abs(last.y - r.y) < 0.8 && r.x0 <= last.x1 + 1.5) last.x1 = Math.max(last.x1, r.x1)
    else out.push({ ...r })
  }
  return out
}

function mergeV(rules: VRule[]) {
  const sorted = [...rules].sort((a, b) => a.page - b.page || a.x - b.x || a.y0 - b.y0)
  const out: VRule[] = []
  for (const r of sorted) {
    const last = out[out.length - 1]
    if (last && last.page === r.page && Math.abs(last.x - r.x) < 0.8 && r.y0 <= last.y1 + 1.5) last.y1 = Math.max(last.y1, r.y1)
    else out.push({ ...r })
  }
  return out
}

/** Text lines, blanks, drawn lines and printed words for every page. */
export async function collectLayout(pages: PageInfo[]): Promise<Layout> {
  const lines = await collectLines(pages)
  const h: HRule[] = textRules(lines)
  const v: VRule[] = []
  for (let i = 0; i < pages.length; i++) {
    const g = await drawnRules(pages[i], i)
    h.push(...g.h)
    v.push(...g.v)
  }
  return { lines, h: mergeH(h), v: mergeV(v), ink: inkOf(lines), pages }
}

// ---------- Finding labels ----------

type Cell = { start: number; end: number; text: string }
/** Splits a line into cells at wide gaps and blanks: "Name: ____  Date: ____" has two label cells. */
function cellsOf(L: Line): Cell[] {
  const out: Cell[] = []
  const re = /\s{3,}|_{3,}|…+|\.{4,}/g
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
  return out
}

function cellAt(L: Line, idx: number) {
  return cellsOf(L).find((c) => idx >= c.start && idx < c.end) || null
}

/** How far a label runs: past a note in brackets and a colon, as in "Date (mm/dd/yyyy):". */
function labelTail(text: string, end: number) {
  const m = /^(\s*\([^)]{0,40}\))?(\s*:)?/.exec(text.slice(end))!
  return { end: end + m[0].length, colon: !!m[2] }
}

function ruleTargets(kinds: string[]) {
  return kinds
    .map((kind) => ({ kind, pattern: kindPattern(kind) }))
    .filter((x) => x.pattern)
    .map((x) => ({
      ...x,
      // A whole cell that is just the label, maybe with a qualifier, a note in brackets and a colon.
      re: new RegExp(`^(${NUMBERING}(?:${QUALIFIER}\\s+)?)(${x.pattern})(?:\\s+${SUFFIX})?(?:\\s*\\([^)]{0,40}\\))?\\s*:?\\s*$`, "iu"),
      len: x.kind.toLowerCase() === "signatureovername" ? 1000 : x.pattern.length,
    }))
    .sort((a, b) => b.len - a.len)
}

/** Labels found by rules: cells that are exactly a label for one of the kinds. */
export function ruleMatches(layout: Layout, kinds: string[]): Match[] {
  const targets = ruleTargets(kinds)
  const out: Match[] = []
  for (const L of layout.lines) {
    for (const c of cellsOf(L)) {
      for (const t of targets) {
        const m = t.re.exec(c.text)
        if (!m) continue
        const labelEnd = c.start + m[1].length + m[2].length
        const tail = labelTail(L.text, labelEnd)
        out.push({ line: L, kind: t.kind, start: c.start, labelEnd, end: Math.max(Math.min(tail.end, c.end), labelEnd), cellEnd: c.end, colon: tail.colon })
        break
      }
    }
  }
  return out
}

function findLabel(text: string, label: string) {
  const words = String(label || "").replace(/[:_]+/g, " ").trim()
  if (!words) return null
  const m = new RegExp(literalPattern(words), "iu").exec(text)
  return m ? { start: m.index, end: m.index + m[0].length } : null
}

type AiField = { lineId: string; label: string; kind: string; blank: string }

/** Asks the on-device model which lines ask for the signer's details. */
export async function aiMatches(lines: Line[], kinds: string[], set: SigSet): Promise<Match[]> {
  const byId = new Map(lines.map((l) => [l.id, l]))
  const chunks: { id: string; text: string }[][] = []
  let cur: { id: string; text: string }[] = []
  let size = 0
  for (const l of lines) {
    if (l.text.length > 100 && !/[:_]/.test(l.text)) continue // body text, not a label
    const text = l.text.replace(/_{4,}/g, "____").replace(/\.{5,}/g, "....").replace(/\s{3,}/g, "   ").slice(0, 110)
    if (size + text.length > 3200 && cur.length) {
      chunks.push(cur)
      cur = []
      size = 0
    }
    cur.push({ id: l.id, text })
    size += text.length + 6
  }
  if (cur.length) chunks.push(cur)
  const signer = [detailFor(set, "name"), detailFor(set, "company")].filter(Boolean).join(", ")
  const out: Match[] = []
  for (const chunk of chunks) {
    const r = await callNative<{ fields?: AiField[]; error?: string } | null>("aiFields", { lines: chunk, kinds, signer })
    if (!r || r.error) throw new Error((r && r.error) || "No answer")
    for (const f of r.fields || []) {
      const L = byId.get(f.lineId)
      let kind = kinds.find((k) => k.toLowerCase() === String(f.kind || "").toLowerCase())
      if (!L || !kind) continue
      const span = findLabel(L.text, f.label)
      if (!span) continue
      const cell = cellAt(L, span.start)
      const labelText = L.text.slice(span.start, span.end)
      // Labels for someone else, or for part of a name: "Witness", "Last name", "Company name".
      if (OTHER_WORDS.test(cell ? L.text.slice(cell.start, span.end) : labelText)) continue
      // A sentence is not a label.
      if (cell && cell.text.length > 60) continue
      // The model sometimes calls a plain "Signature" label "signature over printed name".
      // Only a caption that mentions a name gets the name typed under the signature.
      if (kind === "signatureOverName" && !/name/i.test(labelText)) {
        if (!kinds.includes("signature")) continue
        kind = "signature"
      } else if (kind === "signatureOverName" && !/sign/i.test(labelText)) {
        if (!kinds.includes("name")) continue
        kind = "name"
      }
      const tail = labelTail(L.text, span.end)
      const cellEnd = cell ? Math.max(cell.end, span.end) : tail.end
      out.push({ line: L, kind, start: cell ? cell.start : span.start, labelEnd: span.end, end: Math.min(tail.end, cellEnd), cellEnd, colon: tail.colon })
    }
  }
  return out
}

// Headings over a block that someone else fills in: "EMPLOYER", "Witnesses", "Noted by:".
const OTHER_HEADING =
  /^(?:for\s+(?:the\s+)?(?:company|employer|lessor|landlord|management|office)|employer|company|witness(?:es)?|witnessed\s+by|noted\s+by|approved\s+by|reviewed\s+by|verified\s+by|received\s+by|recommended\s+by|recommending\s+approval|certified\s+by|attested\s+by|checked\s+by|lessor|landlord|first\s+party|party\s+a|notary(?:\s+public)?|for\s+(?:hr|office)\s+use(?:\s+only)?|office\s+use\s+only|hr\s+use\s+only|immediate\s+supervisor|supervisor|department\s+head|manager)\s*:?$/i
const SELF_HEADING =
  /^(?:employee|applicant|conforme|member|student|signer|signatory|borrower|tenant|lessee|client|customer|participant|second\s+party|party\s+b|acknowledged(?:\s+and\s+agreed)?\s+by|agreed(?:\s+and\s+accepted)?\s+by|accepted\s+by|with\s+my\s+consent)\s*:?$/i

type Rect = { page: number; x0: number; y0: number; x1: number; y1: number }

/** Areas under headings such as "EMPLOYER" or "Noted by:", down to the next heading in that column. */
function otherZones(layout: Layout): Rect[] {
  const heads: { page: number; x0: number; baseline: number; fs: number; other: boolean; line: Line }[] = []
  for (const L of layout.lines) {
    for (const c of cellsOf(L)) {
      const other = OTHER_HEADING.test(c.text)
      if (!other && !SELF_HEADING.test(c.text)) continue
      // A heading has nothing to write right after it; "Approved by: ____" is a label, not a heading.
      const x1 = xAtChar(L, c.end)
      const blankAfter = layout.h.some((r) => r.page === L.page && Math.abs(r.y - L.baseline) < L.fs * 0.6 && r.x0 >= x1 - 4 && r.x0 < x1 + L.fs * 3)
      if (blankAfter) continue
      heads.push({ page: L.page, x0: xAtChar(L, c.start), baseline: L.baseline, fs: L.fs, other, line: L })
    }
  }
  const zones: Rect[] = []
  for (const hd of heads) {
    if (!hd.other) continue
    // Another heading on the same line marks where this column ends.
    const next = heads.filter((o) => o.line === hd.line && o.x0 > hd.x0 + 10).map((o) => o.x0)
    const x1 = next.length ? Math.min(...next) - 4 : layout.pages[hd.page].w
    const below = heads
      .filter((o) => o !== hd && o.page === hd.page && o.baseline > hd.baseline + 2 && o.x0 >= hd.x0 - 30 && o.x0 < x1)
      .map((o) => o.baseline - o.fs)
    const y1 = below.length ? Math.min(...below) : hd.baseline + 260
    zones.push({ page: hd.page, x0: hd.x0 - 8, x1, y0: hd.baseline - hd.fs, y1 })
  }
  return zones
}

/** Model answers first, then label rules for anything it missed. One match per label. */
export async function findMatches(pages: PageInfo[], set: SigSet, useAi: boolean) {
  const kinds = fillKinds(set)
  const layout = await collectLayout(pages)
  let matches: Match[] = []
  let usedAi = false
  if (useAi) {
    try {
      matches = await aiMatches(layout.lines, kinds, set)
      usedAi = true
    } catch (err) {
      console.warn("Apple Intelligence failed, using label rules only", err)
    }
  }
  for (const m of ruleMatches(layout, kinds)) {
    if (!matches.some((o) => o.line === m.line && o.start < m.cellEnd && m.start < o.cellEnd)) matches.push(m)
  }
  const zones = otherZones(layout)
  matches = matches.filter((m) => {
    const x = xAtChar(m.line, m.start)
    return !zones.some((z) => z.page === m.line.page && x >= z.x0 && x < z.x1 && m.line.baseline > z.y0 && m.line.baseline < z.y1)
  })
  return { matches, layout, kinds, usedAi }
}

// ---------- Where values go ----------

type LineTarget = { type: "line"; page: number; x0: number; x1: number; y: number; align: "left" | "center"; key: string; cells?: number }
type BoxTarget = { type: "box"; page: number; x0: number; y0: number; x1: number; y1: number; baseline?: number; key: string; cells?: number }
/** A form field's box: text sits inside it, sized to its height. */
type FieldTarget = { type: "field"; page: number; x0: number; y0: number; x1: number; y1: number; key: string; field: Field }
type Target = LineTarget | BoxTarget | FieldTarget

const overlapArea = (a: Rect, b: Rect) =>
  a.page !== b.page ? 0 : Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0))

class Geometry {
  layout: Layout
  pages: PageInfo[]
  constructor(layout: Layout, pages: PageInfo[]) {
    this.layout = layout
    this.pages = pages
  }

  inkIn(r: Rect, except?: Line) {
    return this.layout.ink.filter((k) => k.line !== except && overlapArea(k, r) > 0.5)
  }

  /** A drawn line that is part of a box or table border, rather than a line to write on. */
  attached(r: HRule) {
    if (r.src !== "drawn") return false
    return this.layout.v.some((v) => v.page === r.page && v.x > r.x0 - 2 && v.x < r.x1 + 2 && v.y0 < r.y + 1.5 && v.y1 > r.y - 1.5)
  }

  /** A blank that follows a label on its own row, as in "Date: ____", belongs to that label. */
  owned(r: HRule) {
    return this.layout.ink.some(
      (k) => k.page === r.page && Math.abs(k.baseline - r.y) < 0.7 * k.fs && k.x1 <= r.x0 + 2 && k.x1 >= r.x0 - 3 * k.fs
    )
  }

  /** The table cell or box around a point, from the drawn lines around it. */
  cellAround(page: number, x: number, y: number): Rect | null {
    const hs = this.layout.h.filter((r) => r.page === page && r.src === "drawn" && r.x0 - 1.5 <= x && r.x1 + 1.5 >= x)
    const vs = this.layout.v.filter((r) => r.page === page && r.y0 - 1.5 <= y && r.y1 + 1.5 >= y)
    const top = hs.filter((r) => r.y < y).sort((a, b) => b.y - a.y)[0]
    const bottom = hs.filter((r) => r.y > y).sort((a, b) => a.y - b.y)[0]
    const left = vs.filter((r) => r.x < x).sort((a, b) => b.x - a.x)[0]
    const right = vs.filter((r) => r.x > x).sort((a, b) => a.x - b.x)[0]
    if (!top || !bottom || !left || !right) return null
    if (left.y0 > top.y + 2 || left.y1 < bottom.y - 2 || right.y0 > top.y + 2 || right.y1 < bottom.y - 2) return null
    if (top.x0 > left.x + 2 || top.x1 < right.x - 2 || bottom.x0 > left.x + 2 || bottom.x1 < right.x - 2) return null
    const cell = { page, x0: left.x, y0: top.y, x1: right.x, y1: bottom.y }
    if (cell.y1 - cell.y0 < 8 || cell.x1 - cell.x0 < 16) return null
    return cell
  }

  /** Where the next printed word to the right starts, on the same row. */
  rightStop(L: Line, x: number) {
    const row = { page: L.page, x0: x + 1, x1: this.pages[L.page].w, y0: L.baseline - 0.7 * L.fs, y1: L.baseline + 0.2 * L.fs }
    const xs = this.inkIn(row)
      .map((k) => k.x0)
      .filter((x0) => x0 > x - 0.5)
    return xs.length ? Math.min(...xs) : this.pages[L.page].w - 24
  }

  /** Places to put the value for a label, best first. */
  targets(m: Match): Target[] {
    const L = m.line
    const fs = L.fs
    const b = L.baseline
    const page = L.page
    const pageW = this.pages[page].w
    const lx0 = xAtChar(L, m.start)
    const lx1 = xAtChar(L, m.end)
    const cx1 = xAtChar(L, m.cellEnd)
    const stop = this.rightStop(L, lx1)
    const hs = this.layout.h.filter((r) => r.page === page)
    const key = (x: number, y: number) => `${page}:${Math.round(x)}:${Math.round(y)}`
    const inline: LineTarget[] = []
    const cells: BoxTarget[] = []
    const above: LineTarget[] = []
    const below: Target[] = []
    const free: LineTarget[] = []

    // A blank right after the label: "Name: ______", or a drawn line after "Name".
    for (const r of hs) {
      if (this.attached(r)) continue
      if (r.y < b - 0.35 * fs || r.y > b + 0.6 * fs) continue
      if (r.x0 < lx1 - 4 || r.x0 > lx1 + 3 * fs || r.x0 >= stop - 2) continue
      const x1 = Math.min(r.x1, stop - 2)
      if (x1 - Math.max(r.x0, lx1) < 24) continue
      inline.push({ type: "line", page, x0: Math.max(r.x0, lx1 + 2), x1, y: r.y, align: "left", key: key(r.x0, r.y) })
    }
    inline.sort((a, c) => a.x0 - c.x0)

    // Inside a table cell or a box.
    const cell = this.cellAround(page, lx0 + 1, b - fs * 0.3)
    if (cell) {
      const right = this.cellAround(page, cell.x1 + 2, b - fs * 0.3)
      if (right && Math.abs(right.y0 - cell.y0) < 3 && right.x1 - right.x0 >= 36 && !this.inkIn(right).length)
        cells.push({ type: "box", ...right, baseline: b, key: key(right.x0, right.y0) })
      const spaceBelow = cell.y1 - (b + 0.25 * fs)
      const underBox = { page, x0: cell.x0, y0: b + 0.25 * fs, x1: cell.x1, y1: cell.y1 }
      const sideBox = { page, x0: lx1 + 2, y0: cell.y0, x1: cell.x1, y1: cell.y1 }
      const canUnder = spaceBelow >= 11 && !this.inkIn(underBox).length
      const canSide = cell.x1 - lx1 >= 48 && !this.inkIn({ ...sideBox, y0: b - 0.7 * fs, y1: b + 0.2 * fs }).length
      const nearTop = b - cell.y0 < 2.2 * fs
      const side: BoxTarget = { type: "box", ...sideBox, baseline: b, key: key(sideBox.x0, sideBox.y0) }
      const under: BoxTarget = { type: "box", ...underBox, key: key(underBox.x0, underBox.y0) }
      if (canUnder && nearTop && spaceBelow >= 1.4 * fs + 6) cells.push(under, ...(canSide ? [side] : []))
      else cells.push(...(canSide ? [side] : []), ...(canUnder ? [under] : []))
    }

    // A caption under a line to write on: "Signature over printed name" under ______.
    if (!cell) {
      const capW = Math.max(cx1 - lx0, 8)
      for (const r of hs) {
        if (this.attached(r) || this.owned(r) || r.x1 - r.x0 > pageW * 0.75) continue
        const dy = b - r.y
        if (dy < 0.45 * fs || dy > 3.4 * fs) continue
        const ov = Math.min(r.x1, cx1) - Math.max(r.x0, lx0)
        const mid = (lx0 + cx1) / 2
        if (ov < Math.min(10, capW * 0.3) && !(mid > r.x0 && mid < r.x1)) continue
        // Nothing printed between the line and the caption.
        const gap = { page, x0: Math.max(r.x0, lx0), x1: Math.min(r.x1, cx1), y0: r.y + 1, y1: b - 0.75 * fs }
        if (gap.y1 > gap.y0 && this.inkIn(gap, L).length) continue
        above.push({ type: "line", page, x0: r.x0, x1: r.x1, y: r.y, align: "center", key: key(r.x0, r.y) })
      }
      above.sort((a, c) => c.y - a.y)
    }

    // A label over a box or a line: "Name" above a rectangle.
    for (const r of hs) {
      const dy = r.y - b
      if (dy < 0.1 * fs || dy > 1.8 * fs || r.x0 > lx0 + 4 || r.x1 < lx1) continue
      const box = this.cellAround(page, lx0 + 2, r.y + 3)
      if (box && Math.abs(box.y0 - r.y) < 2 && !this.inkIn(box).length) below.push({ type: "box", ...box, key: key(box.x0, box.y0) })
      else if (!this.attached(r) && !this.owned(r) && !cell) below.push({ type: "line", page, x0: r.x0, x1: r.x1, y: r.y, align: "left", key: key(r.x0, r.y) })
    }

    // Free space after "Name:" with nothing to write on.
    if (stop - lx1 >= 40 && !cell) {
      free.push({ type: "line", page, x0: lx1 + 0.45 * fs, x1: stop - 4, y: b + 0.1 * fs, align: "left", key: `${page}:free:${L.id}:${m.start}` })
    }

    if (inline.length) return [...inline, ...cells]
    if (cells.length) return cells
    return m.colon ? [...free, ...below, ...above] : [...above, ...below, ...free]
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
  const geo = layout ? new Geometry(layout, pages) : null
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
      st.size = clamp(Math.floor(((h - 2) / LINE_HEIGHT) * 2) / 2, 5, Math.max(5, max))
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
    for (const k of layout?.ink || []) {
      if (k.page !== page || k.x1 < x0 + 2 || k.x0 > x1 - 2) continue
      if (k.baseline < y - 0.5 * k.fs) top = Math.max(top, k.baseline + 0.5)
      else if (k.y0 > y - 1) bottom = Math.min(bottom, k.y0 + 1)
    }
    for (const r of layout?.h || []) {
      if (r.page !== page || r.x1 < x0 + 2 || r.x0 > x1 - 2) continue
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
      return { type: "sig", slot, src: img.src, page: t.page, w, h: hh, x: clamp(x, 0, Math.max(0, pg.w - w)), y: clamp(y, 0, Math.max(0, pg.h - hh)) }
    }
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

/** A field's own name for what it asks: its tooltip name, or the last part of its field name when that reads as words. */
function fieldAsks(f: Field) {
  if (f.tip) return f.tip.split(/[.;\n]|\s[-–]\s/)[0].replace(/\([^)]*\)/g, " ").trim()
  const last = f.name.split(".").pop()!.replace(/\[\d+\]/g, "").replace(/[_-]+/g, " ").trim()
  return /^[a-z][a-z ]*$/i.test(last) ? last.replace(/([a-z])([A-Z])/g, "$1 $2") : ""
}

const fieldTarget = (f: Field): FieldTarget => ({ type: "field", page: f.page, x0: f.x0, y0: f.y0, x1: f.x1, y1: f.y1, key: "field:" + f.id, field: f })

/**
 * Turns matches into items to add, skipping spots that already hold something. A form field in
 * the same place as a line or box found by reading the page wins: the value goes in the field.
 * `cleared` names the fields whose own value the person removed.
 */
export function placeMatches(
  matches: Match[],
  layout: Layout,
  pages: PageInfo[],
  set: SigSet,
  existing: Anno[],
  fields: Field[] = [],
  cleared: string[] = []
): NewAnno[] {
  const geo = new Geometry(layout, pages)
  const P = makePlacer(layout, pages, set, existing)
  const added: NewAnno[] = []
  const claimed = new Set<string>()
  const hidden = hiddenFields(fields, existing.map(rectOf), cleared)
  const showsValue = (f: Field) => (f.value || f.on) && !hidden.has(f.id)
  // A field that already holds a value is never written over.
  for (const f of fields) if (showsValue(f)) P.add({ type: "mark", kind: "check", page: f.page, x: f.x0, y: f.y0, w: f.x1 - f.x0, h: f.y1 - f.y0, color: "" })
  const writable = fields.filter((f) => f.kind === "text" || f.kind === "signature" || f.kind === "choice")

  /** The field in the same place as a target, if any: the target itself when there is none, null when it can't take a value. */
  const combs = blankCandidates(layout).combs
  const asField = (t: Target): Target | null => {
    const r: Rect = t.type === "line" ? { page: t.page, x0: t.x0, x1: t.x1, y0: t.y - 14, y1: t.y + 2 } : t
    const comb = combs.find((z) => overlapArea(z, r) > 0.3 * Math.min(area(z), area(r)))
    if (comb) return { type: "box", ...comb, key: `comb:${comb.page}:${Math.round(comb.x0)}:${Math.round(comb.y0)}` }
    let best: Field | null = null
    let bestArea = 0
    for (const f of writable) {
      const a = overlapArea(f, r)
      const need = 0.35 * Math.min((f.x1 - f.x0) * (f.y1 - f.y0), (r.x1 - r.x0) * (r.y1 - r.y0))
      if (a > need && a > bestArea) {
        best = f
        bestArea = a
      }
    }
    if (!best) return t
    if (!fillable(best) || best.kind === "choice" || showsValue(best)) return null
    return fieldTarget(best)
  }

  type Job = { kind: string; targets: () => Target[]; fs: number; line?: Line }
  const jobs: Job[] = matches.map((m) => ({
    kind: m.kind,
    targets: () => geo.targets(m).flatMap((t) => asField(t) || []),
    fs: m.line.fs,
    line: m.line,
  }))
  // Fields that name what they ask for, such as a tooltip "Full name", after the labels printed on the page.
  const targets = ruleTargets(fillKinds(set))
  for (const f of writable) {
    if (f.kind === "choice" || !fillable(f) || showsValue(f)) continue
    const asks = fieldAsks(f) || nearLabel(layout, f) || ""
    // A field's label only has to start with what it asks: "Name of entity/individual" asks for a name.
    const t =
      asks &&
      targets.find(
        (x) =>
          x.re.test(asks) ||
          // Not for dates or signatures: "Date of birth" is no place for today's date.
          (!/^(date|signature|initials|signatureovername)$/i.test(x.kind) &&
            !OTHER_WORDS.test(asks) &&
            new RegExp(`^(?:${QUALIFIER}\\s+)?(?:${x.pattern})\\b`, "iu").test(asks))
      )
    if (t) jobs.push({ kind: t.kind, targets: () => [fieldTarget(f)], fs: set.style.size })
  }

  // Rows of character boxes named by the label beside them, such as "Postcode".
  for (const z of blankCandidates(layout).combs) {
    const t = z.label && targets.find((x) => x.re.test(z.label))
    if (t && !/^(signature|initials|signatureovername)$/i.test(t.kind))
      jobs.push({ kind: t.kind, targets: () => [{ type: "box", ...z, key: `comb:${z.page}:${Math.round(z.x0)}:${Math.round(z.y0)}` }], fs: set.style.size })
  }

  // Typed values first; signatures then fit the space around them.
  const isSigKind = (j: Job) => /^(signature|initials|signatureovername)$/i.test(j.kind)
  const ordered = [...jobs.filter((j) => !isSigKind(j)), ...jobs.filter(isSigKind)]
  for (const j of ordered) {
    const k = j.kind.toLowerCase()
    const isSig = k === "signature" || k === "initials"
    const value = isSig ? "" : detailFor(set, k === "signatureovername" ? "name" : j.kind)
    if (!isSig && !value && !(k === "signatureovername" && set.signature)) continue
    for (const t of j.targets()) {
      if (claimed.has(t.key)) continue
      // A signature field takes a signature, not typed text.
      if (t.type === "field" && t.field.kind === "signature" && !isSig && k !== "signatureovername") continue
      const items: NewAnno[] = []
      if (isSig) {
        const s = P.sig(k as "signature" | "initials", t)
        if (!s) continue
        items.push(s)
      } else if (k === "signatureovername" && t.type !== "field") {
        const name = value ? P.text(value, t, j.fs, j.line) : null
        if (value && !name) continue
        if (name) {
          items.push(name)
          const nb = name.y + baselineRatio(name) * name.size
          const s = P.sig("signature", t, { x: name.x, w: textWidth(value, name.size, name), mid: nb - 0.35 * name.size })
          if (s) items.push(s)
        } else {
          const s = P.sig("signature", t)
          if (!s) continue
          items.push(s)
        }
      } else if (k === "signatureovername") {
        const s = P.sig("signature", t)
        if (!s) continue
        items.push(s)
      } else {
        const item = P.text(value, t, j.fs, j.line)
        if (!item) continue
        items.push(item)
      }
      claimed.add(t.key)
      for (const it of items) {
        added.push(it)
        P.add(it)
      }
      break
    }
  }
  return added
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

/** What a line asks for: the label before it on its row, or the caption under it. */
function lineLabel(layout: Layout, r: HRule): string | null {
  let before: string | null = null
  for (const L of layout.lines) {
    if (L.page !== r.page || Math.abs(L.baseline - r.y) > 0.75 * L.fs) continue
    const cells = cellsOf(L).filter((c) => xAtChar(L, c.end) <= r.x0 + 3 && xAtChar(L, c.end) >= r.x0 - 3 * L.fs)
    const c = cells[cells.length - 1]
    if (c && c.text.length <= MAX_LABEL) before = cleanLabel(c.text)
  }
  let under: string | null = null
  let best = 0
  for (const L of layout.lines) {
    if (L.page !== r.page || L.baseline <= r.y + 2 || L.baseline > r.y + Math.max(16, 1.9 * L.fs)) continue
    for (const c of cellsOf(L)) {
      const overlap = Math.min(r.x1, xAtChar(L, c.end)) - Math.max(r.x0, xAtChar(L, c.start))
      if (overlap > best && c.text.length <= MAX_LABEL) {
        best = overlap
        under = cleanLabel(c.text)
      }
    }
  }
  // "By: ______" over "Signature" is better named by the caption.
  if (before && under && before.length <= 4) return under
  return before || under || null
}

type Spot = Rect & { label: string; cells?: number }
type Candidates = { lines: { r: HRule; label: string }[]; boxes: Spot[]; combs: Spot[] }
const candidates = new WeakMap<Layout, Candidates>()

/**
 * Every labelled line and box on the pages, filled or not. It depends only on the PDF, so it is
 * worked out once per document; each edit then only checks what covers what.
 */
function blankCandidates(layout: Layout): Candidates {
  const cached = candidates.get(layout)
  if (cached) return cached
  const geo = new Geometry(layout, layout.pages)
  const lines: { r: HRule; label: string }[] = []
  for (const r of layout.h) {
    const pg = layout.pages[r.page]
    if (r.x1 - r.x0 < 36 || r.x1 - r.x0 > pg.w * 0.85) continue
    if (geo.attached(r)) continue
    if (geo.inkIn({ page: r.page, x0: r.x0 + 2, x1: r.x1 - 2, y0: r.y - 9, y1: r.y - 0.5 }).length) continue
    const label = lineLabel(layout, r)
    if (label) lines.push({ r, label })
  }
  const boxes: Spot[] = []
  // Boxes and table cells, found the way Smart Fill finds them: the empty cell beside a label,
  // the room under or after a label inside its box, or an empty box just under a label.
  const seen = new Set<string>()
  const add = (z: Rect, label: string) => {
    const key = `${z.page}:${Math.round(z.x0)}:${Math.round(z.y0)}`
    if (seen.has(key)) return
    seen.add(key)
    boxes.push({ ...z, label: cleanLabel(label) })
  }
  for (const L of layout.lines) {
    const fs = L.fs
    const b = L.baseline
    for (const c of cellsOf(L)) {
      if (c.text.length > MAX_LABEL || (/[.!?]$/.test(c.text) && c.text.split(" ").length > 3)) continue
      const lx0 = xAtChar(L, c.start)
      const lx1 = xAtChar(L, c.end)
      const cell = geo.cellAround(L.page, lx0 + 1, b - fs * 0.3)
      if (cell) {
        const right = geo.cellAround(L.page, cell.x1 + 2, b - fs * 0.3)
        // A table: the label's cell, then an empty cell for the answer.
        if (right && Math.abs(right.y0 - cell.y0) < 3 && right.x1 - right.x0 >= 36 && !geo.inkIn(right).length) {
          add(right, c.text)
          continue
        }
        const under = { page: L.page, x0: cell.x0, y0: b + 0.25 * fs, x1: cell.x1, y1: cell.y1 }
        const side = { page: L.page, x0: lx1 + 2, y0: cell.y0, x1: cell.x1, y1: cell.y1 }
        const nearTop = b - cell.y0 < 2.2 * fs
        if (nearTop && under.y1 - under.y0 >= 1.4 * fs + 6 && !geo.inkIn(under).length) add(under, c.text)
        else if (cell.x1 - lx1 >= 48 && !geo.inkIn({ ...side, y0: b - 0.7 * fs, y1: b + 0.2 * fs }).length) add(side, c.text)
        continue
      }
      for (const r of layout.h) {
        if (r.page !== L.page || r.src !== "drawn") continue
        const dy = r.y - b
        if (dy < 0.1 * fs || dy > 1.8 * fs || r.x0 > lx0 + 4 || r.x1 < lx1) continue
        const box = geo.cellAround(L.page, lx0 + 2, r.y + 3)
        if (box && Math.abs(box.y0 - r.y) < 2 && !geo.inkIn(box).length) add(box, c.text)
      }
    }
  }
  const combs = charBoxes(layout).map((z) => ({ ...z, label: nearLabel(layout, z) || "" }))
  const inComb = (z: Rect) => combs.some((c) => overlapArea(c, z) > 0.3 * Math.min(area(c), area(z)))
  const found = {
    lines: lines.filter(({ r }) => !inComb({ page: r.page, x0: r.x0, x1: r.x1, y0: r.y - 12, y1: r.y + 1 })),
    boxes: boxes.filter((z) => !inComb(z)),
    combs,
  }
  candidates.set(layout, found)
  return found
}

const area = (z: Rect) => Math.max(0, z.x1 - z.x0) * Math.max(0, z.y1 - z.y0)

/**
 * Rows of character boxes: three or more equal, small cells side by side, drawn as a line with
 * ticks or as a row of boxes. Each takes one character.
 */
function charBoxes(layout: Layout): (Rect & { cells: number })[] {
  const out: (Rect & { cells: number })[] = []
  const ticks = layout.v.filter((v) => v.y1 - v.y0 >= 5 && v.y1 - v.y0 <= 32)
  const rows = new Map<string, VRule[]>()
  for (const v of ticks) {
    // Ticks of one row start and end at about the same height.
    const key = `${v.page}:${Math.round(v.y1 / 2)}`
    rows.set(key, [...(rows.get(key) || []), v])
  }
  for (const row of rows.values()) {
    row.sort((a, b) => a.x - b.x)
    let run: VRule[] = []
    const flush = () => {
      if (run.length >= 4) {
        const page = run[0].page
        const x0 = run[0].x
        const x1 = run[run.length - 1].x
        const y0 = Math.min(...run.map((v) => v.y0))
        const y1 = Math.max(...run.map((v) => v.y1))
        // A line along the bottom joins the cells.
        const base = layout.h.some((h) => h.page === page && h.src === "drawn" && Math.abs(h.y - y1) < 1.8 && h.x0 <= x0 + 1.5 && h.x1 >= x1 - 1.5)
        if (base) out.push({ page, x0, x1, y0, y1, cells: run.length - 1 })
      }
      run = []
    }
    for (const v of row) {
      const last = run[run.length - 1]
      if (!last) {
        run.push(v)
        continue
      }
      const gap = v.x - last.x
      const pitch = run.length > 1 ? run[1].x - run[0].x : gap
      const sameEnds = Math.abs(v.y1 - last.y1) < 1.8 && Math.abs(v.y0 - last.y0) < 3
      if (sameEnds && gap >= 7 && gap <= 32 && Math.abs(gap - pitch) <= pitch * 0.12) run.push(v)
      else {
        flush()
        run.push(v)
      }
    }
    flush()
  }
  return out
}

/** What a box or field asks for, from the words printed beside it, above it or under it. */
function nearLabel(layout: Layout, z: Rect): string | null {
  let before: { text: string; x: number } | null = null
  let above: { text: string; d: number; line: Line } | null = null
  let under: { text: string; d: number } | null = null
  for (const L of layout.lines) {
    if (L.page !== z.page) continue
    for (const c of cellsOf(L)) {
      // Dashes and dot leaders between parts of a number are not labels.
      if (c.text.length > MAX_LABEL * 3 || !/[a-z]{2}/i.test(c.text)) continue
      const cx0 = xAtChar(L, c.start)
      const cx1 = xAtChar(L, c.end)
      if (L.baseline >= z.y0 - 1 && L.baseline <= z.y1 + 2 && cx1 <= z.x0 + 3 && cx1 >= z.x0 - 220 && c.text.length <= MAX_LABEL) {
        if (!before || cx1 > before.x) before = { text: c.text, x: cx1 }
      } else if (L.baseline <= z.y0 + 1 && L.baseline >= z.y0 - 2.2 * L.fs && cx0 >= z.x0 - 30 && cx0 < z.x1) {
        const d = z.y0 - L.baseline
        if (!above || d < above.d) above = { text: c.text, d, line: L }
      } else if (L.baseline > z.y1 + 2 && L.baseline <= z.y1 + Math.max(14, 1.9 * L.fs) && Math.min(cx1, z.x1) - Math.max(cx0, z.x0) > 4) {
        const d = L.baseline - z.y1
        if (!under || d < under.d) under = { text: c.text, d }
      }
    }
  }
  // A label above can run over several lines: its first line names it.
  if (above) {
    let top = above
    for (let k = 0; k < 3; k++) {
      // A numbered line ("1 Name of …") starts its label.
      if (/^\(?\d{1,2}[a-z]?[.)]?\s/.test(top.line.text.trim())) break
      const up = layout.lines.find(
        (L) =>
          L.page === z.page &&
          L.baseline < top.line.baseline - 0.5 * L.fs &&
          L.baseline >= top.line.baseline - 1.45 * L.fs &&
          Math.min(xAtChar(L, L.text.length), z.x1) - Math.max(L.segs[0].x, z.x0 - 30) > 0
      )
      if (!up || !/[a-z]/i.test(up.text)) break
      top = { text: up.text.trim(), d: top.d, line: up }
    }
    above = top
  }
  const t = before?.text || above?.text || under?.text
  return t ? shortLabel(t) || null : null
}

/** A printed label cut to what it names: "1 Name of entity/individual. An entry is required." is "Name of entity/individual". */
function shortLabel(t: string) {
  let s = cleanLabel(t.replace(/^\(?\d{1,2}[a-z]?\)?\s+(?=[A-Za-z])/, ""))
  if (s.length > 28) s = s.split(/\.\s|\s\(|;/)[0].trim()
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
    out.push(fieldBlank(f, cleanLabel(f.tip) || nearLabel(layout, f) || ""))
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
