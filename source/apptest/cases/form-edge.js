// Edge cases: a form that only works in Acrobat (XFA), and a PDF that carries a certificate signature.
const out = {}
// 1. XFA only.
const x = await PDFDocument.create()
x.addPage([612, 300]).drawText("Please wait... this form needs Adobe Reader.", {
  x: 40,
  y: 200,
  size: 12,
})
const ctx = x.context
const xfa = ctx.register(
  ctx.flateStream(
    '<xdp:xdp xmlns:xdp="http://ns.adobe.com/xdp/"><template/></xdp:xdp>'
  )
)
x.catalog.set(PDFLib.PDFName.of("AcroForm"), ctx.obj({ Fields: [], XFA: xfa }))
await openDoc(await x.save(), "Acrobat form.pdf")
await wait(1500)
out.xfa = [...document.querySelectorAll("[data-sonner-toast]")]
  .map((x) => x.textContent)
  .join(" | ")
document.querySelectorAll("[data-sonner-toast]").forEach((x) => x.remove())
// 2. A certificate signature (a signature field with a value).
const g = await PDFDocument.create()
const gp = g.addPage([612, 300])
const gc = g.context
const sigV = gc.obj({
  Type: "Sig",
  Filter: "Adobe.PPKLite",
  SubFilter: "adbe.pkcs7.detached",
  ByteRange: [0, 10, 20, 30],
  Contents: PDFLib.PDFHexString.of("00".repeat(32)),
})
const w = gc.obj({
  Type: "Annot",
  Subtype: "Widget",
  FT: "Sig",
  T: PDFLib.PDFString.of("Signed by"),
  Rect: [100, 100, 300, 140],
  V: gc.register(sigV),
  F: 4,
  P: gp.ref,
})
const wr = gc.register(w)
gp.node.set(PDFLib.PDFName.of("Annots"), gc.obj([wr]))
const empty = g.getForm().createTextField("note")
empty.addToPage(gp, { x: 100, y: 200, width: 200, height: 20 })
g.catalog.getOrCreateAcroForm().addField(wr)
g.catalog
  .getOrCreateAcroForm()
  .dict.set(PDFLib.PDFName.of("SigFlags"), PDFLib.PDFNumber.of(3))
await openDoc(await g.save(), "Signed.pdf")
await wait(1500)
out.signed = {
  spots: spots().map((s) => s.getAttribute("aria-label")),
  blanks: stillBlank(),
}
tap(spot("Fill note"))
await type("Hello")
out.signed.toast = await exportNow()
const sb = await readBack(OUT + "/Signed-signed.pdf")
out.signed.exported = sb ? await inspect(sb) : "missing"
return JSON.stringify(out)
