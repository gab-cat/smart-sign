import nibUrl from "@/assets/brand/nib.svg"
import { cn } from "@/lib/utils"

/*
 * The Smart Sign mark: the fountain-pen nib from the app icon. nib.svg is exported from source/icon.swift, the one
 * source of the mark (run source/brand.sh icons after changing it). It is drawn as a mask, so it takes the colour
 * of the text around it.
 */
export function NibMark({
  className,
  style,
}: {
  className?: string
  style?: React.CSSProperties
}) {
  return (
    <span
      aria-hidden
      className={cn("brand-nib shrink-0", className)}
      style={{ "--nib-url": `url("${nibUrl}")`, ...style } as React.CSSProperties}
    />
  )
}
