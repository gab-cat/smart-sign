/** How the command menu (⌘K) matches what was typed. Pure, so it can be tested on its own. */

/** Lower case, without accents, so "resume" finds "Résumé". */
export const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()

/** Words are runs of letters and digits; "&", "-", "." and spaces separate them. */
const words = (s: string) => fold(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean)

/**
 * Every word typed has to start a word of the item's text, in any order: "pdf com" finds
 * "Combine PDFs", "har on" finds "Harbor & Pine onboarding", "e-104" finds "E-10422".
 */
export function matches(text: string, query: string): boolean {
  const typed = words(query)
  if (!typed.length) return true
  const hay = words(text)
  return typed.every((w) => hay.some((h) => h.startsWith(w)))
}
