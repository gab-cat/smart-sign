// The finish line: Tab through the blanks still empty, the blank count, Smart Fill asking for what's
// missing and reviewing its work, and items that snap into a blank when placed near one.
// Every placement here goes through `placeInBlank` (lib/autofill), the one placement Smart Fill uses.
import { toast } from "sonner"
import { blankAt, emptyBlanks, fillPlaces, layoutNow, layoutOf, listedBlanks, othersRooms, placeInBlank, planFill, type Blank, type FillPlan, type FillWhat, type Layout } from "@/lib/autofill"
import { fieldsNow, fieldsOf, type Field } from "@/lib/fields"
import { canFill, conceptOf } from "@/lib/labels"
import { cleanLabel, isOthers, missingDetails, sameLabel } from "@/lib/missing"
import { annoHeight, type PagePlanItem } from "@/lib/pdf"
import type { Anno, Mode, NewAnno, SigSet, Tab } from "@/lib/types"
import { blanksNow, readBlanks } from "./blanks"
import {
  addAnnos,
  checkpoint,
  clickField,
  commitEditing,
  fillBlank,
  getPageInView,
  getViewer,
  pickChoice,
  removeAnno,
  revealItem,
  smartFill,
  switchTab,
} from "./docs"
import { isFilesView } from "./files-view"
import { patchActiveSet } from "./sets"
import { activeSet, activeTab, getState, setState, subscribe, updateTab } from "./store"

// ---------- Reading order ----------

type Spot = { page: number; x0: number; y1: number }
/** The order `emptyBlanks` lists blanks in: by page, then by row (bottoms within a few points), then left to right. */
const order = (a: Spot, b: Spot) => a.page - b.page || (Math.abs(a.y1 - b.y1) < 5 ? a.x0 - b.x0 : a.y1 - b.y1)
const spotOf = (a: Anno): Spot => ({ page: a.page, x0: a.x, y1: a.y + annoHeight(a) })

/** Focus is on the page or in an item, not in the sidebar, the toolbar or a field. */
export function focusOnPage() {
  const a = document.activeElement
  if (!a || a === document.body || a === document.documentElement) return true
  return !!getViewer()?.contains(a)
}

const tabOf = (id: string) => getState().tabs.find((t) => t.id === id) || null

// ---------- Tab through blanks ----------

/** The blank the last key filled, so the next Tab goes on from there. */
let lastFill: (Spot & { tabId: string; item: number | null }) | null = null

/** Scrolls only when the blank is outside the middle of the view, so stepping along a row stays still. */
function keepInView(b: Blank) {
  const t = activeTab()
  const v = getViewer()
  const el = v?.querySelector<HTMLElement>(`.pdf-page[data-page="${b.page}"]`)
  if (!t || !v || !el) return
  const top = el.offsetTop + b.y0 * t.scale
  const bottom = el.offsetTop + b.y1 * t.scale
  const h = v.clientHeight
  if (top >= v.scrollTop + h * 0.12 && bottom <= v.scrollTop + h * 0.82) return
  const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches
  v.scrollTo({ top: Math.max(0, (top + bottom) / 2 - h * 0.4), behavior: smooth ? "smooth" : "auto" })
}

/** Makes a blank the current one: outlined on the page, filled by the next key. */
export function goToBlank(b: Blank) {
  const t = activeTab()
  if (!t) return
  if (t.view !== "sign") updateTab(t.id, { view: "sign" })
  // Keys go to the page from here, not to the button or row that led here.
  const a = document.activeElement as HTMLElement | null
  if (a && a !== document.body && !getViewer()?.contains(a)) a.blur()
  setState({ blank: { tabId: t.id, blank: b }, selected: null, mode: null, spot: null })
  requestAnimationFrame(() => keepInView(b))
}

/** The first blank Still blank lists, as the blank count's button goes to. */
export function goToFirstBlank() {
  const t = activeTab()
  const list = t && blanksNow(t)
  const first = list && listedBlanks(list)[0]
  if (first) goToBlank(first)
  else if (list) toast("No blanks left.")
}

