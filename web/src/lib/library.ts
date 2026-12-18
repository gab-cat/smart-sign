// The app's own copy of each document: its pages as they are now plus the items placed on them,
// so a document opened again can still be edited. In the Mac app the copies live in
// Application Support/Smart Sign/Documents; in a browser, in IndexedDB.
import { b64ToBytes, bytesToB64, callNative, isNative } from "./native"
import type { Anno } from "./types"

export type LibEntry = {
  id: string
  /** The document's name, as its tab shows it. */
  name: string
  /** Where the document's PDF is, if it came from a PDF on disk. */
  path: string
  /** The file it was opened from (a PDF or a picture), to open it again from Recent. */
  source: string
  outName: string | null
  /** Where the last signed PDF was exported to, if it was. */
  exported: string
  /** When it was last exported (Export, or Export with a password); 0 when never, or before this was kept. */
  exportedAt?: number
  kind: "file" | "new"
  /** The file it was opened from and every PDF exported from it, so opening any of them finds it. */
  hashes: string[]
  openedAt: number
  /** When the editable copy was last saved; 0 when there is no copy. */
  savedAt: number
  pages: number
  items: number
}

export type SavedState = {
  v: 1
  name: string
  path: string
  outName: string | null
  kind: "file" | "new"
  pagesChanged: boolean
  annos: Anno[]
  /** Form fields whose own value the person removed. Missing in copies saved before forms were read. */
  cleared?: string[]
  /** It came in protected with a password; the copy has none. */
  unlocked?: boolean
  /** Blanks the person said are not blanks ("Not a blank"), by `Blank.id`. */
  notBlanks?: string[]
}

const ID = /^[a-z0-9-]{4,64}$/
const str = (v: unknown, d = "") => (typeof v === "string" ? v : d)
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0)

/** The saved list, with anything malformed dropped. */
export function cleanLibrary(v: unknown): LibEntry[] {
  if (!Array.isArray(v)) return []
  return v.flatMap((e): LibEntry[] => {
    if (!e || typeof e !== "object" || !ID.test(str(e.id)) || !str(e.name)) return []
    return [
      {
        id: e.id,
        name: e.name,
        path: str(e.path),
        source: str(e.source, str(e.path)),
        outName: typeof e.outName === "string" ? e.outName : null,
        exported: str(e.exported),
        exportedAt: num(e.exportedAt),
        kind: e.kind === "new" ? "new" : "file",
        hashes: Array.isArray(e.hashes) ? e.hashes.filter((h: unknown) => typeof h === "string").slice(0, 12) : [],
        openedAt: num(e.openedAt),
        savedAt: num(e.savedAt),
        pages: num(e.pages),
        items: num(e.items),
      },
    ]
  })
}

/** What Files says about a document's export: one status, never several facts strung together. */
export type ExportStatus = { kind: "none" | "exported" | "changed"; label: string; at: number }

/**
 * Not exported, Exported (with its date when it is known: entries from before the time was kept have none), or
 * Changed since export, when its copy was saved after the export.
 */
export function exportStatus(e: LibEntry, now = new Date()): ExportStatus {
  const at = e.exportedAt || 0
  if (!e.exported && !at) return { kind: "none", label: "Not exported", at: 0 }
  if (at && e.savedAt > at) return { kind: "changed", label: "Changed since export", at }
  return { kind: "exported", label: at ? "Exported " + dayOf(at, now) : "Exported", at }
}

/** "today", "yesterday", "Dec 16", or "Dec 16, 2025" before this year. */
function dayOf(ms: number, now: Date) {
  const d = new Date(ms)
  const day = (x: Date) => x.toDateString()
  if (day(d) === day(now)) return "today"
  if (day(d) === day(new Date(now.getTime() - 86_400_000))) return "yesterday"
  return d.toLocaleDateString(undefined, d.getFullYear() === now.getFullYear() ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" })
}

/** A short fingerprint of a file's bytes, to know a file seen before even if it moved. */
export async function hashBytes(b: Uint8Array): Promise<string> {
  try {
    const d = new Uint8Array(await crypto.subtle.digest("SHA-256", b as BufferSource))
    return Array.from(d.subarray(0, 16), (x) => x.toString(16).padStart(2, "0")).join("")
  } catch {
    // No Web Crypto here: two FNV-1a passes, one from each end, plus the length.
    let a = 0x811c9dc5
    let z = 0x01000193 ^ b.length
    for (let i = 0, j = b.length - 1; i < b.length; i++, j--) {
      a = Math.imul(a ^ b[i], 16777619)
      z = Math.imul(z ^ b[j], 16777619)
    }
    return "f" + (a >>> 0).toString(16).padStart(8, "0") + (z >>> 0).toString(16).padStart(8, "0") + b.length.toString(16)
  }
}

// ---------- Storage ----------
let dbp: Promise<IDBDatabase> | null = null
function idb() {
  dbp ||= new Promise((resolve, reject) => {
    const r = indexedDB.open("smart-sign", 1)
    r.onupgradeneeded = () => r.result.createObjectStore("docs")
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
  return dbp
}
const done = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
type Stored = { pdf: Uint8Array; state: string }

/** Writes a document's copy. Leave out pdf when the pages haven't changed since the last write. */
export async function writeDoc(id: string, state: SavedState, pdf?: Uint8Array) {
  const json = JSON.stringify(state)
  if (isNative) {
    const r = await callNative<true | { error?: string }>("docWrite", { id, state: json, pdf: pdf ? bytesToB64(pdf) : undefined })
    if (r !== true) throw new Error(r?.error || "The copy couldn’t be written.")
    return
  }
  const db = await idb()
  const store = db.transaction("docs", "readwrite").objectStore("docs")
  const cur = (await done(store.get(id))) as Stored | undefined
  const bytes = pdf || cur?.pdf
  if (!bytes) throw new Error("The copy’s pages are missing.")
  await done(store.put({ pdf: bytes, state: json } satisfies Stored, id))
}

/** A document's copy. Null when there is none; throws when there is one that couldn't be read. */
export async function readDoc(id: string): Promise<{ pdf: Uint8Array; state: SavedState } | null> {
  let raw: { pdf: Uint8Array; state: string } | null = null
  if (isNative) {
    const r = await callNative<{ pdf: string; state: string } | null>("docRead", { id })
    if (r) raw = { pdf: b64ToBytes(r.pdf), state: r.state }
  } else {
    const db = await idb()
    raw = ((await done(db.transaction("docs").objectStore("docs").get(id))) as Stored | undefined) || null
  }
  if (!raw) return null
  const s = JSON.parse(raw.state)
  if (!s || s.v !== 1 || !Array.isArray(s.annos)) throw new Error("The copy’s items couldn’t be read.")
  return { pdf: raw.pdf, state: s as SavedState }
}

export async function deleteDoc(id: string) {
  if (isNative) {
    await callNative("docDelete", { id })
    return
  }
  const db = await idb()
  await done(db.transaction("docs", "readwrite").objectStore("docs").delete(id))
}
