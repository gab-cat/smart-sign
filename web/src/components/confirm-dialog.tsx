import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { useRef } from "react"
import { useLast } from "@/lib/use-last"
import { Button } from "@/components/ui/button"
import { getState, setState, useApp, type Answer } from "@/state/store"

function answer(a: Answer) {
  const c = getState().confirm
  if (!c) return
  setState({ confirm: null })
  c.resolve(a)
}

export function ConfirmDialog() {
  const confirm = useApp((s) => s.confirm)
  // Keep the words while the dialog animates closed.
  const c = useLast(confirm)
  // Return answers with the safe choice: the action when it keeps work, Cancel when it removes something.
  // Never "Don’t save", which sits first and would otherwise take focus.
  const action = useRef<HTMLButtonElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  return (
    <AlertDialog open={!!confirm} onOpenChange={(o) => !o && answer("cancel")}>
      <AlertDialogContent className="sm:max-w-[400px]" initialFocus={c?.destructive ? cancel : action}>
        <AlertDialogHeader>
          <AlertDialogTitle>{c?.title}</AlertDialogTitle>
          <AlertDialogDescription className="text-foreground">{c?.body}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="rounded-b-lg">
          {c?.alt ? (
            <Button variant="destructive" className="sm:mr-auto" onClick={() => answer("alt")}>
              {c.alt}
            </Button>
          ) : null}
          <AlertDialogCancel ref={cancel} onClick={() => answer("cancel")}>
            Cancel
          </AlertDialogCancel>
          <AlertDialogAction ref={action} variant={c?.destructive ? "destructive" : "default"} onClick={() => answer("ok")}>
            {c?.action}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