/** Where the person is: the current blank, the blank just filled, the selected item, or the page in view. */
function hereOf(t: Tab): (Spot & { id?: string }) | null {
  const s = getState()
  if (s.blank?.tabId === t.id) return { ...s.blank.blank, id: s.blank.blank.id }
  // The blank just filled or left counts while nothing else is selected and it's still near the view.
  const near = lastFill && Math.abs(lastFill.page - getPageInView()) <= 1
  if (near && lastFill!.tabId === t.id && (s.selected === lastFill!.item || (s.selected == null && !t.annos.some((a) => a.id === lastFill!.item)))) return lastFill
  const a = s.selected != null ? t.annos.find((x) => x.id === s.selected) : null
  return a ? spotOf(a) : null
}

/** Tab and ⇧Tab: the next or previous blank in reading order from where the person is. */
export function stepBlank(dir: 1 | -1) {
  const t0 = activeTab()
  if (!t0) return
  const here = hereOf(t0)
  // Commits text being typed; an empty new box goes away.
  commitEditing()
  const t = activeTab()!
  const list = blanksNow(t)
  if (!list) {
    // Not read yet (a long document, or just opened): read it, then go on.
    readBlanks(t).then(
      () => activeTab()?.id === t.id && layoutNow(t.pages) && stepBlank(dir),
      () => toast("Could not read the blanks in this document.")
    )
    return
  }
  if (!list.length) {
    setState({ blank: null })
    return void toast("No blanks left.")
  }
  let next: Blank | undefined
  if (here) {
    const at = here.id ? list.findIndex((b) => b.id === here.id) : -1
    if (at >= 0) next = list[(at + dir + list.length) % list.length]
    else if (dir > 0) next = list.find((b) => order(b, here) > 0) || list[0]
    else next = [...list].reverse().find((b) => order(b, here) < 0) || list[list.length - 1]
  } else {
    const page = getPageInView()
    next = dir > 0 ? list.find((b) => b.page >= page) || list[0] : [...list].reverse().find((b) => b.page <= page) || list[list.length - 1]
  }
  goToBlank(next)
}

/** Leaves the current blank (Esc). The next Tab goes on from it. */
export function leaveBlank() {
  const b = getState().blank
  if (b) lastFill = { tabId: b.tabId, page: b.blank.page, x0: b.blank.x0, y1: b.blank.y1, item: null }
  setState({ blank: null })
}

function current() {
  const cur = getState().blank
  const t = cur && tabOf(cur.tabId)
  return cur && t ? { t, b: cur.blank } : null
}

const isBox = (b: Blank) => b.kind === "check" || b.kind === "radio"

function placed(t: Tab, b: Blank, item: number | null) {
  if (item == null) return
  lastFill = { tabId: t.id, page: b.page, x0: b.x0, y1: b.y1, item }
  setState({ blank: null })
}

function fill(t: Tab, b: Blank, what: FillWhat, edit = false) {
  placed(t, b, fillBlank(t.id, b, what, { edit }))
}

/** A list field shows its options, as a click on it does. */
function openChoice(b: Blank) {
  const t = activeTab()
  const el = getViewer()?.querySelector<HTMLElement>(`.pdf-page[data-page="${b.page}"]`)
  if (!t || !el) return
  const r = el.getBoundingClientRect()
  const x = r.left + ((b.x0 + b.x1) / 2) * t.scale
  const y = r.top + ((b.y0 + b.y1) / 2) * t.scale
  const spot = document.elementsFromPoint(x, y).find((n): n is HTMLElement => n instanceof HTMLElement && n.matches('.field-spot[data-kind="choice"]'))
  spot?.click()
}

/** S, I, D, C, X or Return on the current blank. */
export function fillCurrent(k: "signature" | "initials" | "date" | "check" | "cross" | "enter") {
  const c = current()
  if (!c) return
  const { t, b } = c
  const f = b.field
  if (k === "check" || k === "cross") return fill(t, b, { mark: k })
  if (k === "enter") {
    if (f?.kind === "choice") return openChoice(b)
    if (f) {
      // As a click on the field: a text field starts text (or edits its value), a box ticks.
      clickField(t.id, f)
      return placed(t, b, getState().selected)
    }
    return fill(t, b, { text: "" }, true)
  }
  if (isBox(b)) return void toast("Press C or X to mark this box.")
  if (f?.kind === "choice") return void toast("Press Return to see the choices, or type the first letter of one.")
  if (k === "date") return fill(t, b, { date: true })
  fill(t, b, { slot: k })
}

