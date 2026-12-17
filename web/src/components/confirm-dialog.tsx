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
  return (
    <AlertDialog open={!!confirm} onOpenChange={(o) => !o && answer("cancel")}>
      <AlertDialogContent className="sm:max-w-[400px]">
        <AlertDialogHeader>
          <AlertDialogTitle>{c?.title}</AlertDialogTitle>
          <AlertDialogDescription className="text-foreground">{c?.body}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="rounded-b-lg">
          {c?.alt ? (
            <Button variant="ghost" className="sm:mr-auto" onClick={() => answer("alt")}>
              {c.alt}
            </Button>
          ) : null}
          <AlertDialogCancel onClick={() => answer("cancel")}>Cancel</AlertDialogCancel>
          <AlertDialogAction variant={c?.destructive ? "destructive" : "default"} onClick={() => answer("ok")}>
            {c?.action}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
