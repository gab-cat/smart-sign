import { PlusIcon, TrashIcon, XIcon } from "@phosphor-icons/react"
import { useEffect, useRef, type ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { DrawDialog } from "@/components/draw-dialog"
import { SlotTiles } from "@/components/slot-tiles"
import { StyleControls } from "@/components/style-controls"
import { Tip } from "@/components/tip"
import { DATE_FORMATS } from "@/lib/constants"
import type { DateFormat, SigSet } from "@/lib/types"
import { useLast } from "@/lib/use-last"
import { closeSetDialog, deleteSet, saveDraft, updateDraft } from "@/state/sets"
import { setState, useApp } from "@/state/store"

function Field({ label, children, id }: { label: string; children: ReactNode; id?: string }) {
  return (
    <section className="flex flex-col gap-2" id={id}>
      <h3 className="text-xs font-semibold">{label}</h3>
      {children}
    </section>
  )
}

function Details({ draft }: { draft: SigSet }) {
  const list = useRef<HTMLDivElement>(null)
  const today = new Date()
  const setDetail = (i: number, patch: Partial<{ key: string; value: string }>) =>
    updateDraft({ details: draft.details.map((d, k) => (k === i ? { ...d, ...patch } : d)) })
  return (
    <div className="flex flex-col gap-1.5" ref={list}>
      {draft.details.map((d, i) => (
        <div key={i} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)_28px] items-center gap-1.5">
          <Input aria-label="Label" placeholder="Label" spellCheck={false} value={d.key} onChange={(e) => setDetail(i, { key: e.target.value })} className="h-8" />
          <Input
            aria-label={`${d.key || "Detail"} value`}
            data-detail-value
            placeholder={d.key.trim() ? `Your ${d.key.trim().toLowerCase()}` : "Value"}
            spellCheck={false}
            value={d.value}
            onChange={(e) => setDetail(i, { value: e.target.value })}
            className="h-8"
          />
          <Tip label="Remove">
            <Button variant="ghost" size="icon-xs" className="hover:bg-destructive/10 hover:[&_svg]:text-destructive active:bg-destructive/15" aria-label={`Remove ${d.key || "detail"}`} onClick={() => updateDraft({ details: draft.details.filter((_, k) => k !== i) })}>
              <XIcon />
            </Button>
          </Tip>
        </div>
      ))}
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)_28px] items-center gap-1.5">
        <span className="px-2.5">Date</span>
        <Select
          value={draft.dateFormat}
          items={Object.entries(DATE_FORMATS).map(([value, fmt]) => ({ value, label: fmt(today) }))}
          onValueChange={(v) => v && updateDraft({ dateFormat: v as DateFormat })}
        >
          <SelectTrigger aria-label="Date format" className="h-8 w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Object.entries(DATE_FORMATS).map(([value, fmt]) => (
              <SelectItem key={value} value={value}>
                {fmt(today)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <Button
        variant="ghost"
        size="sm"
        className="mt-0.5 w-fit gap-1.5"
        onClick={() => {
          updateDraft({ details: [...draft.details, { key: "", value: "" }] })
          requestAnimationFrame(() => {
            const inputs = list.current?.querySelectorAll<HTMLInputElement>('input[aria-label="Label"]')
            inputs?.[inputs.length - 1]?.focus()
          })
        }}
      >
        <PlusIcon />
        Add detail
      </Button>
    </div>
  )
}

export function SetDialog() {
  const info = useApp((s) => s.setDialog)
  const draft = useApp((s) => s.draft)
  const canDelete = useApp((s) => s.sets.length > 1)
  const body = useRef<HTMLDivElement>(null)
  const shown = useLast(info)
  const isNew = !shown?.id

  // Opening at the details puts the cursor in the first empty value.
  useEffect(() => {
    if (!info || info.focus !== "details") return
    const t = setTimeout(() => {
      const el = document.getElementById("set-details")
      el?.scrollIntoView({ block: "start" })
      const values = Array.from(el?.querySelectorAll<HTMLInputElement>("[data-detail-value]") || [])
      ;(values.find((v) => !v.value) || values[0])?.focus()
    }, 60)
    return () => clearTimeout(t)
  }, [info])

  if (!draft) return null
  const nameOk = !!draft.name.trim()

  return (
    <Dialog open={!!info} onOpenChange={(o) => !o && closeSetDialog()}>
      <DialogContent className="flex max-h-[86vh] flex-col gap-0 p-0 sm:max-w-[520px]">
        <DialogHeader className="px-4 pt-4 pb-3">
          <DialogTitle>{isNew ? "New set" : "Edit set"}</DialogTitle>
        </DialogHeader>
        <form
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(e) => {
            e.preventDefault()
            if (nameOk) saveDraft()
          }}
        >
          <div ref={body} className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-4 pt-1 pb-5">
            <Field label="Name">
              <Input
                aria-label="Set name"
                value={draft.name}
                maxLength={40}
                spellCheck={false}
                autoFocus={shown?.focus === "name"}
                onFocus={(e) => shown?.focus === "name" && e.currentTarget.select()}
                onChange={(e) => updateDraft({ name: e.target.value })}
                className="h-8"
              />
            </Field>
            <Field label="Signature and initials">
              <SlotTiles
                signature={draft.signature}
                initials={draft.initials}
                into="draft"
                onPick={(slot) => setState({ draw: { slot, into: "draft" } })}
                onEdit={(slot) => setState({ draw: { slot, into: "draft" } })}
                onRemove={(slot) => updateDraft({ [slot]: null })}
              />
            </Field>
            <Field label="Details" id="set-details">
              <Details draft={draft} />
            </Field>
            <Field label="Text style">
              <StyleControls value={draft.style} onChange={(p) => updateDraft({ style: { ...draft.style, ...p } })} />
            </Field>
          </div>
          <DialogFooter className="mx-0 mb-0">
            {!isNew && canDelete ? (
              <Tip label="Delete this set" side="top">
                <Button type="button" variant="destructive-ghost" size="icon-sm" aria-label="Delete this set" className="mr-auto" onClick={() => deleteSet(draft.id)}>
                  <TrashIcon />
                </Button>
              </Tip>
            ) : null}
            <Button type="button" variant="outline" onClick={closeSetDialog}>
              Cancel
            </Button>
            <Button type="submit" disabled={!nameOk}>
              {isNew ? "Add set" : "Done"}
            </Button>
          </DialogFooter>
        </form>
        <DrawDialog into="draft" />
      </DialogContent>
    </Dialog>
  )
}
