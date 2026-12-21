// Runs Smart Fill on real public forms and agreements, and compares what it fills with what was checked by
// eye and saved in calibration.json. Run it after changing lib/labels, lib/parties or lib/autofill:
//
//   bun run calibrate              every form (they're downloaded once, into .cache/forms)
//   bun run calibrate irs-         only forms whose name matches
//   bun run calibrate --accept     saves the new results, after you've looked at each change
//
// The forms belong to their publishers, so only their addresses are kept here.
import "./setup"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { testSet } from "./forms"
import type { Rect } from "../src/lib/autofill"

const { openPdf } = await import("../src/lib/pdf")
const { emptyBlanks, fillPlaces, layoutOf, planFill } = await import("../src/lib/autofill")
const { fieldsOf } = await import("../src/lib/fields")

/** A fill: the page, what, and where from the page's top left, then the words that asked for it. */
type Form = { name: string; url: string; sha256: string; sides?: string[]; fills: string[] }
type Saved = { blanks: { found: number; of: number; right: number; listed: number }; forms: Form[] }

const file = resolve(import.meta.dir, "calibration.json")
const cache = resolve(import.meta.dir, "../../.cache/forms")
const args = process.argv.slice(2)
const accept = args.includes("--accept")
const only = args.find((a) => !a.startsWith("-"))
const saved: Saved = JSON.parse(readFileSync(file, "utf8"))
const forms = saved.forms.filter((f) => !only || new RegExp(only).test(f.name))

const hash = (b: Uint8Array) => new Bun.CryptoHasher("sha256").update(b).digest("hex")
async function bytesOf(f: Form): Promise<Uint8Array | string> {
  // The site's own samples are in this repo.
  const at = f.url.startsWith("site/") ? resolve(import.meta.dir, "../..", f.url) : resolve(cache, f.name + ".pdf")
  if (!existsSync(at)) {
    const r = await fetch(f.url).catch(() => null)
    if (!r?.ok) return `couldn't be downloaded (${r?.status || "no answer"})`
    writeFileSync(at, new Uint8Array(await r.arrayBuffer()))
  }
  const bytes = new Uint8Array(readFileSync(at))
  return hash(bytes) === f.sha256 ? bytes : "has changed since it was checked"
}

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
const parse = (s: string) => /^(p\d+ \S+) (-?\d+),(-?\d+) (.*)$/.exec(s)!
/** The same fill, a few points apart at most. */
const same = (a: string, b: string) => {
  const [p, q] = [parse(a), parse(b)]
  return p[1] === q[1] && p[4] === q[4] && Math.abs(+p[2] - +q[2]) <= 3 && Math.abs(+p[3] - +q[3]) <= 3
}

mkdirSync(cache, { recursive: true })
// Downloads are the slow part the first time.
const all = await Promise.all(forms.map(bytesOf))
const blanks = { found: 0, of: 0, right: 0, listed: 0 }
let changed = 0
let skipped = 0
let slowest = { name: "", ms: 0 }
for (const [i, f] of forms.entries()) {
  const bytes = all[i]
  if (typeof bytes === "string") {
    console.log(`${f.name} ${bytes}. Skipped.`)
    skipped++
    continue
  }
  const { doc, pages } = await openPdf(bytes)
  const [layout, { fields }] = [await layoutOf(pages), await fieldsOf(pages, doc)]
  const t = performance.now()
  const plan = planFill(layout, fields, set)
  const { places } = fillPlaces(plan, layout, set, [], fields)
  const ms = performance.now() - t
  if (ms > slowest.ms) slowest = { name: f.name, ms }
  const fills = places.map((p) => {
    const at = plan.at.get(p)!
    return `p${p.page + 1} ${p.ask.kinds.join("+")} ${Math.round(at.x0)},${Math.round("y" in at ? at.y : at.y0)} ${p.label.slice(0, 48)}`
  })
  const sides = plan.parties.ask?.map((s) => s.name)
  const gone = f.fills.filter((a) => !fills.some((b) => same(a, b)))
  const more = fills.filter((a) => !f.fills.some((b) => same(a, b)))
  const asks = String(sides || "") !== String(f.sides || "")
  if (gone.length || more.length || asks) {
    changed++
    console.log(`\n${f.name}`)
    for (const g of gone) console.log(`  - ${g}`)
    for (const m of more) console.log(`  + ${m}`)
    if (asks) console.log(`  asks: ${sides?.join(", ") || "nothing"} (was ${f.sides?.join(", ") || "nothing"})`)
  }
  if (accept) Object.assign(f, { sides, fills })

  // The form's own fields say where its blanks are. With the fields hidden, the page's lines and boxes have to.
  const typed = fields.filter((x) => (x.kind === "text" || x.kind === "choice" || x.kind === "signature") && !x.readOnly && x.x1 - x.x0 >= 30)
  if (typed.length < 4) continue
  const has = new Set(fields.map((x) => x.page))
  const list = emptyBlanks(layout, []).filter((b) => has.has(b.page))
  const hit = (b: Rect, x: Rect) => shared(b, x) > 0.45 * Math.min(area(b), area(x)) && Math.min(b.x1, x.x1) - Math.max(b.x0, x.x0) > 0.5 * Math.max(b.x1 - b.x0, x.x1 - x.x0)
  blanks.of += typed.length
  blanks.found += typed.filter((x) => list.some((b) => hit(b, x))).length
  blanks.listed += list.length
  blanks.right += list.filter((b) => fields.some((x) => shared(b, x) > 0.3 * Math.min(area(b), area(x)))).length
}

const share = (a: number, b: number) => `${a} of ${b} (${((100 * a) / b || 0).toFixed(1)}%)`
console.log(`\n${forms.length - skipped} forms, ${changed ? `${changed} changed` : "none changed"}${skipped ? `, ${skipped} skipped` : ""}.`)
console.log(`Blanks found with the form's fields hidden: ${share(blanks.found, blanks.of)}. Listed blanks that are one: ${share(blanks.right, blanks.listed)}.`)
console.log(`Slowest to fill, once read: ${slowest.name}, ${Math.round(slowest.ms)} ms.`)
const worse = !only && !skipped && (blanks.found < saved.blanks.found || blanks.right / blanks.listed < saved.blanks.right / saved.blanks.listed - 0.002)
if (worse) console.log(`Fewer than when last saved: ${share(saved.blanks.found, saved.blanks.of)} found, ${share(saved.blanks.right, saved.blanks.listed)} right.`)
if (accept) {
  if (!only && !skipped) saved.blanks = blanks
  writeFileSync(file, JSON.stringify(saved, null, 1) + "\n")
  console.log("Saved.")
}
process.exit(!accept && (changed || worse) ? 1 : 0)
