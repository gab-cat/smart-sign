import type { DateFormat, Detail, FontId, TextStyle } from "./types"

export const LINE_HEIGHT = 1.2

export const FONTS: { id: FontId; name: string }[] = [
  { id: "helvetica", name: "Helvetica" },
  { id: "times", name: "Times" },
  { id: "courier", name: "Courier" },
]

export const FONT_CSS: Record<FontId, string> = {
  helvetica: "Helvetica, Arial, sans-serif",
  times: '"Times New Roman", Times, serif',
  courier: '"Courier New", Courier, monospace',
}

// index: bold ? 1 : 0  +  italic ? 2 : 0
export const PDF_FONTS: Record<FontId, string[]> = {
  helvetica: ["Helvetica", "HelveticaBold", "HelveticaOblique", "HelveticaBoldOblique"],
  times: ["TimesRoman", "TimesRomanBold", "TimesRomanItalic", "TimesRomanBoldItalic"],
  courier: ["Courier", "CourierBold", "CourierOblique", "CourierBoldOblique"],
}

export const MARKS = {
  check: "M4 12.5 L9.5 18 L20 6",
  cross: "M6 6 L18 18 M18 6 L6 18",
}
export const MARK_STROKE = 2.6 // in the 24-unit mark box

export const SWATCHES = [
  { color: "#111111", name: "Black" },
  { color: "#1f3fbf", name: "Blue" },
  { color: "#b3261e", name: "Red" },
]

export const DEFAULT_STYLE: TextStyle = {
  font: "helvetica",
  size: 12,
  bold: false,
  italic: false,
  underline: false,
  color: "#111111",
}

export const DEFAULT_DETAILS: Detail[] = ["Name", "Email", "Phone", "Address", "Company"].map((key) => ({
  key,
  value: "",
}))

const pad2 = (n: number) => String(n).padStart(2, "0")
export const DATE_FORMATS: Record<DateFormat, (d: Date) => string> = {
  long: (d) => d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }),
  dayMonth: (d) => d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }),
  us: (d) => `${pad2(d.getMonth() + 1)}/${pad2(d.getDate())}/${d.getFullYear()}`,
  eu: (d) => `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()}`,
  iso: (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`,
}

export const formatDate = (fmt: DateFormat, d = new Date()) => (DATE_FORMATS[fmt] || DATE_FORMATS.long)(d)

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

export const newId = (prefix: string) =>
  prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
