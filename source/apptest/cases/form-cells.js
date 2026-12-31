// Character boxes drawn on the page: Smart Fill spreads a detail one character per box, and text placed
// by hand (a double click) does too; text longer than the boxes runs on at the same spacing.
const src = await PDFDocument.create()
const page = src.addPage([612, 400])
const font = await src.embedFont(StandardFonts.Helvetica)
const row = (label, y, n) => {
  page.drawText(label, { x: 40, y: y + 4, size: 11, font })
  for (let k = 0; k <= n; k++)
    page.drawLine({
      start: { x: 200 + 18 * k, y },
      end: { x: 200 + 18 * k, y: y + 20 },
      thickness: 0.8,
    })
  page.drawLine({
    start: { x: 200, y },
    end: { x: 200 + 18 * n, y },
    thickness: 0.8,
  })
  page.drawLine({
    start: { x: 200, y: y + 20 },
    end: { x: 200 + 18 * n, y: y + 20 },
    thickness: 0.8,
  })
}
row("Postcode", 300, 6)
row("Reference", 240, 5)
await openDoc(await src.save(), "Boxes.pdf")
await wait(900)
const out = { blanks: stillBlank() }
const base = S().sets[0]
__sign.setState({
  aiState: "none",
  sets: [{ ...base, details: [{ key: "Postcode", value: "AB1234" }] }],
})
await signApp.command("autofill")
await wait(400)
// Double click in the Reference boxes (PDF y 240..260 from the bottom: top-left y 140..160).
const pg = document.querySelector('.pdf-page[data-page="0"]')
const r = pg.getBoundingClientRect()
const k = r.width / 612
pg.dispatchEvent(
  new MouseEvent("dblclick", {
    bubbles: true,
    clientX: r.left + 215 * k,
    clientY: r.top + 150 * k,
  })
)
out.typed = await type("XY9876543")
await wait(300)
out.items = T().annos.map((a) => ({
  text: a.text,
  x: Math.round(a.x),
  y: Math.round(a.y),
  size: a.size,
  cell: a.cell,
}))
out.blanksAfter = stillBlank()
out.toast = await exportNow()
const bytes = await readBack(OUT + "/Boxes-signed.pdf")
out.exported = bytes && (await inspect(bytes)).text
return JSON.stringify(out)
