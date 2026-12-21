import { docName } from "@/lib/signature"
import type { Waiting } from "@/lib/types"

/**
 * A document from last time while it's being read: its name where the toolbar shows it, and a blank page
 * where the first page will be. Held back a moment, so a document that reads quickly just appears.
 */
export function Opening({ tab }: { tab: Waiting }) {
  return (
    <div role="status" aria-label={`Opening ${docName(tab)}`} className="enter-fade flex min-h-0 flex-1 flex-col [animation-delay:200ms]">
      <div className="flex h-[45px] shrink-0 items-center border-b px-2">
        <span className="min-w-0 truncate border border-transparent px-2 text-sm font-semibold">{docName(tab)}</span>
      </div>
      {tab.view === "sign" ? (
        <div aria-hidden className="min-h-0 flex-1 overflow-hidden px-8 pt-8">
          <div className="pdf-page aspect-[612/792] w-full max-w-[1071px] [animation:none]" data-loading="" data-near="" />
        </div>
      ) : null}
    </div>
  )
}
