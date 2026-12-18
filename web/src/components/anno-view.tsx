import { stampBorderPath, stampLayout, STAMP_BORDER } from "@/lib/stamps"
import { CopyIcon, StackPlusIcon, TrashIcon } from "@phosphor-icons/react"
import { memo, useEffect, useLayoutEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Tip } from "@/components/tip"
import { clamp, FONT_CSS, LINE_HEIGHT, MARK_STROKE, MARKS } from "@/lib/constants"
import { arrowWings, boxFromDrag, FILL_OPACITY, isLine, lineEnds, linePad } from "@/lib/shapes"
import type { Anno, PageInfo, ShapeAnno, Snap, TextAnno, TextStyle } from "@/lib/types"
import { capturePointer } from "@/lib/utils"
import { useLeaving } from "@/lib/leaving"
import {
  checkpoint,
  copyToAllPages,
  dropEmptyText,
  duplicateAnno,
  removeAnno,
  select,
  setMode,
  updateAnno,
} from "@/state/docs"
import { activeTab, getState, setState, useApp } from "@/state/store"
import { groupMoveLimit, moveAnnos, selectedIds, toggleSelected } from "@/state/docs"
import { keysOf } from "@/state/commands"
import { blanksWithout, snapMove } from "@/state/finish"
import { snapsNow } from "@/state/snapping"
import type { Blank } from "@/lib/autofill"

export function textCss(s: TextStyle, scale: number): React.CSSProperties {
  return {
    fontFamily: FONT_CSS[s.font],
    fontSize: s.size * scale,
    lineHeight: `${s.size * LINE_HEIGHT * scale}px`,
    fontWeight: s.bold ? 700 : 400,
    fontStyle: s.italic ? "italic" : "normal",
    textDecoration: s.underline ? "underline" : "none",
    color: s.color,
  }
}

export function MarkSvg({ kind }: { kind: "check" | "cross" }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={MARK_STROKE} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={MARKS[kind]} />
    </svg>
  )
}

/** A stamp scaled to fill its box. Uses the same layout as the saved PDF. */
export function StampSvg({ label, date }: { label: string; date?: string }) {
  const l = stampLayout(label, date)
  return (
    <svg viewBox={`0 0 ${l.w} ${l.h}`} className="block size-full overflow-visible" aria-hidden="true">
      <path d={stampBorderPath(l.w, l.h)} fill="none" stroke="currentColor" strokeWidth={STAMP_BORDER} />
      <text x={l.w / 2} y={l.label.baseline} textAnchor="middle" fill="currentColor" fontFamily="Helvetica, Arial, sans-serif" fontWeight={700} fontSize={l.label.size}>
        {l.label.text}
      </text>
      {l.date ? (
        <text x={l.w / 2} y={l.date.baseline} textAnchor="middle" fill="currentColor" fontFamily="Helvetica, Arial, sans-serif" fontWeight={700} fontSize={l.date.size}>
          {l.date.text}
        </text>
      ) : null}
    </svg>
  )
}

/** A shape drawn in screen pixels inside its box. Lines and arrows run corner to corner. */
export function ShapeSvg({ a, scale }: { a: Pick<ShapeAnno, "kind" | "w" | "h" | "stroke" | "fill" | "color" | "from">; scale: number }) {
  const w = a.w * scale
  const h = a.h * scale
  const sw = a.stroke * scale
  const common = { stroke: a.color, strokeWidth: sw, fill: a.fill ? a.color : "none", fillOpacity: a.fill ? FILL_OPACITY : undefined }
  let body: React.ReactNode
  if (a.kind === "rect") body = <rect x={sw / 2} y={sw / 2} width={Math.max(0, w - sw)} height={Math.max(0, h - sw)} {...common} />
  else if (a.kind === "ellipse") body = <ellipse cx={w / 2} cy={h / 2} rx={Math.max(0, w / 2 - sw / 2)} ry={Math.max(0, h / 2 - sw / 2)} {...common} />
  else {
    const { start, end } = lineEnds(w, h, a.from)
    const wings = a.kind === "arrow" ? arrowWings(start, end, sw) : null
    body = (
      <g stroke={a.color} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" fill="none">
        <line x1={start.x} y1={start.y} x2={end.x} y2={end.y} />
        {wings ? <polyline points={`${wings[0].x},${wings[0].y} ${end.x},${end.y} ${wings[1].x},${wings[1].y}`} /> : null}
      </g>
    )
  }
  return (
    <svg width={Math.max(w, 1)} height={Math.max(h, 1)} className="pointer-events-none block overflow-visible" aria-hidden="true">
      {body}
    </svg>
  )
}

