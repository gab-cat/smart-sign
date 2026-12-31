// Runs Smart Fill on real public forms and agreements, and compares what it fills with what was checked by
// eye and saved in calibration.json. Run it after changing lib/labels, lib/parties or lib/autofill:
//
//   bun run calibrate              every form (they're downloaded once, into .cache/forms)
//   bun run calibrate irs-         only forms whose name matches
//   bun run calibrate --accept     saves the new results, after you've looked at each change
//
// The forms belong to their publishers, so only their addresses are kept here.
import { loadavg } from "node:os"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import type { Read } from "./calibrate-form"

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

// Several forms at once, each in a worker (calibrate-form.ts): fewer when this Mac is already busy.
const reads: (Read | { error: string })[] = []
const waiting = [...forms.keys()].filter((i) => typeof all[i] !== "string")
// The biggest files first, so none of them is left to finish alone.
waiting.sort((a, b) => all[a].length - all[b].length)
await Promise.all(
  Array.from({ length: Math.min(loadavg()[0] > 10 ? 3 : 6, waiting.length) }, async () => {
    const worker = new Worker(new URL("./calibrate-form.ts", import.meta.url).href)
    await new Promise<void>((done, failed) => {
      worker.onerror = (e) => failed(new Error(e.message))
      worker.onmessage = ({ data }) => {
        if (!data.ready) reads[data.index] = data.read ?? { error: data.error }
        const index = waiting.pop()
        if (index === undefined) return done()
        worker.postMessage({ index, bytes: all[index] })
      }
    })
    worker.terminate()
  })
)

for (const [i, f] of forms.entries()) {
  const why = all[i]
  if (typeof why === "string") {
    console.log(`${f.name} ${why}. Skipped.`)
    skipped++
    continue
  }
  const read = reads[i]
  // A form that can't be read is a bug, not a form to skip.
  if ("error" in read) throw new Error(`${f.name}: ${read.error}`)
  const { fills, sides, ms } = read
  if (ms > slowest.ms) slowest = { name: f.name, ms }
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
  for (const k of ["found", "of", "right", "listed"] as const) blanks[k] += read.blanks?.[k] ?? 0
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
