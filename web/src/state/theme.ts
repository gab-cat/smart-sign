import { tellNative } from "@/lib/native"
import { save } from "@/lib/persist"
import type { Theme } from "@/lib/types"
import { getState, setState } from "./store"

const mq = window.matchMedia("(prefers-color-scheme: dark)")
const isDark = (t: Theme) => t === "dark" || (t === "system" && mq.matches)

function paint(dark: boolean) {
  const root = document.documentElement
  if (root.classList.contains("dark") === dark) return
  // Switch in one frame, without every colour transition running at once.
  const style = document.createElement("style")
  style.textContent = "*,*::before,*::after{transition:none!important}"
  document.head.append(style)
  root.classList.toggle("dark", dark)
  void root.offsetHeight
  requestAnimationFrame(() => style.remove())
}

export function applyTheme(v: Theme, persist = false) {
  const theme: Theme = v === "light" || v === "dark" ? v : "system"
  const dark = isDark(theme)
  setState({ theme, dark })
  paint(dark)
  if (persist) save("theme", theme)
  tellNative("theme", { value: theme })
}

mq.addEventListener("change", () => {
  const { theme } = getState()
  if (theme !== "system") return
  setState({ dark: mq.matches })
  paint(mq.matches)
})
