export { cn } from "cn"

/** Keeps a drag's pointer events on this element. A pointer that already lifted cannot be captured, which is fine. */
export function capturePointer(el: Element, pointerId: number) {
  try {
    el.setPointerCapture(pointerId)
  } catch {
    /* the pointer is no longer down */
  }
}
