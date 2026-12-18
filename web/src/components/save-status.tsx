import { CheckIcon, CircleAlertIcon } from "lucide-react"
import { AnimatePresence, MotionConfig, motion } from "motion/react"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import type { Tab } from "@/lib/types"
import { saveNow, useSavePhase, type SavePhase } from "@/state/autosave"

// Even fades, so each change reads as a fade and not a cut. A state fades in over 0.26s and
// crossfades into the next over 0.2s; "Saved" leaves more slowly, over half a second.
const FADE = [0.4, 0, 0.2, 1] as const
const swap = {
  variants: {
    hidden: { opacity: 0, y: 3 },
    shown: { opacity: 1, y: 0, transition: { duration: 0.26, ease: FADE } },
    // What comes next decides how it leaves: a slow fade to nothing, or a quick crossfade.
    gone: (next: SavePhase) =>
      next === "rest"
        ? { opacity: 0, transition: { duration: 0.5, ease: FADE } }
        : { opacity: 0, y: -3, transition: { duration: 0.2, ease: FADE } },
  },
  initial: "hidden",
  animate: "shown",
  exit: "gone",
}

/**
 * Beside the document's name: Saving…, then Saved for a moment, then nothing. Changes save on their
 * own, so there's no Save button. A failed save stays here, with Retry, until one works.
 */
export function SaveStatus({ tab }: { tab: Tab }) {
  const phase = useSavePhase(tab.id)
  return (
    <span
      role="status"
      aria-live="polite"
      className="flex h-7 shrink-0 items-center text-[13px]"
    >
      {/* With Reduce Motion on, the states fade without moving. */}
      <MotionConfig reducedMotion="user">
        <AnimatePresence mode="popLayout" initial={false} custom={phase}>
          {phase === "saving" ? (
            <motion.span
              key="saving"
              custom={phase}
              {...swap}
              className="flex items-center gap-1.5 text-muted-foreground"
            >
              <Spinner className="size-3.5" />
              Saving…
            </motion.span>
          ) : phase === "saved" ? (
            <motion.span
              key="saved"
              custom={phase}
              {...swap}
              className="flex items-center gap-1.5 text-muted-foreground"
            >
              <motion.span
                initial={{ scale: 0.4, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{
                  type: "spring",
                  stiffness: 520,
                  damping: 24,
                  delay: 0.04,
                }}
                className="flex"
              >
                <CheckIcon className="size-3.5 text-brand" strokeWidth={2.5} />
              </motion.span>
              Saved
            </motion.span>
          ) : phase === "failed" ? (
            <motion.span
              key="failed"
              custom={phase}
              {...swap}
              className="flex items-center gap-1.5 text-destructive"
            >
              <CircleAlertIcon className="size-3.5 text-destructive" />
              Couldn’t save
              <Button
                variant="ghost"
                size="xs"
                className="text-foreground"
                onClick={() => void saveNow(tab.id)}
              >
                Retry
              </Button>
            </motion.span>
          ) : null}
        </AnimatePresence>
      </MotionConfig>
    </span>
  )
}
