import { ArrowsMergeIcon, FilePdfIcon, FileTextIcon, ImagesIcon, SquaresFourIcon, ScissorsIcon, ArrowsInIcon } from "@phosphor-icons/react"
import { isNative } from "@/lib/native"
import type { ToolKey } from "@/state/tools"

/**
 * What Convert takes here: the Mac app lays out documents and reads any image macOS can, a browser only reads PNG
 * and JPEG. The tool's line on the Start page and menus, its search words, the dialog and the Mac file panel's
 * filter all come from this, so they say the same thing.
 */
export const CONVERT = isNative
  ? {
      extensions: ["png", "jpg", "jpeg", "heic", "heif", "tif", "tiff", "gif", "bmp", "webp", "docx", "doc", "rtf", "rtfd", "odt", "txt"],
      about: "Images, Word, RTF and text files",
      detail: "Works with images (PNG, JPEG, HEIC, TIFF), Word, RTF, OpenDocument and text files.",
      words: "image picture photo png jpeg jpg heic tiff word docx doc rtf odt opendocument text txt",
    }
  : {
      extensions: ["png", "jpg", "jpeg"],
      about: "PNG and JPEG images",
      detail: "Works with PNG and JPEG images here. The Mac app also converts Word, RTF, text and HEIC.",
      words: "image picture photo png jpeg jpg",
    }

/**
 * The PDF tools, for the start page, the + menu and the command menu. words are other names
 * people search for, so "merge" finds Combine.
 */
export const TOOLS: { id: ToolKey; name: string; about: string; icon: typeof ArrowsMergeIcon; words: string }[] = [
  { id: "combine", name: "Combine PDFs", about: "Join files into one PDF", icon: ArrowsMergeIcon, words: "merge join" },
  { id: "convert", name: "Convert to PDF", about: CONVERT.about, icon: FilePdfIcon, words: CONVERT.words },
  { id: "organize", name: "Organize pages", about: "Reorder, turn, delete and insert pages", icon: SquaresFourIcon, words: "reorder rotate turn delete insert move" },
  { id: "compress", name: "Compress", about: "Save a smaller copy", icon: ArrowsInIcon, words: "smaller reduce size shrink" },
  { id: "split", name: "Split", about: "One file per page or per range", icon: ScissorsIcon, words: "separate extract pages" },
  { id: "images", name: "PDF to images", about: "Save pages as PNG or JPEG", icon: ImagesIcon, words: "png jpeg jpg picture export" },
  { id: "text", name: "PDF to text", about: "Save the text as a .txt file", icon: FileTextIcon, words: "txt extract copy export" },
]

/** Tools that ask something first get an ellipsis, as in menus. Organize just switches to Pages. */
export const toolLabel = (t: { id: ToolKey; name: string }) => (t.id === "organize" ? t.name : t.name + "…")
