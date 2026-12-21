/** Characters that draw a line to write on, or nothing at all: "____", "......", spaces. */
const BLANK = /^[\s_.\u2026\u00b7\u2010-\u2015-]*$/

/** Whether a press at this spot on screen is on words of the PDF's own text, not a gap or a line of underscores. */
export function onWords(x: number, y: number) {
  const span = document.elementFromPoint(x, y)
  if (!span?.matches(".textLayer span")) return false
  const at = document.caretRangeFromPoint?.(x, y)
  const text = at && span.contains(at.startContainer) ? at.startContainer.nodeValue : null
  // No caret to ask about: go by the whole piece of text.
  if (at == null || text == null) return !BLANK.test(span.textContent || "")
  return !BLANK.test(text.slice(Math.max(0, at.startOffset - 1), at.startOffset + 1))
}
