// Closing, quitting and exporting must never leave an older state on disk than the newest one
// the tab accepted. Each scenario uses its own 1-page form, made dirty by Smart Fill.
async function make(tag) {
  let pdf = await PDFLib.PDFDocument.create()
  pdf.setTitle(tag)
  let p = pdf.addPage([612, 792])
  p.drawText("Name: ________________________", { x: 60, y: 650, size: 14 })
  return pdf.saveAsBase64()
}
async function open(tag) {
  const name = tag + ".pdf",
    k = s().tabs.length
  signApp.openPayload({ data: await make(tag), name, path: "" })
  const t0 = performance.now()
  while (s().tabs.length === k && performance.now() - t0 < 8000) await wait(5)
  await wait(60)
  return s().tabs.find((t) => t.name === name)
}
__sign.setState({
  aiState: "none",
  sets: s().sets.map((x) => ({
    ...x,
    details: [{ key: "Name", value: "Example Person" }],
  })),
})
const tabOf = (id) => s().tabs.find((t) => t.id === id)
const out = {}
// 1. Closing a document with changes saves them.
for (let i = 0; i < 2; i++) {
  await open("time " + i)
  await signApp.command("autofill")
  await signApp.command("closeTab")
}
// 2. Undo while closing, at several moments. How far the close has got by then differs from run to run, so what
// counts is that the document on disk holds what the tab last did.
const accepted = {}
for (const ms of [0, 5, 20, 60, 150]) {
  const t = await open("undo " + ms)
  await signApp.command("autofill")
  const closing = signApp.command("closeTab")
  if (ms) await wait(ms)
  signApp.command("undo")
  const x = tabOf(t.id)
  accepted[t.name] = x ? x.annos.length : 1
  await closing
  if (tabOf(t.id)) throw new Error(`${t.name} stayed open`)
}
// 3. Rename while closing.
{
  const t = await open("rename")
  await signApp.command("autofill")
  const closing = signApp.command("closeTab")
  await wait(2)
  __sign.setState({
    tabs: s().tabs.map((x) =>
      x.id === t.id
        ? { ...x, outName: "Renamed while closing", dirty: true }
        : x
    ),
  })
  await closing
  out.rename = { open: !!tabOf(t.id) }
}
// 4. Close pressed twice.
{
  const keep = await open("keeper")
  const t = await open("twice")
  await signApp.command("autofill")
  const a = signApp.command("closeTab"),
    b = signApp.command("closeTab")
  await Promise.all([a, b])
  out.twice = { closedIt: !tabOf(t.id), keeperOpen: !!tabOf(keep.id) }
}
// 5. Quit (the Swift quit path calls saveAll) with an Undo while it saves.
{
  const t = await open("quit")
  await signApp.command("autofill")
  const q = signApp.saveAll()
  await wait(1)
  signApp.command("undo")
  out.quit = {
    ok: await q,
    dirty: tabOf(t.id).dirty,
    items: tabOf(t.id).annos.length,
  }
}
// 6. Close other tabs with edits in each, and an Undo landing in one while they close.
{
  const keep = await open("others keep")
  const ids = []
  for (const n of ["others a", "others b", "others c"]) {
    const t = await open(n)
    await signApp.command("autofill")
    ids.push(t.id)
  }
  const run = __signLibrary.closeOtherTabs(keep.id)
  await wait(1)
  signApp.command("undo")
  await run
  out.others = {
    left: s().tabs.filter((t) => ids.includes(t.id)).length,
    keeperOpen: !!tabOf(keep.id),
  }
}
// 7. Export, then Undo and close straight away: export's save and the close's save take turns.
{
  const t = await open("export")
  await signApp.command("autofill")
  const e = signApp.command("export")
  await wait(5)
  signApp.command("undo")
  const c = signApp.command("closeTab")
  await Promise.all([e, c])
  out.export = {
    open: !!tabOf(t.id),
    exported:
      (s().library.find((x) => x.name === "export.pdf") || {}).exported || "",
  }
}
await wait(1200)
const saved = s().library.filter((e) => e.savedAt)
out.undoKept = saved
  .filter((e) => e.name in accepted)
  .every((e) => e.items === accepted[e.name])
out.library = saved
  .filter((e) => !(e.name in accepted))
  .map((e) => [e.name, e.items, e.outName])
  .sort((a, b) => a[0].localeCompare(b[0]))
return JSON.stringify(out)
