import { useCallback, useEffect, useRef, useState } from "react"

/**
 * For a button whose action takes a moment, such as one that opens a file dialog: `busy` turns on
 * the moment it is pressed (so it can show a spinner before the dialog appears) and off once the
 * action is done, whether the person chose files or cancelled. A second press while busy is ignored.
 */
export function useBusy() {
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const run = useCallback(async <T,>(action: () => Promise<T> | T): Promise<T | undefined> => {
    if (running.current) return undefined
    running.current = true
    setBusy(true)
    try {
      return await action()
    } finally {
      running.current = false
      if (alive.current) setBusy(false)
    }
  }, [])
  return [busy, run] as const
}
