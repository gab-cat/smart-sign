// Scans with recognised text: blanks come out the same whether or not a page draws lines of its own, and a page that
// draws none is never read for them, because that would unpack the whole scan.
async function sheet(k) {
  const c = document.createElement("canvas")
  c.width = 1700
  c.height = 2200
  const ctx = c.getContext("2d")
  ctx.fillStyle = "#fff"
  ctx.fillRect(0, 0, c.width, c.height)
  ctx.fillStyle = "#ddd"
  ctx.fillRect(100 + k * 20, 100, 400, 60)
  return c.toDataURL("image/jpeg", 0.8)
}
const pdf = await PDFDocument.create()
const font = await pdf.embedFont(StandardFonts.Helvetica)
// Words you can't see, as scanning apps add them.
const words = (p, text, y) => p.drawText(text, { x: 60, y, size: 14, font, opacity: 0 })
const kinds = ["underscores", "drawn line", "line inside a drawing", "clip only"]
for (let i = 0; i < kinds.length; i++) {
  const p = pdf.addPage([612, 792])
  p.drawImage(await pdf.embedJpg(await sheet(i)), { x: 0, y: 0, width: 612, height: 792 })
  if (i === 0) words(p, "Name: ________________________", 650)
  else words(p, "Name:", 650)
  if (i === 1) p.drawLine({ start: { x: 110, y: 648 }, end: { x: 320, y: 648 }, thickness: 1 })
  if (i === 2) {
    const one = await PDFDocument.create()
    one.addPage([300, 20]).drawLine({ start: { x: 0, y: 5 }, end: { x: 210, y: 5 }, thickness: 1 })
    const [inner] = await pdf.embedPdf(await one.save())
    p.drawPage(inner, { x: 110, y: 643 })
  }
  if (i === 3) {
    const { pushGraphicsState, popGraphicsState, rectangle, clip, endPath } = PDFLib
    p.pushOperators(pushGraphicsState(), rectangle(110, 640, 210, 10), clip(), endPath(), popGraphicsState())
  }
}
// How often pdf.js is asked to go through each page's drawing.
const read = kinds.map(() => 0)
const proto = Object.getPrototypeOf(await (await pdfjsLib.getDocument({ data: await pdf.save() }).promise).getPage(1))
const original = proto.getOperatorList
proto.getOperatorList = function (...a) {
  read[this.pageNumber - 1]++
  return original.apply(this, a)
}
await openDoc(await pdf.saveAsBase64(), "scan-text.pdf")
// Each row under Still blank: its label and, with several pages, the page it's on.
const listed = () => [...document.querySelectorAll('button[title="Not a blank"]')].map((b) => b.previousElementSibling.textContent)
await until(() => listed().length)
await wait(300)
return JSON.stringify({ read: Object.fromEntries(kinds.map((kind, i) => [kind, read[i] > 0])), listed: listed() })
