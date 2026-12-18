import { flushSync } from "react-dom"

// Switching documents: the old one dissolves into the new one in 120ms, so the panel never goes
// empty. The browser draws it as a view transition, the same way the Sign and Pages switch is drawn.
// Where it can't, or motion is reduced, the switch is instant.
const MS = 120
const CSS =
  ":root[data-crossfade]::view-transition-group(*),:root[data-crossfade]::view-transition-old(*)," +
  `:root[data-crossfade]::view-transition-new(*){animation-duration:${MS}ms;animation-timing-function:ease-out}`

let styled = false
let runs = 0

/** Runs `update` (a store change) inside a crossfade, or straight away when there can't be one. */
export function crossfade(update: () => void) {
  if (
    typeof document.startViewTransition !== "function" ||
    document.hidden ||
    matchMedia("(prefers-reduced-motion: reduce)").matches
  )
    return update()
  if (!styled) {
    const style = document.createElement("style")
    style.textContent = CSS
    document.head.append(style)
    styled = true
  }
  const root = document.documentElement
  const run = ++runs
  root.setAttribute("data-crossfade", "")
  // The store updates React on its own schedule; flushSync draws the new document before the
  // browser takes its picture of it.
  const transition = document.startViewTransition(() => flushSync(update))
  void transition.finished
    .catch(() => {})
    .finally(() => {
      if (run === runs) root.removeAttribute("data-crossfade")
    })
}
