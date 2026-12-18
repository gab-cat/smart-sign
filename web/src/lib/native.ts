// In the Mac app the page talks to Swift through a script message handler.
// In a plain browser (development) it falls back to web APIs.

type Handler = { postMessage: (msg: unknown) => Promise<unknown> }

declare global {
  interface Window {
    webkit?: { messageHandlers?: { sign?: Handler } }
    __signStore?: Record<string, unknown>
    signApp?: unknown
    __sign?: unknown
  }
}

const bridge = window.webkit?.messageHandlers?.sign
export const isNative = !!bridge

/** Commands that open a file panel. */
const PANELS = new Set(["open", "save", "saveFiles", "convert"])

/** Resolves once the frame in progress is on screen. */
function afterPaint() {
  return new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)))
}

export async function callNative<T = unknown>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!bridge) throw new Error("Not in the Mac app")
  // A file panel holds up the app for a moment while macOS builds it, so the pressed button and its
  // spinner go on screen first: the click shows at once.
  if (PANELS.has(cmd)) await afterPaint()
  return bridge.postMessage({ cmd, ...(args || {}) }) as Promise<T>
}

/** Fire and forget. */
export function tellNative(cmd: string, args?: Record<string, unknown>) {
  if (bridge) callNative(cmd, args).catch(() => {})
}

export function bytesToB64(bytes: Uint8Array) {
  let s = ""
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + 0x8000)))
  }
  return btoa(s)
}

export function b64ToBytes(b64: string) {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

export const dataUrlToBytes = (url: string) => b64ToBytes(url.split(",")[1])

export type NativeFile = { data: string; name: string; path: string }

/** Saves one file through the Mac save panel, or downloads it in a browser. */
export async function saveFile(
  bytes: Uint8Array,
  name: string,
  dir: string,
  type = "application/pdf"
): Promise<{ name: string; path: string } | null> {
  if (isNative) {
    const r = await callNative<{ name: string; path: string; error?: string } | null>("save", {
      data: bytesToB64(bytes),
      name,
      dir,
      type: type === "image/png" ? "png" : "pdf",
    })
    if (!r) return null
    if (r.error) throw new Error(r.error)
    return r
  }
  download(bytes, name, type)
  return { name, path: "" }
}

/** Saves several files into a folder the person picks. */
export async function saveFiles(
  files: { name: string; bytes: Uint8Array }[],
  dir: string
): Promise<{ dir: string; count: number } | null> {
  if (isNative) {
    const r = await callNative<{ dir: string; count: number; error?: string } | null>("saveFiles", {
      files: files.map((f) => ({ name: f.name, data: bytesToB64(f.bytes) })),
      dir,
    })
    if (!r) return null
    if (r.error) throw new Error(r.error)
    return r
  }
  for (const f of files) download(f.bytes, f.name, "application/octet-stream")
  return { dir: "", count: files.length }
}

function download(bytes: Uint8Array, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }))
  const link = document.createElement("a")
  link.href = url
  link.download = name
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 20000)
}

export function reveal(path: string) {
  tellNative("reveal", { path })
}
