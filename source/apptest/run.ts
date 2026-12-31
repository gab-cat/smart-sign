// Runs test cases in the real Mac app, several at a time, and compares what each returns with what was saved.
//
//   bun source/apptest/run.ts                 builds the dev app if needed (source/dev.sh), runs every case
//   bun source/apptest/run.ts forms- keys     only cases whose names contain one of these words
//   bun source/apptest/run.ts --accept        saves the new results, after you've looked at each change
//   bun source/apptest/run.ts my-case.js      a script of your own: prints what it returns
//
//   --app <Dev.app>   uses this build        --jobs <n>      cases at once (default 8, or 4 on a busy Mac)
//   --out <dir>       keeps results there    --timeout <s>   stops a case that hangs (default 60)
//
// A case is a script in cases/ that runs in the page after lib.js, as the body of an async function. Each one gets
// its own copy of the app behind the other windows, with an empty store in a folder of its own, so cases can't
// touch each other or the installed app. "// env: NAME=value" lines at the top set the app's test settings, and
// "// env: NAME=" leaves one out. What a case returns should be the same on every run: no times, ids or counts that
// depend on how busy the Mac is. The case's folder and today's date are written as <dir> and <today>.
//
// The fixed waits that made this slow are gone: the app starts a case when the page is ready and quits when it's done.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs"
import { loadavg, tmpdir } from "node:os"
import { basename, join, resolve } from "node:path"

const here = import.meta.dir
const args = process.argv.slice(2)
const flag = (name: string) => {
  const i = args.indexOf(name)
  return i < 0 ? undefined : args.splice(i, 2)[1]
}
const accept = args.includes("--accept")
// Other work on this Mac comes first: fewer at once when it's already busy.
const jobs = Math.max(1, Number(flag("--jobs") ?? (loadavg()[0] > 10 ? 4 : 8)))
const limit = Number(flag("--timeout") ?? 60) * 1000
const given = flag("--app")
const kept = flag("--out")
if (kept) mkdirSync(kept, { recursive: true })
// A new folder for every run, so nothing from an earlier one is opened again.
const out = mkdtempSync(join(kept ? resolve(kept) : tmpdir(), "apptest-"))
const words = args.filter((a) => !a.startsWith("--"))

type Case = { name: string; file: string; saved?: string }
const own = words
  .filter((w) => w.endsWith(".js"))
  .map((w): Case => ({ name: basename(w, ".js"), file: resolve(w) }))
const names = words.filter((w) => !w.endsWith(".js"))
const cases: Case[] = readdirSync(join(here, "cases"))
  .filter((f) => f.endsWith(".js"))
  .map((f) => ({
    name: f.slice(0, -3),
    file: join(here, "cases", f),
    saved: join(here, "cases", f.replace(/\.js$/, ".json")),
  }))
  .filter((c) => (words.length ? names.some((n) => c.name.includes(n)) : true))
const all = [...own, ...cases]
if (!all.length) {
  console.error("No case has a name like that.")
  process.exit(1)
}

let app = given && resolve(given)
if (!app) {
  const built = Bun.spawnSync([join(here, "../dev.sh")], { stderr: "inherit" })
  if (built.exitCode) process.exit(1)
  app = built.stdout.toString().trim()
}
const program = join(app, "Contents/MacOS/SmartSign")
const today = new Date().toLocaleDateString("en-US", {
  year: "numeric",
  month: "long",
  day: "numeric",
})
const lib = readFileSync(join(here, "lib.js"), "utf8")

