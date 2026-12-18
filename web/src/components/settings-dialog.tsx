import { CheckIcon, ArrowSquareOutIcon, SealCheckIcon, InfoIcon, PlayIcon, ArrowsClockwiseIcon, ArrowClockwiseIcon } from "@phosphor-icons/react"
import { useState } from "react"
import { toast } from "sonner"
import { CleanupHint, CleanupSelect } from "@/components/cleanup-setting"
import { SkyPreview } from "@/components/night-sky"
import { placeSwitch } from "@/components/doc-toolbar"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { callNative, isNative } from "@/lib/native"
import type { Theme } from "@/lib/types"
import { cn } from "@/lib/utils"
import { setState, useApp } from "@/state/store"
import { pickSkyArt, SKY_ARTS } from "@/state/sky"
import { setSnapBlanks } from "@/state/snapping"
import { applyTheme } from "@/state/theme"

type Check =
  | { s: "idle" }
  | { s: "checking" }
  | { s: "latest" }
  | { s: "manual"; version: string }
  | { s: "error"; message: string }

type Reply = {
  status: "upToDate" | "ready" | "manual" | "error"
  version?: string
  error?: string
}

const stagger = (i: number) => ({ "--i": i }) as React.CSSProperties

export function SettingsDialog() {
  const open = useApp((s) => s.settingsOpen)
  return (
    <Dialog open={open} onOpenChange={(o) => setState({ settingsOpen: o })}>
      {/* The heading and close button stay put; the settings scroll under them in a short window. */}
      <DialogContent className="flex max-h-[86vh] flex-col gap-0 p-0 sm:max-w-[500px]">
        <DialogHeader className="shrink-0 px-5 pt-4 pb-1">
          <DialogTitle>Settings</DialogTitle>
        </DialogHeader>
        <div data-settings-body className="flex min-h-0 flex-col overflow-y-auto px-5 pb-5">
          <Section title="Appearance" i={0}>
            <ThemePicker />
            <SkyPicker />
            <SwitchPlace />
          </Section>
          <Section title="Placing" i={1}>
            <SnapSetting />
          </Section>
          <Section title="Files" i={2}>
            <Row
              id="cleanup"
              label="Remove old documents"
              hint={<CleanupHint />}
            >
              <CleanupSelect id="cleanup" />
            </Row>
          </Section>
          {isNative ? (
            <Section title="Updates" i={3}>
              <Updates />
            </Section>
          ) : null}
          {isNative ? (
            <Section title="PDFs" i={4}>
              <DefaultApp />
            </Section>
          ) : null}
          <Section title="Help" i={5}>
            <Row
              label="Welcome and tour"
              hint="Set up your signature again and see how signing works."
            >
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setState({ settingsOpen: false })
                  // Let the dialog animate out before the welcome screen comes in.
                  setTimeout(() => setState({ welcome: true }), 160)
                }}
              >
                <PlayIcon />
                Show again
              </Button>
            </Row>
            <Row
              label="About Smart Sign"
              hint="Credits, the website and the source code."
            >
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setState({ settingsOpen: false })
                  setTimeout(() => setState({ aboutOpen: true }), 160)
                }}
              >
                <InfoIcon />
                About
              </Button>
            </Row>
          </Section>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function Section({
  title,
  i,
  children,
}: {
  title: string
  i: number
  children: React.ReactNode
}) {
  return (
    <section className="flex enter flex-col pt-4" style={stagger(i)}>
      <h3 className="mb-1 text-xs font-semibold">{title}</h3>
      <div className="flex flex-col divide-y divide-border/70">{children}</div>
    </section>
  )
}

function Row({
  label,
  hint,
  children,
  id,
}: {
  label: React.ReactNode
  hint?: React.ReactNode
  children?: React.ReactNode
  id?: string
}) {
  return (
    <div className="flex min-h-12 items-center gap-4 py-2.5">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <label htmlFor={id} className="font-medium">
          {label}
        </label>
        {hint ? (
          <p aria-live="polite" className="text-[13px] leading-snug">
            {hint}
          </p>
        ) : null}
      </div>
      {children}
    </div>
  )
}

