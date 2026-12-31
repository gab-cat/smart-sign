// Smart Fill must write only into the document it read, and nothing if that document, its pages
// or the details changed meanwhile. Each scenario opens its own pair: a 1-page PDF and a 200-page form.
async function make(n, form, title) {
  let pdf = await PDFLib.PDFDocument.create()
  pdf.setTitle(title)
  for (let i = 0; i < n; i++) {
    let p = pdf.addPage([612, 792])
    p.drawText(
      form && i === 0 ? "Name: ________________________" : "Page " + i,
      { x: 60, y: 650, size: 14 }
    )
  }
  return pdf.saveAsBase64()
}
async function open(data, name) {
  const k = s().tabs.length
  signApp.openPayload({ data, name, path: "" })
  const t0 = performance.now()
  while (s().tabs.length === k && performance.now() - t0 < 8000) await wait(5)
  return s().tabs.find((t) => t.name === name)
}
const base = s().sets[0]
__sign.setState({
  aiState: "none",
  sets: [
    { ...base, details: [{ key: "Name", value: "Example Person" }] },
    {
      ...base,
      id: "s2other",
      name: "Other",
      details: [{ key: "Name", value: "Other Person" }],
    },
  ],
  activeSetId: base.id,
})
const byName = (n) => s().tabs.find((t) => t.name === n)
const out = {}
const scenarios = {
  control: async () => {},
  switchTab: async () => signApp.command("nextTab"),
  files: async () => document.querySelector('[aria-label="Files"]').click(),
  closeSource: async () => signApp.command("closeTab"),
  signer: async () => __sign.setState({ activeSetId: "s2other" }),
  pagesChanged: async (b) =>
    __sign.setState({
      tabs: s().tabs.map((t) =>
        t.id === b.id ? { ...t, pages: [...t.pages] } : t
      ),
    }),
  rotate: async (b) => {
    __sign.setState({
      tabs: s().tabs.map((t) => (t.id === b.id ? { ...t, view: "pages" } : t)),
      pageSel: [0],
    })
    await wait(30)
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "r", bubbles: true })
    )
  },
}
for (const [name, act] of Object.entries(scenarios)) {
  __sign.setState({ activeSetId: base.id })
  // A file opened twice goes to the tab it already has, so each scenario makes its own.
  const A = await open(await make(1, false, name), name + " one.pdf"),
    B = await open(await make(200, true, name), name + " form.pdf")
  await wait(150)
  const work = signApp.command("autofill")
  await wait(10)
  await act(B)
  await work
  await wait(name === "rotate" ? 2500 : 300)
  const r = {
    one: byName(A.name)?.annos.length ?? "closed",
    form: byName(B.name)?.annos.length ?? "closed",
  }
  if (name === "rotate") {
    const b = byName(B.name)
    r.rotatedPage0 = b && b.pages[0].page.rotate
    r.formItems =
      b && b.annos.map((a) => [a.page, Math.round(a.x), Math.round(a.y)])
  }
  if (name === "control") {
    if (s().activeTabId !== B.id) signApp.command("nextTab")
    await wait(50)
    await signApp.command("undo")
    r.afterUndo = byName(B.name).annos.length
    await signApp.command("redo")
    r.afterRedo = byName(B.name).annos.length
  }
  out[name] = r
}
await wait(1500)
out.saved = s()
  .library.filter((e) => e.savedAt)
  .map((e) => [e.name, e.items])
  .sort((a, b) => (a[0] < b[0] ? -1 : 1))
return JSON.stringify(out)
