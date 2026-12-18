import { IconContext, type IconProps } from "@phosphor-icons/react"
import { createRoot } from "react-dom/client"
import { Toaster } from "@/components/ui/sonner"
import { TooltipProvider } from "@/components/ui/tooltip"
import { preparePanelsOnPress } from "@/lib/native"
import { installGlobal } from "@/state/global"
import { getState } from "@/state/store"
import { applyTheme } from "@/state/theme"
import App from "./App.tsx"
import "./index.css"

applyTheme(getState().theme)
installGlobal()
preparePanelsOnPress()

// Every icon: hidden from screen readers (its button or row carries the name), 24px unless a class or
// its button sizes it, and marked so index.css can colour it.
const ICONS = { size: 24, "aria-hidden": true, "data-ph": "" } as IconProps

createRoot(document.getElementById("root")!).render(
  <IconContext.Provider value={ICONS}>
    <TooltipProvider delay={500} closeDelay={0}>
      <App />
      <Toaster position="bottom-right" offset={{ bottom: 64, right: 16 }} />
    </TooltipProvider>
  </IconContext.Provider>
)