/** A character typed on the current blank starts text there with it. A list picks its first option that starts with it. */
export function typeInBlank(ch: string) {
  const c = current()
  if (!c) return
  const { t, b } = c
  if (isBox(b)) return void toast("Press C or X to mark this box.")
  const f: Field | undefined = b.field
  if (f?.kind === "choice") {
    const o = f.options.find((x) => x.label.toLowerCase().startsWith(ch.toLowerCase()))
    if (!o) return void toast(`No choice starts with ${ch}.`)
    pickChoice(t.id, f, o.label)
    return placed(t, b, getState().selected)
  }
  fill(t, b, { text: ch }, true)
}

/**
 * For the export message when the window is too narrow for the blank count in the toolbar:
 * " 2 places are still blank." Empty when the count shows, or nothing is left.
 */
export function blanksNote(t: Tab) {
  const slot = document.querySelector<HTMLElement>(".blank-count")
  if (slot && slot.offsetWidth > 0) return ""
  const now = tabOf(t.id) || t
  const n = listedBlanks(blanksNow(now) || []).length
  return n ? ` ${n} ${n === 1 ? "place is" : "places are"} still blank.` : ""
}

// ---------- Not a blank ----------

/** Takes a blank off Still blank and the count, for good: it's saved with the document. One undo step. */
export function dismissBlank(tabId: string, b: Blank) {
  const t = tabOf(tabId)
  if (!t) return
  // A radio group is one question: all its options go.
  const group = b.field?.kind === "radio" ? (blanksNow(t) || []).filter((x) => x.field?.name === b.field!.name).map((x) => x.id) : []
  const ids = [...new Set([b.id, ...group, ...(t.notBlanks || [])])]
  checkpoint(t.id)
  updateTab(t.id, { notBlanks: ids, dirty: true })
  if (getState().blank?.blank.id === b.id) setState({ blank: null })
}

// ---------- Smart Fill asks for what's missing ----------

/** "Address", "Address and Tax ID", "A, B and C"; a long list ends "and 3 more". */
function joinLabels(list: string[]) {
  const shown = list.length > 4 ? [...list.slice(0, 3), `${list.length - 3} more`] : list
  return shown.length < 2 ? shown[0] : `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`
}

// Two buttons leave the sentence too narrow a column, so they go under it.
const REVIEW_CLASS = { toast: "!flex-wrap", content: "!basis-full", actionButton: "!ml-0", cancelButton: "!rounded-md !font-medium !h-6 !px-2 !ml-auto !bg-secondary !text-secondary-foreground" }

// The last Smart Fill run in each document, so Review can also start from Search and the Edit menu:
// the result notice goes away, and a keyboard can't reach its buttons.
const lastRun = new Map<string, number[]>()
export const hasRun = (tabId: string) => lastRun.has(tabId)

/** What the last Smart Fill run placed in a document and is still on its pages. */
export function lastFilled(tabId: string): number[] {
  const t = tabOf(tabId)
  const ids = lastRun.get(tabId)
  return t && ids ? ids.filter((id) => t.annos.some((a) => a.id === id)) : []
}

/** Items marked as Smart Fill's work, for the side its plan took. */
export const asSmart = (items: NewAnno[], plan: FillPlan) => items.map((a) => ({ ...a, smart: { side: plan.parties.side?.id ?? null, ...(a.type === "text" ? { text: a.text } : {}) } }))
const smartItems = (tabId: string) => (tabOf(tabId)?.annos || []).filter((a) => a.smart && (a.type !== "text" || a.text === a.smart.text))

/** Everything Smart Fill placed in a document that nobody has typed over since: another side takes these back. */
export const smartFilled = (tabId: string) => smartItems(tabId).map((a) => a.id)

/** The side Smart Fill took in a document, while what it placed is there: running it again keeps to it. */
export const sideOf = (tabId: string) => smartItems(tabId).find((a) => a.smart!.side)?.smart!.side ?? null
/** Whether Smart Fill took one of several sides here. */
export const canChangeSide = (tabId: string) => sideOf(tabId) != null

/** Opens the dialog that asks which side this person signs for, after Smart Fill has taken one. */
export function changeSide(tabId: string) {
  onTab(tabId, async () => {
    const t = tabOf(tabId)
    if (!t) return
    // The pages may have changed since, and with them where each side signs.
    await Promise.all([layoutOf(t.pages), fieldsOf(t.pages, t.doc).catch(() => null)])
    const sides = planNow(t)?.plan.parties.sides || []
    if (sides.length) setState({ sides: { tabId, sides, now: sideOf(tabId), rest: true } })
  })
}

