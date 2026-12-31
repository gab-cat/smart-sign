// Several items: shift-click, ⌘A, a drag box from the margin, the sidebar's shift-click; move by drag
// and arrows, delete, duplicate, copy to every page, restyle: each one undo step.
await open("multi", 2)
for (let i = 0; i < 4; i++) {
  signApp.command("zoomOut")
  await wait(120)
}
await wait(400)
const out = {}
try {
  const a = await typeAt(0, 110, 136, "First text")
  const b = await typeAt(0, 110, 260, "Second text")
  const c = await typeAt(0, 320, 420, "Third text")
  await press("esc")
  await wait(150)
  // Shift-click adds, again removes.
  __sign.setState({ selected: a.id })
  await wait(100)
  shiftClick(b.id)
  await wait(150)
  out.shiftAdd = s().selection.length
  shiftClick(b.id)
  await wait(150)
  out.shiftRemove = s().selection.length
  shiftClick(b.id)
  await wait(150)
  out.handlesOnGroup = document.querySelectorAll(
    "[data-anno][data-selected] [data-handle], [data-item-bar]"
  ).length
  out.sidebarTitle =
    [...document.querySelectorAll("h2,h3,button,div")]
      .map((e) => e.textContent)
      .find((t) => /^\d+ items selected/.test(t))
      ?.match(/^\d+ items selected/)[0] ?? null
  // Drag the group: one step, both move by the same amount; one undo puts both back.
  const before = boxes(),
    u0 = tab().undo.length
  const ca = centreOf(a.id)
  await post({
    cmd: "debugDrag",
    x: ca.x,
    y: ca.y,
    x2: ca.x + 60,
    y2: ca.y + 30,
  })
  await wait(300)
  const after = boxes()
  out.dragMoved = [a.id, b.id].map((id) => [
    Math.round(after[id][0] - before[id][0]),
    Math.round(after[id][1] - before[id][1]),
  ])
  out.dragThirdStill = after[c.id][0] === before[c.id][0]
  out.dragSteps = tab().undo.length - u0
  out.stillSelected = s().selection.length
  await key("z", "cmd")
  await wait(300)
  out.dragUndone = JSON.stringify(boxes()) === JSON.stringify(before)
  // Arrows: three presses, one step.
  __sign.setState({ selection: [a.id, b.id] })
  await wait(150)
  const u1 = tab().undo.length
  for (let i = 0; i < 3; i++) {
    await press("right")
    await wait(60)
  }
  out.arrowSteps = tab().undo.length - u1
  out.arrowMoved = Math.round(
    (boxes()[a.id][0] - before[a.id][0]) * tab().scale
  )
  await key("z", "cmd")
  await wait(300)
  out.arrowUndone = JSON.stringify(boxes()) === JSON.stringify(before)
  // Duplicate (⌘D), then undo.
  __sign.setState({ selection: [a.id, b.id] })
  await wait(150)
  let n = tab().annos.length,
    u = tab().undo.length
  await key("d", "cmd")
  await wait(300)
  out.duplicate = {
    added: tab().annos.length - n,
    steps: tab().undo.length - u,
    selected: s().selection.length,
  }
  await key("z", "cmd")
  await wait(300)
  out.duplicateUndone = tab().annos.length === n
  // Copy to every page (⇧⌘D).
  __sign.setState({ selection: [a.id, b.id] })
  await wait(150)
  n = tab().annos.length
  u = tab().undo.length
  await key("d", "cmd shift")
  await wait(300)
  out.copyToAll = {
    added: tab().annos.length - n,
    steps: tab().undo.length - u,
  }
  await key("z", "cmd")
  await wait(300)
  // Restyle: larger, colour, bold go to both texts, one step each.
  __sign.setState({ selection: [a.id, b.id] })
  await wait(200)
  u = tab().undo.length
  document.querySelector('button[aria-label="Larger"]').click()
  await wait(200)
  const t2 = tab().annos
  out.sizes = [a.id, b.id].map((id) => t2.find((x) => x.id === id).size)
  out.sizeSteps = tab().undo.length - u
  await key("b", "cmd")
  await wait(300)
  out.bold = [a.id, b.id].map((id) => tab().annos.find((x) => x.id === id).bold)
  // Restyles close together share one step, so how many there are depends on how fast this ran.
  while (tab().undo.length > u) {
    await key("z", "cmd")
    await wait(300)
  }
  out.restyleUndone = [a.id, b.id].map((id) => {
    const x = tab().annos.find((y) => y.id === id)
    return [x.size, x.bold]
  })
  // Delete with ⌫: both go in one step, one undo brings both back.
  __sign.setState({ selection: [a.id, b.id] })
  await wait(150)
  n = tab().annos.length
  u = tab().undo.length
  await press("backspace")
  await wait(300)
  out.deleted = { gone: n - tab().annos.length, steps: tab().undo.length - u }
  await key("z", "cmd")
  await wait(300)
  out.deleteUndone = tab().annos.length === n
  // ⌘A selects every item on the page in view.
  __sign.setState({ selected: null })
  await wait(100)
  await key("a", "cmd")
  await wait(300)
  out.selectAll = s().selection.length
  await press("esc")
  await wait(200)
  out.escClears = s().selection.length
  // A drag box from the margin selects what it touches.
  const pg = document
    .querySelector('.pdf-page[data-page="0"]')
    .getBoundingClientRect()
  const ra = document
      .querySelector(`[data-anno="${a.id}"]`)
      .getBoundingClientRect(),
    rb = document.querySelector(`[data-anno="${b.id}"]`).getBoundingClientRect()
  await post({
    cmd: "debugDrag",
    x: pg.left - 20,
    y: ra.top - 10,
    x2: rb.right + 5,
    y2: rb.bottom + 5,
  })
  await wait(300)
  out.dragBox =
    s().selection.slice().sort().join() === [a.id, b.id].sort().join()
  // A drag inside the page still selects the PDF's own text, and no items.
  __sign.setState({ selected: null })
  await wait(100)
  const span = [
    ...document.querySelectorAll('.pdf-page[data-page="0"] .textLayer span'),
  ].find((x) => x.textContent.includes("made-up"))
  const sr = span.getBoundingClientRect()
  await post({
    cmd: "debugDrag",
    x: sr.left + 2,
    y: sr.top + sr.height / 2,
    x2: sr.right - 2,
    y2: sr.top + sr.height / 2,
  })
  await wait(300)
  out.textDrag = {
    text: getSelection().toString().slice(0, 30),
    items: s().selection.length,
  }
  // The sidebar: click one row, shift-click another selects the run between.
  getSelection().removeAllRanges()
  const rows = [...document.querySelectorAll("button")].filter((x) =>
    ["First text", "Second text", "Third text"].includes(x.textContent.trim())
  )
  rows[0].click()
  await wait(150)
  rows[2].dispatchEvent(
    new MouseEvent("click", { bubbles: true, shiftKey: true })
  )
  await wait(200)
  out.sidebarRange = s().selection.length
} catch (e) {
  out.error = String(e) + e.stack
}
return JSON.stringify(out)
