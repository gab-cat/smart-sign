import { CopyIcon, CopyPlusIcon, Trash2Icon } from "lucide-react"
import { memo, useEffect, useLayoutEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Tip } from "@/components/tip"
import { clamp, FONT_CSS, LINE_HEIGHT, MARK_STROKE, MARKS } from "@/lib/constants"
import type { Anno, PageInfo, Snap, TextAnno, TextStyle } from "@/lib/types"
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

function ItemBar({ id }: { id: number }) {
  const stop = (e: React.PointerEvent) => {
    e.stopPropagation()
    e.preventDefault()
  }
  return (
    <div
      data-item-bar
      onPointerDown={stop}
      className="enter-pop absolute bottom-[calc(100%+9px)] -left-[5px] z-10 flex gap-px rounded-md border bg-popover p-0.5 font-sans text-[13px] leading-none font-normal not-italic no-underline text-popover-foreground"
    >
      <Tip label="Duplicate" keys="⌘ D" side="top">
        <Button variant="ghost" size="icon-xs" aria-label="Duplicate" onClick={() => duplicateAnno(id)}>
          <CopyIcon />
        </Button>
      </Tip>
      <Tip label="Copy to every page" side="top">
        <Button variant="ghost" size="icon-xs" aria-label="Copy to every page" onClick={() => copyToAllPages(id)}>
          <CopyPlusIcon />
        </Button>
      </Tip>
      <Tip label="Delete" keys="⌫" side="top">
        <Button variant="ghost" size="icon-xs" aria-label="Delete" className="hover:bg-destructive/10 hover:[&_svg]:text-destructive" onClick={() => removeAnno(id)}>
          <Trash2Icon />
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
    <div
      ref={ref}
      className="anno-text"
      // plaintext-only keeps pasted formatting out.
      contentEditable={"plaintext-only" as unknown as boolean}
      suppressContentEditableWarning
      spellCheck={false}
      data-anno-text
      style={textCss(a, scale)}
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
        if (e.key === "Escape") {
          e.preventDefault()
          e.stopPropagation()
          e.currentTarget.blur()
        }
      }}
    />
  )
}

type Props = { a: Anno; scale: number; page: PageInfo; selected: boolean; flash: boolean }

export const AnnoView = memo(function AnnoView({ a, scale, page, selected, flash }: Props) {
  const el = useRef<HTMLDivElement>(null)
  const [dragging, setDragging] = useState(false)
  const [editing, setEditing] = useState(false)

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    const box = el.current!
    const text = box.querySelector<HTMLElement>("[data-anno-text]")
    const isEditing = !!text && document.activeElement === text
    if (getState().mode) setMode(null)
    if (isEditing && text!.contains(e.target as Node)) return // selecting text while editing
    e.preventDefault()
    e.stopPropagation()
    select(a.id)
    if (isEditing) text!.blur()

    const resize = (e.target as HTMLElement).hasAttribute("data-resize")
    const sx = e.clientX
    const sy = e.clientY
    const w0 = box.offsetWidth / scale
    const h0 = box.offsetHeight / scale
    let next = { x: a.x, y: a.y, w: "w" in a ? a.w : w0, h: "h" in a ? a.h : h0 }
    let moved = false
    box.setPointerCapture(e.pointerId)

    const move = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 3) return
      if (!moved) setDragging(true)
      moved = true
      const dx = (ev.clientX - sx) / scale
      const dy = (ev.clientY - sy) / scale
      if (resize && a.type !== "text") {
        const w = clamp(a.w + dx, a.type === "mark" ? 6 : 16, page.w - a.x)
        next = { ...next, w, h: w * (a.h / a.w) }
        box.style.width = `${next.w * scale}px`
        box.style.height = `${next.h * scale}px`
      } else {
        next = { ...next, x: clamp(a.x + dx, 0, Math.max(0, page.w - w0)), y: clamp(a.y + dy, 0, Math.max(0, page.h - h0)) }
        box.style.left = `${next.x * scale}px`
        box.style.top = `${next.y * scale}px`
      }
    }
    const up = (ev: PointerEvent) => {
      box.removeEventListener("pointermove", move)
      box.removeEventListener("pointerup", up)
      box.removeEventListener("pointercancel", up)
      if (moved) {
        setDragging(false)
        updateAnno(a.id, resize ? ({ w: next.w, h: next.h } as Partial<Anno>) : { x: next.x, y: next.y })
      } else if (text && !resize) caretAt(text, ev.clientX, ev.clientY)
    }
    box.addEventListener("pointermove", move)
    box.addEventListener("pointerup", up)
    box.addEventListener("pointercancel", up)
  }

  const style: React.CSSProperties = { left: a.x * scale, top: a.y * scale }
  if (a.type !== "text") {
    style.width = a.w * scale
    style.height = a.h * scale
  }
  if (a.type === "mark") style.color = a.color

  return (
    <div
      ref={el}
      data-anno={a.id}
      className={`anno anno-${a.type}`}
      data-selected={selected ? "" : undefined}
      data-flash={flash ? "" : undefined}
      data-dragging={dragging ? "" : undefined}
      data-editing={editing ? "" : undefined}
      style={style}
      onPointerDown={onPointerDown}
    >
      {a.type === "sig" ? <img src={a.src} alt={a.slot === "initials" ? "Initials" : "Signature"} draggable={false} /> : null}
      {a.type === "mark" ? <MarkSvg kind={a.kind} /> : null}
      {a.type === "text" ? <TextBody a={a} scale={scale} onEditing={setEditing} /> : null}
      {selected && a.type !== "text" ? (
        <div data-resize className="absolute -right-2 -bottom-2 size-[11px] cursor-nwse-resize rounded-[2px] border-[1.5px] border-[#2747c0] bg-white" />
      ) : null}
      {selected && !dragging ? <ItemBar id={a.id} /> : null}
    </div>
  )
})