const readText = (el: HTMLElement) => el.innerText.replace(/\u00a0/g, " ").replace(/\n+$/, "")

function caretAt(el: HTMLElement, x?: number, y?: number) {
  el.focus()
  const sel = window.getSelection()
  if (!sel) return
  let range: Range | null = null
  if (x != null && y != null) {
    const doc = document as Document & { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null }
    if (document.caretRangeFromPoint) range = document.caretRangeFromPoint(x, y)
    else if (doc.caretPositionFromPoint) {
      const pos = doc.caretPositionFromPoint(x, y)
      if (pos) {
        range = document.createRange()
        range.setStart(pos.offsetNode, pos.offset)
      }
    }
  }
  if (!range || !el.contains(range.startContainer)) {
    range = document.createRange()
    range.selectNodeContents(el)
    range.collapse(false)
  }
  sel.removeAllRanges()
  sel.addRange(range)
}

function ItemBar({ id, leaving }: { id: number; leaving: boolean }) {
  const stop = (e: React.PointerEvent) => {
    e.stopPropagation()
    e.preventDefault()
  }
  return (
    <div
      data-item-bar
      data-leaving={leaving ? "" : undefined}
      onPointerDown={stop}
      className="enter-pop absolute bottom-[calc(100%+9px)] -left-[5px] z-10 flex gap-px rounded-md border bg-popover p-0.5 font-sans text-[13px] leading-none font-normal not-italic no-underline text-popover-foreground"
    >
      <Tip label="Duplicate" keys={keysOf("duplicate")} side="top">
        <Button variant="ghost" size="icon-xs" aria-label="Duplicate" onClick={() => duplicateAnno(id)}>
          <CopyIcon />
        </Button>
      </Tip>
      <Tip label="Copy to every page" keys={keysOf("copyToAll")} side="top">
        <Button variant="ghost" size="icon-xs" aria-label="Copy to every page" onClick={() => copyToAllPages(id)}>
          <StackPlusIcon />
        </Button>
      </Tip>
      <Tip label="Delete" keys={keysOf("delete")} side="top">
        <Button variant="destructive-ghost" size="icon-xs" aria-label="Delete" onClick={() => removeAnno(id)}>
          <TrashIcon />
        </Button>
      </Tip>
    </div>
  )
}