/** Runs one case in its own app. Answers with what it returned, or why it didn't. */
async function run(c: Case, second = false) {
  const dir = join(out, c.name + (second ? "-again" : ""))
  mkdirSync(join(dir, "out"), { recursive: true })
  const js = readFileSync(c.file, "utf8")
  // Past the welcome and the one-time messages, as on a Mac that has been used.
  writeFileSync(
    join(dir, "store.json"),
    '{"welcomed":true,"theme":"light","autosaveNoted":true,"defaultAskDismissed":true}'
  )
  const env = Object.fromEntries(
    [...js.matchAll(/^\/\/ env: (\w+)=(.*)$/gm)].map((m) => [m[1], m[2]])
  )
  const result = join(dir, "result")
  const started = performance.now()
  const settings: Record<string, string | undefined> = {
    ...process.env,
    SIGN_DEBUG_STORE: dir,
    SIGN_DEBUG_BACKGROUND: "1",
    SIGN_DEBUG_SNAPSHOT: join(dir, "snap.png"),
    SIGN_DEBUG_SHOTS: dir,
    SIGN_DEBUG_RESULT: result,
    // Export writes here and any other file panel cancels itself, so nothing opens on screen.
    SIGN_DEBUG_SAVE_DIR: join(dir, "out"),
    SIGN_DEBUG_CANCEL_PANELS: "300",
    ...env,
    SIGN_DEBUG_JS: `const OUT = ${JSON.stringify(join(dir, "out"))}\n${lib}\n{\n${js}\n}`,
  }
  for (const [k, v] of Object.entries(env)) if (!v) delete settings[k]
  const p = Bun.spawn([program], {
    stdout: Bun.file(join(dir, "log")),
    stderr: Bun.file(join(dir, "log")),
    env: settings,
  })
  let hung = false
  const stop = setTimeout(() => {
    hung = true
    p.kill("SIGKILL")
  }, limit)
  await p.exited
  clearTimeout(stop)
  const seconds = (performance.now() - started) / 1000
  const text = (existsSync(result) ? readFileSync(result, "utf8") : "")
    .replaceAll(dir, "<dir>")
    .replaceAll(today, "<today>")
  const error = text.startsWith("error:")
    ? text
    : hung
      ? `stopped after ${limit / 1000} s`
      : text
        ? ""
        : `no result, see ${join(dir, "log")}`
  return { ...c, seconds, text, error }
}

/** A result in one fixed form: the Mac side sends its keys in any order. */
const sorted = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(sorted)
    : v && typeof v === "object"
      ? Object.fromEntries(
          Object.entries(v)
            .sort(([a], [b]) => (a < b ? -1 : 1))
            .map(([k, x]) => [k, sorted(x)])
        )
      : v

/** The lines that differ between two results, saved first. */
function difference(a: string, b: string) {
  const [x, y] = [a.split("\n"), b.split("\n")]
  const gone = x.filter((l) => !y.includes(l)).map((l) => `  - ${l.trim()}`)
  const more = y.filter((l) => !x.includes(l)).map((l) => `  + ${l.trim()}`)
  return (
    [...gone, ...more].slice(0, 30).join("\n") ||
    "  the same lines in another order"
  )
}

const started = performance.now()
let failed = 0
let total = 0
// The longest first, going by the last run, so none of them is left to finish alone.
const timesFile = join(here, "../../.cache/apptest-times.json")
const times: Record<string, number> = existsSync(timesFile)
  ? JSON.parse(readFileSync(timesFile, "utf8"))
  : {}
const queue = [...all].sort(
  (a, b) => (times[b.name] ?? 99) - (times[a.name] ?? 99)
)
const again: Case[] = []

/** Runs a case and says how it went. One that fails the first time is put aside for a second try. */
async function report(c: Case, second = false) {
  const r = await run(c, second)
  total += r.seconds
  if (!second) times[r.name] = Math.round(r.seconds * 10) / 10
  const time = `${r.seconds.toFixed(1)} s`
  let pretty = r.text
  try {
    pretty = JSON.stringify(sorted(JSON.parse(r.text)), null, 1)
  } catch {
    // A case may return plain text.
  }
  const before =
    r.saved && existsSync(r.saved)
      ? readFileSync(r.saved, "utf8").trimEnd()
      : ""
  let wrong = r.error && `  ${r.error}`
  if (!wrong && r.saved && !accept && before !== pretty)
    wrong = before
      ? difference(before, pretty)
      : "  nothing saved yet; look at the result, then use --accept"
  if (wrong && r.saved && before && !accept && !second)
    return void again.push(c)
  if (wrong) {
    failed++
    return console.log(
      `FAIL ${r.name} (${time}${second ? ", twice" : ""})\n${wrong}`
    )
  }
  if (!r.saved) return console.log(`${r.name} (${time})\n${pretty}`)
  if (accept) writeFileSync(r.saved, pretty + "\n")
  console.log(
    `${accept ? "saved" : "ok  "} ${r.name} (${time}${second ? ", on the second try" : ""})`
  )
}

await Promise.all(
  Array.from({ length: Math.min(jobs, all.length) }, async () => {
    for (let c = queue.shift(); c; c = queue.shift()) await report(c)
  })
)
// Once more, one at a time: a slip on a busy Mac passes now, and a real change fails again.
for (const c of again) await report(c, true)
mkdirSync(join(timesFile, ".."), { recursive: true })
writeFileSync(timesFile, JSON.stringify(times))
const wall = (performance.now() - started) / 1000
console.log(
  `\n${all.length - failed} of ${all.length} passed in ${wall.toFixed(1)} s (${total.toFixed(1)} s one after another). Results and screenshots: ${out}`
)
process.exit(failed ? 1 : 0)
