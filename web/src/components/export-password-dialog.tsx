import { EyeIcon, EyeSlashIcon } from "@phosphor-icons/react"
import { useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Spinner } from "@/components/ui/spinner"
import { Tip } from "@/components/tip"
import { exportProtected } from "@/state/docs"
import { setState, useApp } from "@/state/store"

/**
 * Export with a password: takes the password, then asks where to save. The password lives in this dialog
 * while it is open and goes when it closes; it is never stored.
 */
export function ExportPasswordDialog() {
  const tabId = useApp((s) => s.exportPassword)
  const [value, setValue] = useState("")
  const [shown, setShown] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  // Each time it opens, it starts empty and hidden.
  const [asking, setAsking] = useState(tabId)
  if (tabId !== asking) {
    setAsking(tabId)
    setValue("")
    setShown(false)
    setError(null)
    setBusy(false)
  }

  const close = () => {
    setValue("")
    setState({ exportPassword: null })
  }

  const submit = async () => {
    if (!tabId || busy || !value) return
    setBusy(true)
    setError(null)
    const r = await exportProtected(tabId, value)
    setBusy(false)
    if (r === "done") close()
    else if (r !== "cancelled") setError(r)
  }

  return (
    <Dialog open={!!tabId} onOpenChange={(o) => !o && !busy && close()}>
      <DialogContent showCloseButton={false} className="sm:max-w-[380px]" initialFocus={input}>
        <form
          className="contents"
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <DialogHeader>
            <DialogTitle>Export with a password</DialogTitle>
            <DialogDescription>The PDF opens only with this password.</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <Label htmlFor="export-password">Password</Label>
            <div className="relative">
              <Input
                ref={input}
                id="export-password"
                type={shown ? "text" : "password"}
                autoComplete="new-password"
                spellCheck={false}
                autoCapitalize="off"
                autoCorrect="off"
                value={value}
                aria-invalid={error ? true : undefined}
                aria-describedby="export-password-note export-password-error"
                onChange={(e) => {
                  setValue(e.target.value)
                  if (error) setError(null)
                }}
                className="pr-9"
              />
              <Tip label={shown ? "Hide password" : "Show password"}>
                <button
                  type="button"
                  aria-label={shown ? "Hide password" : "Show password"}
                  aria-pressed={shown}
                  onClick={() => {
                    setShown((v) => !v)
                    input.current?.focus()
                  }}
                  className="absolute top-1/2 right-1 grid size-6 -translate-y-1/2 place-items-center rounded-md outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring active:bg-press [&_svg]:size-4"
                >
                  {shown ? <EyeSlashIcon /> : <EyeIcon />}
                </button>
              </Tip>
            </div>
            <p id="export-password-note">Smart Sign doesn’t keep it, so a forgotten password can’t be recovered.</p>
            {/* The line is always there, so a message never moves the buttons. */}
            <p id="export-password-error" role="alert" className="min-h-4 text-xs leading-4 text-destructive">
              {error}
            </p>
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={busy} onClick={close}>
              Cancel
            </Button>
            <Button type="submit" data-panel="save" className="w-[96px]" disabled={!value || busy} aria-busy={busy}>
              {busy ? <Spinner /> : "Export…"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
