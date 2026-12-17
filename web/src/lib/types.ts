export type FontId = "helvetica" | "times" | "courier"

export type TextStyle = {
  font: FontId
  size: number
  bold: boolean
  italic: boolean
  underline: boolean
  color: string
}

export type Img = { src: string; w: number; h: number }
export type Slot = "signature" | "initials"
export type Detail = { key: string; value: string }
export type DateFormat = "long" | "dayMonth" | "us" | "eu" | "iso"

/** A set is everything one signer uses: signature, initials, details, date format and text style. */
export type SigSet = {
  id: string
  name: string
  signature: Img | null
  initials: Img | null
  details: Detail[]
  dateFormat: DateFormat
  style: TextStyle
}

export type Theme = "system" | "light" | "dark"

type AnnoBase = { id: number; page: number; x: number; y: number }
export type SigAnno = AnnoBase & { type: "sig"; slot: Slot; src: string; w: number; h: number }
export type MarkAnno = AnnoBase & { type: "mark"; kind: "check" | "cross"; w: number; h: number; color: string }
export type TextAnno = AnnoBase & TextStyle & { type: "text"; text: string; fresh?: boolean }
export type Anno = SigAnno | MarkAnno | TextAnno
export type NewAnno = Anno extends infer A ? (A extends Anno ? Omit<A, "id"> : never) : never

export type Mode =
  | { id: string; type: "sig"; slot: Slot }
  | { id: string; type: "mark"; kind: "check" | "cross" }
  | { id: string; type: "text"; text?: string; label?: string }

/** pdf.js and pdf-lib are loaded as plain scripts, so they are typed loosely here. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Any = any

/** A page and its size at 100% in PDF points, as shown (after the page's own rotation). */
export type PageInfo = { page: Any; vp1: Any; w: number; h: number }

export type Snap = { annos: Anno[]; bytes?: Uint8Array }

export type Tab = {
  id: string
  name: string
  path: string
  dir: string
  /** "file" was opened from disk and saves as "<name>-signed.pdf"; "new" was made here and saves under its own name. */
  kind: "file" | "new"
  bytes: Uint8Array
  doc: Any
  pages: PageInfo[]
  annos: Anno[]
  undo: Snap[]
  redo: Snap[]
  outName: string | null
  scale: number
  /** True while the pages follow the window width; zooming by hand turns it off. */
  fit: boolean
  scrollTop: number
  dirty: boolean
  pagesChanged: boolean
  view: "sign" | "pages"
  /** Bumped whenever the document's bytes change, so page views re-render. */
  version: number
}
