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
  if (!s || s.v !== 1 || !Array.isArray(s.annos)) return null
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
