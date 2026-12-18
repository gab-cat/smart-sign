import { TextBIcon, TextItalicIcon, MinusIcon, PlusIcon, TextUnderlineIcon } from "@phosphor-icons/react"
import { useState } from "react"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Toggle } from "@/components/ui/toggle"
import { Tip } from "@/components/tip"
import { FONTS, SWATCHES, clamp } from "@/lib/constants"
import type { FontId, TextStyle } from "@/lib/types"
import { cn } from "@/lib/utils"

const keepFocus = (e: React.MouseEvent) => e.preventDefault()

/** Font, size, bold, italic, underline and colour. Used in the sidebar and in the set dialog. */
export function StyleControls({ value, onChange }: { value: TextStyle; onChange: (patch: Partial<TextStyle>) => void }) {
  // While typing, the field shows what was typed; otherwise it shows the size in use.
  const [typed, setTyped] = useState<string | null>(null)
  const size = typed ?? String(value.size)

  const custom = !SWATCHES.some((s) => s.color.toLowerCase() === value.color.toLowerCase())
  return (
    <div className="flex flex-col gap-2">
      <div className="flex gap-2">
        <Select
          value={value.font}
          items={FONTS.map((f) => ({ value: f.id, label: f.name }))}
          onValueChange={(v) => v && onChange({ font: v as FontId })}
        >
          <SelectTrigger aria-label="Font" className="h-8 min-w-0 flex-1">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {FONTS.map((f) => (
              <SelectItem key={f.id} value={f.id}>
                <span style={{ fontFamily: f.id === "helvetica" ? "Helvetica, Arial" : f.id === "times" ? "Times New Roman, Times" : "Courier New, Courier" }}>{f.name}</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="flex h-8 items-center rounded-lg border bg-card has-[input:focus-visible]:ring-2 has-[input:focus-visible]:ring-ring">
          <Tip label="Smaller" keys="⌘ [">
            <button
              type="button"
              aria-label="Smaller"
              disabled={value.size <= 5}
              onMouseDown={keepFocus}
              onClick={() => onChange({ size: clamp(Math.ceil(value.size) - 1, 5, 96) })}
              className="grid h-full w-7 place-items-center rounded-l-[7px] outline-none transition-colors hover:bg-accent active:bg-press focus-visible:bg-accent disabled:opacity-40 [&_svg]:size-3.5"
            >
              <MinusIcon />
            </button>
          </Tip>
          <Input
            aria-label="Font size"
            type="number"
            min={5}
            max={96}
            step={1}
            value={size}
            className="h-full w-9 rounded-none border-0 bg-transparent px-0 text-center tabular-nums shadow-none focus-visible:ring-0 dark:bg-transparent [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
            onFocus={() => setTyped(String(value.size))}
            onChange={(e) => {
              setTyped(e.target.value)
              const v = parseFloat(e.target.value)
              if (v >= 5 && v <= 96) onChange({ size: v })
            }}
            onBlur={() => {
              const v = clamp(parseFloat(size) || value.size, 5, 96)
              setTyped(null)
              if (v !== value.size) onChange({ size: v })
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur()
            }}
          />
          <Tip label="Larger" keys="⌘ ]">
            <button
              type="button"
              aria-label="Larger"
              disabled={value.size >= 96}
              onMouseDown={keepFocus}
              onClick={() => onChange({ size: clamp(Math.floor(value.size) + 1, 5, 96) })}
              className="grid h-full w-7 place-items-center rounded-r-[7px] outline-none transition-colors hover:bg-accent active:bg-press focus-visible:bg-accent disabled:opacity-40 [&_svg]:size-3.5"
            >
              <PlusIcon />
            </button>
          </Tip>
        </div>
      </div>
      <div className="flex items-center gap-2">
        <div className="flex rounded-lg border bg-card p-0.5">
          {(
            [
              ["bold", "Bold", "⌘ B", TextBIcon],
              ["italic", "Italic", "⌘ I", TextItalicIcon],
              ["underline", "Underline", "⌘ U", TextUnderlineIcon],
            ] as const
          ).map(([k, label, keys, Icon]) => (
            <Tip key={k} label={label} keys={keys}>
              <Toggle
                size="sm"
                aria-label={label}
                pressed={value[k]}
                onPressedChange={(p) => onChange({ [k]: p })}
                onMouseDown={keepFocus}
                className="h-6 min-w-7 px-1.5 aria-pressed:bg-brand-soft data-[pressed]:bg-brand-soft"
              >
                <Icon />
              </Toggle>
            </Tip>
          ))}
        </div>
        <span className="flex-1" />
        <div className="flex items-center gap-1.5">
          {SWATCHES.map((s) => {
            const on = s.color.toLowerCase() === value.color.toLowerCase()
            return (
              <Tip key={s.color} label={s.name}>
                <button
                  type="button"
                  aria-label={s.name}
                  aria-pressed={on}
                  onMouseDown={keepFocus}
                  onClick={() => onChange({ color: s.color })}
                  className={cn(
                    "size-5 rounded-full outline-none transition-[box-shadow,transform] hover:scale-110 active:scale-95 focus-visible:ring-2 focus-visible:ring-ring",
                    on ? "ring-2 ring-brand ring-offset-2 ring-offset-background" : "ring-1 ring-black/10 dark:ring-white/30"
                  )}
                  style={{ background: s.color }}
                />
              </Tip>
            )
          })}
          <Tip label="Other colour">
            <label
              className={cn(
                "relative size-5 overflow-hidden rounded-full transition-[box-shadow,transform] hover:scale-110 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                custom ? "ring-2 ring-brand ring-offset-2 ring-offset-background" : "ring-1 ring-black/10 dark:ring-white/30"
              )}
              style={{
                background: custom ? value.color : "conic-gradient(#e5484d, #f5a524, #46a758, #0090ff, #8e4ec6, #e5484d)",
              }}
            >
              <input
                type="color"
                aria-label="Other colour"
                value={value.color}
                onChange={(e) => onChange({ color: e.target.value })}
                className="absolute inset-0 cursor-default opacity-0"
              />
            </label>
          </Tip>
        </div>
      </div>
    </div>
  )
}
