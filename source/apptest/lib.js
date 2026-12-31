// Helpers for the test cases, pasted in front of each one by run.ts. OUT is the folder Export writes to.
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const s = () => __sign.getState()
const S = s
const tab = () => s().tabs.find((t) => t.id === s().activeTabId)
const T = tab
/** Sends the Mac side a command, as the page does. source/main.swift lists them; the debug ones are for tests. */
const post = (m) => window.webkit.messageHandlers.sign.postMessage(m)
const { PDFDocument, StandardFonts, rgb, degrees } = PDFLib

// A clipboard of the case's own, so a run never replaces what the person at this Mac has copied. The Mac side of the
// app has one too (clipboard in source/main.swift).
const clipboard = { text: "", items: [] }
Object.defineProperty(navigator, "clipboard", {
  value: {
    writeText: async (text) =>
      void Object.assign(clipboard, { text, items: [] }),
    readText: async () => clipboard.text,
    write: async (items) => void Object.assign(clipboard, { text: "", items }),
    read: async () => clipboard.items,
  },
})

// Waiting for something to be so beats waiting for a length of time: it's over sooner, and holds on a busy Mac.
async function until(test, limit = 8000) {
  const end = performance.now() + limit
  while (performance.now() < end) {
    const v = test()
    if (v) return v
    await wait(10)
  }
  return null
}

/** Waits until the page has drawn this many times, which is when a change to it shows. */
async function frames(n) {
  for (let i = 0; i < n; i++)
    await Promise.race([new Promise((r) => requestAnimationFrame(r)), wait(50)])
}

// Screenshots: one launch can take as many as it likes. shot("menu-dark") writes menu-dark.png beside the result.
const shot = (name) => post({ cmd: "debugSnapshot", name })
const size = (w, h) => post({ cmd: "debugSize", w, h })
const theme = (v) => signApp.setTheme(v)
/** Every look of what's on screen now: light and dark, at the smallest and the usual window size. */
async function shots(name) {
  for (const [w, h] of [
    [860, 560],
    [1240, 840],
  ])
    for (const look of ["light", "dark"]) {
      await size(w, h)
      theme(look)
      await shot(`${name}-${w}x${h}-${look}`)
    }
}

// Opening documents.
const base64 = (bytes) =>
  btoa(Array.from(bytes, (c) => String.fromCharCode(c)).join(""))
async function make(tag, pages = 1) {
  const pdf = await PDFDocument.create()
  pdf.setTitle(tag)
  for (let i = 0; i < pages; i++) {
    const p = pdf.addPage([612, 792])
    p.drawText("Name: ________________________", { x: 60, y: 650, size: 14 })
    p.drawText(`Page ${i + 1} of a made-up form for testing.`, {
      x: 60,
      y: 700,
      size: 12,
    })
  }
  return pdf.saveAsBase64()
}
/** Opens a made-up form with one Name line on each page. */
async function open(tag, pages = 1) {
  const name = tag + ".pdf"
  signApp.openPayload({ data: await make(tag, pages), name, path: "" })
  await until(() => s().tabs.some((t) => t.name === name))
  await wait(400)
  return s().tabs.find((t) => t.name === name)
}
/** Opens these bytes. The layout (blanks, labels) is read a moment after opening. */
async function openDoc(bytes, name) {
  signApp.openPayload({
    data: typeof bytes === "string" ? bytes : base64(bytes),
    name,
    path: "",
  })
  await until(() => tab()?.name === name)
  // A form's fields show once they have been read, which takes longer on a busy Mac.
  if (await tab().doc?.getFieldObjects?.()) await until(() => spots().length, 5000)
  await wait(900)
  return tab()
}

// Form fields.
const spots = () => [...document.querySelectorAll(".field-spot")]
const spot = (label) =>
  spots().find((x) => x.getAttribute("aria-label") === label)
function tap(el, opts = {}) {
  const r = el.getBoundingClientRect()
  const at = {
    bubbles: true,
    cancelable: true,
    button: 0,
    pointerId: 1,
    clientX: opts.x ?? r.left + r.width * 0.7,
    clientY: opts.y ?? r.top + r.height / 2,
  }
  el.dispatchEvent(new PointerEvent("pointerdown", at))
  el.dispatchEvent(new PointerEvent("pointerup", at))
  el.dispatchEvent(new MouseEvent("click", at))
}
async function type(text) {
  await until(
    () => document.activeElement?.classList.contains("anno-text"),
    3000
  )
  await wait(50)
  const el = document.activeElement
  if (!el?.classList.contains("anno-text"))
    return "not editing: " + el?.className
  document.execCommand("selectAll")
  document.execCommand("insertText", false, text)
  await wait(50)
  el.blur()
  await wait(80)
  return true
}
/** The rows under Still blank in the sidebar. */
const stillBlank = () => {
  const h = [...document.querySelectorAll("span")].find(
    (x) => x.textContent === "Still blank"
  )
  return h
    ? [...h.parentElement.parentElement.querySelectorAll("button")].map(
        (b) => b.textContent
      )
    : []
}

