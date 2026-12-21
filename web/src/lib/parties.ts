// Whose place is it? An agreement has a signature block for each side, a form has a part for the office,
// and one person must never be filled in for both. Places are grouped into blocks the way they're laid out
// (a signature with the name, title and date around it), each block gets whoever its labels or heading name,
// and the signer's side is picked from that. When the words can't settle it, `ask` lists the sides.
import type { Ask, Role } from "./labels"
import { conceptOf, isSignKind } from "./labels"

type Box = { page: number; x0: number; x1: number; y0: number; y1: number }
/** A label that asks for something, with its answer's place. y1 is the row it sits on, `foot` where the answer's room ends. */
export type Spot = Box & { ask: Ask; label?: string; foot?: number }
/**
 * A heading over places, such as "COMPANY:". `blank` when it has a line of its own to write on, as "Client: ____",
 * and `row` when it names one row of a table, as "Father | Last name | First name".
 * A numbered part's heading reaches down to the next number, at `until`.
 */
export type Head = Box & { role: Role; text: string; wide: boolean; blank: boolean; row?: boolean; within?: Box | null; until?: number } & Title
/**
 * A section's title, such as "Part II" or words with a strip to themselves: `over` is how far across it reaches.
 * It ends the heading above it, but "A. Personal data" doesn't end a `part`.
 */
type Title = { over?: [number, number] | null; part?: boolean }
/** Other printed words. `prose` is a line of a paragraph, which keeps the blocks on either side apart. */
export type Print = Box & { text: string; prose: boolean } & Title

/** One side of an agreement, as offered to the person, with where its signature block is. */
export type Side = { id: string; name: string; page: number; box: Box }
type Block = Box & { spots: Spot[]; kinds: Set<string>; role: Role | null; head: Head | null; name: string; row: number; signs: boolean; id: string; twin?: Block; shut?: boolean }

export type Parties = {
  /** The places that are the signer's to fill. */
  mine: Set<Spot>
  /** The sides to choose from, when the document doesn't say which one the signer is. */
  ask: Side[] | null
  /** The side taken, when the document has more than one. `guess` when the other could as well be the signer's. */
  side: (Side & { guess: boolean }) | null
  /** Every side there is, when there's more than one. */
  sides: Side[]
}

const across = (a: Box, b: Box) => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)
const width = (b: Box) => b.x1 - b.x0
/** A signature, however it's asked for, or the kind itself: two of a kind can't belong to one person's block. */
const group = (k: string) => (k === "signatureOverName" ? "signature" : k)
const tidy = (s: string) =>
  s
    .replace(/\(e?s\)/gi, "")
    .replace(/^[\s([]+|[\s:;,.)\]*_]+$/g, "")
    .replace(/\s+/g, " ")
    .trim()
