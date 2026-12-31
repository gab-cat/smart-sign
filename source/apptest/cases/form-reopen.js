// Opening the exported PDF again restores the items once, not twice. Undo brings a removed tick back.
const src = await PDFDocument.create()
const page = src.addPage([612, 300])
const f = src.getForm()
f.createTextField("name").addToPage(page, {
  x: 200,
  y: 200,
  width: 200,
  height: 20,
})
const cb = f.createCheckBox("ok")
cb.check()
cb.addToPage(page, { x: 200, y: 150, width: 14, height: 14 })
await openDoc(await src.save(), "Reopen.pdf")
await wait(900)
const out = {}
tap(spot("Fill name"))
await type("Example Person")
tap(spot("Tick ok"))
await wait(200)
out.clearedAfterUntick = T().cleared
await signApp.command("undo")
await wait(200)
out.clearedAfterUndo = T().cleared
await signApp.command("redo")
await wait(200)
out.clearedAfterRedo = T().cleared
out.toast = await exportNow()
await wait(1500)
const bytes = await readBack(OUT + "/Reopen-signed.pdf")
out.exported = await inspect(bytes)
const st = await window.webkit.messageHandlers.sign.postMessage({
  cmd: "docRead",
  id: T().docId,
})
out.savedState = JSON.parse(st.state).cleared
await signApp.command("closeTab")
await wait(800)
const b64 = btoa(Array.from(bytes, (c) => String.fromCharCode(c)).join(""))
signApp.openPayload({ data: b64, name: "Reopen-signed.pdf", path: "" })
await wait(2000)
out.reopened = {
  tabs: S().tabs.length,
  name: T()?.name,
  items: T()?.annos.map((a) => a.type + ":" + (a.text || "")),
  cleared: T()?.cleared,
  blanks: stillBlank(),
}
return JSON.stringify(out)
