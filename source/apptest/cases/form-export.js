// The evidence form (review/evidence/forms): a field with a white fill, one with no fill, a plain underline.
// Fill the white field by clicking it and typing, export, and read the exported file back.
const src = await PDFDocument.create()
const page = src.addPage([612, 300])
const font = await src.embedFont(StandardFonts.Helvetica)
page.drawText("Field with a white fill", { x: 40, y: 240, size: 10, font })
page.drawText("Field with no fill", { x: 40, y: 180, size: 10, font })
page.drawText("Plain underline (not a field)", {
  x: 40,
  y: 120,
  size: 10,
  font,
})
page.drawLine({
  start: { x: 200, y: 116 },
  end: { x: 460, y: 116 },
  thickness: 0.7,
})
const form = src.getForm()
form.createTextField("filled").addToPage(page, {
  x: 200,
  y: 232,
  width: 260,
  height: 22,
  borderColor: rgb(0.6, 0.6, 0.6),
  backgroundColor: rgb(1, 1, 1),
})
form.createTextField("clear").addToPage(page, {
  x: 200,
  y: 172,
  width: 260,
  height: 22,
  borderColor: rgb(0.6, 0.6, 0.6),
  backgroundColor: undefined,
})
await openDoc(await src.save(), "Form two.pdf")
await wait(800)
const out = {
  spots: spots().map((s) => s.getAttribute("aria-label")),
  blanksBefore: stillBlank(),
}
tap(spot("Fill filled"))
out.typed = await type("Example Person")
await wait(500)
out.items = T().annos.map((a) => ({
  type: a.type,
  text: a.text,
  x: Math.round(a.x),
  y: Math.round(a.y),
  size: a.size,
}))
out.blanksAfter = stillBlank()
out.toast = await exportNow()
const bytes = await readBack(OUT + "/Form two-signed.pdf")
out.exported = bytes ? await inspect(bytes) : "missing"
return JSON.stringify(out)
