// Closed documents must not stay in memory: open, save and close 20 distinct PDFs, keep one open,
// then list what the library still holds (window.__signLibrary.held, added with this fix).
async function make(tag) {
  let pdf = await PDFLib.PDFDocument.create()
  pdf.setTitle(tag)
  for (let i = 0; i < 40; i++)
    pdf
      .addPage([612, 792])
      .drawText(tag + " page " + (i + 1) + " " + "x".repeat(400), {
        x: 20,
        y: 650,
        size: 6,
      })
  return pdf.saveAsBase64()
}
let bytes = 0
for (let i = 0; i < 21; i++) {
  const name = "memory " + i + ".pdf",
    data = await make("memory " + i)
  bytes += (data.length * 3) / 4
  signApp.openPayload({ data, name, path: "" })
  for (let t = 0; t < 200 && !s().tabs.some((x) => x.name === name); t++)
    await wait(10)
  const t = s().tabs.find((x) => x.name === name)
  __sign.setState({
    tabs: s().tabs.map((x) =>
      x.id === t.id ? { ...x, outName: "kept " + i, dirty: true } : x
    ),
  })
  await signApp.command("save")
  if (i < 20) {
    __sign.setState({ activeTabId: t.id })
    await signApp.command("closeTab")
  }
}
const open = s().tabs.map((t) => t.docId)
const held = window.__signLibrary ? __signLibrary.held() : null
return JSON.stringify({
  savedInFiles: s().library.filter((e) => e.savedAt).length,
  openTabs: open.length,
  heldForClosed: held && {
    written: held.written.filter((id) => !open.includes(id)).length,
    unlisted: held.unlisted.filter((id) => !open.includes(id)).length,
  },
})