/** Fills a document as one of its sides, or with null leaves both signature blocks empty and fills the rest. */
export function fillAsSide(id: string | null) {
  const ask = getState().sides
  // The dialog's buttons can still be pressed while it fades out over another document.
  if (!ask || ask.tabId !== getState().activeTabId) return
  setState({ sides: null })
  if (ask.now != null && id === ask.now) return
  // A side that goes by its role is taken in the next agreement too. A name or a position says nothing about that one.
  if (id && !/^(?:name|spot):/.test(id)) patchActiveSet({ sides: [id, ...(activeSet().sides || []).filter((x) => x !== id)].slice(0, 8) })
  void smartFill({ side: id ?? "", redo: ask.now != null })
}

/** A document's plan as it stands, for its side and the active set, when its pages have been read. */
function planNow(t: Tab, set = activeSet()) {
  const layout = layoutNow(t.pages)
  const fields = fieldsNow(t.pages)?.fields || []
  return layout ? { layout, fields, plan: planFill(layout, fields, set, sideOf(t.id)) } : null
}

/** The details this form asks for that the active set doesn't have. The menus ask often, so the last answer is kept. */
export function missingNow(tabId: string): string[] {
  const t = tabOf(tabId)
  const now = t && planNow(t)
  if (!now) return []
  const key = [t.annos, t.cleared, t.notBlanks, now.plan]
  if (!asked || asked.key.some((v, i) => v !== key[i])) asked = { key, labels: missingDetails(now.plan, now.layout, activeSet(), t, now.fields) }
  return asked.labels
}
let asked: { key: unknown[]; labels: string[] } | null = null

/** Opens the dialog that takes those details, as Add them on the Smart Fill result does. */
export function askMissing(tabId: string) {
  const labels = missingNow(tabId)
  if (labels.length) setState({ missing: { tabId, labels } })
}

let result: string | number | null = null
/**
 * Smart Fill's result: how many places it filled, and for whom in an agreement with sides, with Review to
 * step through them. When the form asks for details the set doesn't have, it names them and offers to add
 * them. When only an earlier pick says which side is this person's, it offers to change that instead.
 */
export function smartFillResult(opts: { tabId: string; ids: number[]; count: number; where: string; plan: FillPlan; layout: Layout; fields: Field[]; set: SigSet }) {
  const t = tabOf(opts.tabId)
  if (!t) return
  const { side } = opts.plan.parties
  // One result at a time: the last one's Review would be about places that have since changed.
  const say = (...args: Parameters<typeof toast>) => {
    if (result != null) toast.dismiss(result)
    result = toast(...args)
  }
  if (opts.ids.length) lastRun.set(opts.tabId, opts.ids)
  const missing = missingDetails(opts.plan, opts.layout, opts.set, t, opts.fields)
  const ask = missing.length ? { label: "Add them", onClick: () => setState({ missing: { tabId: opts.tabId, labels: missing } }) } : null
  const change = side?.guess ? { label: "Change side", onClick: () => changeSide(opts.tabId) } : null
  const n = opts.count
  if (!n) {
    const hasAny = opts.set.signature || opts.set.details.some((d) => d.key.trim() && d.value.trim())
    const scan = !opts.layout.lines.length && !opts.fields.length
    const none = scan ? "Smart Fill can't read this PDF. Its pages look like scans, so place your details by hand." : hasAny ? "Found no empty fields for your details." : "Add your details first."
    if (!ask) return void say(none)
    return void say(`${none} This form asks for ${joinLabels(missing)}.`, { action: ask, duration: 10000 })
  }
  const review = { label: "Review", onClick: () => startReview(opts.tabId, opts.ids) }
  const filled = `Filled ${n} ${n === 1 ? "place" : "places"}${side ? ` as ${side.name}` : ""}${opts.where}.`
  if (change) return void say(filled, { action: change, cancel: review, duration: 12000, classNames: REVIEW_CLASS })
  if (!ask) return void say(`${filled} ${n === 1 ? "Check it" : "Check them"}, then export.`, { action: review, duration: 8000 })
  say(`${filled} This form also asks for ${joinLabels(missing)}.`, { action: ask, cancel: review, duration: 12000, classNames: REVIEW_CLASS })
}

