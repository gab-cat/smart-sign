import { RENDER_MODE } from "./fields"
import { drawNative, nativePages, showPages } from "./native-pages"
import { holdPage, imageBoxes, releasePage, releaseUnseen } from "./page-objects"
import type { Any, PageInfo } from "./types"

/** Extra layers a page can have: selectable text, and boxes over the pictures in it. */
export type PageLayers = { text?: HTMLElement | null; images?: HTMLElement | null }
type Entry = { el: HTMLElement; holder: HTMLElement; layers: PageLayers; scale: number; layered: boolean }
/** A drawing in progress, shaped like pdf.js's own render task. */
type Job = { promise: Promise<unknown>; cancel: () => void }

// WebKit refuses canvases much past this many pixels, and big ones cost memory for little gain.
const MAX_PIXELS = 14_000_000
// How long zooming must pause before pages are drawn again at the new size.
const SETTLE_MS = 140

/**
 * Draws the pages near the viewport, nearest the middle first, and lets go of pages far away.
 * A page keeps its old drawing (stretched) until the new one is ready, so zooming never blanks,
 * and a drawing that is no longer wanted is cancelled rather than finished.
 */
export class PageRenderer {
  private entries = new Map<number, Entry>()
  /** Pages just taken off screen, kept so their drawings can be handed to the next renderer. */
  private gone = new Map<number, Entry>()
  private near = new Set<number>()
  private nearIo: IntersectionObserver | null = null
  private keepIo: IntersectionObserver | null = null
  private root: HTMLElement | null = null
  private pumping = false
  private dead = false
  private task: { i: number; scale: number; job: Job } | null = null
  private settle = 0
  private texts = new Map<number, Promise<Any>>()
  scale = 0
  pages: PageInfo[]
  /** When set, each page is drawn to fit this box (thumbnails) instead of at the zoom. */
  box: { w: number; h: number } | null
  /** The document's bytes, so the Mac app can draw its scanned pages (lib/native-pages). */
  private bytes: Uint8Array | null

  constructor(pages: PageInfo[], box: { w: number; h: number } | null = null, bytes: Uint8Array | null = null) {
    this.pages = pages
    this.box = box
    this.bytes = bytes
    if (bytes) showPages(pages, bytes)
  }

  /** Watches pages inside `root`. Pages within `margin` are drawn; pages past `keep` are let go. */
  attach(root: HTMLElement, margin = "100% 0px", keep = "300% 0px") {
    this.dead = false
    this.root = root
    this.nearIo?.disconnect()
    this.keepIo?.disconnect()
    const index = (e: IntersectionObserverEntry) => Number((e.target as HTMLElement).dataset.index)
    this.nearIo = new IntersectionObserver(
      (list) => {
        for (const e of list) {
          const i = index(e)
          // Only pages near the view shimmer while they wait, so nothing animates out of sight.
          ;(e.target as HTMLElement).toggleAttribute("data-near", e.isIntersecting)
          if (e.isIntersecting) this.near.add(i)
          else {
            this.near.delete(i)
            if (this.task?.i === i) this.cancelTask()
          }
        }
        this.pump()
      },
      { root, rootMargin: margin }
    )
    this.keepIo = new IntersectionObserver(
      (list) => {
        for (const e of list) if (!e.isIntersecting) this.unrender(index(e))
      },
      { root, rootMargin: keep }
    )
    for (const e of this.entries.values()) {
      this.nearIo.observe(e.el)
      this.keepIo.observe(e.el)
    }
  }

  /** Puts a stand-in drawing on a page until its real one is ready. */
  placeholder(i: number, canvas: HTMLCanvasElement) {
    const e = this.entries.get(i)
    if (e && !e.holder.firstElementChild) {
      canvas.classList.remove("fresh")
      e.holder.replaceChildren(canvas)
      delete e.el.dataset.loading
    }
  }

  /** The drawings on its pages, including pages that were just unmounted, by page index. */
  drawings() {
    const m = new Map<number, HTMLCanvasElement>()
    for (const [i, e] of [...this.gone, ...this.entries]) {
      const cv = e.holder.firstElementChild
      if (cv instanceof HTMLCanvasElement && cv.width) m.set(i, cv)
    }
    this.gone.clear()
    return m
  }

