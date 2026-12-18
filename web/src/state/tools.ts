import { toast } from "sonner"
import { collectLines } from "@/lib/autofill"
import { reveal, saveFile } from "@/lib/native"
import { openPdf } from "@/lib/pdf"
import { baseName, docName, outputName } from "@/lib/signature"
import type { Tab } from "@/lib/types"
import { openIncoming, pickFiles, setView, signedBytes } from "./docs"
import { activeTab, getState, setState, type ToolId } from "./store"

export type ToolKey = ToolId | "organize"

/**
 * Starts a PDF tool. Tools that work on one document use the open tab, or ask for a file
 * and open it in a tab first.
 */
export async function runTool(id: ToolKey) {
  if (id === "combine" || id === "convert") {
    setState({ tool: { id } })
    return
  }
  let t = activeTab()
  if (!t) {
    const files = await pickFiles({ multiple: false, kinds: ["pdf"] }).catch(() => [])
    if (!files.length) return
    await openIncoming(files, "file", id === "organize" ? "pages" : "sign")
    t = activeTab()
    if (!t) return
  }
  if (id === "organize") {
    setView("pages")
    return
  }
  if (id === "text") {
    await saveText(t)
    return
  }
  setState({ tool: { id, tabId: t.id } })
}

export const toolTab = () => {
  const s = getState()
  return s.tabs.find((t) => t.id === s.tool?.tabId) || null
}

/** The document as it would be saved: with what's placed on it, when anything is. */
export async function finalBytes(t: Tab) {
  return t.annos.length ? (await signedBytes(t)).bytes : t.bytes
}

/** The base of names for files made from a tab, such as "contract-signed". */
export const outBase = (t: Tab) => (t.annos.length || t.outName ? outputName(t).replace(/\.pdf$/i, "") : baseName(t.name))

/** Pages ready to draw, including what's placed on them. */
export async function finalPages(t: Tab) {
  if (!t.annos.length) return { pages: t.pages, done: () => {} }
  const { doc, pages } = await openPdf(await finalBytes(t))
  return { pages, done: () => doc.destroy() }
}

export async function saveText(t: Tab) {
  try {
    const lines = await collectLines(t.pages)
    const byPage: string[][] = t.pages.map(() => [])
    for (const l of lines) byPage[l.page].push(l.text.replace(/\s{3,}/g, "   ").trimEnd())
    const text = byPage.map((p) => p.join("\n")).join("\n\n").trim()
    if (!text) {
      toast("This PDF has no text to save. Its pages may be scans.")
      return
    }
    const r = await saveFile(new TextEncoder().encode(text + "\n"), `${docName(t)}.txt`, t.dir, "text/plain")
    if (r) toast(`Saved ${r.name}.`, r.path ? { action: { label: "Show in Finder", onClick: () => reveal(r.path) } } : undefined)
  } catch (err) {
    console.error(err)
    toast.error("Could not save the text.")
  }
}

export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`
  return `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`
}