/**
 * Fills the places for each detail given a value, as one undo step, and keeps each value in the active
 * set's details. An empty value is skipped.
 */
export function fillMissing(tabId: string, values: { label: string; value: string }[]) {
  const t = tabOf(tabId)
  const given = values.map((v) => ({ label: cleanLabel(v.label), value: v.value.trim() })).filter((v) => v.value)
  setState({ missing: null })
  if (!t || !given.length) return
  const set = activeSet()
  // A detail with this label but no value takes it; others are added.
  const details = set.details.map((d) => {
    const v = given.find((x) => sameLabel(x.label, d.key) && !d.value.trim())
    return v ? { ...d, value: v.value } : d
  })
  for (const v of given) if (!details.some((d) => sameLabel(d.key, v.label))) details.push({ key: v.label, value: v.value })
  patchActiveSet({ details })
  const items: NewAnno[] = []
  // Only what the set couldn't fill before: places somebody emptied on purpose stay empty.
  const now = planNow(t)
  let count = 0
  if (now) {
    const more = fillPlaces(now.plan, now.layout, activeSet(), t.annos, now.fields, t.cleared, (p) => !canFill(set, p.ask.kinds[0]))
    items.push(...more.items)
    count = more.places.length
  }
  const others = now ? othersRooms(now.plan) : []
  const left = (now ? emptyBlanks(now.layout, [...t.annos, ...items.map((x, i) => ({ ...x, id: -1 - i }) as Anno)], now.fields, t.cleared) : []).filter((b) => b.kind === "text" && !isOthers(b, others))
  // The plan has the places of the details it knows. Any other goes by its label.
  for (const v of given)
    for (const b of left) {
      if (conceptOf(v.label) || !sameLabel(b.label, v.label)) continue
      const item = placeInBlank(b, { text: v.value }, { layout: layoutNow(t.pages), pages: t.pages, set, existing: t.annos })
      if (!item) continue
      items.push(item)
      count++
    }
  const ids = addAnnos(now ? asSmart(items, now.plan) : items, { select: false, tabId })
  if (getState().activeTabId === tabId) setState({ flash: ids })
  const names = joinLabels(given.map((v) => v.label))
  toast(`${count ? `Filled ${count} more ${count === 1 ? "place" : "places"}. ` : ""}${names} ${given.length === 1 ? "is" : "are"} now in your details.`)
}

/**
 * Dismissed blanks after the pages change. A blank's id holds its page, so each follows its page to the
 * new place; one on a page that was turned or removed is forgotten, since its place is no longer the same.
 */
export function movedNotBlanks(ids: string[] | undefined, plan: PagePlanItem[]): string[] | undefined {
  if (!ids?.length) return ids
  // A page can appear more than once (Duplicate): its dismissals go with every copy.
  const to = new Map<number, number[]>()
  plan.forEach((item, i) => {
    if (item.src === "self" && !item.rotate) to.set(item.index, [...(to.get(item.index) || []), i])
  })
  const out: string[] = []
  for (const id of ids) {
    const part = id.split(":")
    // "d:page:…" for a drawn blank, "f:name:page:x:y" for a field, whose name may hold colons.
    const k = id.startsWith("d:") ? 1 : part.length - 3
    for (const page of to.get(Number(part[k])) || []) out.push([...part.slice(0, k), String(page), ...part.slice(k + 1)].join(":"))
  }
  return out
}

// ---------- Review Smart Fill's work ----------

/** Runs `fn` once `tabId` is the document on screen. */
function onTab(tabId: string, fn: () => void) {
  if (getState().activeTabId === tabId) return fn()
  switchTab(tabId)
  // Switching can finish at once, and then nothing further would tell the listener below.
  if (getState().activeTabId === tabId) return void requestAnimationFrame(fn)
  const stop = subscribe(() => {
    if (getState().activeTabId !== tabId) return
    stop()
    clearTimeout(timer)
    requestAnimationFrame(fn)
  })
  const timer = setTimeout(stop, 3000)
}

