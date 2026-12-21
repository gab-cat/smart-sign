// A PDF's own form fields: read with pdf.js so they can become blanks, hidden on screen once the
// person replaces their value, and made part of the page on export with pdf-lib.
//
// The rule on export: a field the person filled (an item sits on it, or they changed its own value)
// becomes page content. Its border and fill are drawn, its old value is not, and the field is
// removed. A field left alone stays live, so someone else can fill it later. Choosing one option
// of a radio group makes the whole group part of the page.
import { readPdf, writePdf } from "./pdf-lib"
import type { Any, PageInfo } from "./types"

export type FieldKind = "text" | "check" | "radio" | "choice" | "signature"

/** One widget of a form field. Boxes are in PDF points from the page's top-left, as shown on screen. */
export type Field = {
  /** pdf.js's id for the widget: its object number, as "12R" (or "12R3" with a generation). */
  id: string
  page: number
  x0: number
  y0: number
  x1: number
  y1: number
  /** The field's full name. Widgets that share it are one field: a radio group, or a field shown twice. */
  name: string
  kind: FieldKind
  /** Its tooltip name (TU), if it has one. */
  tip: string
  /** The text, or the picked option's label. */
  value: string
  /** A checkbox or radio option that shows ticked. */
  on: boolean
  readOnly: boolean
  multiline: boolean
  /** Character boxes: how many, for a field split into one-letter cells (a comb field). */
  cells: number
  /** A list or dropdown's options. */
  options: { value: string; label: string }[]
  /** A radio option's own value, which tells the options of one group apart. */
  option: string
  /** A signature field that holds a certificate signature. It is never filled or changed. */
  signed: boolean
}

export type FieldInfo = {
  fields: Field[]
  /** The form only works in Adobe Acrobat (XFA, with no ordinary fields). */
  xfaOnly: boolean
  /** The PDF carries a certificate signature. Any edit saved with pdf-lib makes it invalid. */
  signed: boolean
}

const WIDGET = 20

/** Whether bytes hold a certificate signature: each one says which bytes it covers, in plain text. */
function hasCertificate(data: Uint8Array) {
  const mark = [...'/ByteRange'].map((c) => c.charCodeAt(0))
  for (let i = data.indexOf(47); i >= 0; i = data.indexOf(47, i + 1)) if (mark.every((c, k) => data[i + k] === c)) return true
  return false
}

/** The signature fields, by widget id, that hold a certificate signature. Null when they can't be told apart. */
async function certified(data: Uint8Array, ids: string[]): Promise<Set<string> | null> {
  try {
    const pdf = await readPdf(data)
    const { PDFName, PDFDict } = PDFLib
    return new Set(
      ids.filter((id) => {
        let d = pdf.context.lookup(refOf(id))
        for (let depth = 0; d instanceof PDFDict && depth < 32; depth++) {
          if (d.lookup(PDFName.of("V"))) return true
          d = d.lookup(PDFName.of("Parent"))
        }
        return false
      })
    )
  } catch {
    return null
  }
}