/** A tiny drawing of the app's window in each look. */
export function ThemePreview({ kind }: { kind: Theme }) {
  const half = (dark: boolean) => (
    <div
      className={cn(
        "absolute inset-0 flex gap-1 p-1",
        dark ? "bg-[#0e0f13]" : "bg-[#f4f4f5]"
      )}
    >
      <div
        className={cn(
          "flex w-5 flex-col gap-0.5 rounded-[2px] p-0.5",
          dark ? "bg-[#16181d]" : "bg-[#e9e9ec]"
        )}
      >
        <div
          className={cn(
            "h-1 rounded-full",
            dark ? "bg-[#8ea8ff]" : "bg-[#1e3a8a]"
          )}
        />
        <div
          className={cn(
            "h-1 w-3 rounded-full",
            dark ? "bg-white/20" : "bg-black/15"
          )}
        />
        <div
          className={cn(
            "h-1 w-2.5 rounded-full",
            dark ? "bg-white/20" : "bg-black/15"
          )}
        />
      </div>
      <div
        className={cn(
          "flex flex-1 items-start justify-center rounded-[2px] pt-1",
          dark ? "bg-[#1b1d23]" : "bg-white"
        )}
      >
        <div
          className={cn(
            "flex h-full w-8 flex-col gap-0.5 rounded-t-[1px] p-1",
            dark ? "bg-[#2a2d35]" : "bg-[#f6f6f7] ring-1 ring-black/5"
          )}
        >
          <div
            className={cn(
              "h-0.5 w-5 rounded-full",
              dark ? "bg-white/30" : "bg-black/20"
            )}
          />
          <div
            className={cn(
              "h-0.5 w-4 rounded-full",
              dark ? "bg-white/30" : "bg-black/20"
            )}
          />
          <div
            className={cn(
              "mt-auto mb-0.5 h-1 w-4 rounded-full",
              dark ? "bg-[#8ea8ff]/80" : "bg-[#1e3a8a]/80"
            )}
          />
        </div>
      </div>
    </div>
  )
  return (
    <div className="relative h-14 w-24 overflow-hidden rounded-md">
      {kind === "dark" ? half(true) : half(false)}
      {kind === "system" ? (
        <div className="absolute inset-0 [clip-path:polygon(60%_0,100%_0,100%_100%,40%_100%)]">
          {half(true)}
        </div>
      ) : null}
    </div>
  )
}

function ThemePicker() {
  const theme = useApp((s) => s.theme)
  const opts: [Theme, string][] = [
    ["system", "Match Mac"],
    ["light", "Light"],
    ["dark", "Dark"],
  ]
  return (
    <div role="radiogroup" aria-label="Theme" className="flex gap-3 py-2.5">
      {opts.map(([v, label]) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={theme === v}
          onClick={() => applyTheme(v, true)}
          className="group flex flex-col items-center gap-1.5 rounded-lg p-1 transition-transform duration-150 outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.97]"
        >
          <span className="rounded-lg p-0.5 ring-1 ring-border transition-[box-shadow,background-color] duration-150 group-hover:ring-foreground/25 group-aria-checked:ring-2 group-aria-checked:ring-brand">
            <ThemePreview kind={v} />
          </span>
          <span className="text-[13px] group-aria-checked:font-medium">
            {label}
          </span>
        </button>
      ))}
    </div>
  )
}

