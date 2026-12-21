import { toast } from "sonner"
import { DATE_FORMATS, DEFAULT_DETAILS, DEFAULT_STYLE, FONTS, newId } from "./constants"
import { callNative, isNative } from "./native"
import type { DateFormat, Detail, Img, Ink, SigSet, TextStyle, Theme } from "./types"

// Saved settings: a JSON file in Application Support in the Mac app, localStorage in a browser.
const data: Record<string, unknown> = (isNative && window.__signStore) || {}

export function load<T>(key: string, fallback: T): T {
  if (isNative) return data[key] != null ? (data[key] as T) : fallback
  try {
    const v = JSON.parse(localStorage.getItem("sign." + key) || "null")
    return v == null ? fallback : (v as T)
  } catch {
    return fallback
  }
}

/** Settings whose last write failed, with the value to write again on Retry. */
const unsaved = new Map<string, unknown>()

/** One notice for any number of failed writes; it goes once they are all written. */
function noteWrite(key: string, value: unknown, ok: boolean) {
  if (ok) {
    if (unsaved.delete(key) && !unsaved.size) toast.dismiss("settings-unsaved")
    return
  }
  unsaved.set(key, value)
  toast.error("Couldn’t save your settings", {
    id: "settings-unsaved",
    description: "There may be no room left. Settings and the list in Files could be lost when Smart Sign quits.",
    duration: Infinity,
    action: { label: "Retry", onClick: () => [...unsaved].forEach(([k, v]) => save(k, v)) },
  })
}

function writeNative(key: string, value: unknown): Promise<boolean> {
  return callNative<true | { error?: string }>("set", { key, value: value == null ? null : value })
    .then(
      (r) => r === true,
      () => false
    )
    .then((ok) => (noteWrite(key, value, ok), ok))
}

/** Like save, and resolves once the value is really written: false if it couldn't be. */
export function saveKept(key: string, value: unknown): Promise<boolean> {
  if (!isNative) return Promise.resolve(save(key, value))
  data[key] = value
  return writeNative(key, value)
}

export function save(key: string, value: unknown): boolean {
  if (isNative) {
    data[key] = value
    void writeNative(key, value)
    return true
  }
  try {
    if (value == null) localStorage.removeItem("sign." + key)
    else localStorage.setItem("sign." + key, JSON.stringify(value))
    noteWrite(key, value, true)
    return true
  } catch {
    noteWrite(key, value, false)
    return false
  }
}

const isImg = (v: unknown): v is Img =>
  !!v && typeof (v as Img).src === "string" && (v as Img).w > 0 && (v as Img).h > 0

function cleanStyle(v: unknown): TextStyle {
  const s = { ...DEFAULT_STYLE, ...((v as Partial<TextStyle>) || {}) }
  return {
    font: FONTS.some((f) => f.id === s.font) ? s.font : DEFAULT_STYLE.font,
    size: Number.isFinite(+s.size) ? Math.min(96, Math.max(5, +s.size)) : DEFAULT_STYLE.size,
    bold: !!s.bold,
    italic: !!s.italic,
    underline: !!s.underline,
    color: /^#[0-9a-f]{6}$/i.test(String(s.color)) ? String(s.color) : DEFAULT_STYLE.color,
  }
}

function cleanDetails(v: unknown): Detail[] {
  if (!Array.isArray(v)) return DEFAULT_DETAILS.map((d) => ({ ...d }))
  return v
    .filter((d) => d && typeof d === "object")
    .map((d) => ({ key: String(d.key ?? ""), value: String(d.value ?? "") }))
}

const isInk = (v: unknown): v is Ink => v === "navy" || v === "black" || v === "blue" || v === "imported"

const cleanDate = (v: unknown): DateFormat => (typeof v === "string" && v in DATE_FORMATS ? (v as DateFormat) : "long")

export function blankSet(name: string, from?: SigSet): SigSet {
  return {
    id: newId("s"),
    name,
    signature: null,
    initials: null,
    // A new set starts with the same labels as the one in use, with empty values.
    details: from ? from.details.map((d) => ({ key: d.key, value: "" })) : DEFAULT_DETAILS.map((d) => ({ ...d })),
    dateFormat: from ? from.dateFormat : "long",
    style: from ? { ...from.style } : { ...DEFAULT_STYLE },
  }
}

/**
 * Loads the signature sets. Earlier versions kept one signature, one set of initials,
 * and details, date format and text style outside any set; those move into each set here.
 */
export function loadSets(): { sets: SigSet[]; activeSetId: string } {
  const raw = load<unknown[] | null>("sigSets", null)
  const oldDetails = load<unknown>("details", null)
  const oldStyle = load<unknown>("style", null)
  const oldDate = load<unknown>("dateFormat", null)
  let changed = false
  let sets: SigSet[]

  if (Array.isArray(raw) && raw.length) {
    sets = raw.map((r) => {
      const s = r as Partial<SigSet>
      if (!Array.isArray(s.details) || !s.style || !s.dateFormat) changed = true
      return {
        id: typeof s.id === "string" ? s.id : newId("s"),
        name: String(s.name || "Set"),
        signature: isImg(s.signature) ? s.signature : null,
        initials: isImg(s.initials) ? s.initials : null,
        details: cleanDetails(Array.isArray(s.details) ? s.details : oldDetails),
        dateFormat: cleanDate(s.dateFormat ?? oldDate),
        style: cleanStyle(s.style ?? oldStyle),
        ...(isInk(s.ink) ? { ink: s.ink } : {}),
        ...(Array.isArray(s.sides) ? { sides: s.sides.filter((x) => typeof x === "string") } : {}),
      }
    })
  } else {
    let signature = load<unknown>("signature", null)
    const initials = load<unknown>("initials", null)
    if (!isNative && !signature) {
      try {
        signature = JSON.parse(localStorage.getItem("sign.signature.v1") || "null")
      } catch {
        /* nothing saved */
      }
    }
    sets = [
      {
        ...blankSet("Set 1"),
        signature: isImg(signature) ? signature : null,
        initials: isImg(initials) ? initials : null,
        details: cleanDetails(oldDetails),
        dateFormat: cleanDate(oldDate),
        style: cleanStyle(oldStyle),
      },
    ]
    changed = true
  }

  if (changed && save("sigSets", sets)) {
    for (const k of ["signature", "initials", "details", "style", "dateFormat"]) {
      if (load<unknown>(k, null) != null) save(k, null)
    }
  }
  const active = load<string | null>("activeSet", null)
  return { sets, activeSetId: sets.some((s) => s.id === active) ? (active as string) : sets[0].id }
}

export const loadTheme = (): Theme => {
  const t = load<string>("theme", "system")
  return t === "light" || t === "dark" ? t : "system"
}
