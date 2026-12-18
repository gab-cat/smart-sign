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

createRoot(document.getElementById("root")!).render(
  <TooltipProvider delay={500} closeDelay={0}>
    <App />
    <Toaster position="bottom-right" offset={{ bottom: 64, right: 16 }} />
  </TooltipProvider>
)