async function readFields(pages: PageInfo[], doc: Any): Promise<FieldInfo> {
  let xfaOnly = false
  let signed = false
  let data: Uint8Array | null = null
  try {
    const info = (await doc.getMetadata())?.info || {}
    xfaOnly = !!info.IsXFAPresent && !info.IsAcroFormPresent
    // pdf.js says this for any PDF with a signature field, signed or still empty.
    if (info.IsSignaturesPresent) {
      data = (await doc.getData()) as Uint8Array
      signed = hasCertificate(data)
    }
  } catch {
    /* no metadata: treat it as an ordinary PDF */
  }
  const fields: Field[] = []
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i]
    let list: Any[]
    try {
      list = await p.page.getAnnotations({ intent: "display" })
    } catch {
      continue
    }
    for (const a of list) {
      if (a.annotationType !== WIDGET || a.hidden || a.noView || !Array.isArray(a.rect) || !/^\d+R\d*$/.test(String(a.id))) continue
      const kind: FieldKind | null =
        a.fieldType === "Tx"
          ? "text"
          : a.fieldType === "Ch"
            ? "choice"
            : a.fieldType === "Sig"
              ? "signature"
              : a.fieldType === "Btn" && a.checkBox
                ? "check"
                : a.fieldType === "Btn" && a.radioButton
                  ? "radio"
                  : null
      if (!kind || !a.fieldName) continue
      const [vx0, vy0, vx1, vy1] = p.vp1.convertToViewportRectangle(a.rect)
      const box = { x0: Math.min(vx0, vx1), x1: Math.max(vx0, vx1), y0: Math.min(vy0, vy1), y1: Math.max(vy0, vy1) }
      // Too small to be a place to write: an empty or hidden widget.
      if (box.x1 - box.x0 < 4 || box.y1 - box.y0 < 4) continue
      const options = Array.isArray(a.options)
        ? a.options.map((o: Any) => ({ value: String(o.exportValue ?? o.displayValue ?? ""), label: String(o.displayValue ?? o.exportValue ?? "") }))
        : []
      let value = ""
      if (kind === "text") value = typeof a.fieldValue === "string" ? a.fieldValue : ""
      else if (kind === "choice") {
        const v = Array.isArray(a.fieldValue) ? a.fieldValue[0] : a.fieldValue
        if (typeof v === "string" && v) value = options.find((o: { value: string }) => o.value === v)?.label || v
      }
      const on = kind === "check" ? !!a.fieldValue && a.fieldValue !== "Off" && a.fieldValue === a.exportValue : kind === "radio" ? a.fieldValue != null && a.fieldValue === a.buttonValue : false
      fields.push({
        id: String(a.id),
        page: i,
        ...box,
        name: String(a.fieldName),
        kind,
        tip: typeof a.alternativeText === "string" ? a.alternativeText.trim() : "",
        value: value.trim(),
        on,
        readOnly: !!a.readOnly,
        multiline: !!a.multiLine,
        cells: a.comb && a.maxLen > 1 ? Number(a.maxLen) : 0,
        options,
        option: kind === "radio" ? String(a.buttonValue ?? "") : "",
        signed: kind === "signature" && signed,
      })
    }
  }
  const signatures = signed ? fields.filter((f) => f.kind === "signature") : []
  if (signatures.length && data) {
    const taken = await certified(data, signatures.map((f) => f.id))
    if (taken) for (const f of signatures) f.signed = taken.has(f.id)
  }
  return { fields, xfaOnly, signed }
}

const read = new WeakMap<PageInfo[], Promise<FieldInfo>>()
const ready = new WeakMap<PageInfo[], FieldInfo>()

/** A document's form fields, read once per set of pages. */
export function fieldsOf(pages: PageInfo[], doc: Any): Promise<FieldInfo> {
  let p = read.get(pages)
  if (!p) {
    p = readFields(pages, doc).then((r) => {
      ready.set(pages, r)
      return r
    })
    p.catch(() => read.delete(pages))
    read.set(pages, p)
  }
  return p
}

/** The fields, if they have been read already. */
export const fieldsNow = (pages: PageInfo[]): FieldInfo | null => ready.get(pages) || null

/** Fields a person can put something in. */
export const fillable = (f: Field) => !f.readOnly && !f.signed

type Box = { page: number; x0: number; y0: number; x1: number; y1: number }

/** Whether an item sits on a field: its middle is inside the field's box. */
export function onField(f: Box, a: Box, slack = 2) {
  const cx = (a.x0 + a.x1) / 2
  const cy = (a.y0 + a.y1) / 2
  return a.page === f.page && cx >= f.x0 - slack && cx <= f.x1 + slack && cy >= f.y0 - slack && cy <= f.y1 + slack
}

/**
 * The ids of the fields whose own value no longer shows. A field the person cleared by hand goes
 * whole, every place it appears. One with an item on it goes only where the item is, so the same
 * field printed elsewhere stays fillable. A radio group goes as one: choosing any option replaces
 * the group's choice.
 */
export function hiddenFields(fields: Field[], items: Box[], cleared: string[] = []): Set<string> {
  const whole = new Set(cleared)
  const out = new Set<string>()
  for (const f of fields) {
    if (f.signed || !items.some((a) => onField(f, a))) continue
    out.add(f.id)
    if (f.kind === "radio") whole.add(f.name)
  }
  for (const f of fields) if (!f.signed && whole.has(f.name)) out.add(f.id)
  return out
}

// ---------- On screen ----------

