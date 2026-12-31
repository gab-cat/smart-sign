// One list: every command with keys is in the shortcuts sheet, every menu-bar command is in the native
// menu with its key (bare keys as hints only), every ⌘K command can be found by its label, and the
// menu bar greys out while a dialog is open.
await open("list", 2)
const pg = document
  .querySelector('.pdf-page[data-page="0"]')
  .getBoundingClientRect()
await post({ cmd: "debugClick", x: pg.left + 200, y: pg.top + 200, clicks: 2 })
await wait(300)
document.execCommand("insertText", false, "Example Person")
await wait(100)
document.activeElement.blur()
await wait(100)
__sign.setState({ selected: tab().annos[0].id })
await wait(300)
const out = {}
const cmds = __sign.commands()
out.count = cmds.length
// 1. The sheet.
const rows = __sign.sheet().flatMap((s) => s.rows)
out.notInSheet = cmds
  .filter(
    (c) =>
      c.keys &&
      c.sheet !== false &&
      !rows.some(
        (r) =>
          r.keys === c.keys && (r.label === c.label || r.label === c.sheetLabel)
      )
  )
  .map((c) => c.id)
// The sheet on screen shows the same rows.
signApp.command("shortcuts")
await wait(500)
const shown = [
  ...document.querySelectorAll('[role="dialog"] section > div'),
].map((d) => d.firstElementChild.textContent)
out.sheetOnScreen =
  shown.length === rows.length && rows.every((r, i) => shown[i] === r.label)
out.sheetRows = rows.length
__sign.setState({ keysOpen: false })
await wait(400)
// 2. The native menu.
const dump = await post({ cmd: "debugMenu" })
const items = flat(dump.flatMap((m) => m.items || []))
const SW = {
  Backspace: "\b",
  Tab: "\t",
  Escape: "\u001b",
  Enter: "\r",
  "−": "-",
  "+": "=",
  "⌫": "\b",
}
const want = (c) => {
  if (!c.keys) return { key: "", mods: "" }
  const p = c.keys.split(" ")
  const k = p.pop()
  const key = SW[k] ?? k.toLowerCase()
  const m = [
    p.includes("⌘") && "cmd",
    p.includes("⇧") && "shift",
    p.includes("⌃") && "ctrl",
  ]
    .filter(Boolean)
    .join(" ")
  return { key, mods: m }
}
out.menuProblems = []
for (const c of cmds.filter((c) => c.bar && (c.runs || c.bar.native))) {
  const it = c.bar.native
    ? items.find((i) => i.title === (c.bar.label || c.label))
    : items.find((i) => i.id === c.id)
  if (!it) {
    out.menuProblems.push("missing " + c.id)
    continue
  }
  if (c.bar.native === "recent") continue
  const w = want(c)
  const bare = w.key && !w.mods.includes("cmd") && !w.mods.includes("ctrl")
  const got = bare ? (it.hint ?? "") : it.key
  if (got !== w.key)
    out.menuProblems.push(
      `${c.id} key ${JSON.stringify(got)} want ${JSON.stringify(w.key)}`
    )
  if (!bare && w.key && it.mods !== w.mods)
    out.menuProblems.push(`${c.id} mods ${it.mods} want ${w.mods}`)
  if (bare && it.key) out.menuProblems.push(`${c.id} has a working bare key`)
  if (!c.bar.native && it.enabled !== c.applies)
    out.menuProblems.push(`${c.id} enabled ${it.enabled} applies ${c.applies}`)
}
out.menuItems = items.filter((i) => i.id).length
out.bareHints = items
  .filter((i) => i.hint)
  .map((i) => i.title + " " + JSON.stringify(i.hint))
  .join(", ")
out.insertWhileOpen = await post({ cmd: "debugMenuOpen", title: "Insert" })
// 3. ⌘K finds each command it offers by its label (those that apply now).
signApp.command("search")
await wait(400)
const input = document.querySelector('[role="dialog"] input')
const type = async (q) => {
  const set = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value"
  ).set
  set.call(input, q)
  input.dispatchEvent(new Event("input", { bubbles: true }))
  await frames(2)
}
out.notInSearch = []
for (const c of cmds.filter(
  (c) =>
    c.runs &&
    c.search !== false &&
    c.applies &&
    !/^(tab|recent|set):/.test(c.id)
)) {
  await type(c.label)
  const opts = [
    ...document.querySelectorAll('[role="dialog"] [role="option"]'),
  ].map((o) => o.textContent)
  if (
    !opts.some(
      (o) => o.startsWith(c.label) || (c.id === "date" && o.includes("Date"))
    )
  )
    out.notInSearch.push(c.id)
}
signApp.command("search")
await wait(400)
// 4. A dialog open greys out the menu bar's commands, except Search.
__sign.setState({ settingsOpen: true })
await wait(600)
const d2 = flat(
  (await post({ cmd: "debugMenu" })).flatMap((m) => m.items || [])
)
out.withDialog = {
  save: d2.find((i) => i.id === "save").enabled,
  duplicate: d2.find((i) => i.id === "duplicate").enabled,
  search: d2.find((i) => i.id === "search").enabled,
}
__sign.setState({ settingsOpen: false })
await wait(600)
const d3 = flat(
  (await post({ cmd: "debugMenu" })).flatMap((m) => m.items || [])
)
out.afterDialog = {
  save: d3.find((i) => i.id === "save").enabled,
  duplicate: d3.find((i) => i.id === "duplicate").enabled,
}
out.copyToAllTwoPages = d3.find((i) => i.id === "copyToAll").enabled
return JSON.stringify(out, null, 1)
