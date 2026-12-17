// Smart Fill: reads the PDF's text as lines, finds labels that ask for the signer's details
// (with Apple Intelligence when this Mac has it, plus label rules) and works out where values go.
import { LINE_HEIGHT, clamp, formatDate } from "./constants"
import { callNative } from "./native"
import { annoHeight, baselineRatio, textWidth } from "./pdf"
import type { Anno, NewAnno, PageInfo, SigSet } from "./types"

export type Seg = { str: string; x: number; baseline: number; fs: number; width: number; start: number; end: number }
export type Line = { id: string; page: number; text: string; segs: Seg[]; baseline: number; fs: number }
type Match = { line: Line; kind: string; start: number; end: number; labelEnd: number; blank: "above" | "right" }

// Words that can come before a label and still mean the signer: "Full name", "Employee name", "Applicant email".
// Others ("Company name", "Witness name") ask about someone else.
const QUALIFIERS = new RegExp(
  "^(?:full|print|printed|your|legal|today'?s|current|" +
    "(?:signer|signatory|signing|signature|employee|applicant|member|customer|client|student|patient|tenant|" +
    "borrower|participant|guest|buyer|purchaser|contractor|consultant|signee|recipient|user|cardholder|policyholder)(?:'?s)?)$"
)
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
const literalPattern = (key: string) => key.trim().split(/\s+/).map(escapeRe).join("\\s+")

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
}

