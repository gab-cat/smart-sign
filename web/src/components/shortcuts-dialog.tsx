import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Kbd } from "@/components/ui/kbd"
import { setState, useApp } from "@/state/store"

type Row = [label: string, keys: string]

const GROUPS: [string, Row[]][] = [
  [
    "Document",
    [
      ["Search documents, tools and details", "⌘ K"],
      ["Open", "⌘ O"],
      ["Files", "⇧ ⌘ O"],
      ["Save now", "⌘ S"],
      ["Export the signed PDF", "⌘ E"],
      ["Smart Fill", "⇧ ⌘ F"],
      ["Undo", "⌘ Z"],
      ["Redo", "⇧ ⌘ Z"],
    ],
  ],
  [
    "Place",
    [
      ["Signature", "S"],
      ["Initials", "I"],
      ["Text", "T"],
      ["Date", "D"],
      ["Checkmark", "C"],
      ["Cross", "X"],
      ["Picture", "P"],
      ["Text anywhere", "@Double-click"],
      ["Move a picture in the PDF", "@Drag or double-click it"],
      ["Paste a picture or text", "⌘ V"],
    ],
  ],
  [
    "Shapes",
    [
      ["Rectangle", "R"],
      ["Ellipse", "O"],
      ["Line", "L"],
      ["Arrow", "A"],
      ["Square, circle, straight", "⇧|@while drawing"],
    ],
  ],
  [
    "Selected item",
    [
      ["Duplicate", "⌘ D"],
      ["Delete", "⌫"],
      ["Move", "← ↑ → ↓"],
      ["Move further", "⇧|@+ arrows"],
      ["Bold, italic, underline", "⌘ B|⌘ I|⌘ U"],
      ["Smaller, larger text", "⌘ [|⌘ ]"],
      ["Deselect", "Esc"],
    ],
  ],
  [
    "Tabs",
    [
      ["New tab", "⌘ T"],
      ["Close tab", "⌘ W"],
      ["Next tab", "⌃ Tab"],
      ["Previous tab", "⌃ ⇧ Tab"],
      ["Go to tab", "⌘ 1|@to 9"],
    ],
  ],
  [
    "Pages view",
    [
      ["Select all", "⌘ A"],
      ["Turn right, left", "R|⇧ R"],
      ["Duplicate", "⌘ D"],
      ["Delete", "⌫"],
      ["Open the page", "↩"],
    ],
  ],
  [
    "View",
    [
      ["Zoom in", "⌘ +"],
      ["Zoom out", "⌘ −"],
      ["Fit width", "⌘ 0"],
      ["Scroll a screen", "Space|⇧ Space"],
      ["First, last page", "Home|End"],
      ["Copy selected text or picture", "⌘ C"],
      ["Keyboard shortcuts", "?"],
      ["Settings", "⌘ ,"],
    ],
  ],
]

function Keys({ spec }: { spec: string }) {
  return (
    <span className="flex shrink-0 items-center gap-1.5">
      {spec.split("|").map((part, i) =>
        part.startsWith("@") ? (
          <span key={i}>{part.slice(1)}</span>
        ) : (
          <span key={i} className="flex gap-0.5">
            {part.split(" ").map((k, j) => (
              <Kbd key={j}>{k}</Kbd>
            ))}
          </span>
        )
      )}
    </span>
  )
}

export function ShortcutsDialog() {
  const open = useApp((s) => s.keysOpen)
  return (
    <Dialog open={open} onOpenChange={(o) => setState({ keysOpen: o })}>
      <DialogContent className="max-h-[86vh] gap-4 overflow-y-auto sm:max-w-[680px]">
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-x-8 gap-y-5">
          {GROUPS.map(([title, rows], g) => (
            <section key={title} className="enter flex flex-col" style={{ "--i": g } as React.CSSProperties}>
              <h3 className="mb-1 text-xs font-semibold">{title}</h3>
              {rows.map(([label, keys]) => (
                <div key={label} className="flex h-8 items-center justify-between gap-3 border-b border-border/60 last:border-b-0">
                  <span className="truncate">{label}</span>
                  <Keys spec={keys} />
                </div>
              ))}
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}