// Exporting, and reading back what was written.
async function exportNow() {
  signApp.command("export")
  await wait(60)
  await until(() => !s().exporting, 10000)
  await until(
    () =>
      document
        .querySelector("[data-sonner-toast]")
        ?.textContent.startsWith("Exported"),
    1500
  )
  await wait(100)
  return [...document.querySelectorAll("[data-sonner-toast]")]
    .map((x) => x.textContent)
    .join(" | ")
}
async function readBack(path) {
  const f = await post({ cmd: "readFile", path })
  return f ? Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0)) : null
}
/** The fields a PDF still has, and the text on each page. */
async function inspect(bytes) {
  const live = (await PDFDocument.load(bytes))
    .getForm()
    .getFields()
    .map((f) => f.getName())
  const doc = await pdfjsLib.getDocument({ data: bytes.slice() }).promise
  const text = []
  for (let i = 1; i <= doc.numPages; i++)
    text.push(
      (await (await doc.getPage(i)).getTextContent()).items
        .map((x) => x.str)
        .join(" ")
    )
  await doc.destroy()
  return { live, text }
}

// Real clicks and keys, sent through AppKit like a person's.
/** Where a point of a page (in PDF points from its top left) is on screen. */
const at = (page, x, y) => {
  const r = document
    .querySelector(`.pdf-page[data-page="${page}"]`)
    .getBoundingClientRect()
  return { x: r.left + x * tab().scale, y: r.top + y * tab().scale }
}
const centre = (el) => {
  const r = el.getBoundingClientRect()
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
}
const centreOf = (id) => centre(document.querySelector(`[data-anno="${id}"]`))
const KEYCODE = { a: 0, b: 11, c: 8, d: 2, v: 9, z: 6, i: 34 }
const key = (ch, mods = "") =>
  post({ cmd: "debugKey", chars: ch, plain: ch, mods, code: KEYCODE[ch] ?? 0 })
const SPECIAL = {
  right: ["\uf703", 124],
  left: ["\uf702", 123],
  up: ["\uf700", 126],
  down: ["\uf701", 125],
  backspace: ["\u007f", 51],
  esc: ["\u001b", 53],
}
const press = (name, mods = "") =>
  post({
    cmd: "debugKey",
    chars: SPECIAL[name][0],
    plain: SPECIAL[name][0],
    mods,
    code: SPECIAL[name][1],
  })
function shiftClick(id) {
  const el = document.querySelector(`[data-anno="${id}"]`)
  const c = centreOf(id)
  const with_ = {
    bubbles: true,
    cancelable: true,
    shiftKey: true,
    button: 0,
    clientX: c.x,
    clientY: c.y,
    pointerId: 1,
  }
  el.dispatchEvent(new PointerEvent("pointerdown", with_))
  el.dispatchEvent(new PointerEvent("pointerup", with_))
}
/** Double-clicks the page at a PDF point and types there. */
async function typeAt(page, x, y, text) {
  await post({ cmd: "debugClick", ...at(page, x, y), clicks: 2 })
  await until(
    () => document.activeElement?.hasAttribute("data-anno-text"),
    3000
  )
  await wait(100)
  document.execCommand("insertText", false, text)
  await wait(100)
  document.activeElement.blur()
  await wait(150)
  return tab().annos.at(-1)
}
const boxes = () =>
  Object.fromEntries(
    tab().annos.map((a) => [
      a.id,
      [Math.round(a.x * 10) / 10, Math.round(a.y * 10) / 10],
    ])
  )

// Menus.
/** The menu bar's items in one list, each with its path of titles. */
const flat = (items, path = []) =>
  items.flatMap((i) =>
    i.sep
      ? []
      : i.items
        ? flat(i.items, [...path, i.title])
        : [{ ...i, path: [...path, i.title].join(" > ") }]
  )
const shownMenu = () => {
  const p = document.querySelector("[data-page-menu]:not([data-closed])")
  return p
    ? {
        kind: p.dataset.pageMenu,
        items: [...p.querySelectorAll("[data-command]")].map(
          (i) => i.dataset.command
        ),
      }
    : null
}
async function rightClick(p) {
  await post({ cmd: "debugRightClick", x: p.x, y: p.y })
  await until(shownMenu, 1500)
  await wait(150)
  return shownMenu()
}
async function pickItem(id) {
  const item = document.querySelector(
    `[data-page-menu]:not([data-closed]) [data-command="${id}"]`
  )
  if (!item)
    throw new Error(`"${id}" isn't in the menu: ${JSON.stringify(shownMenu())}`)
  item.click()
  await until(() => !shownMenu(), 1500)
  await wait(250)
}
async function closeMenu() {
  document
    .querySelector("[data-page-menu]:not([data-closed])")
    ?.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
    )
  await wait(350)
}

/** Gives the set in use a drawn signature and initials. */
async function withSignature() {
  const c = document.createElement("canvas")
  c.width = 300
  c.height = 100
  const g = c.getContext("2d")
  g.lineWidth = 4
  g.beginPath()
  g.moveTo(10, 80)
  g.bezierCurveTo(80, 0, 160, 120, 290, 20)
  g.stroke()
  const src = c.toDataURL("image/png")
  const drawn = {
    signature: { src, w: 300, h: 100 },
    initials: { src, w: 300, h: 100 },
  }
  __sign.setState({
    sets: s().sets.map((x) =>
      x.id === s().activeSetId ? { ...x, ...drawn } : x
    ),
  })
}
/** Every message shown so far, also those that have gone. */
const TOASTS = []
new MutationObserver((ms) =>
  ms.forEach((m) =>
    m.addedNodes.forEach(
      (n) =>
        n.nodeType === 1 &&
        n.matches?.("[data-sonner-toast]") &&
        TOASTS.push(n.textContent)
    )
  )
).observe(document.body, { subtree: true, childList: true })
