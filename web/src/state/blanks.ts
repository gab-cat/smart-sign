import { useEffect, useMemo, useState } from "react"
import { emptyBlanks, layoutOf, type Blank, type Layout } from "@/lib/autofill"
import type { PageInfo, Tab } from "@/lib/types"

/** Longer documents are rarely forms, and reading every page would cost more than it helps. */
const MAX_PAGES = 60

/** The blanks still empty in a document, or null while its layout is being read. */
export function useBlanks(tab: Tab | null): Blank[] | null {
  const [read, setRead] = useState<{ pages: PageInfo[]; layout: Layout } | null>(null)
  const pages = tab?.pages
  useEffect(() => {
    if (!pages?.length || pages.length > MAX_PAGES) return
    let live = true
    // After the first pages have drawn, so opening a file stays quick.
    const timer = setTimeout(() => {
      layoutOf(pages).then(
        (layout) => live && setRead({ pages, layout }),
        () => {}
      )
    }, 350)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [pages])
  const annos = tab?.annos
  return useMemo(() => (read && annos && read.pages === pages ? emptyBlanks(read.layout, annos) : null), [read, pages, annos])
}
