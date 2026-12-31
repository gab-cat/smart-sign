// The PDF's own pictures can be moved off their page after pdf.js has let that page go, on ordinary pages and on
// scans macOS draws. A scan's pictures are found once the pointer is on the page, not before.
async function picture(w, h, from, to, quality) {
  const c = document.createElement("canvas")
  c.width = w
  c.height = h
  const ctx = c.getContext("2d")
  const g = ctx.createLinearGradient(0, 0, w, h)
  g.addColorStop(0, from)
  g.addColorStop(1, to)
  ctx.fillStyle = g
  ctx.fillRect(0, 0, w, h)
  return c.toDataURL("image/jpeg", quality)
}
async function build(pages, scan) {
  const pdf = await PDFDocument.create()
  const small = await pdf.embedJpg(await picture(600, 400, "#c33", "#33c", 0.95))
  for (let i = 0; i < pages; i++) {
    const p = pdf.addPage([612, 792])
    if (scan) {
      const sheet = await picture(1700, 2200, "#fff", "#eee", 0.8 - i / 100)
      p.drawImage(await pdf.embedJpg(sheet), { x: 0, y: 0, width: 612, height: 792 })
    } else p.drawText("Name: ________________________", { x: 60, y: 650, size: 14 })
    p.drawImage(small, { x: 200, y: 400, width: 200, height: 133 })
  }
  return pdf.saveAsBase64()
}
const page = (i) => document.querySelector(`.pdf-page[data-page="${i}"]`)
const boxes = (i) => page(i).querySelectorAll("[data-pdf-image]")
const drawn = (i) => until(() => page(i).querySelector("canvas"))
const point = (i) => page(i).firstElementChild.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerId: 1 }))
function scroller() {
  let e = page(0)
  while (e && !(e.scrollHeight > e.clientHeight + 5 && /auto|scroll/.test(getComputedStyle(e).overflowY))) e = e.parentElement
  return e
}
async function lift(i) {
  const box = await until(() => boxes(i)[0])
  if (!box) return "no picture found"
  box.scrollIntoView({ block: "center" })
  const r = box.getBoundingClientRect()
  const before = tab().annos.length
  const start = performance.now()
  box.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }))
  const a = await until(() => tab().annos.length > before && tab().annos.at(-1))
  if (!a) return "not moved"
  // Reading a picture pdf.js no longer knows waits 3 seconds, then settles for a copy of the page.
  const inTime = performance.now() - start < 2500
  const im = new Image()
  im.src = a.src
  await im.decode()
  const c = document.createElement("canvas")
  c.width = c.height = 4
  const ctx = c.getContext("2d")
  ctx.drawImage(im, 0, 0, 4, 4)
  const px = ctx.getImageData(0, 0, 4, 4).data
  return {
    page: a.page,
    at: [a.x, a.y, a.w, a.h].map(Math.round),
    inTime,
    redThenBlue: px[0] > px[2] + 60 && px[62] > px[60] + 60,
    sharp: im.naturalWidth > 500,
  }
}
async function toEnd(last) {
  const v = scroller()
  v.scrollTop = v.scrollHeight
  await drawn(last)
  await wait(500)
}

await openDoc(await build(10, false), "pictures.pdf")
await until(() => boxes(0).length)
await toEnd(9)
const letGo = boxes(0).length === 0
scroller().scrollTop = 0
const ordinary = { letGo, moved: await lift(0) }

await openDoc(await build(10, true), "scan.pdf")
await drawn(0)
await wait(800)
const beforePointer = boxes(0).length
point(0)
const first = await lift(0)
await toEnd(9)
point(9)
const last = await lift(9)
return JSON.stringify({ ordinary, scan: { beforePointer, first, last } })