/** A pattern for a detail label that also accepts common abbreviations and synonyms. */
export function labelPattern(key: string) {
  const words = key
    .trim()
    .toLowerCase()
    .split(/[\s.:]+|(?=#)/)
    .filter(Boolean)
  if (!words.length) return ""
  return words.map((w) => `(?:${WORD_ALTS[w] || escapeRe(w)})`).join("[\\s.]*")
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

/** A run of underscores just above a caption, which is the line to write on. */
function blankAbove(lines: Line[], L: Line, x0: number, x1: number) {
  let best: { x0: number; x1: number; baseline: number; score: number } | null = null
  for (const o of lines) {
    if (o.page !== L.page || o === L) continue
    const dy = L.baseline - o.baseline
    if (dy < L.fs * 0.6 || dy > L.fs * 3.6) continue
    for (const s of o.segs) {
      const re = /[_…]{3,}|\.{6,}/g
      let m
      while ((m = re.exec(s.str))) {
        const r0 = xAtChar(o, s.start + m.index)
        const r1 = xAtChar(o, s.start + m.index + m[0].length)
        const overlap = Math.min(x1, r1) - Math.max(x0, r0)
        const near = Math.abs((r0 + r1) / 2 - (x0 + x1) / 2)
        if (overlap <= 0 && near > 40) continue
        const score = overlap - dy * 2 - near * 0.2
        if (!best || score > best.score) best = { x0: r0, x1: r1, baseline: o.baseline, score }
      }
    }
  }
  return best
}

function ruleTargets(kinds: string[]) {
  const t = kinds.map((kind) => {
    const k = kind.toLowerCase()
    if (k === "signature") return { kind, pattern: "signature|signed|sign\\s+here", len: 9 }
    if (k === "initials") return { kind, pattern: "initials|initial\\s+here|initial", len: 8 }
    if (k === "signatureovername")
      return {
        kind,
        pattern: "signature\\s+over\\s+(?:the\\s+)?printed\\s+name|printed\\s+name\\s+and\\s+signature|name\\s+and\\s+signature",
        len: 40,
      }
    return { kind, pattern: labelPattern(kind), len: kind.length }
  })
  t.sort((a, b) => b.len - a.len)
  return t
    .filter((x) => x.pattern)
    .map((x) => ({
      ...x,
      re: new RegExp(`(^|[^\\p{L}\\p{N}])(${x.pattern})(?![\\p{L}\\p{N}])(\\s*:)?`, "giu"),
      whole: new RegExp(`^\\s*(${x.pattern})\\s*$`, "iu"),
    }))
}

export function ruleMatches(lines: Line[], kinds: string[]): Match[] {
  const targets = ruleTargets(kinds)
  const out: Match[] = []
  for (const L of lines) {
    const used: [number, number][] = []
    // Captions under a blank line, such as "Signature over printed name" below a row of underscores.
    for (const s of L.segs) {
      for (const t of targets) {
        const m = t.whole.exec(s.str)
        if (!m) continue
        const start = s.start + s.str.indexOf(m[1])
        const end = start + m[1].length
        const hasBlank = !!blankAbove(lines, L, xAtChar(L, start), xAtChar(L, end))
        if (!hasBlank && t.kind !== "signatureOverName") continue
        used.push([start, end])
        out.push({ line: L, kind: t.kind, start, end, labelEnd: end, blank: "above" })
        break
      }
    }
    // Labels followed by a blank on the same line, such as "Name: ________".
    const str = L.text
    for (const t of targets) {
      t.re.lastIndex = 0
      let m
      while ((m = t.re.exec(str))) {
        const start = m.index + m[1].length
        const end = m.index + m[0].length
        if (used.some(([a, b]) => start < b && end > a)) continue
        const rest = str.slice(end)
        const blankAfter = /^[\s_.…]*$/.test(rest)
        const exact = str.trim().replace(/\s+/g, " ").toLowerCase() === m[2].replace(/\s+/g, " ").toLowerCase()
        const leader = /^\s*(_{3,}|\.{4,}|…)/.test(rest)
        if (!m[3] && !(blankAfter && (exact || leader))) continue
        const before = str.slice(0, start).split(/[:_]+|\s{2,}|\t/).pop()!.trim().toLowerCase()
        if (before && !/^[\d\W]+$/u.test(before) && !QUALIFIERS.test(before)) continue
        used.push([start, end])
        out.push({ line: L, kind: t.kind, start, end, labelEnd: start + m[2].length, blank: "right" })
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

// The page layout decides where the blank is; the model only decides which labels to fill.
function blankSide(lines: Line[], L: Line, start: number, labelEnd: number, end: number, modelSays: string): "above" | "right" {
  const tail = L.text.slice(end).split(/\s{3,}/)[0]
  const hasColon = end > labelEnd
  if (!hasColon && !tail.trim() && blankAbove(lines, L, xAtChar(L, start), xAtChar(L, labelEnd))) return "above"
  if (hasColon || /^\s*([_…]{3,}|\.{4,})/.test(tail)) return "right"
  return modelSays === "above" ? "above" : "right"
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
    const text = l.text.replace(/_{4,}/g, "____").replace(/\s{3,}/g, "   ").slice(0, 110)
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
      // The model sometimes calls a plain "Signature" label "signature over printed name".
      // Only a caption that mentions a name gets the name typed under the signature.
      if (kind === "signatureOverName" && !/name/i.test(L.text.slice(span.start, span.end))) {
        if (!kinds.includes("signature")) continue
        kind = "signature"
      }
      const colon = /^\s*:/.exec(L.text.slice(span.end))
      const end = span.end + (colon ? colon[0].length : 0)
      out.push({ line: L, kind, start: span.start, labelEnd: span.end, end, blank: blankSide(lines, L, span.start, span.end, end, f.blank) })
    }
  }
  return out
}

/** Model answers first, then label rules for anything it missed. One match per label. */
export async function findMatches(pages: PageInfo[], set: SigSet, useAi: boolean) {
  const kinds = fillKinds(set)
  const lines = await collectLines(pages)
  let matches: Match[] = []
  let usedAi = false
  if (useAi) {
    try {
      matches = await aiMatches(lines, kinds, set)
      usedAi = true
    } catch (err) {
      console.warn("Apple Intelligence failed, using label rules only", err)
    }
  }
  const seen = new Set(matches.map((m) => `${m.line.id}:${m.start}`))
  const seenKind = new Set(matches.map((m) => `${m.line.id}:${m.kind.toLowerCase()}`))
  for (const m of ruleMatches(lines, kinds)) {
    const key = `${m.line.id}:${m.start}`
    if (seen.has(key) || seenKind.has(`${m.line.id}:${m.kind.toLowerCase()}`)) continue
    seen.add(key)
    matches.push(m)
  }
  return { matches, lines, kinds, usedAi }
}

/** Turns matches into items to add, skipping spots that already hold something. */
export function placeMatches(matches: Match[], lines: Line[], pages: PageInfo[], set: SigSet, existing: Anno[]): NewAnno[] {
  const added: NewAnno[] = []
  // Items placed for the same field may overlap each other (a signature over its printed name).
  let earlier = 0
  const all = (): { page: number; x: number; y: number; h: number }[] => [
    ...existing.map((a) => ({ page: a.page, x: a.x, y: a.y, h: annoHeight(a) })),
    ...added.slice(0, earlier).map((a) => ({ page: a.page, x: a.x, y: a.y, h: a.type === "text" ? a.size * LINE_HEIGHT : a.h })),
  ]
  const spotTaken = (page: number, x: number, y: number, h: number) =>
    all().some((o) => o.page === page && Math.abs(o.x - x) < 14 && Math.abs(o.y + o.h / 2 - (y + h / 2)) < Math.max(8, h / 2))

  for (const m of matches) {
    earlier = added.length
    const L = m.line
    const fs = L.fs
    const pg = pages[L.page]
    const size = clamp(Math.round(fs * 2) / 2, 7, 16)
    const st = { ...set.style, size }
    let cx: number | null = null
    let xLeft = 0
    let baseline: number
    if (m.blank === "above") {
      const x0 = xAtChar(L, m.start)
      const x1 = xAtChar(L, m.labelEnd)
      const b = blankAbove(lines, L, x0, x1)
      if (b) {
        cx = (b.x0 + b.x1) / 2
        baseline = b.baseline - 1
      } else {
        cx = (x0 + x1) / 2
        baseline = L.baseline - fs * 1.5
      }
    } else {
      xLeft = xAtChar(L, m.end) + fs * 0.45
      baseline = L.baseline
    }

    const putText = (value: string, centerX: number | null) => {
      const w = textWidth(value, size, st)
      const x = centerX != null ? centerX - w / 2 : xLeft
      const props: NewAnno = {
        type: "text",
        text: value,
        page: L.page,
        x: clamp(x, 0, Math.max(0, pg.w - w)),
        y: clamp(baseline - baselineRatio(st) * size, 0, pg.h - size),
        ...st,
      }
      if (!spotTaken(L.page, props.x, props.y, size * LINE_HEIGHT)) added.push(props)
    }
    const putSig = (slot: "signature" | "initials", anchorY: number, centerX: number | null, anchor?: "center") => {
      const sig = set[slot]
      if (!sig) return
      const ratio = sig.w / sig.h
      let h = slot === "signature" ? clamp(fs * 2.8, 24, 56) : clamp(fs * 2, 18, 34)
      let w = h * ratio
      const maxW = slot === "signature" ? 220 : 90
      if (w > maxW) {
        w = maxW
        h = w / ratio
      }
      const x = centerX != null ? centerX - w / 2 : xLeft
      const y = anchor === "center" ? anchorY - h / 2 : anchorY - h
      const props: NewAnno = {
        type: "sig",
        slot,
        src: sig.src,
        page: L.page,
        w,
        h,
        x: clamp(x, 0, Math.max(0, pg.w - w)),
        y: clamp(y, 0, Math.max(0, pg.h - h)),
      }
      if (!spotTaken(L.page, props.x, props.y, h)) added.push(props)
    }

    const k = m.kind.toLowerCase()
    if (k === "signature" || k === "initials") {
      putSig(k, baseline + fs * 0.35, cx)
    } else if (k === "signatureovername") {
      const name = detailFor(set, "name")
      if (name) {
        const centerX = cx != null ? cx : xLeft + textWidth(name, size, st) / 2
        putText(name, centerX)
        // The signature goes over the printed name, as these captions ask.
        putSig("signature", baseline - size * 0.35, centerX, "center")
      } else {
        putSig("signature", baseline + fs * 0.35, cx)
      }
    } else {
      const value = detailFor(set, m.kind)
      if (value) putText(value, cx)
    }
  }
  return added
}