/** "Taxpayer(Employee)/Authorized Representative" is the taxpayer's place first. */
const brief = (s: string) => {
  const t = tidy(s.replace(/(?:'s|’s)?\s+signature$/i, ""))
  return t.length > 28 ? tidy(t.replace(/\s*\([^)]*\)/g, "").split("/")[0]) || t : t
}
/** "CARNEGIE MELLON UNIVERSITY" reads as shouting in a list of choices. */
export const calm = (s: string) => (s === s.toUpperCase() && /[A-Z]{4}/.test(s) ? s.toLowerCase().replace(/(^|[\s/(-])([a-z])/g, (_, a, b) => a + b.toUpperCase()) : s)

/** Words that read as somebody's name or title, not a piece of a sentence. */
const isTitle = (t: string) => t.length > 1 && !conceptOf(t) && !/^(?:part|section)\b|\b(?:page|follows?|below|above|sign|here|if)\b/i.test(t) && t.length <= 44 && t.split(" ").length <= 6 && /^[A-Z]/.test(t) && !/[_:;▶]|\d{2}/.test(t)

const MINOR = /\b(?:under|below)\s+(?:the\s+)?(?:age\s*(?:of\s*)?)?(?:18|eighteen|21)\b|\bminors?\b/i

/** How far under a heading its places can be. */
const REACH = 260
/** Roles named by a line of their own ("Emergency contact: ____") that the places after it belong to. */
const CARRIES = new Set(["family", "physician", "witness", "preparer", "employer", "landlord", "client", "contractor", "seller", "buyer", "lender", "guardian"])

function rowsOf(spots: Spot[]): Spot[][] {
  const rows: Spot[][] = []
  for (const s of [...spots].sort((a, b) => a.page - b.page || a.y1 - b.y1 || a.x0 - b.x0)) {
    const row = rows[rows.length - 1]
    if (row && row[0].page === s.page && s.y1 - row[0].y1 < 5) row.push(s)
    else rows.push([s])
  }
  for (const r of rows) r.sort((a, b) => a.x0 - b.x0)
  return rows
}

/** Things asked once per person. A second phone or address on a row is another of theirs. */
const ONCE = /^(?:signature|initials|name|firstName|lastName|date|jobTitle|company)$/

/** A row cut where one person's places end and the next one's start: "Signature | Date | Signature | Date". */
function segments(row: Spot[], cut: (s: Spot) => boolean): Spot[][] {
  const out: Spot[][] = []
  let cur: Spot[] = []
  let kinds = new Set<string>()
  let role: string | null = null
  for (const s of row) {
    const own = s.ask.role?.id || null
    const again = s.ask.kinds.some((k) => ONCE.test(group(k)) && kinds.has(group(k)))
    // "[Your company]:   [Contractor's name]:" are two columns, and "Your SSN   Spouse's SSN" two people.
    const beside = own && !role && (s.ask.role!.prior === 0 || (s.ask.role!.prior === 1 && !isSignKind(s.ask.kinds[0])))
    if (cur.length && (again || beside || cut(s) || (own && role && own !== role))) {
      out.push(cur)
      cur = []
      kinds = new Set()
      role = null
    }
    cur.push(s)
    s.ask.kinds.forEach((k) => kinds.add(group(k)))
    role = role || own
  }
  if (cur.length) out.push(cur)
  return out
}

/** Whether two rows ask for the same thing, so they're for two people. "Printed name" repeats "Last name   First name". */
const clash = (kinds: string[], has: Set<string>) => kinds.some((k) => has.has(k) || (k === "name" && has.has("lastName") && has.has("firstName")) || (k === "lastName" && has.has("name")))

/** The heading that starts a row, such as "Father" before the captions of the father's name. */
const leadOf = (heads: Head[], box: Box, at: number) =>
  heads.filter((h) => h.page === box.page && !h.wide && Math.abs(h.y1 - at) < 8 && h.x1 <= box.x0 + 30 && h.x0 < box.x0 + 4).sort((p, q) => q.x0 - p.x0)[0] || null

/** Whether two places are on one row of a table. */
const level = (a: Spot, b: Spot) => {
  const [p, q] = [a.foot || a.y1, b.foot || b.y1]
  return Math.min(p, q) - Math.max(a.y0, b.y0) > 0.6 * Math.min(p - a.y0, q - b.y0)
}

/** Whether a title reaches over a place's column. */
const under = (t: Box & Title, b: Box) => !!t.over && t.page === b.page && b.x0 > t.over[0] - 4 && b.x0 < t.over[1]

function blocksOf(spots: Spot[], heads: Head[], prints: Print[]): Block[] {
  const blocks: Block[] = []
  const between = (list: Box[], b: Box, from: number, to: number) => list.some((p) => p.page === b.page && p.y1 > from + 2 && p.y1 < to - 2 && across(p, b) > 0)
  for (const row of rowsOf(spots)) {
    const taken = new Set<Block>()
    // Under "Name ____   Name ____", "Phone ____   Signature ____" goes on with the same two columns.
    const over = blocks.filter((b) => b.page === row[0].page && row[0].y1 - b.row > 5 && row[0].y1 - b.row < 40)
    const cut = (s: Spot) => over.some((b) => Math.abs(b.x0 - s.x0) < 6 && row[0].x0 < b.x0 - 40 && over.some((o) => Math.abs(o.row - b.row) < 5 && o.x1 < b.x0))
    for (const seg of segments(row, cut)) {
      const box: Box = {
        page: seg[0].page,
        x0: Math.min(...seg.map((s) => s.x0)),
        x1: Math.max(...seg.map((s) => s.x1)),
        y0: Math.min(...seg.map((s) => s.y0)),
        y1: Math.max(...seg.map((s) => s.y1)),
      }
      const at = seg[0].y1
      const role = seg.find((s) => s.ask.role)?.ask.role || null
      const kinds = seg.flatMap((s) => s.ask.kinds.map(group))
      const signs = kinds.includes("signature")
      // "Father   (Last name)   (First name)": the row says whose it is.
      const lead = leadOf(heads, box, at)
      let home: Block | null = null
      for (const b of blocks) {
        if (lead && lead.role.id !== b.role?.id) continue
        if (b.page !== box.page || taken.has(b) || (at - b.row > 84 && box.y0 - b.y1 > 40) || at - b.row < 5) continue
        if (across(b, box) < 0.4 * Math.min(width(b), width(box)) && Math.abs(b.x0 - box.x0) > 20) continue
        // What follows "Spouse's occupation" on the next row is only the spouse's when it lines up under it.
        if (role?.prior === 0 ? !b.role : !role && b.role?.prior === 0 && Math.abs(b.x0 - box.x0) > 20) continue
        // "Firm's address" doesn't say whose the phone number over it is. A signature does.
        if (role && !b.role && !signs && !b.signs) continue
        if (clash(kinds, b.kinds) || (role && b.role && role.id !== b.role.id)) continue
        const lo = { ...box, x0: Math.min(b.x0, box.x0), x1: Math.max(b.x1, box.x1) }
        if (between(prints.filter((p) => p.prose), lo, b.row, at)) continue
        // "Part II" starts afresh, across the page.
        if (prints.some((p) => under(p, b) && p.y1 > b.row + 2 && p.y1 < at - 2)) continue
        // A heading in between starts the next one. One with its own line does only when it names a person who
        // brings details of their own, or when these are signatures.
        const cut = heads.some((h) => (!h.blank || signs || b.signs || CARRIES.has(h.role.id)) && between([h], box, b.row, at))
        if (cut) continue
        if (!home || b.row > home.row) home = b
      }
      // It doesn't reach over somebody closer who asks for the same.
      const far = home?.row ?? Infinity
      if (blocks.some((b) => b.page === box.page && !taken.has(b) && b.row > far && at - b.row > 5 && b.role?.prior !== 0 && Math.abs(b.x0 - box.x0) < 20 && clash(kinds, b.kinds))) home = null
      // On a joint form, the row after "Your name | SSN" and "Spouse's name | SSN" is the signer's again.
      if (home?.twin && !role && !kinds.some((k) => home!.twin!.kinds.has(k))) home = home.twin
      if (home) {
        home.spots.push(...seg)
        kinds.forEach((k) => home!.kinds.add(k))
        home.x0 = Math.min(home.x0, box.x0)
        home.x1 = Math.max(home.x1, box.x1)
        home.y1 = Math.max(home.y1, box.y1)
        home.row = at
        home.role ||= role
        home.signs ||= signs
        taken.add(home)
      } else {
        const b: Block = { ...box, spots: [...seg], kinds: new Set(kinds), role: role || lead?.role || null, head: lead, name: "", row: at, signs, id: "" }
        if (role?.id === "family") b.twin = blocks.find((o) => o.page === b.page && o.role?.prior !== 0 && Math.abs(o.x0 - b.x0) < 24 && at - o.row > 5 && at - o.row < 48 && kinds.filter((k) => o.kinds.has(k)).length >= Math.min(2, kinds.length))
        blocks.push(b)
        taken.add(b)
      }
    }
  }
  // A signature line often has the name row above it in another column width; both stay as they are, and
  // take whoever is named over them.
  // "Your signature" ends the part above it that is about somebody else.
  const yours = blocks.filter((b) => b.signs && b.role?.prior === 2)
  for (const b of blocks) {
    const top = b.spots[0].y1
    const bars = prints.filter((p) => under(p, b) && p.y1 < top)
    /** Where the last title that ends a heading is. */
    const bar = (part?: boolean) => Math.max(-1, ...bars.filter((p) => p.part || !part).map((p) => p.y1))
    // After "I declare that …", whoever filled the form in signs it, not the relatives listed over it.
    const oath = Math.max(-1, ...prints.filter((p) => p.prose && p.page === b.page && p.y1 < top && /\bI\s+(?:hereby\s+)?(?:declare|certify|attest|swear|affirm|acknowledge)\b/.test(p.text)).map((p) => p.y1))
    const over = heads
      .filter((h) => (h.role.id !== "family" || h.y1 > oath) && !h.row && h.page === b.page && h.y1 < top + 4 && (h.until == null || top < h.until - 2) && h.y1 > bar(h.part) - 4 && (h.within ? top <= h.within.y1 + 2 && b.x0 >= h.within.x0 - 2 && b.x0 <= h.within.x1 : true))
      .filter((h) => (h.over ? under(h, b) : h.wide ? true : top - h.y1 < REACH && h.x0 < b.x1 && h.x1 > b.x0 - 60 && h.x0 > b.x0 - 90 && (h.role.id !== "office" || h.x0 < b.x0 + 60)))
      .filter((h) => h.role.prior || h.wide || !yours.some((o) => o !== b && o.page === b.page && o.y0 > h.y1 && o.row < top))
      .filter((h) => !h.blank || b.signs || (CARRIES.has(h.role.id) && top - h.y1 < 40))
      // "Your name" is the signer's under anybody's heading but a witness's or the office's.
      .filter((h) => h.role.id !== "family" || !b.spots.some((s) => /^\W*(?:\d{1,2}[a-z]?\.?\s+)?your\b/i.test(s.label || "")))
    // The nearest one above, and on one row the one that starts this column.
    over.sort((p, q) => (Math.abs(p.y1 - q.y1) < 4 ? Math.abs(p.x0 - b.x0) - Math.abs(q.x0 - b.x0) : q.y1 - p.y1))
    b.head ||= over[0] || null
    const near = prints
      .filter((p) => p.page === b.page && !p.prose && p.y1 < b.y0 + 2 && b.y0 - p.y1 < 60 && p.x0 < b.x1 && p.x1 > b.x0 - 12 && p.x0 > b.x0 - 60 && isTitle(tidy(p.text)) && !/[.,]$/.test(p.text.trim()))
      .sort((p, q) => q.y1 - p.y1)
    // The first line of a heading of two ("University of Washington", "Office of Sponsored Programs").
    const first = near.length > 1 && near[0].y1 - near[1].y1 < 16 ? near[1] : near[0]
    const owner = b.spots.find((s) => s.ask.owner && isSignKind(s.ask.kinds[0]))?.ask.owner || b.spots.find((s) => s.ask.owner)?.ask.owner
    // The office's part of a form stays the office's, whoever its labels name.
    const part = b.head?.wide && b.head.role.prior === 0 && b.role?.prior !== 2
    // "Claimant's information (if other than the veteran)" is nobody's until somebody says otherwise.
    const spare = heads.find((h) => h.role.id === "other" && h.wide && h.page === b.page && h.y1 < top && h.y1 > bar(h.part) - 4)
    // "Signature of authorized representative" under "COMPANY:" is the company's.
    if (!b.role || part || (b.role.id === "representative" && b.head && b.head.role.prior)) b.role = b.head?.role || null
    const company = b.spots.find((s) => s.ask.kinds[0] === "company" && s.y1 < b.y0 + 24)?.label
    // "Authorized representative" doesn't tell two sides apart when a role does.
    const vague = b.role && b.role.id !== "representative" && /^(?:authori[sz]ed|duly|legal|company)?\s*(?:representative|signatory|signature|officer|agent|person|official)s?$/i.test(tidy(owner || ""))
    if (spare) [b.role, b.shut] = [spare.role, true]
    // "If the participant is under 18, a parent or guardian must sign": what follows is theirs, after somebody has signed.
    const minor = b.role ? undefined : prints.findLast((p) => p.page === b.page && p.y1 < b.y0 + 2 && b.y0 - p.y1 < 110 && MINOR.test(p.text) && /\b(?:parent|guardian)/i.test(p.text))
    if (minor && blocks.some((o) => o.signs && o.page === b.page && o.row < minor.y1)) b.role = { id: "guardian", prior: 0 }
    b.name = [b.head && b.head.role.id === b.role?.id ? b.head.text : "", vague ? "" : owner, b.head?.text, company, first?.text].map((t) => calm(brief(tidy((t || "").replace(/\s+(?:and|&|\/)\s+date\W*$/i, "")))).replace(/^[a-z]/, (c) => c.toUpperCase())).find(isTitle) || (b.role ? calm(b.role.id.toUpperCase()) : "")
  }
  return blocks
}

/**
 * Sorts places into the signer's and everyone else's. `mine` tells whether printed words name the signer,
 * `chosen` is the side they picked for this document ("" for none of them), and `usual` the roles they picked before.
 */
export function partiesOf(spots: Spot[], heads: Head[], prints: Print[], opts: { mine: (text: string) => boolean; halves?: Map<number, number>; chosen?: string | null; usual?: string[] }): Parties {
  const blocks = blocksOf(spots, heads, prints)
  const signing = blocks.filter((b) => b.signs)
  const others = new Set<Block>(signing.filter((b) => b.role?.prior === 0))
  const open = signing.filter((b) => !others.has(b))

  // Signatures close together, with no paragraph between them, are signed by different people.
  const areas: Block[][] = []
  // Two copies of a form on one page are both signed.
  const half = (b: Block) => b.x0 > (opts.halves?.get(b.page) ?? Infinity)
  for (const b of open) {
    const area = areas.find((a) =>
      a.some((o) => o.page === b.page && half(o) === half(b) && Math.abs(o.spots[0].y1 - b.spots[0].y1) < 220 && !prints.some((p) => p.prose && p.page === b.page && p.y1 > Math.min(o.row, b.row) + 2 && p.y1 < Math.max(o.y0, b.y0) - 2))
    )
    if (area) area.push(b)
    else areas.push([b])
  }
  // Each side goes by its role, else by the name over it, else by who signs beside it or where it is on the page,
  // so a second copy of the agreement has the same sides as the first.
  const where = new Map<Block, string>()
  for (const area of areas) {
    const beside = area.length > 1 && area.every((b) => Math.abs(b.spots[0].y1 - area[0].spots[0].y1) < 20)
    for (const b of area) b.id = b.role?.id || (b.name && area.length > 1 ? "name:" + b.name.toLowerCase() : "")
    const known = area.map((b) => b.id).join("|")
    area.forEach((b, i) => {
      if (!b.id && area.length > 1) b.id = `spot:${/[^|]/.test(known) ? known : `${Math.round(b.x0)},${Math.round(b.row)}`}:${i}`
      where.set(b, beside && area.length === 2 ? (i ? "Right signature" : "Left signature") : `${["First", "Second", "Third", "Fourth"][i] || i + 1 + "th"} signature`)
    })
  }
  const around = (b: Block): Box => {
    const [x0, x1] = [Math.min(...b.spots.map((s) => s.x0)), Math.max(...b.spots.map((s) => s.x1))]
    const top = b.head && b.head.page === b.page && b.y0 - b.head.y0 < 70 && !b.head.wide ? b.head.y0 : b.y0
    return { page: b.page, x0, x1, y0: top, y1: Math.max(b.y1, ...b.spots.map((s) => s.foot || 0)) }
  }
  const list = new Map<string, Side & { prior: number; named: boolean }>()
  for (const b of open) {
    if (!b.id) continue
    const named = opts.mine(b.name) || prints.some((p) => p.page === b.page && p.y1 > b.y0 - 44 && p.y0 < b.y1 + 4 && p.x0 < b.x1 && p.x1 > b.x0 && opts.mine(p.text))
    const had = list.get(b.id)
    if (had) had.named ||= named
    else list.set(b.id, { id: b.id, name: b.name || (b.kinds.has("company") ? "Company" : where.get(b)!), page: b.page, box: around(b), prior: b.role?.prior ?? 1, named })
  }
  const all = [...list.values()]
  // Two sides signing next to each other, or named sides in parts of their own ("Section 2. Employer"). One
  // person can go by more than one of the roles forms are written for: "applicant" here, "member" there.
  const together = areas.some((a) => new Set(a.map((b) => b.id)).size > 1)
  const roles = new Set(open.filter((b) => b.role).map((b) => (b.role!.prior === 2 ? "signer" : b.role!.id)))
  const loose = areas.some((a) => a.length === 1 && !a[0].role)
  const contested = together || roles.size > 1 || (roles.size === 1 && loose && !roles.has("signer"))
  let side: (typeof all)[number] | null = null
  let guess = false
  let ask: Side[] | null = null
  if (contested) {
    const named = all.filter((s) => s.named)
    const likely = all.filter((s) => s.prior === 2)
    // Either side of a lease, a loan or a job may be this person's, wherever the other one signs.
    const other = likely.length === 1 ? COUNTERPART[likely[0].id] : undefined
    const even = !!other && (together || likely[0].id !== "employee") && all.some((s) => other.test(`${s.id} ${s.name}`))
    const signer = likely.length && !even && (likely.length === 1 || !together || !areas.some((a) => new Set(a.filter((b) => b.role?.prior === 2).map((b) => b.id)).size > 1)) ? likely[0] : null
    const usual = (opts.usual || []).map((id) => all.find((s) => s.id === id)).find((s) => !!s) || null
    // They said neither side is theirs.
    const none = opts.chosen === ""
    side = none ? null : all.find((s) => s.id === opts.chosen) || (named.length === 1 ? named[0] : null) || usual || signer
    // "Applicant" beside "Seller" is only the likelier one; the employer's own section of a form isn't in doubt.
    guess = !!side && side.id !== opts.chosen && side !== (named.length === 1 ? named[0] : null) && (side !== signer || together)
    // A signature nobody is named for, in a part of its own, is the signer's; the named side is the other one.
    if (!side && !none && !(loose && !together)) ask = all
  } else side = all.length === 1 ? all[0] : null

  const own = new Set<Block>()
  for (const area of areas) {
    const first = area[0]
    // "Signature" further down the page the applicant signed on is somebody else's.
    if (area.length === 1 && !first.role && open.some((b) => b !== first && b.page === first.page && half(b) === half(first) && b.role?.prior === 2 && b.row < first.y0)) continue
    if (new Set(area.map((b) => b.id)).size > 1) {
      // Two tenants sign two lines: this person signs the first.
      const b = side && area.find((x) => x.id === side!.id)
      if (b) own.add(b)
    } else if (!first.role || !contested || first.id === side?.id || (first.role.prior === 2 && side?.prior === 2)) own.add(first)
  }
  const mine = new Set<Spot>()
  const dates = blocks.filter((b) => b.spots.some((s) => s.ask.kinds[0] === "date" && !s.ask.role))
  const far = (a: Block, b: Block) => (a.page === b.page ? Math.abs(a.row - b.row) : Infinity)
  /** The signature a date on its own goes with. One signature takes one date, the nearest. */
  const dated = (b: Block) => {
    const by = signing.filter((o) => far(o, b) < 40).sort((p, q) => far(p, b) - far(q, b))[0]
    return by && !dates.some((o) => o !== b && far(o, by) < far(b, by)) ? by : by ? null : undefined
  }
  /** The signature "Title of signatory" is about: the one on its row. */
  const signedBy = (s: Spot) =>
    /\bsign(?:atory|er)\b/i.test(s.ask.owner) && !isSignKind(s.ask.kinds[0]) ? signing.filter((o) => o.page === s.page && Math.abs(o.row - s.y1) < 14).sort((p, q) => Math.abs(p.x0 - s.x0) - Math.abs(q.x0 - s.x0))[0] : undefined
  // Roles named elsewhere, such as "Tenant name" at the top of the lease.
  const sideRole = (own.size && [...own].find((b) => b.role)?.role?.id) || (side && !/^(?:name|spot):/.test(side.id) ? side.id : null)
  const named = new Set(blocks.flatMap((b) => (b.role && b.role.prior > 0 ? [b.role.id] : [])))
  // On a certificate the employer signs, "working as a ______" is about the worker it names.
  const about = side?.prior === 1 || (own.size === 1 && [...own][0].role?.prior === 1) ? blocks.some((b) => !b.signs && b.spots.some((s) => s.ask.role?.prior === 2)) : false
  const isMe = (r: Role | null) => {
    if (!r) return !about
    if (r.prior === 0) return false
    if (sideRole) return r.id === sideRole || (r.prior === 2 && [...own].some((b) => b.role?.prior === 2))
    if (r.prior === 2) return true
    // "Client name" on a form with no other side is the person filling it in.
    return !ask && named.size === 1 && FILLS_FORMS.has(r.id)
  }
  for (const b of blocks) {
    if (b.shut) continue
    if (b.signs) {
      if (own.has(b)) for (const s of b.spots) if (!s.ask.role || s.ask.role.prior > 0) mine.add(s)
      continue
    }
    // "Title" with nothing about a person near it is a project's or a document's.
    if (b.spots.every((s) => /^\W*title\W*$/i.test(s.label || ""))) continue
    const by = dated(b)
    for (const s of b.spots) {
      const role = s.ask.role || b.role
      // On the row of somebody else's signature.
      const beside = signing.filter((o) => o.page === s.page && (Math.abs(o.row - s.y1) < 6 || o.spots.some((x) => isSignKind(x.ask.kinds[0]) && level(x, s))))
      if (beside.length && !beside.some((o) => own.has(o))) continue
      // By the signatures, nothing is anybody's until the person says which one is theirs.
      if (ask && !role && open.some((o) => o.page === b.page && Math.abs(o.row - b.row) < 160)) continue
      // "[Name of seller]" under a line and "Date" beside it: the seller's.
      if (s.ask.kinds[0] === "date" && !s.ask.role && spots.some((x) => x.page === s.page && x.ask.role && !isMe(x.ask.role) && x.ask.kinds[0] === "name" && level(x, s))) continue
      const signs = signedBy(s)
      if (signs) {
        if (own.has(signs)) mine.add(s)
        continue
      }
      // A date on a signature's row is that signature's, whoever else the row names.
      const signed = s.ask.kinds[0] === "date" && !s.ask.role && (!role || (by && Math.abs(by.row - s.y1) < 6))
      if (signed ? (by === undefined ? !ask : !!by && own.has(by)) : isMe(role)) mine.add(s)
    }
  }
  // A second set of contact details, such as the clinic's after the patient's, is somebody else's, unless it
  // says "your" or sits by the signer's own signature.
  const asked = new Map<string, Set<string>>()
  for (const b of blocks) {
    const theirs = b.spots.filter((s) => mine.has(s))
    const kinds = new Set(theirs.flatMap((s) => s.ask.kinds.map((k) => ABOUT[k] || "")).filter(Boolean))
    const at = `${b.page}:${half(b)}`
    const before = asked.get(at) || new Set<string>()
    const again = [...kinds].filter((k) => before.has(k))
    const near = [...own].some((o) => o.page === b.page && Math.abs(o.row - b.row) < 60)
    // "To be completed by the applicant" over the whole page doesn't make the references on it the applicant's.
    const open = !b.role || (!!b.head?.wide && b.head.role.id === b.role.id)
    // "References:" over the first of two columns is over the second as well.
    const column = (!b.head || b.head.wide) && blocks.some((o) => o.page === b.page && o.x1 < b.x0 + 4 && o.role?.prior === 0 && o.head && !o.head.wide && Math.abs(o.spots[0].y1 - b.spots[0].y1) < 6 && [...b.kinds].filter((k) => o.kinds.has(k)).length > 1)
    if (!b.signs && open && !near && (again.length > 1 || column) && !theirs.some((s) => s.ask.role || /\b(?:your|my)\b/i.test(s.label || ""))) for (const s of theirs) mine.delete(s)
    else asked.set(at, new Set([...before, ...kinds]))
  }
  const plain = ({ id, name, page, box }: Side): Side => ({ id, name, page, box })
  return { mine, ask: ask && ask.length > 1 ? ask.map(plain) : null, side: side && contested ? { ...plain(side), guess } : null, sides: contested ? all.map(plain) : [] }
}

/** Who signs the other half of a contract with the roles that otherwise mean the person filling in a form. */
const COUNTERPART: Record<string, RegExp> = { tenant: /\blandlord\b/i, borrower: /\blender\b/i, employee: /\bemployer\b/i }

/** Ways of asking who somebody is and how to reach them. */
const ABOUT: Record<string, string> = { name: "name", firstName: "name", lastName: "name", address: "address", street: "address", city: "address", zip: "address", phone: "phone", email: "email", fax: "fax", company: "company", jobTitle: "jobTitle" }

/** Sides that forms with only one side are written for. */
const FILLS_FORMS = new Set(["client", "contractor", "buyer", "recipient", "investor", "licensee", "second party", "requester", "owner"])
