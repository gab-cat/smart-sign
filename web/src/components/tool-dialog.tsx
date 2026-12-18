import { ArrowDownIcon, ArrowUpIcon, FileTextIcon, PlusIcon, XIcon } from "@phosphor-icons/react"
import { useEffect, useMemo, useRef, useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { Tip } from "@/components/tip"
import { b64ToBytes, callNative, isNative, reveal, saveFile, saveFiles, bytesToB64, type NativeFile } from "@/lib/native"
import { asPdfBytes, combinePdfs, imageToPdf, isImageName, openPdf, pageImage, parseRanges, repackPdf, splitPdf } from "@/lib/pdf"
import { CONVERT } from "@/lib/tools"
import { baseName, docName } from "@/lib/signature"
import type { Tab } from "@/lib/types"
import { useBusy } from "@/lib/use-busy"
import { useLast } from "@/lib/use-last"
import { cn } from "@/lib/utils"
import { openMade, pickFiles, rangeLabel } from "@/state/docs"
import { getState, setState, useApp } from "@/state/store"
import { finalBytes, finalPages, formatBytes, outBase } from "@/state/tools"

const close = () => setState({ tool: null })

function Choice({ value, label, children }: { value: string; label: string; children?: React.ReactNode }) {
  return (
    <Label className="flex cursor-default items-center gap-2.5 rounded-md border bg-card px-3 py-2 font-normal transition-colors hover:bg-accent has-data-[checked]:border-brand has-data-[checked]:bg-brand-soft">
      <RadioGroupItem value={value} />
      <span className="flex-1">{label}</span>
      {children}
    </Label>
  )
}

function Busy({ busy, label, idle }: { busy: boolean; label: string; idle: string }) {
  return (
    <>
      {busy ? <Spinner /> : null}
      {busy ? label : idle}
    </>
  )
}

// ---------- Combine ----------
type Part = { id: number; name: string; pages: number; bytes?: Uint8Array; tabId?: string }
let partId = 1

function CombineTool() {
  const tabs = useApp((s) => s.tabs)
  const [parts, setParts] = useState<Part[]>(() => {
    const t = getState().tabs.find((x) => x.id === getState().activeTabId)
    return t ? [{ id: partId++, name: t.name, pages: t.pages.length, tabId: t.id }] : []
  })
  const [busy, setBusy] = useState(false)
  const [adding, adder] = useBusy()

  const add = async () => {
    const files = await pickFiles().catch(() => [])
    const next: Part[] = []
    for (const f of files) {
      try {
        const conv = await asPdfBytes(f.bytes, f.name)
        const { doc } = await openPdf(conv.bytes)
        next.push({ id: partId++, name: f.name, pages: doc.numPages, bytes: conv.bytes })
        // The next file opens on the same worker, which must be done with this one first.
        await doc.destroy()
      } catch {
        toast.error(`Could not read ${f.name}.`)
      }
    }
    setParts((p) => [...p, ...next])
  }
  const move = (i: number, d: number) =>
    setParts((p) => {
      const n = [...p]
      const [x] = n.splice(i, 1)
      n.splice(i + d, 0, x)
      return n
    })

  const combine = async () => {
    setBusy(true)
    try {
      const list: Uint8Array[] = []
      for (const p of parts) {
        const tab = p.tabId ? tabs.find((t) => t.id === p.tabId) : null
        list.push(tab ? await finalBytes(tab) : p.bytes!)
      }
      const bytes = await combinePdfs(list)
      close()
      await openMade([{ bytes, name: `${baseName(parts[0].name)} combined.pdf` }])
      toast(`Combined ${parts.length} files. Review, then export.`)
    } catch (err) {
      console.error(err)
      toast.error("Could not combine these files.")
    } finally {
      setBusy(false)
    }
  }
  const total = parts.reduce((n, p) => n + p.pages, 0)

  return (
    <>
      <DialogHeader>
        <DialogTitle>Combine PDFs</DialogTitle>
        <DialogDescription className="text-foreground">Files are joined in this order.</DialogDescription>
      </DialogHeader>
      <div className="flex max-h-[46vh] flex-col gap-1.5 overflow-y-auto">
        {parts.map((p, i) => (
          <div key={p.id} style={{ "--i": i } as React.CSSProperties} className="enter flex h-10 items-center gap-2.5 rounded-md border bg-card pr-1 pl-3">
            <FileTextIcon className="size-4 shrink-0" />
            <span className="min-w-0 flex-1 truncate">{p.name}</span>
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
              {p.pages} {p.pages === 1 ? "page" : "pages"}
            </span>
            <Tip label="Move up">
              <Button variant="ghost" size="icon-xs" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}>
                <ArrowUpIcon />
              </Button>
            </Tip>
            <Tip label="Move down">
              <Button variant="ghost" size="icon-xs" aria-label="Move down" disabled={i === parts.length - 1} onClick={() => move(i, 1)}>
                <ArrowDownIcon />
              </Button>
            </Tip>
            <Tip label="Remove">
              <Button variant="ghost" size="icon-xs" aria-label={`Remove ${p.name}`} onClick={() => setParts((x) => x.filter((y) => y.id !== p.id))}>
                <XIcon />
              </Button>
            </Tip>
          </div>
        ))}
        <Button variant="outline" className="h-10 justify-start gap-2.5 border-dashed px-3" disabled={adding} aria-busy={adding} data-panel="open" onClick={() => adder(add)}>
          {adding ? <Spinner /> : <PlusIcon />}
          Add files
        </Button>
      </div>
      <DialogFooter>
        {parts.length ? <span className="mr-auto text-xs tabular-nums">{total} pages in all</span> : null}
        <Button variant="outline" onClick={close}>
          Cancel
        </Button>
        <Button disabled={parts.length < 2 || busy} onClick={combine}>
          <Busy busy={busy} label="Combining" idle="Combine" />
        </Button>
      </DialogFooter>
    </>
  )
}

