// Wave 1 together: right-click on a form field, group actions on items sitting in fields.
const src = await PDFDocument.create()
const page = src.addPage([612, 300])
const font = await src.embedFont(StandardFonts.Helvetica)
page.drawText("First field", { x: 40, y: 240, size: 10, font })
page.drawText("Second field", { x: 40, y: 180, size: 10, font })
const form = src.getForm()
form.createTextField("one").addToPage(page, {
  x: 200,
  y: 232,
  width: 260,
  height: 22,
  borderColor: rgb(0.6, 0.6, 0.6),
})
const two = form.createTextField("two")
two.setText("Old value")
two.addToPage(page, {
  x: 200,
  y: 172,
  width: 260,
  height: 22,
  borderColor: rgb(0.6, 0.6, 0.6),
})
await openDoc(await src.save(), "Cross.pdf")
await wait(800)
const out = { spots: spots().map((s) => s.getAttribute("aria-label")) }
const r = spots()[0].getBoundingClientRect()
await post({
  cmd: "debugRightClick",
  x: r.left + r.width / 2,
  y: r.top + r.height / 2,
})
await wait(400)
const menu = document.querySelector("[data-page-menu]:not([data-closed])")
out.menu = menu
  ? {
      kind: menu.dataset.pageMenu,
      items: [...menu.querySelectorAll("[data-command]")].map(
        (i) => i.dataset.command
      ),
    }
  : null
menu?.querySelector('[data-command="date"]')?.click()
await until(() => T().annos.length, 3000)
await wait(300)
out.afterDate = T().annos.map((a) => [
  a.type,
  a.text,
  Math.round(a.x),
  Math.round(a.y),
])
out.blanksAfterDate = stillBlank()
tap(
  spots().find((s) => /two|Second/i.test(s.getAttribute("aria-label"))) ||
    spots()[spots().length - 1]
)
out.typed = await type("New value")
await wait(400)
out.cleared = T().cleared
const ids = T().annos.map((a) => a.id)
__sign.setState({ selection: ids })
await wait(150)
out.selected = S().selection.length
out.sidebarTitle =
  [...document.querySelectorAll("span,h3,div")]
    .map((e) => e.textContent)
    .find((t) => /^\d+ items selected$/.test(t)) || null
signApp.command("delete")
await wait(300)
out.afterDelete = {
  items: T().annos.length,
  cleared: T().cleared,
  blanks: stillBlank(),
  undo: T().undo.length,
}
signApp.command("undo")
await wait(300)
out.afterUndo = {
  items: T().annos.length,
  cleared: T().cleared,
  blanks: stillBlank(),
}
out.toast = await exportNow()
const bytes = await readBack(OUT + "/Cross-signed.pdf")
out.exported = bytes ? await inspect(bytes) : "missing"
return JSON.stringify(out)
