// Runs the app's own PDF reading and Smart Fill code under Bun: the bundled pdf.js and pdf-lib as the
// globals the app expects, and just enough of a page for measuring text. Widths come from pdf-lib's
// Helvetica, Times and Courier metrics, the fonts the app writes with.
import { createRequire } from "node:module"
import { resolve } from "node:path"
import type { Any } from "../src/lib/types"

const vendor = resolve(import.meta.dir, "../../source/vendor")
const g = globalThis as Any
const bring = createRequire(import.meta.url)

const PDFLib = bring(resolve(vendor, "pdf-lib.min.js"))
g.PDFLib = PDFLib
g.pdfjsWorker = bring(resolve(vendor, "pdf.worker.min.js"))
const pdfjs = bring(resolve(vendor, "pdf.min.js"))
pdfjs.GlobalWorkerOptions.workerSrc = resolve(vendor, "pdf.worker.min.js")
// Without its notes about fonts it can't load here, which only drawing needs.
g.pdfjsLib = { ...pdfjs, getDocument: (from: Any) => pdfjs.getDocument({ ...from, verbosity: 0 }) }

const fonts: Record<string, Any> = {}
const doc = await PDFLib.PDFDocument.create()
for (const name of Object.keys(PDFLib.StandardFonts)) if (/^(Helvetica|Times|Courier)/.test(name)) fonts[name] = await doc.embedFont(PDFLib.StandardFonts[name])

function fontFor(css: string) {
  const bold = /\b700\b|\bbold\b/.test(css)
  const italic = /\bitalic\b/.test(css)
  const family = /Courier/i.test(css) ? "Courier" : /Times/i.test(css) ? "Times" : "Helvetica"
  if (family === "Times") return fonts["TimesRoman" + (bold && italic ? "BoldItalic" : bold ? "Bold" : italic ? "Italic" : "")]
  return fonts[family + (bold ? "Bold" : "") + (italic ? "Oblique" : "")]
}

const known = new Map<Any, Set<number>>()
function measure(css: string, text: string) {
  const size = Number(/([\d.]+)px/.exec(css)?.[1] || 10)
  const font = fontFor(css)
  let set = known.get(font)
  if (!set) known.set(font, (set = new Set<number>(font.getCharacterSet())))
  let w = 0
  let run = ""
  // Characters outside the font's set count as an average letter.
  for (const ch of text)
    if (set.has(ch.codePointAt(0)!)) run += ch
    else w += size * 0.5
  return w + (run ? font.widthOfTextAtSize(run, size) : 0)
}

const element = () => ({
  style: {} as Record<string, string>,
  append() {},
  remove() {},
  // baselineRatio in lib/pdf measures where a line's baseline sits: 0.87 of the size for Helvetica at 1.2.
  isMark: false,
  getBoundingClientRect() {
    return { top: this.isMark ? 87 : 0 }
  },
  getContext: () => ({
    font: "10px Helvetica",
    measureText(t: string) {
      return { width: measure(this.font, t) }
    },
  }),
})
let spans = 0
g.document ||= {
  // lib/pdf makes a text span, then the marker it measures.
  createElement: (tag: string) => Object.assign(element(), { isMark: tag === "span" && ++spans % 2 === 0 }),
  body: { append() {} },
  querySelector: () => null,
  addEventListener() {},
}
g.window ||= g
