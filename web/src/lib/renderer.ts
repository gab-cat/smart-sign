import type { PageInfo } from "./types"

type Entry = { el: HTMLElement; holder: HTMLElement; scale: number }

/**
 * Draws pages near the viewport, one at a time, and lets go of pages far away.
 * A page keeps its old drawing (stretched) until the new one is ready, so zooming never blanks.
 */
export class PageRenderer {
  private entries = new Map<number, Entry>()
  private visible = new Set<number>()
  private io: IntersectionObserver | null = null
  private pumping = false
  private dead = false
  scale = 0
  pages: PageInfo[]
  /** When set, each page is drawn to fit this box (thumbnails) instead of at the zoom. */
  box: { w: number; h: number } | null

  constructor(pages: PageInfo[], box: { w: number; h: number } | null = null) {
    this.pages = pages
    this.box = box
  }

  attach(root: HTMLElement, margin = "1200px 0px") {
    this.dead = false
    this.io?.disconnect()
    this.io = new IntersectionObserver(
      (list) => {
        for (const e of list) {
          const i = Number((e.target as HTMLElement).dataset.index)
          if (e.isIntersecting) this.visible.add(i)
          else {
            this.visible.delete(i)
            this.unrender(i)
          }
        }
        this.pump()
      },
      { root, rootMargin: margin }
    )
    for (const e of this.entries.values()) this.io.observe(e.el)
  }

  /** Puts a stand-in drawing on a page until its real one is ready. */
  placeholder(i: number, canvas: HTMLCanvasElement) {
    const e = this.entries.get(i)
    if (e && !e.holder.firstElementChild) {
      e.holder.replaceChildren(canvas)
      delete e.el.dataset.loading
    }
  }

  observe(i: number, el: HTMLElement, holder: HTMLElement) {
    el.dataset.index = String(i)
    this.entries.set(i, { el, holder, scale: 0 })
    this.io?.observe(el)
    return () => {
      this.io?.unobserve(el)
      this.entries.delete(i)
      this.visible.delete(i)
    }
  }

  setScale(s: number) {
    this.scale = s
    this.pump()
  }

  destroy() {
    this.dead = true
    this.io?.disconnect()
  }

  private wanted(i: number) {
    const p = this.pages[i]
    return this.box ? Math.min(this.box.w / p.w, this.box.h / p.h) : this.scale
  }

  private async pump() {
    if (this.pumping || this.dead || (!this.scale && !this.box)) return
    this.pumping = true
    try {
      for (;;) {
        const next = [...this.visible].sort((a, b) => a - b).find((i) => {
          const e = this.entries.get(i)
          return e && this.pages[i] && e.scale !== this.wanted(i)
        })
        if (next === undefined || this.dead) break
        await this.render(next)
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
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const canvas = document.createElement("canvas")
    canvas.width = Math.floor(vp.width * dpr)
    canvas.height = Math.floor(vp.height * dpr)
    try {
      await p.page.render({
        canvasContext: canvas.getContext("2d"),
        viewport: vp,
        transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null,
      }).promise
    } catch (err) {
      if (!this.dead) console.error(err)
    }
    if (this.dead || this.entries.get(i) !== e) return
    const old = e.holder.firstElementChild as HTMLCanvasElement | null
    // Only a page's first drawing fades in; a sharper one after zooming swaps in place.
    if (!old) canvas.className = "fresh"
    e.holder.replaceChildren(canvas)
    if (old) old.width = old.height = 0
    e.scale = scale
    delete e.el.dataset.loading
  }

  private unrender(i: number) {
    const e = this.entries.get(i)
    if (!e || !e.scale) return
    const old = e.holder.firstElementChild as HTMLCanvasElement | null
    if (old) old.width = old.height = 0
    e.holder.replaceChildren()
    e.scale = 0
    e.el.dataset.loading = ""
  }
}
