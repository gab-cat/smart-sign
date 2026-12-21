// The shape of the open tabs as they are kept between launches (state/session.ts).
import type { Place, Tab } from "./types"

export type Saved = {
  v: 1
  tabs: { id: string; view: Tab["view"]; scale: number; place?: Place }[]
  active: string | null
  /** Files was showing, not a document. */
  files: boolean
  /** Launches in a row that stopped while opening the last document. The Mac app clears it when it quits. */
  tries: number
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0)

function cleanPlace(v: unknown): Place | undefined {
  const p = v as Partial<Place> | null | undefined
  return p && typeof p === "object" ? { page: Math.max(0, Math.round(num(p.page))), y: num(p.y) } : undefined
}

/** What was kept, with anything malformed dropped. */
export function cleanSession(v: unknown): Saved {
  const s = (v && typeof v === "object" ? v : {}) as Partial<Saved>
  const seen = new Set<string>()
  const tabs = (Array.isArray(s.tabs) ? s.tabs : []).flatMap((t): Saved["tabs"] => {
    if (!t || typeof t.id !== "string" || seen.has(t.id)) return []
    seen.add(t.id)
    const scale = num(t.scale)
    return [{ id: t.id, view: t.view === "pages" ? "pages" : "sign", scale: scale > 0 ? Math.min(3, Math.max(0.4, scale)) : 0, place: cleanPlace(t.place) }]
  })
  return { v: 1, tabs, active: typeof s.active === "string" ? s.active : null, files: s.files === true, tries: num(s.tries) }
}

const LAST = Number.MAX_SAFE_INTEGER
/** Tabs from last time keep the order they had; ones opened since come after them. */
export const inOrder = <T extends { rank?: number }>(list: T[]) => [...list].sort((a, b) => (a.rank ?? LAST) - (b.rank ?? LAST))
