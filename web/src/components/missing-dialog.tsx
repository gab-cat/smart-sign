import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useLast } from "@/lib/use-last"
import { fillMissing } from "@/state/finish"
import { activeSet, setState, useApp } from "@/state/store"

/**
 * After Smart Fill: one input per detail the form asks for that the set doesn't have. Each value
 * typed fills its blanks and is kept in the set's details; an input left empty is skipped.
 */
export function MissingDialog() {
  const live = useApp((s) => s.missing)
  const setName = useApp((s) => activeSet(s).name)
  // Keep the inputs while the dialog animates closed.
  const ask = useLast(live)
  const [values, setValues] = useState<Record<string, string>>({})
  const [asking, setAsking] = useState(live)
  if (live && live !== asking) {
    setAsking(live)
    setValues({})
  }
  const typed = ask ? ask.labels.filter((l) => values[l]?.trim()).length : 0

  return (
    <Dialog open={!!live} onOpenChange={(o) => !o && setState({ missing: null })}>
      <DialogContent className="sm:max-w-[400px]">
        <form
          className="contents"
          onSubmit={(e) => {
            e.preventDefault()
            if (live) fillMissing(live.tabId, live.labels.map((label) => ({ label, value: values[label] || "" })))
          }}
        >
          <DialogHeader>
            <DialogTitle>Add what this form asks for</DialogTitle>
            <DialogDescription>Each one fills its blank and is saved in {setName}. Leave any you don’t need empty.</DialogDescription>
          </DialogHeader>
          <div className="flex max-h-[50vh] flex-col gap-3 overflow-y-auto px-0.5 py-0.5">
            {ask?.labels.map((label, i) => (
              <div key={label} className="enter flex flex-col gap-1.5" style={{ "--i": i } as React.CSSProperties}>
                <Label htmlFor={"missing-" + i}>{label}</Label>
                <Input
                  id={"missing-" + i}
                  autoFocus={i === 0}
                  autoComplete="off"
                  spellCheck={false}
                  value={values[label] || ""}
                  onChange={(e) => setValues((v) => ({ ...v, [label]: e.target.value }))}
                  className="h-8"
                />
              </div>
            ))}
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setState({ missing: null })}>
              Cancel
            </Button>
            <Button type="submit" className="w-[88px]" disabled={!typed}>
              Fill
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
