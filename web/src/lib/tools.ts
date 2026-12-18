import { CombineIcon, FileInputIcon, FileTextIcon, ImagesIcon, LayoutGridIcon, ScissorsIcon, ShrinkIcon } from "lucide-react"
import type { ToolKey } from "@/state/tools"

/**
 * The PDF tools, for the start page, the + menu and the command menu. words are other names
 * people search for, so "merge" finds Combine.
 */
export const TOOLS: { id: ToolKey; name: string; about: string; icon: typeof CombineIcon; words: string }[] = [
  { id: "combine", name: "Combine PDFs", about: "Join files into one PDF", icon: CombineIcon, words: "merge join" },
  { id: "convert", name: "Convert to PDF", about: "Images, Word, text and web pages", icon: FileInputIcon, words: "image picture photo word docx html" },
  { id: "organize", name: "Organize pages", about: "Reorder, turn, delete and insert pages", icon: LayoutGridIcon, words: "reorder rotate turn delete insert move" },
  { id: "compress", name: "Compress", about: "Save a smaller copy", icon: ShrinkIcon, words: "smaller reduce size shrink" },
  { id: "split", name: "Split", about: "One file per page or per range", icon: ScissorsIcon, words: "separate extract pages" },
  { id: "images", name: "PDF to images", about: "Save pages as PNG or JPEG", icon: ImagesIcon, words: "png jpeg jpg picture export" },
  { id: "text", name: "PDF to text", about: "Save the text as a .txt file", icon: FileTextIcon, words: "txt extract copy export" },
]

/** Tools that ask something first get an ellipsis, as in menus. Organize just switches to Pages. */
export const toolLabel = (t: { id: ToolKey; name: string }) => (t.id === "organize" ? t.name : t.name + "…")
