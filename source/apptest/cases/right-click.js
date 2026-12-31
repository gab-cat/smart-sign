// Right-click menus on an item, several items, the page and a blank: the right entries, and each runs.
await open("right click", 2)
await withSignature()
await wait(1200) // the layout (blanks, labels) is read a moment after opening
const out = {}
const n = () => tab().annos.length
// An item on the Name line, so "Save as detail" applies.
const a = await typeAt(0, 110, 136, "Example Person")
const ac = () => {
  const r = document
    .querySelector(`[data-anno="${a.id}"]`)
    .getBoundingClientRect()
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
}
out.item = await rightClick(ac())
await pickItem("saveDetail")
out.savedDetail =
  s()
    .sets.find((x) => x.id === s().activeSetId)
    .details.find((d) => d.key === "Name")?.value ?? null
let k = n()
await rightClick(ac())
await pickItem("duplicate")
out.duplicate = n() - k
k = n()
await rightClick(ac())
await pickItem("copyToAll")
out.copyToAll = n() - k
await rightClick(ac())
await pickItem("copy")
out.copyToast = !!(await until(() => TOASTS.includes("Copied"), 2000))
await rightClick(ac())
await pickItem("editText")
out.editing =
  document.activeElement?.hasAttribute("data-anno-text") &&
  document.activeElement.closest("[data-anno]")?.dataset.anno == String(a.id)
document.activeElement.blur()
await wait(150)
// Several items: shift-click adds the second.
const b = tab().annos.find((x) => x.page === 0 && x.id !== a.id)
__sign.setState({ selection: [a.id, b.id] })
await wait(250)
out.items = await rightClick(ac())
k = n()
await pickItem("duplicate")
out.groupDuplicate = n() - k
out.selectedAfterDuplicate = s().selection.length
// The two copies are still selected: a right-click on one of them is for both.
await rightClick(centreOf(s().selection[0]))
await pickItem("copy")
out.items2 = await rightClick(centreOf(s().selection[0]))
k = n()
await pickItem("delete")
out.groupDelete = k - n()
// The page: each entry places where it was clicked.
// The second page, small enough to be in view whole.
for (let i = 0; i < 4; i++) {
  signApp.command("zoomOut")
  await wait(120)
}
document
  .querySelector('.pdf-page[data-page="1"]')
  .scrollIntoView({ block: "center" })
await wait(400)
out.page = await rightClick(at(1, 300, 500))
out.placed = {}
const spots = {
  check: [300, 500],
  text: [300, 560],
  date: [300, 620],
  signature: [300, 680],
  initials: [400, 700],
}
for (const [id, [x, y]] of Object.entries(spots)) {
  k = n()
  await rightClick(at(1, x, y))
  await pickItem(id)
  if (document.activeElement?.hasAttribute("data-anno-text")) {
    document.execCommand("insertText", false, "typed here")
    document.activeElement.blur()
    await wait(150)
  }
  const made = tab().annos[tab().annos.length - 1]
  const w = made.type === "text" ? 0 : made.w,
    h = made.type === "text" ? made.size * 1.2 : made.h
  out.placed[id] = {
    added: n() - k,
    type: made.type,
    page: made.page,
    dx: Math.round(made.x + w / 2 - x),
    dy: Math.round(made.y + h / 2 - y),
    mode: s().mode?.id ?? null,
  }
}
k = n()
await rightClick(at(1, 300, 300))
await pickItem("paste")
out.pasteFromMenu = n() - k
// A blank: the page's entries, from the blank's own menu.
out.blank = await rightClick(at(1, 200, 140))
document.dispatchEvent(
  new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
)
await wait(300)
// Selected PDF text keeps the system menu: the page doesn't take the right-click.
const span = [
  ...document.querySelectorAll('.pdf-page[data-page="0"] .textLayer span'),
].find((x) => x.textContent.includes("made-up"))
const r = document.createRange()
r.selectNodeContents(span)
getSelection().removeAllRanges()
getSelection().addRange(r)
const sr = span.getBoundingClientRect()
const ev = new MouseEvent("contextmenu", {
  bubbles: true,
  cancelable: true,
  clientX: sr.left + 5,
  clientY: sr.top + sr.height / 2,
  button: 2,
})
span.dispatchEvent(ev)
await wait(300)
out.textSelection = { pageTookIt: ev.defaultPrevented, menu: shownMenu() }
return JSON.stringify(out, null, 1)
