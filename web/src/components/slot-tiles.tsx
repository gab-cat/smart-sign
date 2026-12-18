import { PencilSimpleIcon, PlusIcon, XIcon } from "@phosphor-icons/react"
import { Tip } from "@/components/tip"
import type { Img, Slot } from "@/lib/types"
import { cn } from "@/lib/utils"

const LABEL: Record<Slot, string> = { signature: "Signature", initials: "Initials" }

type Props = {
  signature: Img | null
  initials: Img | null
  /** "active" places on click; "draft" (set dialog) draws on click. */
  into: "active" | "draft"
  activeSlot?: Slot | null
  onPick: (slot: Slot) => void
  /** A press on a tile, so it can be dragged onto a page. */
  onPress?: (e: React.PointerEvent, slot: Slot) => void
  onEdit: (slot: Slot) => void
  onRemove?: (slot: Slot) => void
  className?: string
}

/** Signature and initials side by side, at a fixed height. */
export function SlotTiles({ signature, initials, into, activeSlot, onPick, onPress, onEdit, onRemove, className }: Props) {
  return (
    <div className={cn("grid h-[76px] grid-cols-[1.55fr_1fr] overflow-hidden rounded-lg border bg-card", className)}>
      {(["signature", "initials"] as const).map((slot) => {
        const img = slot === "signature" ? signature : initials
        const tip = img
          ? into === "active"
            ? `Place ${slot === "signature" ? "signature" : "initials"}`
            : `Draw ${slot === "signature" ? "signature" : "initials"} again`
          : `Add ${slot === "signature" ? "signature" : "initials"}`
        return (
          <div key={slot} className="group/tile relative min-w-0 border-l first:border-l-0" data-slot-tile={slot} data-into={into}>
            <Tip label={tip} keys={into === "active" ? (slot === "signature" ? "S" : "I") : undefined}>
              <button
                type="button"
                aria-label={tip}
                data-active={activeSlot === slot ? "" : undefined}
                onClick={() => (img ? onPick(slot) : onEdit(slot))}
                onPointerDown={img && onPress ? (e) => onPress(e, slot) : undefined}
                className="relative flex size-full items-center justify-center outline-none transition-colors hover:bg-accent active:bg-press focus-visible:bg-accent data-[active]:bg-brand-soft group-data-[drop]/tile:bg-brand-soft"
              >
                {img ? (
                  <img
                    src={img.src}
                    alt={LABEL[slot]}
                    draggable={false}
                    className="sig-ink enter-fade pointer-events-none absolute inset-x-3 inset-y-2.5 h-[calc(100%-20px)] w-[calc(100%-24px)] object-contain"
                  />
                ) : (
                  <span className="pointer-events-none flex flex-col items-center gap-1 text-xs">
                    <PlusIcon className="size-4" />
                    {LABEL[slot]}
                  </span>
                )}
              </button>
            </Tip>
            {img ? (
              <div className="absolute top-1 right-1 flex gap-0.5 opacity-0 transition-opacity group-hover/tile:opacity-100 has-[:focus-visible]:opacity-100">
                {onRemove && into === "draft" ? (
                  <Tip label="Remove">
                    <button
                      type="button"
                      aria-label={`Remove ${LABEL[slot].toLowerCase()}`}
                      onClick={() => onRemove(slot)}
                      className="grid size-6 place-items-center rounded-md bg-card/90 outline-none transition-colors hover:bg-destructive/10 hover:[&_svg]:text-destructive active:bg-destructive/15 focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <XIcon className="size-3.5" />
                    </button>
                  </Tip>
                ) : null}
                {into === "active" ? (
                  <Tip label={`Change ${LABEL[slot].toLowerCase()}`}>
                    <button
                      type="button"
                      aria-label={`Change ${LABEL[slot].toLowerCase()}`}
                      onClick={() => onEdit(slot)}
                      className="grid size-6 place-items-center rounded-md bg-card/90 outline-none transition-colors hover:bg-accent active:bg-press focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <PencilSimpleIcon className="size-3.5" />
                    </button>
                  </Tip>
                ) : null}
              </div>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}
