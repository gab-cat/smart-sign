import { toast } from "sonner"
import { practiceForm } from "@/lib/practice-form"
import { openIncoming } from "./docs"
import { activeTab, setState } from "./store"

export type Stop = { target: string; title: string; body: string }

/** The tour's stops, in order. Each target is a CSS selector for what it points at. */
export const STOPS: Stop[] = [
  {
    target: ".pdf-page",
    title: "This is a practice form",
    body: "Double-click anywhere on it to type, or drag things from the sidebar onto it.",
  },
  {
    target: '[data-tour="signature"]',
    title: "Your signature lives here",
    body: "Drag it onto the line, or press S and click where it goes. Initials work the same way with I.",
  },
  {
    target: '[data-tour="smartfill"]',
    title: "Smart Fill does the blanks",
    body: "It writes your name, the date and your other details into the right places. Try it on this form.",
  },
  {
    target: '[data-tour="export"]',
    title: "Export when you’re done",
    body: "Export makes the signed PDF you send. Your changes save as you go, so you can come back and edit.",
  },
  {
    target: '[data-tour="settings"]',
    title: "That’s it",
    body: "Theme, updates and this tour are in Settings. Have fun signing.",
  },
]

/** Opens the practice form, then starts the tour once its first page is on screen. */
export async function startTour() {
  try {
    const bytes = await practiceForm()
    await openIncoming([{ bytes, name: "Practice form.pdf", path: "" }], "file", "sign", { fresh: true, practice: true })
  } catch (err) {
    console.error(err)
    toast.error("Couldn’t open the practice form.")
    return
  }
  const started = performance.now()
  const wait = () => {
    if (document.querySelector(".pdf-page canvas") && activeTab()) return setState({ tour: 0 })
    if (performance.now() - started > 4000) return setState({ tour: 0 })
    requestAnimationFrame(wait)
  }
  requestAnimationFrame(wait)
}

export const endTour = () => setState({ tour: null })