/** Text that is edited in place. React never renders its text, so typing never moves the caret. */
function TextBody({ a, scale, onEditing }: { a: TextAnno; scale: number; onEditing: (v: boolean) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const edit = useRef<{ snap: Snap; text: string; depth: number } | null>(null)
  const freshDepth = useRef<number | null>(null)

  // Remember where the undo history stood when this empty box was made.
  useLayoutEffect(() => {
    if (a.fresh) freshDepth.current = activeTab()?.undo.length ?? 0
    // Only when the box first appears.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useLayoutEffect(() => {
    const el = ref.current
    if (el && document.activeElement !== el && readText(el) !== a.text) el.textContent = a.text
  }, [a.text])

  const wantsEdit = useApp((s) => s.editingText === a.id)
  useEffect(() => {
    if (!wantsEdit || !ref.current) return
    caretAt(ref.current)
    setState({ editingText: null })
  }, [wantsEdit])

  return (
    <>
    <div
      ref={ref}
      className="anno-text"
      data-cells={a.cell ? "" : undefined}
      // plaintext-only keeps pasted formatting out.
      contentEditable={"plaintext-only" as unknown as boolean}
      suppressContentEditableWarning
      spellCheck={false}
      data-anno-text
      style={{ ...textCss(a, scale), ...boxedCss(a, scale) }}
      onInput={(e) => {
        const t = activeTab()
        if (!t) return
        const text = readText(e.currentTarget)
        setState((s) => ({
          tabs: s.tabs.map((x) => (x.id === t.id ? { ...x, dirty: true, annos: x.annos.map((y) => (y.id === a.id ? ({ ...y, text } as Anno) : y)) } : x)),
        }))
      }}
      onFocus={() => {
        const t = activeTab()
        edit.current = t ? { snap: { annos: t.annos }, text: a.text, depth: t.undo.length } : null
        onEditing(true)
        if (getState().selected !== a.id) select(a.id)
      }}
      onBlur={(e) => {
        onEditing(false)
        // WebKit keeps the caret in a box that lost focus, and the next key (S, T, D…) would type into it.
        const sel = window.getSelection()
        if (sel?.anchorNode && e.currentTarget.contains(sel.anchorNode)) sel.removeAllRanges()
        const text = readText(e.currentTarget)
        const before = edit.current
        edit.current = null
        const t = activeTab()
        if (!t || !t.annos.some((x) => x.id === a.id)) return
        if (!text.trim()) {
          if (a.fresh) dropEmptyText(a.id, freshDepth.current ?? -1)
          else {
            if (before) checkpoint(t.id, undefined, before.snap)
            removeAnno(a.id, true)
          }
          return
        }
        if (!a.fresh && before && text !== before.text) checkpoint(t.id, undefined, before.snap)
        if (a.fresh || text !== a.text) updateAnno(a.id, { text, fresh: false } as Partial<Anno>, "none")
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" || (e.key === "Enter" && a.cell)) {
          e.preventDefault()
          e.stopPropagation()
          e.currentTarget.blur()
        }
      }}
    />
    {a.cell ? <CellLetters a={a} scale={scale} /> : null}
    </>
  )
}

/**
 * Text that fills a form's boxes. A multi-line field wraps at its width. On character boxes the
 * typed text is laid out in a fixed-width font, one box per character, so the caret steps from box
 * to box; it is drawn invisibly and CellLetters shows each letter centred in its box.
 */
function boxedCss(a: TextAnno, scale: number): React.CSSProperties {
  if (a.cell) {
    // Courier's characters are 0.6 of the font size wide; the spacing makes each one a box wide.
    return {
      fontFamily: FONT_CSS.courier,
      fontWeight: 400,
      fontStyle: "normal",
      letterSpacing: (a.cell - 0.6 * a.size) * scale,
      color: "transparent",
      caretColor: a.color,
      textDecoration: "none",
    }
  }
  if (a.wrap) return { width: a.wrap * scale, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }
  return {}
}

function CellLetters({ a, scale }: { a: TextAnno; scale: number }) {
  return (
    <div aria-hidden className="pointer-events-none absolute top-0 left-0 flex whitespace-pre" style={textCss(a, scale)}>
      {[...a.text].map((ch, k) => (
        <span key={k} className="inline-block text-center" style={{ width: a.cell! * scale }}>
          {ch}
        </span>
      ))}
    </div>
  )
}

/** `group`: the item is one of several selected, so it shows no handles and no bar. */
type Props = { a: Anno; scale: number; page: PageInfo; selected: boolean; group?: boolean; flash: boolean }

/** Drags every selected item together, then moves them as one undo step. A click without a drag selects just this one. */
function dragGroup(e: React.PointerEvent, id: number, ids: number[], scale: number) {
  const box = e.currentTarget as HTMLElement
  const t = activeTab()
  if (!t) return
  const items = ids.map((x) => t.annos.find((a) => a.id === x)).filter((a): a is Anno => !!a)
  const els = items.map((a) => document.querySelector<HTMLElement>(`[data-anno="${a.id}"]`))
  const sx = e.clientX
  const sy = e.clientY
  let moved = false
  let d = { dx: 0, dy: 0 }
  capturePointer(box, e.pointerId)
  const move = (ev: PointerEvent) => {
    if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 3) return
    moved = true
    d = groupMoveLimit(ids, (ev.clientX - sx) / scale, (ev.clientY - sy) / scale)
    items.forEach((a, k) => {
      const n = els[k]
      if (!n) return
      n.style.left = `${(a.x + d.dx) * scale}px`
      n.style.top = `${(a.y + d.dy) * scale}px`
    })
  }
  const up = () => {
    box.removeEventListener("pointermove", move)
    box.removeEventListener("pointerup", up)
    box.removeEventListener("pointercancel", up)
    if (moved) moveAnnos(ids, d.dx, d.dy)
    else select(id)
  }
  box.addEventListener("pointermove", move)
  box.addEventListener("pointerup", up)
  box.addEventListener("pointercancel", up)
}

