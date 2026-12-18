// First-page pictures for Files. Each is drawn once a row comes into view, two at a time
// so the page stays responsive, and kept for the session (a new save draws it again).
import { useEffect, useState, type RefObject } from "react"
import { readDoc, type LibEntry } from "./library"
import { b64ToBytes, callNative, isNative, type NativeFile } from "./native"
import { isImageName } from "./pdf"
import { pdfWorker } from "./pdf-worker"
import type { Anno } from "./types"

export type Thumb =
  /** The first page as a picture, its size in PDF points, and the saved items on it. */
  | { kind: "page"; url: string; w: number; h: number; annos: Anno[] }
  /** The file it was opened from is no longer there. */
  | { kind: "missing" }
  /** It couldn't be drawn (a password, a damaged file). */
  | { kind: "failed" }

/** Pixels across: sharp in the grid's widest card on a Retina screen, and quick to draw. */
const WIDTH = 360

const pending = new Map<string, Promise<Thumb>>()
const drawn = new Map<string, Thumb>()
/** The key last drawn for each entry, so an older picture's memory can be let go. */
const latest = new Map<string, string>()

let running = 0
const waiting: (() => void)[] = []
async function oneAtATime<T>(work: () => Promise<T>): Promise<T> {
  if (running >= 2) await new Promise<void>((go) => waiting.push(go))
  running++
  try {
    return await work()
  } finally {
    running--
    waiting.shift()?.()
  }
}

/** Changes when what the picture shows may have changed. */
const keyOf = (e: LibEntry) => `${e.id}:${e.savedAt}:${e.savedAt ? "" : e.source}`

export function thumbOf(e: LibEntry): Promise<Thumb> {
  const key = keyOf(e)
  const ready = drawn.get(key)
  if (ready) return Promise.resolve(ready)
  let p = pending.get(key)
  if (!p) {
    p = oneAtATime(() => draw(e))
      .catch((err): Thumb => (console.error(err), { kind: "failed" }))
      .then((t) => {
        pending.delete(key)
        drawn.set(key, t)
        const old = latest.get(e.id)
        latest.set(e.id, key)
        if (old && old !== key) forget(old)
        return t
      })
    pending.set(key, p)
  }
  return p
}

function forget(key: string) {
  const t = drawn.get(key)
  if (t?.kind === "page") URL.revokeObjectURL(t.url)
  drawn.delete(key)
}

async function draw(e: LibEntry): Promise<Thumb> {
  if (e.savedAt) {
    const saved = await readDoc(e.id).catch(() => null)
    if (saved) return drawPdf(saved.pdf, saved.state.annos.filter((a) => a.page === 0))
  }
  if (!isNative || !e.source) return { kind: "missing" }
  // Only a look: drawing a picture isn't opening the file, so it stays off the Mac's recent list.
  const f = await callNative<NativeFile | null>("readFile", { path: e.source, preview: true })
  if (!f) return { kind: "missing" }
  const bytes = b64ToBytes(f.data)
  if (!isImageName(e.source)) return drawPdf(bytes, [])
  const blob = new Blob([bytes as BlobPart], { type: /\.png$/i.test(e.source) ? "image/png" : "image/jpeg" })
  const bmp = await createImageBitmap(blob)
  const size = { w: bmp.width, h: bmp.height }
  bmp.close()
  return { kind: "page", url: URL.createObjectURL(blob), ...size, annos: [] }
}

async function drawPdf(bytes: Uint8Array, annos: Anno[]): Promise<Thumb> {
  const worker = await pdfWorker()
  const doc = await pdfjsLib.getDocument({ data: bytes, isEvalSupported: false, worker }).promise
  try {
    const page = await doc.getPage(1)
    const vp1 = page.getViewport({ scale: 1 })
    const vp = page.getViewport({ scale: WIDTH / vp1.width })
    const c = document.createElement("canvas")
    c.width = Math.round(vp.width)
    c.height = Math.round(vp.height)
    const ctx = c.getContext("2d")!
    ctx.fillStyle = "#fff"
    ctx.fillRect(0, 0, c.width, c.height)
    await page.render({ canvasContext: ctx, viewport: vp }).promise
    const blob = await new Promise<Blob | null>((done) => c.toBlob(done, "image/jpeg", 0.86))
    if (!blob) return { kind: "failed" }
    return { kind: "page", url: URL.createObjectURL(blob), w: vp1.width, h: vp1.height, annos }
  } finally {
    // Done before the next picture starts, so only two are ever open.
    await doc.destroy()
  }
}

/**
 * An entry's picture, drawn once its element scrolls into view. Undefined while the first one is
 * on its way. A picture drawn before shows at once, and after a save the old one stays up until
 * the new one is ready, so the row never blinks.
 */
export function useThumb(e: LibEntry, el: RefObject<Element | null>): Thumb | undefined {
  const key = keyOf(e)
  const [got, setGot] = useState<{ key: string; thumb: Thumb } | null>(null)
  const ready = drawn.get(key)
  useEffect(() => {
    if (drawn.has(key) || !el.current) return
    let live = true
    const io = new IntersectionObserver((entries) => {
      if (!entries.some((x) => x.isIntersecting)) return
      io.disconnect()
      thumbOf(e).then((thumb) => live && setGot({ key, thumb }))
    })
    io.observe(el.current)
    return () => {
      live = false
      io.disconnect()
    }
    // The key covers everything about the entry that changes the picture.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, el])
  return ready || got?.thumb
}
