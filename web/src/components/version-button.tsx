import { CheckIcon, ExternalLinkIcon, RefreshCwIcon, RotateCwIcon } from "lucide-react"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Spinner } from "@/components/ui/spinner"
import { Tip } from "@/components/tip"
import { callNative } from "@/lib/native"
import { setState, useApp } from "@/state/store"

type Check =
  | { s: "idle" }
  | { s: "checking" }
  | { s: "latest" }
  | { s: "manual"; version: string }
  | { s: "error"; message: string }

type Reply = { status: "upToDate" | "ready" | "manual" | "error"; version?: string; error?: string }

/** The app's version. Opening it checks for a newer one and offers to restart into it. */
export function VersionButton() {
  const info = useApp((s) => s.appInfo)
  const ready = useApp((s) => s.updateVersion)
  const [check, setCheck] = useState<Check>({ s: "idle" })
  const [restarting, setRestarting] = useState(false)
  if (!info) return null

  async function run() {
    setCheck({ s: "checking" })
    try {
      const r = await callNative<Reply>("checkUpdates")
      if (r.status === "ready" && r.version) {
        setState({ updateVersion: r.version })
        setCheck({ s: "idle" })
      } else if (r.status === "manual" && r.version) setCheck({ s: "manual", version: r.version })
      else if (r.status === "upToDate") setCheck({ s: "latest" })
      else setCheck({ s: "error", message: r.error || "" })
    } catch (err) {
      setCheck({ s: "error", message: (err as Error)?.message || "" })
    }
  }

  async function restart() {
    setRestarting(true)
    // The app asks about unsaved changes first. If it is still running afterwards, nothing happened.
    await callNative("installUpdate").catch(() => {})
    setRestarting(false)
  }

  let line: React.ReactNode
  let action: React.ReactNode = null
  if (!info.updates) {
    line = "This copy doesn’t check for updates."
  } else if (ready) {
    line = `Version ${ready} is downloaded. Restart to start using it.`
    action = (
      <Button className="w-full" disabled={restarting} onClick={restart}>
        {restarting ? <Spinner /> : <RotateCwIcon />}
        {restarting ? "Restarting" : "Restart to update"}
      </Button>
    )
  } else if (check.s === "manual") {
    line = `Version ${check.version} is out. This copy can’t replace itself, so get it from the releases page.`
    action = (
      <Button variant="outline" className="w-full" onClick={() => callNative("openReleases").catch(() => {})}>
        <ExternalLinkIcon />
        Open the releases page
      </Button>
    )
  } else {
    line =
      check.s === "checking" ? (
        "Looking for a newer version…"
      ) : check.s === "latest" ? (
        <span className="inline-flex items-center gap-1.5">
          <CheckIcon className="size-3.5 text-brand" />
          This is the newest version.
        </span>
      ) : check.s === "error" ? (
        `Couldn’t check for updates. ${check.message}`.trim()
      ) : (
        "Looks for a newer version on GitHub."
      )
    action = (
      <Button variant="outline" className="w-full" disabled={check.s === "checking"} onClick={run}>
        {check.s === "checking" ? <Spinner /> : <RefreshCwIcon />}
        {check.s === "checking" ? "Checking" : check.s === "error" ? "Try again" : "Check for updates"}
      </Button>
    )
  }

  return (
    <Popover
      onOpenChange={(open) => {
        if (open && info.updates && !ready && check.s === "idle") run()
      }}
    >
      <Tip label="Version and updates" side="top">
        <PopoverTrigger
          render={<Button variant="ghost" size="sm" aria-label={`Version ${info.version}${ready ? `, ${ready} is ready` : ""}`} className="gap-1.5 px-2 tabular-nums" />}
        >
          {info.version}
          {ready ? <span aria-hidden className="size-1.5 rounded-full bg-brand" /> : null}
        </PopoverTrigger>
      </Tip>
      <PopoverContent side="top" align="start" className="w-64 gap-3 p-3">
        <div className="flex flex-col gap-1">
          <p className="font-semibold">Smart Sign {info.version}</p>
          <p aria-live="polite" className="text-sm leading-snug">
            {line}
          </p>
        </div>
        {action}
      </PopoverContent>
    </Popover>
  )
}