  observe(i: number, el: HTMLElement, holder: HTMLElement, layers: PageLayers = {}) {
    el.dataset.index = String(i)
    const entry: Entry = { el, holder, layers, scale: 0, layered: false }
    this.entries.set(i, entry)
    this.gone.delete(i)
    this.nearIo?.observe(el)
    this.keepIo?.observe(el)
    return () => {
      this.nearIo?.unobserve(el)
      this.keepIo?.unobserve(el)
      if (this.task?.i === i) this.cancelTask()
      if (this.entries.get(i) === entry) {
        this.entries.delete(i)
        this.gone.set(i, entry)
      }
      this.near.delete(i)
      delete el.dataset.near
    }
  }

  setScale(s: number) {
    if (s === this.scale) return
    const first = !this.scale
    this.scale = s
    if (this.task && this.task.scale !== s) this.cancelTask()
    // Pages without a drawing get one now; pages with one wait until zooming settles.
    clearTimeout(this.settle)
    if (first) this.pump()
    else {
      this.pump(true)
      this.settle = window.setTimeout(() => this.pump(), SETTLE_MS)
    }
  }

  destroy() {
    this.dead = true
    this.gone.clear()
    clearTimeout(this.settle)
    this.cancelTask()
    this.nearIo?.disconnect()
    this.keepIo?.disconnect()
  }

  private cancelTask() {
    try {
      this.task?.job.cancel()
    } catch {
      /* already finished */
    }
    this.task = null
  }

  private wanted(i: number) {
    const p = this.pages[i]
    return this.box ? Math.min(this.box.w / p.w, this.box.h / p.h) : this.scale
  }

  /** The next page to draw: nearest the middle of the viewport first. */
  private next(blankOnly: boolean) {
    const mid = this.root ? this.root.scrollTop + this.root.clientHeight / 2 : 0
    let best = -1
    let bestD = Infinity
    for (const i of this.near) {
      const e = this.entries.get(i)
      if (!e || !this.pages[i] || e.scale === this.wanted(i)) continue
      if (blankOnly && e.scale) continue
      const d = Math.abs(e.el.offsetTop + e.el.offsetHeight / 2 - mid)
      if (d < bestD) {
        bestD = d
        best = i
      }
    }
    return best
  }

  private async pump(blankOnly = false) {
    if (this.pumping || this.dead || (!this.scale && !this.box)) return
    this.pumping = true
    try {
      for (;;) {
        const i = this.next(blankOnly)
        if (i < 0 || this.dead) break
        await this.render(i)
      }
    } finally {
      this.pumping = false
    }
  }

  private async render(i: number) {
    const e = this.entries.get(i)!
    const p = this.pages[i]
    const scale = this.wanted(i)
    const vp = p.page.getViewport({ scale })
    let dpr = Math.min(window.devicePixelRatio || 1, 2)
    dpr = Math.min(dpr, Math.sqrt(MAX_PIXELS / Math.max(1, vp.width * vp.height)))
    const canvas = document.createElement("canvas")
    canvas.width = Math.max(1, Math.floor(vp.width * dpr))
    canvas.height = Math.max(1, Math.floor(vp.height * dpr))
    const job = this.draw(i, canvas, scale * dpr, () => {
      holdPage(p)
      return p.page.render({
        canvasContext: canvas.getContext("2d"),
        viewport: vp,
        transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null,
        // Form fields draw with the values set in the document's annotation storage (see lib/fields).
        annotationMode: RENDER_MODE,
      })
    })
    this.task = { i, scale, job }
    let ok = true
    try {
      await job.promise
    } catch (err) {
      ok = false
      const name = (err as Error)?.name
      if (!this.dead && name !== "RenderingCancelledException" && name !== "AbortError") console.error(err)
    }
    if (this.task?.job === job) this.task = null
    if (!ok || this.dead || this.entries.get(i) !== e) {
      // Cancelled: the old drawing stays, and the page is drawn again when it is wanted.
      canvas.width = canvas.height = 0
      return
    }
    const old = e.holder.firstElementChild as HTMLCanvasElement | null
    // Only a page's first drawing fades in; a sharper one after zooming swaps in place.
    if (!old) canvas.className = "fresh"
    e.holder.replaceChildren(canvas)
    if (old) old.width = old.height = 0
    e.scale = scale
    delete e.el.dataset.loading
    if (!e.layered && (e.layers.text || e.layers.images)) {
      e.layered = true
      this.layer(i, e).catch((err) => {
        e.layered = false
        console.warn("Could not add the text layer", err)
      })
    }
  }