export function startReview(tabId: string, ids: number[]) {
  onTab(tabId, () => {
    const t = tabOf(tabId)
    if (!t) return
    const list = ids
      .map((id) => t.annos.find((a) => a.id === id))
      .filter((a): a is Anno => !!a)
      .sort((a, b) => order(spotOf(a), spotOf(b)))
      .map((a) => a.id)
    if (!list.length) return void toast("Those places are no longer on the page.")
    commitEditing()
    setState({ review: { tabId, ids: list, at: 0 }, blank: null, mode: null })
    showReview()
  })
}

function showReview() {
  const r = getState().review
  if (!r) return
  revealItem(r.ids[r.at])
  toast(`${r.at + 1} of ${r.ids.length}`, {
    id: "review",
    description: "Return keeps it. Delete removes it. Esc stops.",
    duration: Infinity,
    action: { label: "Done", onClick: () => endReview() },
  })
}

/** Return or Tab keeps the place and goes on; ⇧Tab goes back. */
export function reviewStep(dir: 1 | -1) {
  const r = getState().review
  const t = r && tabOf(r.tabId)
  if (!r || !t) return endReview()
  commitEditing()
  // Places deleted some other way meanwhile drop out.
  const cur = r.ids[r.at]
  const ids = r.ids.filter((id) => t.annos.some((a) => a.id === id))
  const at = Math.max(0, (ids.indexOf(cur) >= 0 ? ids.indexOf(cur) : r.at - 1) + dir)
  if (at >= ids.length) return endReview(ids.length)
  setState({ review: { ...r, ids, at } })
  showReview()
}

/** Delete removes the place and goes on to the next. */
export function reviewRemove() {
  const r = getState().review
  if (!r) return
  const id = r.ids[r.at]
  removeAnno(id)
  const ids = r.ids.filter((x) => x !== id)
  if (r.at >= ids.length) return endReview(ids.length)
  setState({ review: { ...r, ids } })
  showReview()
}

/** Esc, Done, or past the last place. `kept` says how many places were reviewed to the end. */
export function endReview(kept?: number) {
  if (!getState().review) return
  setState({ review: null })
  toast.dismiss("review")
  if (kept != null) toast(kept ? `Reviewed ${kept} ${kept === 1 ? "place" : "places"}.` : "Removed every place Smart Fill filled.")
}

/** A review is going on in the document on screen. */
export const reviewing = (s = getState()) => !!s.review && s.review.tabId === s.activeTabId

// ---------- Snapping into a blank ----------

/** How near a blank, in points, a placed item snaps into it. */
const SNAP = 6

/** What a placing mode puts in a blank. Pictures, stamps and shapes go where they're put. */
function whatFor(m: Mode): { what: FillWhat; edit: boolean; mark: boolean } | null {
  if (m.type === "sig") return { what: { slot: m.slot }, edit: false, mark: false }
  if (m.type === "mark") return { what: { mark: m.kind }, edit: false, mark: true }
  if (m.type === "text") return { what: { text: m.text || "" }, edit: !m.text, mark: false }
  return null
}

/** Marks go in tick boxes and small boxes; text and signatures in lines, boxes and text fields. */
const fits = (b: Blank, mark: boolean) =>
  mark
    ? isBox(b) || (b.source === "drawn" && b.line == null && !b.cells && Math.min(b.x1 - b.x0, b.y1 - b.y0) <= 30)
    : b.kind === "text" || b.kind === "signature"

/** The blank a placing mode would snap into at a page point. `given` is a right-clicked blank. */
function snapTarget(t: Tab, m: Mode, page: number, x: number, y: number, given?: Blank) {
  const w = whatFor(m)
  if (!w) return null
  if (given) return fits(given, w.mark) ? { blank: given, ...w } : null
  const list = blanksNow(t)
  const blank = list && blankAt(list.filter((b) => fits(b, w.mark)), page, x, y, SNAP)
  return blank ? { blank, ...w } : null
}

/** Someone else's signature is placed from the picture the mode carries, not from the active set. */
function setFor(m: Mode): SigSet | undefined {
  return m.type === "sig" && m.img ? { ...activeSet(), [m.slot]: m.img } : undefined
}

let preview: { key: unknown[]; item: NewAnno | null } | null = null
/** The item a click here would place, snapped into a blank; null when it would go where it's put. */
export function snapPreview(t: Tab, m: Mode, page: number, x: number, y: number): NewAnno | null {
  const s = snapTarget(t, m, page, x, y)
  if (!s) return null
  const own = activeSet()
  const set = setFor(m) || own
  // Worked out once per blank while the pointer moves over it.
  const key = [s.blank.id, m.id, m.type === "text" ? m.text : null, t.annos, t.pages, own, m.type === "sig" ? m.img : null]
  if (preview && preview.key.every((v, i) => v === key[i])) return preview.item
  const item = placeInBlank(s.blank, s.what, { layout: layoutNow(t.pages), pages: t.pages, set, existing: t.annos })
  preview = { key, item }
  return item
}

