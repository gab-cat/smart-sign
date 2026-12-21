import { useEffect } from "react"
import { Button } from "@/components/ui/button"
import { Tip } from "@/components/tip"
import { MissingDialog } from "@/components/missing-dialog"
import { SideDialog } from "@/components/side-dialog"
import { listedBlanks } from "@/lib/autofill"
import type { Tab } from "@/lib/types"
import { blanksNow, useBlanks } from "@/state/blanks"
import { goToFirstBlank, installFinish } from "@/state/finish"
import { activeTab, useApp } from "@/state/store"

/** How many places Still blank lists, once the person has placed something; 0 before that. */
function useCount(tab: Tab | null) {
  const all = useBlanks(tab)
  const count = all ? listedBlanks(all).length : 0
  return tab && tab.annos.length > 0 ? count : 0
}

/**
 * "3 blanks", left of Smart Fill: how many places Still blank lists, once something has been placed.
 * Its slot keeps its width whether it shows or not, so nothing in the bar moves when it comes and goes.
 * In a narrow window there's no room for it beside the document's name, so the slot goes and the
 * count is in Export's tooltip and the export message instead (`blanksNote` in state/finish).
 * It goes to the first blank; Tab goes on from there. It never stands in the way of Export.
 */
export function BlankCount({ tab }: { tab: Tab }) {
  const count = useCount(tab)
  const shown = count > 0
  useEffect(() => installFinish(), [])
  return (
    <div className="blank-count hidden w-[76px] shrink-0 justify-end @min-[760px]/bar:flex" data-shown={shown ? "" : undefined}>
      <Tip label="Go to the first blank" keys="Tab">
        <Button
          variant="ghost"
          size="sm"
          data-blank-count
          aria-hidden={!shown}
          tabIndex={shown ? 0 : -1}
          disabled={!shown}
          className="px-2 font-normal tabular-nums"
          onClick={goToFirstBlank}
        >
          {shown ? `${count > 99 ? "99+" : count} ${count === 1 ? "blank" : "blanks"}` : null}
        </Button>
      </Tip>
      <MissingDialog />
      <SideDialog />
    </div>
  )
}

/** Export's tooltip: what it does, and how many places are still blank. */
export function ExportTip() {
  // Worked out as the tooltip opens, from the layout the page has already read, so it never grows.
  const tab = useApp(activeTab)
  const count = tab?.annos.length ? listedBlanks(blanksNow(tab) || []).length : 0
  if (!count) return "Export the signed PDF"
  return (
    <span className="flex flex-col gap-0.5">
      <span>Export the signed PDF</span>
      <span className="font-normal opacity-80">
        {count} {count === 1 ? "place is" : "places are"} still blank. Tab goes to them.
      </span>
    </span>
  )
}
