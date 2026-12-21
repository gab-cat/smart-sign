export type FontId = "helvetica" | "times" | "courier"

export type TextStyle = {
  font: FontId
  size: number
  bold: boolean
  italic: boolean
  underline: boolean
  color: string
}

/** A picture. `raw` is an imported picture as it came in, so a change of ink can go back to it. */
export type Img = { src: string; w: number; h: number; raw?: string }
/** Signature ink. "imported" keeps an imported picture's own colours. */
export type Ink = "navy" | "black" | "blue" | "imported"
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
  /** The ink of its signature and initials. Unset in sets saved before inks: navy, imports as they came. */
  ink?: Ink
  /** The sides this signer picked in agreements, such as "contractor", the latest first. See lib/parties. */
  sides?: string[]
}

export type Theme = "system" | "light" | "dark"

/** The picture behind the top of the sidebar (components/night-sky.tsx). */
export type SkyArt = "stars" | "stream" | "planets" | "aurora" | "constellations" | "moon" | "off"

type AnnoBase = {
  id: number
  page: number
  x: number
  y: number
  /** Smart Fill placed it, for this side of an agreement, with these words. It goes with the item through undo and page changes. */
  smart?: { side: string | null; text?: string }
}
export type SigAnno = AnnoBase & { type: "sig"; slot: Slot; src: string; w: number; h: number }
export type MarkAnno = AnnoBase & { type: "mark"; kind: "check" | "cross"; w: number; h: number; color: string }
export type TextAnno = AnnoBase &
  TextStyle & {
    type: "text"
    text: string
    fresh?: boolean
    /** Width in points to wrap the text at, for a multi-line form field. Unset: lines break only where typed. */
    wrap?: number
    /** Width in points of one letter box, for text on a row of character boxes: one character per box. */
    cell?: number
  }
/** A picture added from a file or the clipboard. */
export type ImageAnno = AnnoBase & { type: "image"; src: string; w: number; h: number }
export type ShapeKind = "rect" | "ellipse" | "line" | "arrow"
/** Which corner of its box a line or arrow starts from; it ends at the opposite corner. */
export type Corner = "tl" | "tr" | "bl" | "br"
export type ShapeStyle = { stroke: number; fill: boolean }
export type ShapeAnno = AnnoBase & ShapeStyle & { type: "shape"; kind: ShapeKind; w: number; h: number; color: string; from: Corner }
/** A rubber stamp: `label` in capitals in a rounded box, with `date` under it for dated stamps. */
export type StampAnno = AnnoBase & { type: "stamp"; label: string; date?: string; w: number; h: number; color: string }
export type Anno = SigAnno | MarkAnno | TextAnno | ImageAnno | ShapeAnno | StampAnno
export type NewAnno = Anno extends infer A ? (A extends Anno ? Omit<A, "id"> : never) : never

export type Mode =
  /** `img`: a signature that belongs to no set (someone else signs), placed as it is. */
  | { id: string; type: "sig"; slot: Slot; img?: Img }
  | { id: string; type: "mark"; kind: "check" | "cross" }
  | { id: string; type: "text"; text?: string; label?: string }
  | { id: string; type: "image"; src: string; w: number; h: number }
  | { id: string; type: "shape"; kind: ShapeKind }
  | { id: string; type: "stamp"; label: string; dated: boolean }

/** pdf.js and pdf-lib are loaded as plain scripts, so they are typed loosely here. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Any = any

/** A page and its size at 100% in PDF points, as shown (after the page's own rotation). */
export type PageInfo = { page: Any; vp1: Any; w: number; h: number }

/** An undo step. `same` when its bytes look the same on screen as the ones it replaces, apart from items. */
export type Snap = { annos: Anno[]; bytes?: Uint8Array; same?: boolean; cleared?: string[]; notBlanks?: string[] }

export type Tab = {
  id: string
  /** The app's own copy of this document (see lib/library). */
  docId: string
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
  /** The tour's practice form: its changes are never kept in Files. */
  practice?: boolean
  /** Form fields (by full name) whose own value the person replaced or removed. See lib/fields. */
  cleared?: string[]
  /** It came in protected with a password; the working copy has none. */
  unlocked?: boolean
  /** Blanks (by `Blank.id`) the person said are not blanks: Still blank and the blank count skip them. */
  notBlanks?: string[]
  /** Its place in the strip when it came back from last time, so tabs read later still land in order. */
  rank?: number
  /** Where it was scrolled last time, used the first time it shows. */
  place?: Place
}

/** A spot in a document that holds at any zoom or window width: a page, and points down from its top. */
export type Place = { page: number; y: number }

/**
 * A tab from last time whose document isn't read yet (state/session.ts). It looks and works like any
 * other tab; choosing it reads the document. `id` is the document's own (Tab.docId).
 */
export type Waiting = {
  id: string
  docId: string
  name: string
  outName: string | null
  view: Tab["view"]
  /** 0 to fit the window, as in Tab. */
  scale: number
  place?: Place
  rank: number
}