/** Places into the blank at or near a point, as `fillBlank` does. False when there's none to snap to. */
export function snapPlace(t: Tab, m: Mode, page: number, x: number, y: number, given?: Blank) {
  const s = snapTarget(t, m, page, x, y, given)
  return !!s && fillBlank(t.id, s.blank, s.what, { edit: s.edit, set: setFor(m) }) != null
}

/**
 * Where an item being dragged lands when its spot is near a blank: text on the line, a signature
 * sized to it, a mark in the box. `x`, `y` is where its top-left would go, `w`, `h` its size.
 * `blanks` leaves out the dragged item, so the blank it sits in counts as empty.
 */
export function snapMove(t: Tab, a: Anno, blanks: Blank[], x: number, y: number, w: number, h: number): Partial<Anno> | null {
  let what: FillWhat
  let set = activeSet()
  if (a.type === "text") {
    what = { text: a.text }
    set = { ...set, style: { font: a.font, size: a.size, bold: a.bold, italic: a.italic, underline: a.underline, color: a.color } }
  } else if (a.type === "sig") {
    what = { slot: a.slot }
    set = { ...set, [a.slot]: { src: a.src, w: a.w, h: a.h } }
  } else if (a.type === "mark") what = { mark: a.kind }
  else return null
  const mark = a.type === "mark"
  // Text is placed by its left end, the rest by their middle.
  const px = a.type === "text" ? x : x + w / 2
  const b = blankAt(
    blanks.filter((z) => fits(z, mark)),
    a.page,
    px,
    y + h / 2,
    SNAP
  )
  if (!b) return null
  const others = t.annos.filter((o) => o.id !== a.id)
  const p = placeInBlank(b, what, { layout: layoutNow(t.pages), pages: t.pages, set, existing: others })
  if (!p) return null
  if (p.type === "text") return { x: p.x, y: p.y, size: p.size, cell: p.cell, wrap: p.wrap } as Partial<Anno>
  if (p.type === "sig" || p.type === "mark") return { x: p.x, y: p.y, w: p.w, h: p.h } as Partial<Anno>
  return null
}

/** The blanks an item could be dragged into: every other item stays where it is. */
export const blanksWithout = (t: Tab, id: number) => blanksNow(t, t.annos.filter((a) => a.id !== id)) || []

// ---------- Keys and clean-up ----------

const overlay = () =>
  !!document.querySelector('[role="menu"]:not([data-closed]), [role="dialog"]:not([data-closed]), [role="alertdialog"]:not([data-closed])')

/**
 * Typing on the current blank starts text in it. Runs before the command keys, which would place
 * or start other things: S, I, D, C and X stay theirs (they fill the blank, see state/commands).
 */
function onKey(e: KeyboardEvent) {
  const s = getState()
  if (!s.blank || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return
  if (e.key.length !== 1 || e.key === " " || /^[sidcx]$/.test(e.key)) return
  if (!focusOnPage() || overlay()) return
  e.preventDefault()
  e.stopPropagation()
  typeInBlank(e.key)
}

/** A press anywhere else leaves the current blank. */
function onPress() {
  if (getState().blank) setState({ blank: null })
}

/** Leaves the blank or the review when the document, the view or what's selected moves on. */
function watch() {
  const s = getState()
  const t = activeTab(s)
  const off = !t || t.view !== "sign" || isFilesView()
  if (s.blank && (off || s.blank.tabId !== t!.id || s.mode || s.selection.length)) setState({ blank: null })
  if (s.review && (off || s.review.tabId !== t!.id)) endReview()
}

/** Installs the keys and watchers above. Returns a function that removes them. */
export function installFinish() {
  window.addEventListener("keydown", onKey, true)
  window.addEventListener("pointerdown", onPress, true)
  const stop = subscribe(watch)
  return () => {
    window.removeEventListener("keydown", onKey, true)
    window.removeEventListener("pointerdown", onPress, true)
    stop()
  }
}
