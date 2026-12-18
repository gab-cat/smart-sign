import { isNative } from "./native"

/**
 * In the Mac app, scanned pages (one big picture and no annotations) are drawn by macOS (source/pages.swift).
 * pdf.js decodes a scan's picture in JavaScript and then spends about 70 ms of the window's time painting it;
 * macOS draws the whole page on another thread. Every other page, and every page in a browser, uses pdf.js.
 * Anything that goes wrong here returns null, and the page is drawn by pdf.js as before.
 */

const ROOT = "sign-page://"
const NONE: ReadonlySet<number> = new Set()

type Doc = { id: string; pages: Promise<ReadonlySet<number>> }
/** One entry per version of a document's bytes: each edit that changes the pages makes new bytes. */
const docs = new WeakMap<Uint8Array, Doc>()
let count = 0
/** False once the Mac app turned out not to have the drawer (an older build, or a failure): pdf.js from then on. */
let available = isNative

// Bytes the page no longer holds don't need macOS's copy either.
const forget = new FinalizationRegistry<string>((id) => {
  fetch(`${ROOT}close/${id}`).catch(() => {})
})

/** Hands the bytes to macOS once and resolves with the pages it draws, or none. */
export function nativePages(bytes: Uint8Array): Promise<ReadonlySet<number>> {
  if (!available) return Promise.resolve(NONE)
  const known = docs.get(bytes)
  if (known) return known.pages
  const id = `d${++count}`
  const pages = fetch(`${ROOT}open/${id}`, { method: "POST", body: bytes as BufferSource })
    .then((r) => (r.ok ? r.json() : null))
    .then((r: { pages?: number[] } | null) => (r?.pages?.length ? new Set(r.pages) : NONE))
    .catch(() => {
      available = false
      return NONE
    })
  docs.set(bytes, { id, pages })
  forget.register(bytes, id)
  return pages
}

/**
 * Page `index` drawn by macOS on a w × h canvas at `scale` pixels per point, as pdf.js would lay it out, or null to
 * use pdf.js. Abort `signal` to cancel. macOS keeps only
 * the last few documents, so a page from an older one comes back null and its bytes are handed over again next time.
 */
export async function drawNative(
  bytes: Uint8Array,
  index: number,
  w: number,
  h: number,
  scale: number,
  signal: AbortSignal
): Promise<ImageBitmap | null> {
  // A document macOS let go of is handed over again.
  if (!docs.has(bytes)) await nativePages(bytes)
  const doc = docs.get(bytes)
  if (!doc || !(await doc.pages).has(index)) return null
  const r = await fetch(`${ROOT}draw/${doc.id}/${index}?w=${w}&h=${h}&s=${scale}`, { signal })
  if (!r.ok) {
    if (r.status === 404) docs.delete(bytes)
    return null
  }
  // Decoding the JPEG happens off the main thread; only the finished picture is painted on the page.
  return createImageBitmap(await r.blob())
}