/** pdf.js draws fields with the values set below, so a replaced value doesn't show under the new one. */
export const RENDER_MODE = 3 // pdfjsLib.AnnotationMode.ENABLE_STORAGE

const overridden = new WeakMap<Any, Map<string, number>>()

/**
 * Tells pdf.js which fields to draw empty: a text or list field keeps its border and fill and loses
 * its text, a checkbox or radio option shows unticked. Returns the pages that must be drawn again.
 */
export function showHidden(doc: Any, fields: Field[], hidden: Set<string>): number[] {
  const storage = doc?.annotationStorage
  if (!storage) return []
  const before = overridden.get(doc) || new Map<string, number>()
  const now = new Map<string, number>()
  for (const f of fields) if (hidden.has(f.id) && (f.value || f.on)) now.set(f.id, f.page)
  const pages = new Set<number>()
  for (const f of fields) {
    if (now.has(f.id) && !before.has(f.id)) {
      storage.setValue(f.id, f.kind === "check" || f.kind === "radio" ? { value: false } : { value: "" })
      pages.add(f.page)
    }
  }
  for (const [id, page] of before) {
    if (now.has(id)) continue
    storage.remove(id)
    pages.add(page)
  }
  overridden.set(doc, now)
  return [...pages]
}

/**
 * Starts a drawing of the document with exactly `hidden` drawn empty, whatever the screen shows.
 * pdf.js copies these values as a drawing starts, so they are set, read and put back in one step.
 */
export function drawHidden<T>(doc: Any, fields: Field[], hidden: Set<string>, start: () => T): T {
  const storage = doc?.annotationStorage
  if (!storage) return start()
  const shown = overridden.get(doc) || new Map<string, number>()
  const flip = fields.filter((f) => (hidden.has(f.id) && !!(f.value || f.on)) !== shown.has(f.id))
  const set = (f: Field, empty: boolean) =>
    empty ? storage.setValue(f.id, f.kind === "check" || f.kind === "radio" ? { value: false } : { value: "" }) : storage.remove(f.id)
  for (const f of flip) set(f, !shown.has(f.id))
  try {
    return start()
  } finally {
    for (const f of flip) set(f, shown.has(f.id))
  }
}

// ---------- On export ----------

const refOf = (id: string) => {
  const m = /^(\d+)R(\d*)$/.exec(id)
  return m ? PDFLib.PDFRef.of(Number(m[1]), m[2] ? Number(m[2]) : 0) : null
}

function colorOf(arr: Any) {
  const { PDFArray, PDFNumber, grayscale, rgb, cmyk } = PDFLib
  if (!(arr instanceof PDFArray)) return null
  const n = arr.asArray().map((x: Any) => (x instanceof PDFNumber ? x.asNumber() : 0))
  if (n.length === 1) return grayscale(n[0])
  if (n.length === 3) return rgb(n[0], n[1], n[2])
  if (n.length === 4) return cmyk(n[0], n[1], n[2], n[3])
  return null
}

const num = (v: Any, d = 0) => (v instanceof PDFLib.PDFNumber ? v.asNumber() : d)

function rectOf(widget: Any) {
  const r = widget.lookup(PDFLib.PDFName.of("Rect"))
  const n = r?.asArray?.().map((x: Any) => num(x)) || [0, 0, 0, 0]
  return { x0: Math.min(n[0], n[2]), y0: Math.min(n[1], n[3]), x1: Math.max(n[0], n[2]), y1: Math.max(n[1], n[3]) }
}

/** The field's look with no value: its own drawing when it shows nothing, else null. */
function emptyAppearance(pdf: Any, widget: Any, f: Field) {
  const { PDFName, PDFDict, PDFRef, PDFStream } = PDFLib
  if ((f.kind === "text" || f.kind === "choice") && f.value) return null
  const ap = widget.lookup(PDFName.of("AP"))
  if (!(ap instanceof PDFDict)) return null
  let n = ap.get(PDFName.of("N"))
  let obj = n && pdf.context.lookup(n)
  if (obj instanceof PDFDict) {
    // Buttons hold one drawing per state; the empty look is "Off".
    n = obj.get(PDFName.of("Off"))
    obj = n && pdf.context.lookup(n)
  } else if (f.on) return null
  return n instanceof PDFRef && obj instanceof PDFStream ? n : null
}

