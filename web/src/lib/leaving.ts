import { useEffect, useState } from "react"

const reduced = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches

/**
 * Keeps the last value on screen for a moment after it goes away, so it can animate out.
 * Returns what to show and whether it is leaving (render it with data-leaving).
 */
export function useLeaving<T>(value: T | null | undefined | false, ms = 120): [T | null, boolean] {
  const live = value === null || value === undefined || value === false ? null : value
  const [kept, setKept] = useState<T | null>(live)
  if (live !== null && kept !== live) setKept(live)
  const leaving = live === null && kept !== null
  useEffect(() => {
    if (!leaving) return
    const t = setTimeout(() => setKept(null), reduced() ? 0 : ms)
    return () => clearTimeout(t)
  }, [leaving, ms])
  return [live ?? kept, leaving]
}
