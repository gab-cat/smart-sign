import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { CLEANUP_DAYS, setCleanupDays, useCleanupDays } from "@/state/cleanup"

const ITEMS = [
  { value: "0", label: "Never" },
  ...CLEANUP_DAYS.map((d) => ({ value: String(d), label: `After ${d} days` })),
]

/** Settings: how long a document stays in Files without being opened. */
export function CleanupSelect({ id }: { id?: string }) {
  const days = useCleanupDays()
  return (
    <Select value={String(days)} items={ITEMS} onValueChange={(v) => void setCleanupDays(Number(v))}>
      <SelectTrigger id={id} className="h-8 w-[136px] shrink-0 bg-card dark:bg-card dark:hover:bg-accent">
        <SelectValue />
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false} align="end">
        {ITEMS.map((i) => (
          <SelectItem key={i.value} value={i.value}>
            {i.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** What the choice does, under its label. One line either way, so the dialog doesn’t jump. */
export function CleanupHint() {
  const days = useCleanupDays()
  return days
    ? `Documents not opened in ${days} days leave Files.`
    : "Documents stay in Files until you remove them."
}
