// A PDF with a password: the dialog asks, a wrong password keeps it open, the right one opens an unlocked
// copy whose fields still work. Export has no password. Opening the file again needs no password.
// The app's own "With a password" export makes the locked file.
const locked = await PDFDocument.create()
const lp = locked.addPage([612, 300])
lp.drawText("Name", { x: 40, y: 206, size: 10 })
locked
  .getForm()
  .createTextField("name")
  .addToPage(lp, { x: 200, y: 200, width: 200, height: 20 })
const place = await post({ cmd: "pickSave", name: "Locked form.pdf" })
const raw = await post({
  cmd: "writeProtected",
  token: place.token,
  data: await locked.saveAsBase64(),
  password: "pw",
})
signApp.openPayload({ data: raw.data, name: "Locked form.pdf", path: "" })
for (let i = 0; i < 80 && !document.querySelector("#pdf-password"); i++)
  await wait(50)
await wait(400)
const out = {
  dialog: !!document.querySelector("#pdf-password"),
  title: document.querySelector("[data-slot=dialog-title]")?.textContent,
  line: document.querySelector("[data-slot=dialog-description]")?.textContent,
}
const field = document.querySelector("#pdf-password")
const setVal = (v) => {
  const set = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value"
  ).set
  set.call(field, v)
  field.dispatchEvent(new Event("input", { bubbles: true }))
}
setVal("nope")
await wait(50)
field.form.requestSubmit()
await wait(900)
out.wrong = document.querySelector("#pdf-password-error")?.textContent
out.stillOpen = !!S().password
setVal("pw")
await wait(50)
field.form.requestSubmit()
for (let i = 0; i < 80 && S().password; i++) await wait(50)
await wait(1200)
const t = T()
out.tab = {
  name: t?.name,
  unlocked: t?.unlocked,
  pages: t?.pages.length,
}
out.spots = spots().map((s) => s.getAttribute("aria-label"))
tap(spot("Fill name"))
out.typed = await type("Example Person")
out.text = await (
  await T().pages[0].page.getTextContent()
).items
  .map((x) => x.str)
  .join(" ")
out.toast = await exportNow()
const bytes = await readBack(OUT + "/Locked form-signed.pdf")
try {
  out.exported = await inspect(bytes)
} catch (e) {
  out.exported = "ERR " + e.message
}
await wait(1500)
out.saved = S()
  .library.filter((e) => e.savedAt)
  .map((e) => e.name)
await signApp.command("closeTab")
await wait(800)
signApp.openPayload({ data: raw.data, name: "Locked form.pdf", path: "" })
await wait(2000)
out.reopen = { asked: !!S().password, tab: T()?.name, items: T()?.annos.length }
return JSON.stringify(out)