/** The picture behind the top of the sidebar: a small copy of each, as the sidebar shows it. */
function SkyPicker() {
  const art = useApp((s) => s.skyArt)
  return (
    <div className="flex flex-col gap-2 py-2.5">
      <span id="sky-art-label" className="font-medium">
        Sidebar sky
      </span>
      <div role="radiogroup" aria-labelledby="sky-art-label" className="grid grid-cols-4 gap-x-1 gap-y-1.5">
        {SKY_ARTS.map((a) => (
          <button
            key={a.id}
            type="button"
            role="radio"
            aria-checked={art === a.id}
            onClick={() => pickSkyArt(a.id)}
            className="group flex flex-col items-center gap-1.5 rounded-lg p-1 transition-transform duration-150 outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.97]"
          >
            <span className="rounded-lg p-0.5 ring-1 ring-border transition-[box-shadow,background-color] duration-150 group-hover:ring-foreground/25 group-aria-checked:ring-2 group-aria-checked:ring-brand">
              <SkyPreview art={a.id} width={96} />
            </span>
            <span className="text-[13px] group-aria-checked:font-medium">{a.name}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

/** Whether items snap into blanks. The hint says what ⌘ does either way. */
function SnapSetting() {
  const on = useApp((s) => s.snapBlanks)
  return (
    <Row
      id="snap-blanks"
      label="Snap into blanks"
      hint={
        on
          ? "Signatures, text, the date and marks move into a blank you drop them near. Hold ⌘ to place one where you let go."
          : "Everything stays where you let go. Hold ⌘ to snap one into a blank."
      }
    >
      <Switch id="snap-blanks" checked={on} onCheckedChange={(v) => setSnapBlanks(v)} />
    </Row>
  )
}

function SwitchPlace() {
  const at = useApp((s) => s.switchAt)
  return (
    <Row label="Sign and Pages switch" hint="Where it sits in the toolbar.">
      <div
        role="radiogroup"
        aria-label="Sign and Pages switch"
        className="flex rounded-lg border bg-card p-0.5"
      >
        {(["middle", "right"] as const).map((v) => (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={at === v}
            onClick={() => placeSwitch(v, null)}
            className="h-6 rounded-md px-2.5 text-[13px] transition-colors duration-150 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.97] aria-checked:bg-brand-soft aria-checked:font-medium"
          >
            {v === "middle" ? "Middle" : "Right"}
          </button>
        ))}
      </div>
    </Row>
  )
}

function Updates() {
  const info = useApp((s) => s.appInfo)
  const ready = useApp((s) => s.updateVersion)
  const [check, setCheck] = useState<Check>({ s: "idle" })
  const [restarting, setRestarting] = useState(false)
  const [savingAuto, setSavingAuto] = useState(false)
  if (!info) return null

  async function run() {
    setCheck({ s: "checking" })
    try {
      const r = await callNative<Reply>("checkUpdates")
      if (r.status === "ready" && r.version) {
        setState({ updateVersion: r.version })
        setCheck({ s: "idle" })
      } else if (r.status === "manual" && r.version)
        setCheck({ s: "manual", version: r.version })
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

  async function setAuto(on: boolean) {
    setSavingAuto(true)
    try {
      const now = await callNative<boolean>("setAutoUpdate", { on })
      setState((s) => ({
        appInfo: s.appInfo && { ...s.appInfo, autoUpdate: now },
      }))
      toast(
        now
          ? "Updates download by themselves"
          : "Updates download only when you check"
      )
    } catch {
      toast.error("Couldn’t change the update setting.")
    } finally {
      setSavingAuto(false)
    }
  }

  let hint: React.ReactNode
  let action: React.ReactNode = null
  if (!info.updates) {
    hint = "This copy doesn’t check for updates."
  } else if (ready) {
    hint = `Version ${ready} is downloaded. Restart to start using it.`
    action = (
      <Button size="sm" disabled={restarting} onClick={restart}>
        {restarting ? <Spinner /> : <ArrowClockwiseIcon />}
        {restarting ? "Restarting" : "Restart to update"}
      </Button>
    )
  } else if (check.s === "manual") {
    hint = `Version ${check.version} is out. This copy can’t replace itself.`
    action = (
      <Button
        variant="outline"
        size="sm"
        onClick={() => callNative("openReleases").catch(() => {})}
      >
        <ArrowSquareOutIcon />
        Get it
      </Button>
    )
  } else {
    hint =
      check.s === "checking" ? (
        "Looking for a newer version…"
      ) : check.s === "latest" ? (
        <span className="inline-flex items-center gap-1">
          <CheckIcon className="size-3.5 text-brand" />
          This is the newest version.
        </span>
      ) : check.s === "error" ? (
        `Couldn’t check. ${check.message}`.trim()
      ) : (
        "Updates come from GitHub."
      )
    action = (
      <Button
        variant="outline"
        size="sm"
        disabled={check.s === "checking"}
        onClick={run}
      >
        {check.s === "checking" ? <Spinner /> : <ArrowsClockwiseIcon />}
        {check.s === "checking"
          ? "Checking"
          : check.s === "error"
            ? "Try again"
            : "Check now"}
      </Button>
    )
  }

  return (
    <>
      <Row
        label={<span className="tabular-nums">Smart Sign {info.version}</span>}
        hint={hint}
      >
        {action}
      </Row>
      {info.updates ? (
        <Row
          id="auto-update"
          label="Download updates automatically"
          hint="Checks when the app opens and every few hours. You choose when to restart."
        >
          <Switch
            id="auto-update"
            checked={info.autoUpdate ?? true}
            disabled={savingAuto}
            onCheckedChange={(on) => setAuto(on)}
          />
        </Row>
      ) : null}
    </>
  )
}

function DefaultApp() {
  const isDefault = useApp((s) => s.pdfDefault)
  const [busy, setBusy] = useState(false)
  const makeDefault = async () => {
    setBusy(true)
    try {
      const r = await callNative<{ ok: boolean; error?: string }>(
        "makePdfDefault"
      )
      if (r?.ok) {
        setState({ pdfDefault: true })
        toast("PDFs now open in Smart Sign")
      } else toast.error(r?.error || "macOS kept the current app.")
    } catch {
      toast.error("Couldn’t change the app for PDFs.")
    } finally {
      setBusy(false)
    }
  }
  return (
    <Row
      label="Open PDFs with Smart Sign"
      hint={
        isDefault
          ? "Double-clicking a PDF opens it here."
          : "Double-clicking a PDF opens it in another app."
      }
    >
      {isDefault ? (
        <span className="inline-flex items-center gap-1.5 text-[13px] font-medium">
          <CheckIcon className="size-4 text-brand" />
          On
        </span>
      ) : (
        <Button
          variant="outline"
          size="sm"
          disabled={busy || isDefault === null}
          aria-busy={busy}
          onClick={makeDefault}
        >
          {busy ? <Spinner /> : <SealCheckIcon />}
          Make default
        </Button>
      )}
    </Row>
  )
}
