// What a document asks for that the active set doesn't have, for Smart Fill's "This form also asks for …".
import { emptyBlanks, fillPlaces, othersRooms, type Blank, type FillPlan, type Layout, type Rect } from "./autofill"
import type { Field } from "./fields"
import { askOf, detailToAdd, roleOf } from "./labels"
import { calm } from "./parties"
import type { SigSet, Tab } from "./types"

export const cleanLabel = (s: string) => s.trim().replace(/[\s:*.]+$/, "")
export const sameLabel = (a: string, b: string) => cleanLabel(a).toLowerCase() === cleanLabel(b).toLowerCase()

/** A short form: at most this many blanks to type in, and this many other labels. A long form's are its own business. */
const SHORT = { blanks: 12, labels: 4 }

/**
 * Whether a label still says what it is once it's in someone's details. "Number" and "Here" don't, "This authorizes" is the
 * start of a sentence, and an amount, a reason or a price belongs to the one document.
 */
const worthKeeping = (label: string) =>
  /^[A-Z][^()[\]“”"<>•$,\d:\ufffd]*$/.test(label) &&
  (/^website$/i.test(label) || /\S\s+\S/.test(label)) &&
  label.split(/\s+/).length <= 4 &&
  !/^(?:i|we|it|this|these|the|please|enter|circle|check|select|print|type|details|terms|name\s+of|here)\b|\b(?:amount|price|total|reason|receipt|refund|attendance|instructions|only)\b/i.test(label) &&
  !/^(?:yes|no|x+)\b|\b(?:sign|signed|signature|initials?|dated?|page)\b|\b(?:of|and|or|the|to|by|for|at|on|if|this|in|a)$/i.test(label)

/** Whether a blank is a place Smart Fill found to be someone else's. */
export const isOthers = (b: Blank, others: Rect[]) =>
  others.some((r) => r.page === b.page && Math.min(r.x1, b.x1) - Math.max(r.x0, b.x0) > 0.5 * Math.min(r.x1 - r.x0, b.x1 - b.x0) && Math.min(r.y1, b.y1) - Math.max(r.y0, b.y0) > 2)

/**
 * The details a document asks this person for that the set doesn't have: the ones Smart Fill knows, by name,
 * then on a short form any other label, such as "Project name". Leaves out places meant for someone else,
 * signatures and dates.
 */
export function missingDetails(plan: FillPlan, layout: Layout, set: SigSet, doc: Pick<Tab, "annos" | "cleared" | "notBlanks">, fields: Field[]): string[] {
  const { lacks } = fillPlaces(plan, layout, set, doc.annos, fields, doc.cleared)
  const out: string[] = []
  for (const p of lacks.sort((a, b) => a.page - b.page || a.y1 - b.y1 || a.x0 - b.x0)) {
    const name = detailToAdd(set, p.ask.kinds[0])
    if (name && !out.includes(name)) out.push(name)
  }
  // Long documents are rarely forms, as in useBlanks; reading their blanks would slow the result down.
  if (layout.pages.length > 60) return out
  const others = othersRooms(plan)
  const more: string[] = []
  const blanks = emptyBlanks(layout, doc.annos, fields, doc.cleared).filter((b) => b.kind === "text" && !doc.notBlanks?.includes(b.id) && !isOthers(b, others))
  if (blanks.length > SHORT.blanks) return out
  for (const b of blanks) {
    const label = cleanLabel(b.label)
    if (!worthKeeping(label) || askOf(label, set) || roleOf(label) || set.details.some((d) => sameLabel(d.key, label)) || more.some((k) => sameLabel(k, label))) continue
    more.push(calm(label))
  }
  return more.length > SHORT.labels ? out : [...out, ...more]
}
