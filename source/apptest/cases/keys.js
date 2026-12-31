// Bare letters type into a text item while the menu bar shows them as hints; ⌘ keys go through the menu bar.
const t = await open("keys")
const out = {}
const CODES = {
  a: 0,
  s: 1,
  d: 2,
  c: 8,
  x: 7,
  i: 34,
  t: 17,
  p: 35,
  r: 15,
  o: 31,
  l: 37,
  z: 6,
}
const key = (ch, mods = "") =>
  post({ cmd: "debugKey", chars: ch, plain: ch, mods, code: CODES[ch] ?? 0 })
// 1. A fresh text item, focused for typing.
const page = tab().pages[0]
const pg = document
  .querySelector('.pdf-page[data-page="0"]')
  .getBoundingClientRect()
await post({ cmd: "debugClick", x: pg.left + 200, y: pg.top + 200, clicks: 2 })
await wait(300)
out.focused = !!document.activeElement?.hasAttribute("data-anno-text")
for (const ch of "sitdcxprola") await key(ch)
await wait(200)
out.typed = document.activeElement?.innerText
out.modeAfterTyping = s().mode?.id ?? null
out.drawDialog = !!s().draw
// 2. ⌘D on the selected item goes through the menu bar and duplicates once.
document.activeElement.blur()
await wait(200)
const id = tab().annos[0].id
__sign.setState({ selected: id })
await wait(200)
const before = tab().annos.length
await key("d", "cmd")
await wait(300)
out.duplicated = tab().annos.length - before
// 3. A bare letter with an item selected does nothing; after Esc, T starts placing text.
await key("s")
await wait(150)
out.sWithSelection = s().mode?.id ?? null
await post({ cmd: "debugKey", chars: "\u001b", plain: "\u001b", code: 53 })
await wait(150)
out.afterEsc = s().selection.length
await key("t")
await wait(150)
out.tMode = s().mode?.id ?? null
await post({ cmd: "debugKey", chars: "\u001b", plain: "\u001b", code: 53 })
await wait(150)
// 4. ⌘Z through the menu undoes the duplicate.
await key("z", "cmd")
await wait(300)
out.afterUndo = tab().annos.length
// 5. ⇧⌘D copies to every page (a 1-page doc says so and adds nothing); enabled state follows.
const menu = await post({ cmd: "debugMenu" })
const edit = flat(
  menu.find((m) => m.items?.some((i) => i.title === "Undo")).items
)
out.copyToAllEnabled = edit.find(
  (i) => i.title === "Copy to Every Page"
).enabled
return JSON.stringify(out)
