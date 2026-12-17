import { CombineIcon, FileInputIcon, FileTextIcon, ImagesIcon, LayoutGridIcon, ScissorsIcon, ShrinkIcon, WrenchIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Tip } from "@/components/tip"
import { runTool, type ToolKey } from "@/state/tools"

export const TOOLS: { id: ToolKey; name: string; about: string; icon: typeof CombineIcon }[] = [
  { id: "combine", name: "Combine PDFs", about: "Join files into one PDF", icon: CombineIcon },
  { id: "convert", name: "Convert to PDF", about: "Images, Word, text and web pages", icon: FileInputIcon },
  { id: "organize", name: "Organize pages", about: "Reorder, turn, delete and insert pages", icon: LayoutGridIcon },
  { id: "compress", name: "Compress", about: "Save a smaller copy", icon: ShrinkIcon },
  { id: "split", name: "Split", about: "One file per page or per range", icon: ScissorsIcon },
  { id: "images", name: "PDF to images", about: "Save pages as PNG or JPEG", icon: ImagesIcon },
  { id: "text", name: "PDF to text", about: "Save the text as a .txt file", icon: FileTextIcon },
]

export function ToolsMenu() {
  return (
    <DropdownMenu>
      <Tip label="PDF tools">
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="PDF tools" />}>
          <WrenchIcon />
        </DropdownMenuTrigger>
      </Tip>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuGroup>
          {TOOLS.slice(0, 2).map((t) => (
            <DropdownMenuItem key={t.id} onClick={() => runTool(t.id)}>
              <t.icon />
              {t.name}…
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          {TOOLS.slice(2).map((t) => (
            <DropdownMenuItem key={t.id} onClick={() => runTool(t.id)}>
              <t.icon />
              {t.name}
              {t.id === "organize" ? "" : "…"}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
