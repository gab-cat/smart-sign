// One form of the calibration run, in a worker of its own so several are read at once: calibrate.ts sends a form's
// bytes, and gets back what Smart Fill fills in it and how many of its blanks are found.
import "./setup"
import { testSet } from "./forms"
import type { Rect } from "../src/lib/autofill"

const { openPdf } = await import("../src/lib/pdf")
const { emptyBlanks, fillPlaces, layoutOf, planFill } = await import("../src/lib/autofill")
const { fieldsOf } = await import("../src/lib/fields")

/** Blanks found with the form's fields hidden, of how many there are, and listed ones that are a field, of all listed. */
export type Blanks = { found: number; of: number; right: number; listed: number }
export type Read = { fills: string[]; sides?: string[]; ms: number; blanks?: Blanks }

// Every detail these forms ask for, and the sides picked before, so leases are filled rather than asked about.
const set = testSet({ sides: ["tenant", "employee"] })
for (const [key, value] of [
  ["Middle name", "Reyes"],
  ["Date of birth", "March 14, 1992"],
  ["Place of birth", "Manila"],
  ["Nationality", "Filipino"],
  ["Social Security number", "123-45-6789"],
  ["Tax ID number", "234-567-891-000"],
  ["Fax number", "(02) 8555 0199"],
  ["Sex", "Female"],
  ["Civil status", "Single"],
])
  set.details.push({ key, value })

const shared = (a: Rect, b: Rect) => (a.page !== b.page ? 0 : Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0)))
const area = (a: Rect) => (a.x1 - a.x0) * (a.y1 - a.y0)

async function read(bytes: Uint8Array): Promise<Read> {
  const { doc, pages } = await openPdf(bytes)
  const [layout, { fields }] = [await layoutOf(pages), await fieldsOf(pages, doc)]
  const t = performance.now()
  const plan = planFill(layout, fields, set)
  const { places } = fillPlaces(plan, layout, set, [], fields)
  const ms = performance.now() - t
  const fills = places.map((p) => {
    const at = plan.at.get(p)!
    return `p${p.page + 1} ${p.ask.kinds.join("+")} ${Math.round(at.x0)},${Math.round("y" in at ? at.y : at.y0)} ${p.label.slice(0, 48)}`
  })
  const sides = plan.parties.ask?.map((s) => s.name)

  // The form's own fields say where its blanks are. With the fields hidden, the page's lines and boxes have to.
  const typed = fields.filter((x) => (x.kind === "text" || x.kind === "choice" || x.kind === "signature") && !x.readOnly && x.x1 - x.x0 >= 30)
  if (typed.length < 4) return { fills, sides, ms }
  const has = new Set(fields.map((x) => x.page))
  const list = emptyBlanks(layout, []).filter((b) => has.has(b.page))
  const hit = (b: Rect, x: Rect) => shared(b, x) > 0.45 * Math.min(area(b), area(x)) && Math.min(b.x1, x.x1) - Math.max(b.x0, x.x0) > 0.5 * Math.max(b.x1 - b.x0, x.x1 - x.x0)
  const found = typed.filter((x) => list.some((b) => hit(b, x))).length
  const right = list.filter((b) => fields.some((x) => shared(b, x) > 0.3 * Math.min(area(b), area(x)))).length
  return { fills, sides, ms, blanks: { found, of: typed.length, right, listed: list.length } }
}

declare const self: Worker
self.onmessage = async ({ data }: MessageEvent<{ index: number; bytes: Uint8Array }>) => {
  try {
    postMessage({ index: data.index, read: await read(data.bytes) })
  } catch (err) {
    postMessage({ index: data.index, error: err instanceof Error ? err.stack || err.message : String(err) })
  }
}
// The modules above take a moment; ask for the first form once they're in.
postMessage({ ready: true })
