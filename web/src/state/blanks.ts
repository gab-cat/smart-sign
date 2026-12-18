import { useEffect, useMemo, useState } from "react"
import { emptyBlanks, layoutNow, layoutOf, type Blank, type Layout } from "@/lib/autofill"
import { fieldsNow, fieldsOf, type FieldInfo } from "@/lib/fields"
import type { Anno, PageInfo, Tab } from "@/lib/types"

/** Longer documents are rarely forms, and reading every page would cost more than it helps. */
const MAX_PAGES = 60

const NO_FIELDS: FieldInfo = { fields: [], xfaOnly: false, signed: false }

/** Leaves out the blanks the person said are not blanks. */
const kept = (list: Blank[], not: string[] | undefined) => (not?.length ? list.filter((b) => !not.includes(b.id)) : list)

/**
 * The blanks still empty in a document, form fields included, in reading order; null while its
 * layout is being read. See `Blank` in lib/autofill for what each one holds.
 */
export function useBlanks(tab: Tab | null): Blank[] | null {
  const [read, setRead] = useState<{ pages: PageInfo[]; layout: Layout; form: FieldInfo } | null>(null)
  const pages = tab?.pages
  const doc = tab?.doc
  useEffect(() => {
    if (!pages?.length || pages.length > MAX_PAGES) return
    let live = true
    // After the first pages have drawn, so opening a file stays quick.
    const timer = setTimeout(() => {
      Promise.all([layoutOf(pages), fieldsOf(pages, doc).catch(() => NO_FIELDS)]).then(
        ([layout, form]) => live && setRead({ pages, layout, form }),
        () => {}
      )
    }, 350)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [pages, doc])
  const annos = tab?.annos
  const cleared = tab?.cleared
  const not = tab?.notBlanks
  return useMemo(
    () => (read && annos && read.pages === pages ? kept(emptyBlanks(read.layout, annos, read.form.fields, cleared), not) : null),
    [read, pages, annos, cleared, not]
  )
}

/**
 * The same list as `useBlanks`, worked out now, for code outside React (Tab, snapping). Null until
 * the layout has been read. `annos` stands in for the tab's items, such as all but one being dragged.
 */
export function blanksNow(tab: Tab, annos: Anno[] = tab.annos): Blank[] | null {
  const layout = layoutNow(tab.pages)
  if (!layout) return null
  const fields = fieldsNow(tab.pages)?.fields || []
  // The placing preview asks on every pointer move: the same inputs give the same list.
  const hit = memo.get(annos)
  if (hit && hit.layout === layout && hit.fields === fields && hit.cleared === tab.cleared && hit.not === tab.notBlanks) return hit.list
  const list = kept(emptyBlanks(layout, annos, fields, tab.cleared), tab.notBlanks)
  memo.set(annos, { layout, fields, cleared: tab.cleared, not: tab.notBlanks, list })
  return list
}
const memo = new WeakMap<Anno[], { layout: Layout; fields: unknown; cleared?: string[]; not?: string[]; list: Blank[] }>()

/** Reads a document's layout and fields now, for Tab on a document the page hasn't read yet. */
export const readBlanks = (tab: Tab) => Promise.all([layoutOf(tab.pages), fieldsOf(tab.pages, tab.doc).catch(() => NO_FIELDS)])