  /**
   * Draws page i into the canvas: a scanned page by the Mac app when it can (lib/native-pages), every other page,
   * and any page the Mac app can't draw, by pdf.js through `pdfjs`.
   */
  private draw(i: number, canvas: HTMLCanvasElement, pixelsPerPoint: number, pdfjs: () => Job): Job {
    const bytes = this.bytes
    if (!bytes) return pdfjs()
    const stop = new AbortController()
    let fallback: Job | null = null
    const promise = (async () => {
      const bitmap = await drawNative(bytes, i, canvas.width, canvas.height, pixelsPerPoint, stop.signal).catch((err) => {
        if (stop.signal.aborted) throw err
        return null
      })
      if (stop.signal.aborted) {
        bitmap?.close()
        throw new DOMException("Cancelled", "AbortError")
      }
      if (bitmap) {
        canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
        bitmap.close()
        return
      }
      fallback = pdfjs()
      await fallback.promise
    })()
    return {
      promise,
      cancel() {
        stop.abort()
        fallback?.cancel()
      },
    }
  }

  /** Selectable text and picture boxes, made once per page. Their sizes follow --scale-factor. */
  private async layer(i: number, e: Entry) {
    const p = this.pages[i]
    const { text, images } = e.layers
    if (text) {
      let content: Promise<Any> | undefined = this.texts.get(i)
      if (!content) {
        const made: Promise<Any> = p.page.getTextContent({ includeMarkedContent: false })
        this.texts.set(i, made)
        content = made
      }
      const textContentSource = await content
      if (this.entries.get(i) !== e || !e.layered) return
      text.replaceChildren()
      const scale = this.scale || 1
      await pdfjsLib.renderTextLayer({
        textContentSource,
        container: text,
        viewport: p.page.getViewport({ scale }),
        textDivs: [],
      }).promise
      const end = document.createElement("div")
      end.className = "endOfContent"
      text.append(end)
    }
    if (images) {
      // pdf.js hasn't read a page macOS drew, and finding the pictures on a scan means unpacking all of it.
      // They only matter to the pointer, so that waits until the pointer is on the page.
      const native = !!this.bytes && (await nativePages(this.bytes)).has(i)
      if (native && !e.el.matches(":hover")) {
        await new Promise((go) => e.el.addEventListener("pointerover", go, { once: true }))
        if (this.entries.get(i) !== e || !e.layered) return
      }
      const boxes = await imageBoxes(p)
      if (native) releaseUnseen(p)
      if (this.entries.get(i) !== e || !e.layered) return
      images.replaceChildren(
        ...boxes.map((b, k) => {
          const d = document.createElement("div")
          d.dataset.pdfImage = String(k)
          if (b.liftable) d.dataset.movable = ""
          d.style.cssText = `left:${(100 * b.x) / p.w}%;top:${(100 * b.y) / p.h}%;width:${(100 * b.w) / p.w}%;height:${(100 * b.h) / p.h}%`
          return d
        })
      )
    }
  }

  /** Draws these pages again, keeping their current drawing until the new one is ready. */
  redraw(list: number[]) {
    for (const i of list) {
      const e = this.entries.get(i)
      if (!e || !e.scale) continue
      if (this.task?.i === i) this.cancelTask()
      e.scale = -1
    }
    this.pump()
  }

  private unrender(i: number) {
    const e = this.entries.get(i)
    if (!e) return
    if (this.task?.i === i) this.cancelTask()
    if (!e.scale && !e.layered) return
    const old = e.holder.firstElementChild as HTMLCanvasElement | null
    if (old) old.width = old.height = 0
    e.holder.replaceChildren()
    e.layers.text?.replaceChildren()
    e.layers.images?.replaceChildren()
    e.scale = 0
    e.layered = false
    e.el.dataset.loading = ""
    if (this.pages[i]) releasePage(this.pages[i])
  }
}