/** Draws a field's own empty look as page content, mapped from its box to where it sits. */
function drawAppearance(page: Any, pdf: Any, widget: Any, ref: Any) {
  const { PDFName, pushGraphicsState, popGraphicsState, concatTransformationMatrix, drawObject } = PDFLib
  const stream = pdf.context.lookup(ref)
  const dict = stream.dict
  const bb = dict.lookup(PDFName.of("BBox"))?.asArray?.().map((x: Any) => num(x)) || [0, 0, 1, 1]
  const m = dict.lookup(PDFName.of("Matrix"))?.asArray?.().map((x: Any) => num(x)) || [1, 0, 0, 1, 0, 0]
  const pts = [
    [bb[0], bb[1]],
    [bb[2], bb[1]],
    [bb[0], bb[3]],
    [bb[2], bb[3]],
  ].map(([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]])
  const bx0 = Math.min(...pts.map((p) => p[0]))
  const bx1 = Math.max(...pts.map((p) => p[0]))
  const by0 = Math.min(...pts.map((p) => p[1]))
  const by1 = Math.max(...pts.map((p) => p[1]))
  if (bx1 - bx0 <= 0 || by1 - by0 <= 0) return
  const r = rectOf(widget)
  const sx = (r.x1 - r.x0) / (bx1 - bx0)
  const sy = (r.y1 - r.y0) / (by1 - by0)
  const name = page.node.newXObject("FlatField", ref)
  page.pushOperators(pushGraphicsState(), concatTransformationMatrix(sx, 0, 0, sy, r.x0 - sx * bx0, r.y0 - sy * by0), drawObject(name), popGraphicsState())
}

/** Draws a field's border and fill from its own colours (MK), the way viewers draw an empty field. */
function drawBox(page: Any, widget: Any) {
  const { PDFName, PDFDict, PDFArray } = PDFLib
  const mk = widget.lookup(PDFName.of("MK"))
  const bg = mk instanceof PDFDict ? colorOf(mk.lookup(PDFName.of("BG"))) : null
  const bc = mk instanceof PDFDict ? colorOf(mk.lookup(PDFName.of("BC"))) : null
  if (!bg && !bc) return
  const bs = widget.lookup(PDFName.of("BS"))
  const border = widget.lookup(PDFName.of("Border"))
  let w = 1
  if (bs instanceof PDFDict && bs.has(PDFName.of("W"))) w = num(bs.lookup(PDFName.of("W")), 1)
  else if (border instanceof PDFArray && border.size() >= 3) w = num(border.lookup(2), 1)
  const style = bs instanceof PDFDict ? String(bs.lookup(PDFName.of("S")) || "") : ""
  const r = rectOf(widget)
  if (bg) page.drawRectangle({ x: r.x0, y: r.y0, width: r.x1 - r.x0, height: r.y1 - r.y0, color: bg, borderWidth: 0 })
  if (!bc || w <= 0) return
  if (style === "/U") {
    page.drawLine({ start: { x: r.x0, y: r.y0 + w / 2 }, end: { x: r.x1, y: r.y0 + w / 2 }, thickness: w, color: bc })
    return
  }
  page.drawRectangle({
    x: r.x0 + w / 2,
    y: r.y0 + w / 2,
    width: Math.max(0, r.x1 - r.x0 - w),
    height: Math.max(0, r.y1 - r.y0 - w),
    borderColor: bc,
    borderWidth: w,
    borderDashArray: style === "/D" ? [3] : undefined,
  })
}

/** Takes a widget off its page and out of the form, and its field too once it has no widgets left. */
function removeWidget(pdf: Any, page: Any, ref: Any, widget: Any) {
  const { PDFName, PDFArray, PDFDict } = PDFLib
  page.node.removeAnnot(ref)
  const fields = pdf.catalog.getAcroForm()?.dict.lookup(PDFName.of("Fields"))
  let node = ref
  let dict = widget
  for (let depth = 0; depth < 32; depth++) {
    const parentRef = dict.get(PDFName.of("Parent"))
    const parent = parentRef && pdf.context.lookup(parentRef)
    if (!(parent instanceof PDFDict)) {
      if (fields instanceof PDFArray) {
        const i = fields.indexOf(node)
        if (i !== undefined && i >= 0) fields.remove(i)
      }
      return
    }
    const kids = parent.lookup(PDFName.of("Kids"))
    if (kids instanceof PDFArray) {
      const i = kids.indexOf(node)
      if (i !== undefined && i >= 0) kids.remove(i)
      if (kids.size() > 0) return
    }
    node = parentRef
    dict = parent
  }
}

