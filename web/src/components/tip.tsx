import type { ReactElement, ReactNode } from "react"
import { Kbd, KbdGroup } from "@/components/ui/kbd"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"

/** A label (and keyboard shortcut) shown on hover or keyboard focus. */
export function Tip({
  label,
  keys,
  side,
  children,
}: {
  label: ReactNode
  keys?: string
  side?: "top" | "bottom" | "left" | "right"
  children: ReactElement
}) {
  return (
    <Tooltip>
      <TooltipTrigger render={children} />
      <TooltipContent side={side}>
        <span>{label}</span>
        {keys ? <Keys keys={keys} /> : null}
      </TooltipContent>
    </Tooltip>
  )
}

/** "⇧ ⌘ Z" as key caps. */
export function Keys({ keys, className }: { keys: string; className?: string }) {
  return (
    <KbdGroup className={className}>
      {keys.split(" ").map((k, i) => (
        <Kbd key={i}>{k}</Kbd>
      ))}
    </KbdGroup>
  )
}