export const AnnoView = memo(function AnnoView({ a, scale, page, selected, group = false, flash }: Props) {
  const el = useRef<HTMLDivElement>(null)
  const [dragging, setDragging] = useState(false)
  const [editing, setEditing] = useState(false)
  const [barFor, barLeaving] = useLeaving(selected && !group && !dragging ? a.id : null)
  // A shape's size while one of its handles is dragged.
  const [live, setLive] = useState<Partial<ShapeAnno> | null>(null)

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    const box = el.current!
    const text = box.querySelector<HTMLElement>("[data-anno-text]")
    const isEditing = !!text && document.activeElement === text
    if (getState().mode) setMode(null)
    if (isEditing && text!.contains(e.target as Node)) return // selecting text while editing
    e.preventDefault()
    e.stopPropagation()
    // Shift-click adds the item to the selection, or takes it out.
    if (e.shiftKey) {
      if (isEditing) text!.blur()
      toggleSelected(a.id)
      return
    }
    const ids = selectedIds()
    if (ids.length > 1 && ids.includes(a.id)) {
      if (isEditing) text!.blur()
      return dragGroup(e, a.id, ids, scale)
    }
    select(a.id)
    if (isEditing) text!.blur()

    const handle = (e.target as HTMLElement).dataset.handle // "resize", "start" or "end"
    const resize = handle === "resize"
    const sx = e.clientX
    const sy = e.clientY
    const w0 = a.type === "text" ? box.offsetWidth / scale : a.w
    const h0 = a.type === "text" ? box.offsetHeight / scale : a.h
    let next: Partial<Anno> & { x: number; y: number; w: number; h: number } = { x: a.x, y: a.y, w: w0, h: h0 }
    let moved = false
    // The blanks it could snap into, read once the drag starts; and where it snaps to now.
    let snapBlanks: Blank[] | undefined
    let snapped: Partial<Anno> | null = null
    capturePointer(box, e.pointerId)

    const move = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 3) return
      if (!moved) setDragging(true)
      moved = true
      const dx = (ev.clientX - sx) / scale
      const dy = (ev.clientY - sy) / scale
      if ((handle === "start" || handle === "end") && a.type === "shape") {
        // Move one end of a line; the other stays put.
        const { start, end } = lineEnds(a.w, a.h, a.from)
        const fixed = handle === "start" ? end : start
        const moving = handle === "start" ? start : end
        const fx = a.x + fixed.x
        const fy = a.y + fixed.y
        const mx = clamp(a.x + moving.x + dx, 0, page.w)
        const my = clamp(a.y + moving.y + dy, 0, page.h)
        const b = handle === "start" ? boxFromDrag(a.kind, mx, my, fx, fy, ev.shiftKey) : boxFromDrag(a.kind, fx, fy, mx, my, ev.shiftKey)
        next = { ...next, ...b }
        setLive(next as Partial<ShapeAnno>)
      } else if (resize && a.type === "shape") {
        let w = clamp(a.w + dx, 6, page.w - a.x)
        let h = clamp(a.h + dy, 6, page.h - a.y)
        if (ev.shiftKey) w = h = Math.min(Math.max(w, h), page.w - a.x, page.h - a.y)
        next = { ...next, w, h }
        setLive({ w, h })
      } else if (resize && a.type !== "text") {
        const w = clamp(a.w + dx, a.type === "mark" ? 6 : 16, page.w - a.x)
        next = { ...next, w, h: w * (a.h / a.w) }
        box.style.width = `${next.w * scale}px`
        box.style.height = `${next.h * scale}px`
      } else {
        next = { ...next, x: clamp(a.x + dx, 0, Math.max(0, page.w - w0)), y: clamp(a.y + dy, 0, Math.max(0, page.h - h0)) }
        // Near a blank, text, signatures and marks snap into it as Smart Fill places them, when snapping is on
        // (state/snapping); ⌘ does the other.
        const t = activeTab()
        snapped = null
        if (t && snapsNow(ev.metaKey) && (a.type === "text" || a.type === "sig" || a.type === "mark")) {
          snapBlanks ??= blanksWithout(t, a.id)
          snapped = snapMove(t, a, snapBlanks, next.x, next.y, w0, h0)
        }
        const at = snapped ? { ...next, ...(snapped as { x: number; y: number }) } : next
        box.style.left = `${at.x * scale}px`
        box.style.top = `${at.y * scale}px`
        if (a.type !== "text") {
          const s = snapped as { w?: number; h?: number } | null
          box.style.width = `${(s?.w ?? a.w) * scale}px`
          box.style.height = `${(s?.h ?? a.h) * scale}px`
        }
      }
    }
    const up = (ev: PointerEvent) => {
      box.removeEventListener("pointermove", move)
      box.removeEventListener("pointerup", up)
      box.removeEventListener("pointercancel", up)
      if (moved) {
        setDragging(false)
        setLive(null)
        if (handle === "start" || handle === "end") updateAnno(a.id, next as Partial<Anno>)
        else if (snapped && !resize) updateAnno(a.id, snapped)
        else updateAnno(a.id, resize ? ({ w: next.w, h: next.h } as Partial<Anno>) : { x: next.x, y: next.y })
      } else if (text && !handle) caretAt(text, ev.clientX, ev.clientY)
    }
    box.addEventListener("pointermove", move)
    box.addEventListener("pointerup", up)
    box.addEventListener("pointercancel", up)
  }

  const shape = a.type === "shape" ? ({ ...a, ...live } as ShapeAnno) : null
  const box = shape || a
  const style: React.CSSProperties = { left: box.x * scale, top: box.y * scale }
  if (box.type !== "text") {
    style.width = box.w * scale
    style.height = box.h * scale
  }
  if (a.type === "mark" || a.type === "stamp") style.color = a.color
  // Lines get a margin of space around them that still counts as the line.
  const pad = shape && isLine(shape.kind) ? linePad(shape) * scale : 0
  if (pad) Object.assign(style, { boxSizing: "content-box", padding: pad, margin: -pad })
  const ends = shape && isLine(shape.kind) ? lineEnds(shape.w * scale, shape.h * scale, shape.from) : null

  return (
    <div
      ref={el}
      data-anno={a.id}
      className={`anno anno-${a.type}${shape && isLine(shape.kind) ? " anno-line" : ""}`}
      data-selected={selected ? "" : undefined}
      data-flash={flash ? "" : undefined}
      data-dragging={dragging ? "" : undefined}
      data-editing={editing ? "" : undefined}
      style={style}
      onPointerDown={onPointerDown}
      onMouseDown={(e) => {
        // A right-click opens the item's menu. It mustn't put a caret in a text item first.
        const text = el.current?.querySelector("[data-anno-text]")
        if (e.button === 2 && document.activeElement !== text) e.preventDefault()
      }}
    >
      {a.type === "sig" ? <img src={a.src} alt={a.slot === "initials" ? "Initials" : "Signature"} draggable={false} /> : null}
      {a.type === "image" ? <img src={a.src} alt="Picture" draggable={false} /> : null}
      {shape ? <ShapeSvg a={shape} scale={scale} /> : null}
      {a.type === "mark" ? <MarkSvg kind={a.kind} /> : null}
      {a.type === "stamp" ? <StampSvg label={a.label} date={a.date} /> : null}
      {a.type === "text" ? <TextBody a={a} scale={scale} onEditing={setEditing} /> : null}
      {selected && !group && ends ? (
        <>
          <div data-handle="start" className="anno-handle cursor-move" style={{ left: pad + ends.start.x, top: pad + ends.start.y }} />
          <div data-handle="end" className="anno-handle cursor-move" style={{ left: pad + ends.end.x, top: pad + ends.end.y }} />
        </>
      ) : selected && !group && a.type !== "text" ? (
        <div data-handle="resize" className="absolute -right-2 -bottom-2 size-[11px] cursor-nwse-resize rounded-[2px] border-[1.5px] border-[#2747c0] bg-white" />
      ) : null}
      {barFor != null ? <ItemBar id={barFor} leaving={barLeaving} /> : null}
    </div>
  )
})
