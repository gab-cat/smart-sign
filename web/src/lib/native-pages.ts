import { isNative } from "./native"
import type { PageInfo } from "./types"

/**
 * In the Mac app, scanned pages (one big picture and no annotations) are drawn by macOS (source/pages.swift).
 * pdf.js decodes a scan's picture in JavaScript and then spends about 70 ms of the window's time painting it;
 * macOS draws the whole page on another thread. Every other page, and every page in a browser, uses pdf.js.
 * Anything that goes wrong here returns null, and the page is drawn by pdf.js as before.
 */

const ROOT = "sign-page://"
const NONE: ReadonlySet<number> = new Set()

type Scans = { pages: ReadonlySet<number>; bare: ReadonlySet<number> }
const NO_SCANS: Scans = { pages: NONE, bare: NONE }
type Doc = { id: string; scans: Promise<Scans>; pages: Promise<ReadonlySet<number>> }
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
  const scans = fetch(`${ROOT}open/${id}`, { method: "POST", body: bytes as BufferSource })
    .then((r) => (r.ok ? r.json() : null))
    .then((r: { pages?: number[]; bare?: number[] } | null): Scans => (r?.pages?.length ? { pages: new Set(r.pages), bare: new Set(r.bare) } : NO_SCANS))
    .catch(() => {
      available = false
      return NO_SCANS
    })
  const pages = scans.then((s) => s.pages)
  docs.set(bytes, { id, scans, pages })
  forget.register(bytes, id)
  return pages
}

const shown = new WeakMap<PageInfo[], Promise<Scans>>()

/** Hands over the bytes behind the pages on screen, so `barePages` can answer for them. */
export function showPages(pages: PageInfo[], bytes: Uint8Array) {
  void nativePages(bytes)
  const doc = docs.get(bytes)
  if (doc) shown.set(pages, doc.scans)
}

/**
 * The scanned pages with no line or shape on top of the picture. Going through such a page's drawing would only
 * unpack the scan. None for pages that were never shown, or in a browser.
 */
export const barePages = async (pages: PageInfo[]) => (await shown.get(pages))?.bare ?? NONE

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