// ---------- Convert ----------
function ConvertTool() {
  const [mode, setMode] = useState("each")
  const [busy, setBusy] = useState(false)

  const run = async () => {
    setBusy(true)
    try {
      let made: { bytes: Uint8Array; name: string }[] = []
      if (isNative) {
        const r = await callNative<{ files: NativeFile[]; failed: string[] } | null>("convert", { types: CONVERT.extensions })
        if (!r) return
        made = r.files.map((f) => ({ bytes: b64ToBytes(f.data), name: f.name }))
        for (const name of r.failed || []) toast.error(`Could not convert ${name}.`)
      } else {
        const files = await pickFiles({ kinds: ["image"] })
        for (const f of files) {
          if (!isImageName(f.name)) continue
          made.push({ bytes: await imageToPdf(f.bytes, /\.png$/i.test(f.name)), name: f.name.replace(/\.[^.]+$/, "") + ".pdf" })
        }
      }
      if (!made.length) return
      if (mode === "one" && made.length > 1) {
        made = [{ bytes: await combinePdfs(made.map((m) => m.bytes)), name: `${baseName(made[0].name)} and ${made.length - 1} more.pdf` }]
      }
      close()
      await openMade(made)
      toast(made.length === 1 ? "Converted. Review, then export." : `Converted ${made.length} files. Review, then export.`)
    } catch (err) {
      console.error(err)
      toast.error("Could not convert these files.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Convert to PDF</DialogTitle>
        <DialogDescription className="text-foreground">
          {CONVERT.detail}
        </DialogDescription>
      </DialogHeader>
      <RadioGroup value={mode} onValueChange={(v) => setMode(String(v))} className="gap-1.5">
        <Choice value="each" label="One PDF for each file" />
        <Choice value="one" label="One PDF with every file" />
      </RadioGroup>
      <DialogFooter>
        <Button variant="outline" onClick={close}>
          Cancel
        </Button>
        <Button disabled={busy} data-panel="open" onClick={run}>
          <Busy busy={busy} label="Converting" idle="Choose files…" />
        </Button>
      </DialogFooter>
    </>
  )
}

// ---------- Compress ----------
const LEVELS = [
  { id: "small", label: "Smallest file", about: "Images at 100 dpi" },
  { id: "balanced", label: "Balanced", about: "Images at 150 dpi" },
  { id: "high", label: "Sharper images", about: "Images at 220 dpi" },
]

function CompressTool({ tab }: { tab: Tab }) {
  const [level, setLevel] = useState("balanced")
  const [source, setSource] = useState<Uint8Array | null>(null)
  const [result, setResult] = useState<{ level: string; bytes: Uint8Array } | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const working = !!source && result?.level !== level && failed !== level
  const run = useRef(0)

  useEffect(() => {
    finalBytes(tab).then(setSource, () => toast.error("Could not read this PDF."))
  }, [tab])

  useEffect(() => {
    if (!source) return
    const id = ++run.current
    ;(async () => {
      try {
        let bytes: Uint8Array
        if (isNative) {
          const r = await callNative<{ data?: string; error?: string }>("compress", { data: bytesToB64(source), level })
          if (!r?.data) throw new Error(r?.error || "No result")
          bytes = b64ToBytes(r.data)
        } else {
          bytes = await repackPdf(source)
        }
        if (id === run.current) setResult({ level, bytes })
      } catch (err) {
        console.error(err)
        if (id === run.current) {
          setFailed(level)
          toast.error("Could not compress this PDF.")
        }
      }
    })()
  }, [source, level])

  const smaller = !working && result?.level === level && source && result.bytes.length < source.length * 0.97
  const save = async () => {
    if (!result) return
    setSaving(true)
    try {
      const r = await saveFile(result.bytes, `${outBase(tab)}-compressed.pdf`, tab.dir)
      if (!r) return
      close()
      toast(`Saved ${r.name}.`, r.path ? { action: { label: "Show in Finder", onClick: () => reveal(r.path) } } : undefined)
    } catch (err) {
      toast.error("Could not save. " + ((err as Error)?.message || ""))
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Compress</DialogTitle>
        <DialogDescription className="text-foreground">Saves a smaller copy of {docName(tab)}. Text stays sharp; images are made smaller.</DialogDescription>
      </DialogHeader>
      <RadioGroup value={level} onValueChange={(v) => setLevel(String(v))} className="gap-1.5" disabled={!isNative}>
        {LEVELS.map((l) => (
          <Choice key={l.id} value={l.id} label={l.label}>
            <span className="text-xs text-muted-foreground">{l.about}</span>
          </Choice>
        ))}
      </RadioGroup>
      <div className="flex h-9 items-center gap-2 rounded-md bg-muted/60 px-3 tabular-nums">
        {working || !source ? (
          <>
            <Spinner className="size-3.5" />
            Measuring
          </>
        ) : smaller ? (
          <span className="enter-fade">
            {formatBytes(source.length)} → <span className="font-semibold">{formatBytes(result!.bytes.length)}</span>{" "}
            ({Math.round((1 - result!.bytes.length / source.length) * 100)}% smaller)
          </span>
        ) : (
          <span className="enter-fade">{source ? `${formatBytes(source.length)}. This PDF is already about as small as this setting makes it.` : ""}</span>
        )}
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={close}>
          Cancel
        </Button>
        <Button disabled={!smaller || working || saving} data-panel="save" onClick={save}>
          <Busy busy={saving} label="Saving" idle="Save copy…" />
        </Button>
      </DialogFooter>
    </>
  )
}

// ---------- Split ----------
function SplitTool({ tab }: { tab: Tab }) {
  const count = tab.pages.length
  const [mode, setMode] = useState("every")
  const [n, setN] = useState("2")
  const [ranges, setRanges] = useState(() => {
    const half = Math.ceil(count / 2)
    const span = (a: number, b: number) => (a === b ? `${a}` : `${a}-${b}`)
    return count > 1 ? `${span(1, half)}, ${span(half + 1, count)}` : "1"
  })
  const [busy, setBusy] = useState(false)

  const groups = useMemo((): number[][] | string => {
    if (mode === "every") return Array.from({ length: count }, (_, i) => [i])
    if (mode === "chunks") {
      const k = Math.floor(+n)
      if (!(k >= 1)) return "Type a number of pages."
      const out: number[][] = []
      for (let i = 0; i < count; i += k) out.push(Array.from({ length: Math.min(k, count - i) }, (_, j) => i + j))
      return out
    }
    return parseRanges(ranges, count)
  }, [mode, n, ranges, count])

  const run = async () => {
    if (typeof groups === "string") return
    setBusy(true)
    try {
      const base = outBase(tab)
      const pad = String(count).length
      // The folder is asked for first; the files are made only once there is somewhere to put them.
      const r = await saveFiles(
        async () => {
          const made = await splitPdf(await finalBytes(tab), groups)
          return groups.map((g, k) => {
            const label = g.length === 1 ? `page ${String(g[0] + 1).padStart(pad, "0")}` : `pages ${rangeLabel(g)}`
            return { name: `${base} ${label}.pdf`, bytes: made[k] }
          })
        },
        tab.dir,
        groups.length
      )
      if (!r) return
      close()
      toast(`Saved ${r.count} ${r.count === 1 ? "file" : "files"}.`, r.dir ? { action: { label: "Show in Finder", onClick: () => reveal(r.dir) } } : undefined)
    } catch (err) {
      console.error(err)
      toast.error("Could not split this PDF.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Split</DialogTitle>
        <DialogDescription className="text-foreground">
          {docName(tab)} has {count} {count === 1 ? "page" : "pages"}. The new files go into a folder you choose.
        </DialogDescription>
      </DialogHeader>
      <RadioGroup value={mode} onValueChange={(v) => setMode(String(v))} className="gap-1.5">
        <Choice value="every" label="A file for every page" />
        <Choice value="chunks" label="A file for every">
          <Input
            aria-label="Pages in each file"
            type="number"
            min={1}
            max={count}
            value={n}
            onFocus={() => setMode("chunks")}
            onChange={(e) => setN(e.target.value)}
            className="h-7 w-16 tabular-nums"
          />
          <span>pages</span>
        </Choice>
        <Choice value="ranges" label="Pages">
          <Input
            aria-label="Page ranges"
            value={ranges}
            placeholder="1-3, 4-6"
            onFocus={() => setMode("ranges")}
            onChange={(e) => setRanges(e.target.value)}
            className="h-7 w-40"
          />
        </Choice>
      </RadioGroup>
      <p className={cn("h-5 text-sm", typeof groups === "string" && "text-destructive")}>
        {typeof groups === "string" ? groups : `Makes ${groups.length} ${groups.length === 1 ? "file" : "files"}.`}
      </p>
      <DialogFooter>
        <Button variant="outline" onClick={close}>
          Cancel
        </Button>
        <Button disabled={typeof groups === "string" || busy} data-panel="open" onClick={run}>
          <Busy busy={busy} label="Splitting" idle="Split…" />
        </Button>
      </DialogFooter>
    </>
  )
}

// ---------- Images ----------
function ImagesTool({ tab }: { tab: Tab }) {
  const pageSel = useApp((s) => s.pageSel)
  const [format, setFormat] = useState<"png" | "jpeg">("png")
  const [dpi, setDpi] = useState("150")
  const [which, setWhich] = useState(pageSel.length ? "selected" : "all")
  const [progress, setProgress] = useState<string | null>(null)

  const run = async () => {
    const indices = which === "selected" && pageSel.length ? [...pageSel].sort((a, b) => a - b) : tab.pages.map((_, i) => i)
    setProgress("Saving")
    let done = () => {}
    try {
      const base = outBase(tab)
      const pad = String(tab.pages.length).length
      // The folder is asked for first; pages are drawn only once there is somewhere to put them.
      const r = await saveFiles(
        async () => {
          setProgress("Preparing")
          const final = await finalPages(tab)
          done = final.done
          const files = []
          for (let k = 0; k < indices.length; k++) {
            setProgress(`Page ${k + 1} of ${indices.length}`)
            const i = indices[k]
            files.push({ name: `${base} page ${String(i + 1).padStart(pad, "0")}.${format === "png" ? "png" : "jpg"}`, bytes: await pageImage(final.pages[i], +dpi, format) })
          }
          setProgress("Saving")
          return files
        },
        tab.dir,
        indices.length
      )
      if (!r) return
      close()
      toast(`Saved ${r.count} ${r.count === 1 ? "image" : "images"}.`, r.dir ? { action: { label: "Show in Finder", onClick: () => reveal(r.dir) } } : undefined)
    } catch (err) {
      console.error(err)
      toast.error("Could not save the images.")
    } finally {
      done()
      setProgress(null)
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>PDF to images</DialogTitle>
        <DialogDescription className="text-foreground">Saves pages of {docName(tab)} as images, into a folder you choose.</DialogDescription>
      </DialogHeader>
      <div className="grid grid-cols-[88px_1fr] items-center gap-x-3 gap-y-3">
        <Label>Format</Label>
        <RadioGroup value={format} onValueChange={(v) => setFormat(v as "png" | "jpeg")} className="flex gap-1.5">
          <Choice value="png" label="PNG" />
          <Choice value="jpeg" label="JPEG" />
        </RadioGroup>
        <Label>Resolution</Label>
        <Select
          value={dpi}
          items={[
            { value: "72", label: "72 dpi, for screens" },
            { value: "150", label: "150 dpi, good for most uses" },
            { value: "300", label: "300 dpi, for printing" },
          ]}
          onValueChange={(v) => v && setDpi(String(v))}
        >
          <SelectTrigger className="h-8 w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="72">72 dpi, for screens</SelectItem>
            <SelectItem value="150">150 dpi, good for most uses</SelectItem>
            <SelectItem value="300">300 dpi, for printing</SelectItem>
          </SelectContent>
        </Select>
        {pageSel.length ? (
          <>
            <Label>Pages</Label>
            <RadioGroup value={which} onValueChange={(v) => setWhich(String(v))} className="flex gap-1.5">
              <Choice value="all" label={`All ${tab.pages.length}`} />
              <Choice value="selected" label={`${pageSel.length} selected`} />
            </RadioGroup>
          </>
        ) : null}
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={close}>
          Cancel
        </Button>
        <Button disabled={!!progress} data-panel="open" onClick={run} className="min-w-28">
          <Busy busy={!!progress} label={progress || ""} idle="Save images…" />
        </Button>
      </DialogFooter>
    </>
  )
}

export function ToolDialog() {
  const tool = useApp((s) => s.tool)
  const tab = useApp((s) => s.tabs.find((t) => t.id === s.tool?.tabId) || null)
  // Keep the last content while the dialog animates closed.
  const shownTool = useLast(tool)
  const shownTab = useLast(tab)
  const shown = { tool: shownTool, tab: shownTab }
  const needsTab = shown.tool && shown.tool.id !== "combine" && shown.tool.id !== "convert"
  return (
    <Dialog open={!!tool && (!needsTab || !!tab)} onOpenChange={(o) => !o && close()}>
      <DialogContent className="gap-4 sm:max-w-[460px]">
        {shown.tool?.id === "combine" ? <CombineTool /> : null}
        {shown.tool?.id === "convert" ? <ConvertTool /> : null}
        {shown.tool?.id === "compress" && shown.tab ? <CompressTool tab={shown.tab} /> : null}
        {shown.tool?.id === "split" && shown.tab ? <SplitTool tab={shown.tab} /> : null}
        {shown.tool?.id === "images" && shown.tab ? <ImagesTool tab={shown.tab} /> : null}
      </DialogContent>
    </Dialog>
  )
}
