import { toast } from "sonner"
import { blankSet, save } from "@/lib/persist"
import { inInk } from "@/lib/signature"
import type { Img, Ink, ShapeStyle, SigSet, Slot, TextStyle } from "@/lib/types"
import { activeSet, activeTab, getState, setState, type DrawTarget } from "./store"
import { setMode, updateAnno } from "./docs"

function persistSets(sets: SigSet[]) {
  setState({ sets })
  save("sigSets", sets)
}

export function selectSet(id: string) {
  if (id === getState().activeSetId) return
  setState({ activeSetId: id })
  save("activeSet", id)
}

export function patchActiveSet(patch: Partial<SigSet>) {
  const id = getState().activeSetId
  persistSets(getState().sets.map((s) => (s.id === id ? { ...s, ...patch } : s)))
}

/** Opens the set dialog for a set, or for a new one when id is null. */
export function openSetDialog(id: string | null, focus?: "name" | "details") {
  const s = getState()
  const base = id ? s.sets.find((x) => x.id === id) : null
  const draft: SigSet = base
    ? { ...base, details: base.details.map((d) => ({ ...d })), style: { ...base.style } }
    : blankSet(`Set ${s.sets.length + 1}`, activeSet())
  setState({ setDialog: { id, focus: focus || (id ? undefined : "name") }, draft })
}

/** Someone else signs this document: their signature is drawn, placed, and kept in no set. */
export function someoneElseSigns() {
  if (!activeTab()) {
    toast("Open a PDF first.")
    return
  }
  setState({ draw: { slot: "signature", into: "guest" } })
}

export function closeSetDialog() {
  setState({ setDialog: null })
}

export function updateDraft(patch: Partial<SigSet>) {
  setState((s) => ({ draft: s.draft ? { ...s.draft, ...patch } : null }))
}

export function saveDraft() {
  const s = getState()
  const d = s.draft
  if (!d || !s.setDialog) return
  const name = d.name.trim().slice(0, 40)
  if (!name) return
  const clean: SigSet = {
    ...d,
    name,
    details: d.details.map((x) => ({ key: x.key.trim(), value: x.value.trim() })).filter((x) => x.key || x.value),
  }
  if (s.setDialog.id) {
    persistSets(s.sets.map((x) => (x.id === clean.id ? clean : x)))
    toast(`Saved ${name}.`)
  } else {
    persistSets([...s.sets, clean])
    selectSet(clean.id)
    toast(`${name} added.`)
  }
  setState({ setDialog: null })
}

export function deleteSet(id: string) {
  const s = getState()
  if (s.sets.length < 2) return
  const index = s.sets.findIndex((x) => x.id === id)
  if (index < 0) return
  const removed = s.sets[index]
  const wasActive = s.activeSetId === id
  persistSets(s.sets.filter((x) => x.id !== id))
  if (wasActive) selectSet(getState().sets[0].id)
  setState({ setDialog: null })
  toast(`${removed.name} deleted.`, {
    action: {
      label: "Undo",
      onClick: () => {
        const sets = [...getState().sets]
        sets.splice(Math.min(index, sets.length), 0, removed)
        persistSets(sets)
        if (wasActive) selectSet(removed.id)
      },
    },
  })
}

/**
 * Puts a drawn or imported image into the set in use, or into the set dialog's draft. With an ink,
 * that becomes the set's ink and the other slot is recoloured to match: one ink per set.
 */
export async function setSlot(target: DrawTarget, img: Img | null, ink?: Ink) {
  if (target.into === "guest") {
    // Someone else's signature is never kept in a set: it is ready to place, and lives on in what is placed.
    if (img) setMode({ id: "sig:guest", type: "sig", slot: "signature", img })
    return
  }
  const other: Slot = target.slot === "signature" ? "initials" : "signature"
  const holder = target.into === "draft" ? getState().draft : activeSet()
  if (!holder) return
  // A picture dropped on a tile takes the set's ink, unless the set keeps imports as they came.
  if (img && !ink && img.raw && holder.ink && holder.ink !== "imported") img = await inInk(img, holder.ink)
  const patch: Partial<SigSet> = { [target.slot]: img }
  if (img && ink) {
    patch.ink = ink
    const was = holder.ink ?? "navy"
    const keep = holder[other]
    if (keep && ink !== was) patch[other] = await inInk(keep, ink)
  }
  if (target.into === "draft") {
    setState((s) => ({ draft: s.draft && s.draft.id === holder.id ? { ...s.draft, ...patch } : s.draft }))
    return
  }
  persistSets(getState().sets.map((s) => (s.id === holder.id ? { ...s, ...patch } : s)))
  const what = target.slot === "initials" ? "Initials" : "Signature"
  toast(img ? `${what} saved.` : `${what} removed.`)
}

/**
 * Text style controls change the selected text (or a mark's colour) when something is selected,
 * and otherwise the style of the set in use.
 */
export function changeStyle(patch: Partial<TextStyle>) {
  const s = getState()
  const tab = activeTab(s)
  const a = tab && s.selected != null ? tab.annos.find((x) => x.id === s.selected) : null
  if (a && a.type === "text") {
    updateAnno(a.id, patch, "style:" + a.id)
    return
  }
  if (a && (a.type === "mark" || a.type === "shape" || a.type === "stamp") && patch.color) {
    updateAnno(a.id, { color: patch.color }, "style:" + a.id)
    return
  }
  patchActiveSet({ style: { ...activeSet(s).style, ...patch } })
}

/** Line width and fill change the selected shape, and the style of new shapes. */
export function changeShapeStyle(patch: Partial<ShapeStyle>) {
  const s = getState()
  const tab = activeTab(s)
  const a = tab && s.selected != null ? tab.annos.find((x) => x.id === s.selected) : null
  if (a && a.type === "shape") updateAnno(a.id, patch.fill != null && (a.kind === "line" || a.kind === "arrow") ? { ...patch, fill: false } : patch, "shape:" + a.id)
  const next = { ...s.shapeStyle, ...patch }
  setState({ shapeStyle: next })
  save("shapeStyle", next)
}
