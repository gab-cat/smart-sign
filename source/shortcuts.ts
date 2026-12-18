// Checks README's "Keyboard shortcuts" section against the command list that the app's shortcuts sheet,
// ⌘K and menu bar are built from (web/src/state/commands.ts). Run by hand:
//   bun source/shortcuts.ts          fails, and prints the right section, when they disagree
//   bun source/shortcuts.ts --write  rewrites README's section from the list
// The app's modules expect a browser, so the few globals they touch at load are stood in for here.
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

const g = globalThis as Record<string, unknown>
const store = new Map<string, string>()
const stub = new Proxy(() => stub, { get: (_, k) => (k === Symbol.toPrimitive ? () => "" : stub), apply: () => stub }) as unknown
g.window = g
g.self = g
g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) }
g.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
g.document = { documentElement: { classList: { contains: () => false, toggle() {} } }, addEventListener() {}, createElement: () => stub, head: stub, querySelector: () => null, querySelectorAll: () => [] }
g.navigator = { userAgent: "", platform: "MacIntel" }
g.addEventListener = () => {}
g.requestAnimationFrame = (f: () => void) => setTimeout(f, 0)
g.HTMLElement = class {}
g.HTMLInputElement = class {}
g.HTMLTextAreaElement = class {}
g.HTMLSelectElement = class {}

const root = join(import.meta.dir, "..")
const { sheetSections } = await import("../web/src/state/commands.ts")

const START = "<!-- shortcuts:start (from web/src/state/commands.ts; check with `bun source/shortcuts.ts`) -->"
const END = "<!-- shortcuts:end -->"
const keys = (spec: string) =>
  spec
    .split("|")
    .map((p) => (p.startsWith("@") ? p.slice(1) : "`" + p.replace(/ /g, "") + "`"))
    .join(" ")
const lines = sheetSections().flatMap((s: { title: string; rows: { label: string; keys: string }[] }) => [
  `- **${s.title}.** ` + s.rows.map((r) => `${r.label} ${keys(r.keys)}`).join(", ") + ".",
])
const section = [START, ...lines, END].join("\n")

const path = join(root, "README.md")
const readme = readFileSync(path, "utf8")
const a = readme.indexOf(START)
const b = readme.indexOf(END)
if (a < 0 || b < 0) {
  console.error("README.md has no shortcuts section. Add this under \"## Keyboard shortcuts\":\n\n" + section)
  process.exit(1)
}
const current = readme.slice(a, b + END.length)
if (current === section) {
  console.log(`README shortcuts match the command list (${lines.length} sections).`)
} else if (process.argv.includes("--write")) {
  writeFileSync(path, readme.slice(0, a) + section + readme.slice(b + END.length))
  console.log("Rewrote README's shortcuts from the command list.")
} else {
  console.error("README's shortcuts and the command list disagree. Expected:\n\n" + section + "\n\nRun `bun source/shortcuts.ts --write` to fix.")
  process.exit(1)
}
// The app modules leave timers running; the check is done.
process.exit(0)
