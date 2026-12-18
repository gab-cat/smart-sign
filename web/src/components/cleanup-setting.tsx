import { useState } from "react"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { CLEANUP_DAYS, setCleanupDays, useCleanupDays } from "@/state/cleanup"
import { staleEntries } from "@/state/library"
import { useApp } from "@/state/store"

const ITEMS = [
  { value: "0", label: "Never" },
  ...CLEANUP_DAYS.map((d) => ({ value: String(d), label: `After ${d} days` })),
]

/**
 * Settings: how long a document stays in Files without being opened. Each choice says how many
 * documents it would remove right away, before it is picked.
 */
export function CleanupSelect({ id }: { id?: string }) {
  const days = useCleanupDays()
  // Counted while the list is open, against the documents in Files (and tabs open) right then.
  useApp((s) => s.library)
  const [open, setOpen] = useState(false)
  const counts = open ? new Map(CLEANUP_DAYS.map((d) => [d, staleEntries(d).length])) : null
  return (
    <Select value={String(days)} items={ITEMS} onOpenChange={setOpen} onValueChange={(v) => void setCleanupDays(Number(v))}>
      <SelectTrigger id={id} className="h-8 w-[136px] shrink-0 bg-card dark:bg-card dark:hover:bg-accent">
        <SelectValue />
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false} align="end" className="min-w-52">
        {ITEMS.map((i) => {
          const n = counts?.get(Number(i.value) as (typeof CLEANUP_DAYS)[number]) || 0
          return (
            <SelectItem key={i.value} value={i.value}>
              {i.label}
              {n && i.value !== String(days) ? <span className="ml-auto pl-3 text-xs tabular-nums">Removes {n} now</span> : null}
            </SelectItem>
          )
        })}
      </SelectContent>
    </Select>
  )
}

/** What the choice does, under its label. Two lines either way, so the dialog doesn’t jump. */
export function CleanupHint() {
  const days = useCleanupDays()
  return (
    <span className="block min-h-[2.75em]">
      {days
        ? `Documents not opened in ${days} days leave Files, with Smart Sign’s editable copy. Your PDF files are never touched.`
        : "Documents stay in Files until you remove them. Removing one never touches your PDF file."}
    </span>
  )
}
