// Shapes: one description of each shape's lines, used to draw it on screen and in the saved PDF.
import type { Corner, ShapeAnno, ShapeKind, ShapeStyle } from "./types"

export const SHAPES: { kind: ShapeKind; name: string; key: string }[] = [
  { kind: "rect", name: "Rectangle", key: "R" },
  { kind: "ellipse", name: "Ellipse", key: "O" },
  { kind: "line", name: "Line", key: "L" },
  { kind: "arrow", name: "Arrow", key: "A" },
]

export const STROKES = [
  { value: 1, name: "Thin" },
  { value: 2, name: "Medium" },
  { value: 4, name: "Thick" },
]

export const DEFAULT_SHAPE_STYLE: ShapeStyle = { stroke: 2, fill: false }
/** How see-through a filled shape's inside is, so the page shows through like a highlighter. */
export const FILL_OPACITY = 0.22

export const isLine = (k: ShapeKind) => k === "line" || k === "arrow"

/** Size a shape gets when it is clicked onto the page instead of dragged out. */
export function defaultShapeSize(kind: ShapeKind) {
  if (kind === "rect") return { w: 140, h: 70 }
  if (kind === "ellipse") return { w: 110, h: 70 }
  return { w: 120, h: 0 }
}

/** The two ends of a line or arrow inside its box, in the box's own units. */
export function lineEnds(w: number, h: number, from: Corner) {
  const left = from === "tl" || from === "bl"
  const top = from === "tl" || from === "tr"
  const start = { x: left ? 0 : w, y: top ? 0 : h }
  const end = { x: left ? w : 0, y: top ? h : 0 }
  return { start, end }
}

/** The arrow head's two wing tips, swept back from the end of the line. */
export function arrowWings(start: { x: number; y: number }, end: { x: number; y: number }, stroke: number) {
  const len = Math.hypot(end.x - start.x, end.y - start.y) || 1
  const size = Math.min(len * 0.6, Math.max(7, stroke * 4.2))
  const ux = (end.x - start.x) / len
  const uy = (end.y - start.y) / len
  const a = (28 * Math.PI) / 180
  const wing = (s: number) => ({
    x: end.x - size * (ux * Math.cos(a) - s * uy * Math.sin(a)),
    y: end.y - size * (uy * Math.cos(a) + s * ux * Math.sin(a)),
  })
  return [wing(1), wing(-1)]
}

/** The box and start corner for a shape dragged from one point to another (PDF points). */
export function boxFromDrag(kind: ShapeKind, x0: number, y0: number, x1: number, y1: number, square: boolean) {
  let dx = x1 - x0
  let dy = y1 - y0
  if (square) {
    if (isLine(kind)) {
      // Snap to the nearest 45 degrees.
      const ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4)
      const len = Math.hypot(dx, dy)
      dx = Math.round(Math.cos(ang) * len * 100) / 100
      dy = Math.round(Math.sin(ang) * len * 100) / 100
    } else {
      const m = Math.max(Math.abs(dx), Math.abs(dy))
      dx = Math.sign(dx || 1) * m
      dy = Math.sign(dy || 1) * m
    }
  }
  const from: Corner = `${dy >= 0 ? "t" : "b"}${dx >= 0 ? "l" : "r"}` as Corner
  return { x: Math.min(x0, x0 + dx), y: Math.min(y0, y0 + dy), w: Math.abs(dx), h: Math.abs(dy), from }
}

const TURN: Record<Corner, Corner> = { tl: "tr", tr: "br", br: "bl", bl: "tl" }

/** Where a shape ends up when its page turns clockwise by a multiple of 90 degrees. */
export function turnShape(a: ShapeAnno, page: { w: number; h: number }, turn: number) {
  const steps = ((Math.round(turn / 90) % 4) + 4) % 4
  let from = a.from
  for (let i = 0; i < steps; i++) from = TURN[from]
  const side = steps % 2 === 1
  const w = side ? a.h : a.w
  const h = side ? a.w : a.h
  const cx = a.x + a.w / 2
  const cy = a.y + a.h / 2
  let nx = cx
  let ny = cy
  if (steps === 1) {
    nx = page.h - cy
    ny = cx
  } else if (steps === 2) {
    nx = page.w - cx
    ny = page.h - cy
  } else if (steps === 3) {
    nx = cy
    ny = page.w - cx
  }
  return { x: nx - w / 2, y: ny - h / 2, w, h, from }
}

/** Space around a line's box that still counts as the line, so thin lines are easy to grab. */
export const linePad = (a: Pick<ShapeAnno, "stroke">) => Math.max(5, a.stroke * 2)
