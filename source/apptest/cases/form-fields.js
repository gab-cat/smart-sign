// Every kind of field, filled by clicking: multi-line, a field with a value, checkbox, radio, dropdown,
// character boxes (comb), a field on a turned page, Smart Fill by tooltip name, drawn character boxes.
const src = await PDFDocument.create()
const page = src.addPage([612, 792])
const p2 = src.addPage([612, 792])
p2.setRotation(degrees(90))
const font = await src.embedFont(StandardFonts.Helvetica)
const label = (t, y) => page.drawText(t, { x: 40, y, size: 10, font })
label("Notes", 640)
label("Previous", 566)
label("SSN", 526)
label("Agree", 484)
label("Colour", 444)
label("State", 406)
label("Untouched", 306)
label("Postcode", 246)
// Drawn character boxes: 6 cells of 16pt with a base line.
for (let k = 0; k <= 6; k++)
  page.drawLine({
    start: { x: 200 + 16 * k, y: 240 },
    end: { x: 200 + 16 * k, y: 258 },
    thickness: 0.8,
  })
page.drawLine({
  start: { x: 200, y: 240 },
  end: { x: 296, y: 240 },
  thickness: 0.8,
})
const form = src.getForm()
const nm = form.createTextField("who")
nm.addToPage(page, { x: 200, y: 700, width: 200, height: 20 })
nm.acroField.dict.set(PDFLib.PDFName.of("TU"), PDFLib.PDFString.of("Full name"))
const m = form.createTextField("notes")
m.enableMultiline()
m.addToPage(page, { x: 200, y: 600, width: 200, height: 60 })
const pre = form.createTextField("pre")
pre.setText("Old value")
pre.addToPage(page, { x: 200, y: 560, width: 200, height: 20 })
const comb = form.createTextField("ssn")
comb.setMaxLength(9)
comb.enableCombing()
comb.addToPage(page, { x: 200, y: 520, width: 180, height: 20 })
form
  .createCheckBox("agree")
  .addToPage(page, { x: 200, y: 480, width: 14, height: 14 })
const rg = form.createRadioGroup("colour")
rg.addOptionToPage("red", page, { x: 200, y: 440, width: 14, height: 14 })
rg.addOptionToPage("blue", page, { x: 230, y: 440, width: 14, height: 14 })
const dd = form.createDropdown("state")
dd.addOptions(["CA", "NY", "TX"])
dd.addToPage(page, { x: 200, y: 400, width: 100, height: 20 })
form
  .createTextField("untouched")
  .addToPage(page, { x: 200, y: 300, width: 100, height: 20 })
form
  .createTextField("turned")
  .addToPage(p2, { x: 100, y: 100, width: 200, height: 20 })
const b = PDFLib.PDFName
await openDoc(await src.save(), "Every field.pdf")
await wait(900)
const out = {}
out.spots = spots().map((s) => s.getAttribute("aria-label"))
out.blanks = stillBlank()
// Smart Fill: the tooltip "Full name" takes the name.
const base = S().sets[0]
__sign.setState({
  aiState: "none",
  sets: [{ ...base, details: [{ key: "Name", value: "Example Person" }] }],
})
await signApp.command("autofill")
await wait(400)
out.smartFill = T().annos.map((a) => [
  a.type,
  a.text,
  Math.round(a.x),
  Math.round(a.y),
])
tap(spot("Fill notes"))
out.notesTyped = await type(
  "This is a long note that must wrap inside the box of the multi-line field."
)
tap(spot("Fill pre"))
await wait(150)
out.preText = document.activeElement?.textContent
out.preTyped = await type("New value")
tap(spot("Fill ssn"))
out.ssnTyped = await type("123456789")
tap(spot("Tick agree"))
await wait(100)
out.agreeOn = T().annos.filter((a) => a.type === "mark").length
tap(spot("Tick agree"))
await wait(100)
out.agreeOff = T().annos.filter((a) => a.type === "mark").length
tap(spot("Tick agree"))
await wait(100)
const radios = spots().filter(
  (s) => s.getAttribute("aria-label") === "Tick colour"
)
tap(radios[0])
await wait(100)
tap(radios[1])
await wait(100)
out.radioMarks = T()
  .annos.filter((a) => a.type === "mark")
  .map((a) => Math.round(a.x))
tap(spot("Choose state"))
await wait(400)
const item = [...document.querySelectorAll("[role=menuitem]")].find(
  (x) => x.textContent.trim() === "NY"
)
out.menu = [...document.querySelectorAll("[role=menuitem]")].map((x) =>
  x.textContent.trim()
)
item?.click()
await wait(300)
tap(spot("Fill turned"))
out.turnedTyped = await type("Sideways")
await wait(400)
out.items = T().annos.map((a) => ({
  t: a.type,
  text: a.text,
  p: a.page,
  x: Math.round(a.x),
  y: Math.round(a.y),
  size: a.size,
  wrap: a.wrap && Math.round(a.wrap),
  cell: a.cell && Math.round(a.cell * 10) / 10,
}))
out.blanksAfter = stillBlank()
out.toast = await exportNow()
const bytes = await readBack(OUT + "/Every field-signed.pdf")
out.exported = bytes ? await inspect(bytes) : "missing"
return JSON.stringify(out)
