// ⌘K: the empty menu's groups and items (compare with the plan1 build), then a typed search.
await open("search one")
await open("search two")
const read = () =>
  [...document.querySelectorAll('[role="dialog"] [role="group"]')].map((g) => ({
    group:
      g.querySelector("[id]")?.textContent || g.firstElementChild?.textContent,
    items: [...g.querySelectorAll('[role="option"]')].map((o) => o.textContent),
  }))
signApp.command("search")
await wait(500)
const empty = read()
const input = document.querySelector('[role="dialog"] input')
const type = async (q) => {
  const set = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value"
  ).set
  set.call(input, q)
  input.dispatchEvent(new Event("input", { bubbles: true }))
  await wait(300)
}
await type("zoom")
const zoom = read()
await type("dark")
const dark = read()
await type("undo")
const undo = read()
await type("close")
const close = read()
return JSON.stringify({ empty, zoom, dark, undo, close })
