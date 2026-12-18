import { useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Spinner } from "@/components/ui/spinner"
import { isNative } from "@/lib/native"
import { baseName } from "@/lib/signature"
import { useLast } from "@/lib/use-last"
import { useApp } from "@/state/store"

/** Asks for a protected PDF's password. A wrong one says so and the dialog stays open. */
export function PasswordDialog() {
  const live = useApp((s) => s.password)
  // Keep the words while the dialog animates closed.
  const ask = useLast(live)
  const [value, setValue] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  // A new file asking starts empty.
  const [asking, setAsking] = useState(live)
  if (live && live !== asking) {
    setAsking(live)
    setValue("")
    setError(null)
    setBusy(false)
  }

  const submit = async () => {
    if (!live || busy || !value) return
    setBusy(true)
    setError(null)
    const problem = await live.submit(value)
    setBusy(false)
    if (problem) {
      setError(problem)
      requestAnimationFrame(() => input.current?.select())
    }
  }

  return (
    <Dialog open={!!live} onOpenChange={(o) => !o && !busy && live?.cancel()}>
      <DialogContent showCloseButton={false} className="sm:max-w-[380px]" initialFocus={input}>
        <form
          className="contents"
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <DialogHeader>
            <DialogTitle>Unlock {ask ? baseName(ask.name) : ""}</DialogTitle>
            <DialogDescription>
              {isNative ? "Smart Sign keeps an unlocked copy on this Mac." : "The password is used in this window only."}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <Label htmlFor="pdf-password">Password</Label>
            <Input
              ref={input}
              id="pdf-password"
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={value}
              aria-invalid={error ? true : undefined}
              aria-describedby="pdf-password-error"
              onChange={(e) => {
                setValue(e.target.value)
                if (error) setError(null)
              }}
            />
            {/* The line is always there, so a message never moves the buttons. */}
            <p id="pdf-password-error" role="alert" className="min-h-4 text-xs leading-4 text-destructive">
              {error}
            </p>
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={busy} onClick={() => live?.cancel()}>
              Cancel
            </Button>
            <Button type="submit" className="w-[88px]" disabled={!value || busy} aria-busy={busy}>
              {busy ? <Spinner /> : "Unlock"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