/**
 * Makes the filled fields part of the page: each of their widgets is drawn as page content (its
 * border and fill, never the old value) and removed with its field. Fields left alone stay live.
 */
export function flattenFields(pdf: Any, fields: Field[], hidden: Set<string>) {
  const { PDFName, PDFDict } = PDFLib
  const pages = pdf.getPages()
  let touched = 0
  for (const f of fields) {
    if (!hidden.has(f.id) || f.signed) continue
    const ref = refOf(f.id)
    const widget = ref && pdf.context.lookup(ref)
    const page = pages[f.page]
    if (!(widget instanceof PDFDict) || !page) continue
    const ap = emptyAppearance(pdf, widget, f)
    if (ap) drawAppearance(page, pdf, widget, ap)
    else drawBox(page, widget)
    removeWidget(pdf, page, ref, widget)
    touched++
  }
  // Acrobat prefers a form's XFA copy over its fields; without this it would show the old values.
  if (touched) pdf.catalog.getAcroForm()?.dict.delete(PDFName.of("XFA"))
}

// ---------- Unlocked copies ----------

/**
 * PDFKit writes an unlocked copy with its fields as plain widgets and no form, so viewers would not
 * treat them as fields. This puts the form back: widgets that share a name become one field again.
 */
export async function repairForm(bytes: Uint8Array): Promise<Uint8Array> {
  const { PDFName, PDFDict, PDFString, PDFHexString } = PDFLib
  let pdf: Any
  try {
    pdf = await readPdf(bytes)
  } catch {
    return bytes
  }
  if (pdf.catalog.get(PDFName.of("AcroForm"))) return bytes
  const ctx = pdf.context
  const groups = new Map<string, Any[]>()
  for (const page of pdf.getPages()) {
    const annots = page.node.Annots()
    if (!annots) continue
    for (let i = 0; i < annots.size(); i++) {
      const ref = annots.get(i)
      const w = annots.lookup(i)
      if (!(w instanceof PDFDict) || String(w.get(PDFName.of("Subtype"))) !== "/Widget") continue
      const t = w.lookup(PDFName.of("T"))
      if (!(t instanceof PDFString || t instanceof PDFHexString) || !w.has(PDFName.of("FT"))) continue
      const name = t.decodeText()
      groups.set(name, [...(groups.get(name) || []), ref])
    }
  }
  if (!groups.size) return bytes
  const fields: Any[] = []
  const shared = ["T", "FT", "Ff", "V", "DV", "Opt", "TU", "MaxLen", "DA", "Q"].map((k) => PDFName.of(k))
  for (const refs of groups.values()) {
    if (refs.length === 1) {
      fields.push(refs[0])
      continue
    }
    const first = ctx.lookup(refs[0])
    const parent = ctx.obj({})
    for (const k of shared) {
      const v = first.get(k)
      if (v !== undefined) parent.set(k, v)
    }
    // A radio group's value is the state of the option that is on.
    for (const r of refs) {
      const as = ctx.lookup(r).get(PDFName.of("AS"))
      if (as && String(as) !== "/Off") parent.set(PDFName.of("V"), as)
    }
    parent.set(PDFName.of("Kids"), ctx.obj(refs))
    const parentRef = ctx.register(parent)
    for (const r of refs) {
      const w = ctx.lookup(r)
      for (const k of shared) if (k !== PDFName.of("DA")) w.delete(k)
      w.set(PDFName.of("Parent"), parentRef)
    }
    fields.push(parentRef)
  }
  const font = ctx.register(ctx.obj({ Type: "Font", Subtype: "Type1", BaseFont: "Helvetica", Encoding: "WinAnsiEncoding" }))
  const acro = ctx.obj({ Fields: fields, DA: PDFString.of("/Helvetica 0 Tf 0 g"), DR: { Font: { Helvetica: font, Helv: font } } })
  pdf.catalog.set(PDFName.of("AcroForm"), ctx.register(acro))
  return writePdf(pdf)
}
