// env: SIGN_DEBUG_SAVE_DIR=
// Export through the toolbar command. MODE=save: SIGN_DEBUG_SAVE_DIR set, expects the signed file written and the
// toast. MODE=cancel: panels cancel themselves, expects no writeTo, no build, the button idle again.
const MODE = "cancel"
const pdf = await PDFLib.PDFDocument.create()
for (let i = 0; i < 3; i++) pdf.addPage().drawText("Sample " + i)
signApp.openPayload({
  data: await pdf.saveAsBase64(),
  name: "Sample.pdf",
  path: "",
})
await wait(1500)
__sign.setState({
  tabs: s().tabs.map((t) => ({
    ...t,
    annos: [
      {
        id: 1,
        type: "mark",
        kind: "check",
        page: 0,
        x: 60,
        y: 60,
        w: 20,
        h: 20,
        color: "#000000",
      },
    ],
  })),
})
await wait(300)
window.__signMarks = []
const loads = []
const orig = PDFLib.PDFDocument.load
PDFLib.PDFDocument.load = function (...a) {
  loads.push(1)
  return orig.apply(this, a)
}
signApp.command("export")
const during = !!(await until(() => s().exporting, 1000))
await until(() => !s().exporting)
await wait(200)
PDFLib.PDFDocument.load = orig
const toast = [...document.querySelectorAll("[data-sonner-toast]")]
  .map((x) => x.textContent)
  .join("|")
return JSON.stringify({
  mode: MODE,
  busyWhilePanel: during,
  busyAfter: __sign.getState().exporting,
  pdfLoads: loads.length,
  wrote: window.__signMarks.some((m) => m[0] === "sent writeTo"),
  toast,
})
