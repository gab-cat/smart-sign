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
import { getState, setState, useApp } from "@/state/store"

function answer(ok: boolean) {
  const c = getState().confirm
  if (!c) return
  setState({ confirm: null })
  c.resolve(ok)
}

export function ConfirmDialog() {
  const confirm = useApp((s) => s.confirm)
  // Keep the words while the dialog animates closed.
  const c = useLast(confirm)
  return (
    <AlertDialog open={!!confirm} onOpenChange={(o) => !o && answer(false)}>
      <AlertDialogContent className="sm:max-w-[400px]">
        <AlertDialogHeader>
          <AlertDialogTitle>{c?.title}</AlertDialogTitle>
          <AlertDialogDescription className="text-foreground">{c?.body}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="rounded-b-lg">
          <AlertDialogCancel onClick={() => answer(false)}>Cancel</AlertDialogCancel>
          <AlertDialogAction variant={c?.destructive ? "destructive" : "default"} onClick={() => answer(true)}>
            {c?.action}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
