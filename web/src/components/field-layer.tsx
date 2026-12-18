import { CheckIcon } from "@phosphor-icons/react"
import { useEffect, useState } from "react"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { fieldsNow, fieldsOf, fillable, hiddenFields, onField, showHidden, type Field } from "@/lib/fields"
import { annoHeight, annoWidth } from "@/lib/pdf"
import type { PageRenderer } from "@/lib/renderer"
import type { Any, PageInfo, Tab } from "@/lib/types"
import { clickField, pickChoice } from "@/state/docs"
import { activeTab, getState, setState, useApp } from "@/state/store"

const boxOf = (a: Tab["annos"][number]) => ({ page: a.page, x0: a.x, y0: a.y, x1: a.x + annoWidth(a), y1: a.y + annoHeight(a) })

/** A document's form fields, once read. */
function useFields(pages: PageInfo[] | undefined, doc: Any): Field[] {
  const [fields, setFields] = useState<Field[]>(() => (pages && fieldsNow(pages)?.fields) || [])
  useEffect(() => {
    if (!pages) return
    let live = true
    fieldsOf(pages, doc).then(
      (r) => live && setFields(r.fields),
      () => {}
    )
    return () => {
      live = false
    }
  }, [pages, doc])
  return fields
}

/**
 * Keeps pdf.js drawing each filled field without its old value, and draws the pages again when
 * that changes: a value replaced by an item, or a tick taken off, never shows under the new one.
 */
export function useFieldValues(tab: Tab, renderer: PageRenderer) {
  const fields = useFields(tab.pages, tab.doc)
  const { doc, annos, cleared } = tab
  useEffect(() => {
    if (!fields.length) return
    const pages = showHidden(doc, fields, hiddenFields(fields, annos.map(boxOf), cleared))
    if (pages.length) renderer.redraw(pages)
  }, [fields, doc, annos, cleared, renderer])
}

const pct = (n: number, of: number) => `${(100 * n) / of}%`

function spotStyle(f: Field, p: PageInfo): React.CSSProperties {
  return { left: pct(f.x0, p.w), top: pct(f.y0, p.h), width: pct(f.x1 - f.x0, p.w), height: pct(f.y1 - f.y0, p.h) }
}

function describe(f: Field) {
  const what = f.tip || f.name.split(".").pop()!.replace(/\[\d+\]/g, "")
  if (f.kind === "check" || f.kind === "radio") return `Tick ${what}`
  if (f.kind === "choice") return `Choose ${what}`
  if (f.kind === "signature") return `Sign ${what}`
  return `Fill ${what}`
}

/** A list or dropdown field: a click shows its options, and the pick becomes text in the field. */
function ChoiceSpot({ f, p }: { f: Field; p: PageInfo }) {
  const [open, setOpen] = useState(false)
  const current = useApp((s) => {
    const t = activeTab(s)
    const a = t?.annos.find((x) => x.type === "text" && x.page === f.page && onField(f, boxOf(x)))
    return a?.type === "text" ? a.text : null
  })
  const cleared = useApp((s) => activeTab(s)?.cleared)
  const shown = current ?? (cleared?.includes(f.name) ? "" : f.value)
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger
        render={
          <div
            className="field-spot"
            data-kind={f.kind}
            data-open={open ? "" : undefined}
            style={spotStyle(f, p)}
            aria-label={describe(f)}
            onPointerDown={(e) => {
              e.stopPropagation()
              if (getState().pdfImage) setState({ pdfImage: null })
            }}
            onDoubleClick={(e) => e.stopPropagation()}
          />
        }
      />
      <DropdownMenuContent className="w-auto min-w-(--anchor-width)">
        {f.options.map((o) => (
          <DropdownMenuItem
            key={o.value}
            onClick={() => {
              const t = activeTab()
              if (t) pickChoice(t.id, f, o.label)
            }}
          >
            <span className="flex-1">{o.label}</span>
            {o.label === shown ? <CheckIcon className="ml-3" /> : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * The page's form fields, as places to click: a text field starts text inside it, a checkbox or
 * radio option ticks, a list shows its options, a signature field takes the signature. They sit
 * under the items, so an item on a field is still picked up by a click on the item.
 */
export function FieldSpots({ i, p }: { i: number; p: PageInfo }) {
  const pages = useApp((s) => activeTab(s)?.pages)
  const doc = useApp((s) => activeTab(s)?.doc)
  const fields = useFields(pages, doc)
  const here = fields.filter((f) => f.page === i && fillable(f) && (f.kind !== "choice" || f.options.length))
  if (!here.length) return null
  return (
    <div className="field-spots">
      {here.map((f) =>
        f.kind === "choice" ? (
          <ChoiceSpot key={f.id} f={f} p={p} />
        ) : (
          <div
            key={f.id}
            className="field-spot"
            data-kind={f.kind}
            role="button"
            aria-label={describe(f)}
            style={spotStyle(f, p)}
            onPointerDown={(e) => {
              if (e.button !== 0 || getState().mode) return
              // The field takes the click: no text selection, no new text from a double click.
              e.stopPropagation()
              e.preventDefault()
              if (getState().pdfImage) setState({ pdfImage: null })
              const t = activeTab()
              if (t) clickField(t.id, f)
            }}
            onDoubleClick={(e) => e.stopPropagation()}
          />
        )
      )}
    </div>
  )
}
