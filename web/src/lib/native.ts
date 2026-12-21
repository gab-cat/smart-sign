// In the Mac app the page talks to Swift through a script message handler.
// In a plain browser (development) it falls back to web APIs.
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react"

type Handler = { postMessage: (msg: unknown) => Promise<unknown> }

declare global {
  interface Window {
    webkit?: { messageHandlers?: { sign?: Handler } }
    __signStore?: Record<string, unknown>
    /** The tabs open last time (state/session.ts), and how this launch started. */
    __signSession?: unknown
    __signLaunch?: { files?: boolean; recovered?: boolean }
    signApp?: unknown
    __sign?: unknown
    /** Timing tests set this to an array to collect [step, epoch ms] marks. Off otherwise. */
    __signMarks?: [string, number][]
  }
}

const bridge = window.webkit?.messageHandlers?.sign
export const isNative = !!bridge

/** Notes when a step of opening a file panel happens, while a timing test is listening. */
export function mark(name: string) {
  window.__signMarks?.push([name, performance.timeOrigin + performance.now()])
}

/** Commands that open a file panel. */
const PANELS = new Set(["open", "pickSave", "convert"])

/** Resolves once the frame in progress is on screen. A window behind other windows draws no frames, so it stops
 * waiting after a tenth of a second. */
function afterPaint() {
  return new Promise<void>((resolve) => {
    const giveUp = setTimeout(resolve, 100)
    requestAnimationFrame(() => setTimeout(() => (clearTimeout(giveUp), resolve()), 0))
  })
}

/** When a button that opens a panel was last pressed, and when the Mac app was last asked to prepare a panel. */
let pressedAt = -1e9
const preparedAt = { open: -1e9, save: -1e9 }
/** The Mac app drops a prepared panel after five seconds; ask again after three, so one is ready when it counts. */
const PREPARED_FOR = 3000

/** The control that opens a panel under this element, unless it is disabled or already busy. */
function panelControl(target: EventTarget | null) {
  const el = (target as Element | null)?.closest?.("[data-panel]")
  if (!el || el.matches(":disabled, [aria-disabled=true], [data-disabled], [aria-busy=true]")) return null
  const kind = el.getAttribute("data-panel")
  return kind === "open" || kind === "save" ? { el, kind: kind as "open" | "save" } : null
}

/** Waits for one-off animations (a menu opening, a dialog sliding in) to finish, for at most half a second.
 * Building a panel holds up the app, so it should not land on frames where something moves. */
function afterAnimations() {
  const moving = document
    .getAnimations()
    .filter((a) => a.playState === "running" && a.effect?.getTiming().iterations !== Infinity)
    .map((a) => a.finished.catch(() => {}))
  if (!moving.length) return Promise.resolve()
  return Promise.race([Promise.all(moving), new Promise((r) => setTimeout(r, 500))]).then(() => {})
}

function prepare(kind: "open" | "save") {
  if (performance.now() - preparedAt[kind] < PREPARED_FOR) return
  preparedAt[kind] = performance.now()
  tellNative("preparePanel", { kind })
}

/**
 * The Mac app takes about a tenth of a second to build a file panel, and holds up the app while it does. So it
 * builds one ahead of time for controls marked data-panel="open" or "save": when the pointer rests on one, or
 * failing that while it is held down. Letting go then shows the panel at once. One panel at a time: a second
 * request within a few seconds is not sent.
 */
export function preparePanelsOnPress() {
  if (!bridge) return
  let resting: ReturnType<typeof setTimeout> | undefined
  window.addEventListener(
    "pointerover",
    (e) => {
      clearTimeout(resting)
      const control = e.pointerType === "mouse" && !e.buttons ? panelControl(e.target) : null
      if (!control) return
      // Resting on it for a moment, after its hover colour has faded in, means the person is about to click.
      // A press in the meantime prepares on its own.
      resting = setTimeout(() => {
        const since = pressedAt
        if (panelControl(control.el)) void afterAnimations().then(() => pressedAt === since && prepare(control.kind))
      }, 150)
    },
    true
  )
  window.addEventListener(
    "pointerout",
    (e) => {
      const from = (e.target as Element | null)?.closest?.("[data-panel]")
      if (from && !from.contains(e.relatedTarget as Node | null)) clearTimeout(resting)
    },
    true
  )
  window.addEventListener(
    "pointerdown",
    (e) => {
      clearTimeout(resting)
      if (e.button !== 0) return
      const control = panelControl(e.target)
      if (!control) return
      mark("press")
      pressedAt = performance.now()
      if (performance.now() - preparedAt[control.kind] >= PREPARED_FOR) void afterPaint().then(() => prepare(control.kind))
    },
    true
  )
}

export async function callNative<T = unknown>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!bridge) throw new Error("Not in the Mac app")
  // Building a panel holds up the app for a moment, so a button just pressed and its spinner go on screen
  // first, unless the panel was prepared already. Keys and menu commands have nothing to paint and go at once.
  if (PANELS.has(cmd)) {
    // Saving several files asks for a folder, which an open panel does.
    const kind = cmd === "pickSave" && !args?.folder ? "save" : "open"
    const prepared = performance.now() - preparedAt[kind] < PREPARED_FOR
    preparedAt[kind] = -1e9
    if (performance.now() - pressedAt < 1000 && !prepared) await afterPaint()
  }
  mark("sent " + cmd)
  const r = (await bridge.postMessage({ cmd, ...(args || {}) })) as T
  mark("replied " + cmd)
  return r
}

/** Fire and forget. */
export function tellNative(cmd: string, args?: Record<string, unknown>) {
  if (bridge) callNative(cmd, args).catch(() => {})
}

// WebKit reads and writes base64 natively, many times faster than a loop over the bytes.
type Base64Bytes = { toBase64?: () => string }
const fromBase64 = (Uint8Array as unknown as { fromBase64?: (s: string) => Uint8Array }).fromBase64

export function bytesToB64(bytes: Uint8Array) {
  if ((bytes as Base64Bytes).toBase64) return (bytes as Base64Bytes).toBase64!()
  let s = ""
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + 0x8000)))
  }
  return btoa(s)
}

export function b64ToBytes(b64: string) {
  if (fromBase64) return fromBase64.call(Uint8Array, b64)
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

export const dataUrlToBytes = (url: string) => b64ToBytes(url.split(",")[1])

export type NativeFile = { data: string; name: string; path: string }

/** A place the person picked to save to. In the Mac app only the app knows it by its token, so the page can
 * write only where the person chose. In a browser there is nowhere to ask about: files download. */
export type Destination = { token: string; name: string; path: string }

const SAVE_TYPES: Record<string, string> = { "image/png": "png", "text/plain": "txt" }

/** Asks where to save one file, before anything is made. Null when the person cancels. */
export async function pickSave(name: string, dir: string, type = "application/pdf"): Promise<Destination | null> {
  if (!isNative) return { token: "", name, path: "" }
  const r = await callNative<Destination | { error: string } | null>("pickSave", { name, dir, type: SAVE_TYPES[type] || "pdf" })
  if (r && "error" in r) throw new Error(r.error)
  return r
}

/** Asks for a folder to save several files into. Null when the person cancels. */
export async function pickFolder(dir: string, count: number): Promise<Destination | null> {
  if (!isNative) return { token: "", name: "", path: "" }
  const r = await callNative<Destination | { error: string } | null>("pickSave", { folder: true, dir, count })
  if (r && "error" in r) throw new Error(r.error)
  return r
}

/** Lets go of a picked place without writing anything, when making the file failed. */
export function dropDestination(to: Destination) {
  if (to.token) tellNative("writeTo", { token: to.token, cancel: true })
}

/** Writes one file to a picked place. The Mac app writes it off its main thread, replacing any file there whole. */
export async function writeTo(to: Destination, bytes: Uint8Array, type = "application/pdf") {
  if (!isNative) {
    download(bytes, to.name, type)
    return { name: to.name, path: "" }
  }
  const r = await callNative<{ name: string; path: string; error?: string }>("writeTo", { token: to.token, data: bytesToB64(bytes) })
  if (r.error) throw new Error(r.error)
  return r
}

/** Writes files into a picked folder, adding " 2" and so on instead of replacing a file. */
export async function writeFiles(to: Destination, files: { name: string; bytes: Uint8Array }[]) {
  if (!isNative) {
    for (const f of files) download(f.bytes, f.name, "application/octet-stream")
    return { dir: "", count: files.length }
  }
  const r = await callNative<{ dir: string; count: number; error?: string }>("writeTo", {
    token: to.token,
    files: files.map((f) => ({ name: f.name, data: bytesToB64(f.bytes) })),
  })
  if (r.error) throw new Error(r.error)
  return r
}

type Maker<T> = T | (() => Promise<T>)

/** Asks where to save one file, then makes it (bytes, or a function that makes them once a place is picked, so
 * cancelling makes nothing) and writes it there. Null when the person cancels. */
export async function saveFile(
  bytes: Maker<Uint8Array>,
  name: string,
  dir: string,
  type = "application/pdf"
): Promise<{ name: string; path: string } | null> {
  const to = await pickSave(name, dir, type)
  if (!to) return null
  let data: Uint8Array
  try {
    data = typeof bytes === "function" ? await bytes() : bytes
  } catch (err) {
    dropDestination(to)
    throw err
  }
  return writeTo(to, data, type)
}

/** Asks for a folder, then makes the files (or a function that makes them once a folder is picked) and saves
 * them there. Null when the person cancels. */
export async function saveFiles(
  files: Maker<{ name: string; bytes: Uint8Array }[]>,
  dir: string,
  count = Array.isArray(files) ? files.length : 0
): Promise<{ dir: string; count: number } | null> {
  const to = await pickFolder(dir, count)
  if (!to) return null
  let list: { name: string; bytes: Uint8Array }[]
  try {
    list = typeof files === "function" ? await files() : files
  } catch (err) {
    dropDestination(to)
    throw err
  }
  return writeFiles(to, list)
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

// ---------- Sending (Mac only) ----------
// Share, Print, dragging a file out, Import from iPhone or iPad and Export with a password. The Mac app shows the
// system's own sheet, dialog or menu for each; see Sending in source/main.swift.

/** Where an element is on the page, so a share sheet or menu can open beside it. */
function rectOf(el?: Element | null) {
  const r = el?.getBoundingClientRect()
  return r ? { x: r.left, y: r.top, w: r.width, h: r.height } : undefined
}

type Sent = { ok?: boolean; error?: string } | false | null

function sentOrThrow(r: Sent) {
  if (r && r.error) throw new Error(r.error)
  return r !== false
}

/** The share sheet for a file already on disk. False when the file is gone. */
export async function shareFile(path: string, anchor?: Element | null) {
  return sentOrThrow(await callNative<Sent>("share", { path, rect: rectOf(anchor) }))
}

/** The share sheet for bytes made now, written to a temporary file under this name. */
export async function shareBytes(bytes: Uint8Array, name: string, anchor?: Element | null) {
  sentOrThrow(await callNative<Sent>("share", { data: bytesToB64(bytes), name, rect: rectOf(anchor) }))
}

/** The system print dialog for a PDF. */
export async function printBytes(bytes: Uint8Array, name: string) {
  sentOrThrow(await callNative<Sent>("printPdf", { data: bytesToB64(bytes), name }))
}

/** Starts dragging a file out of the window, from the mouse button still held down. False when the file is gone. */
export async function dragFileOut(path: string) {
  return (await callNative<boolean>("dragFile", { path }).catch(() => false)) === true
}

/** The system's Import from iPhone or iPad menu, beside an element. */
export function importFromDevice(anchor?: Element | null) {
  tellNative("importDevice", { rect: rectOf(anchor) })
}

/** Writes a PDF to a picked place, protected with a password. Answers the protected file's bytes too. */
export async function writeProtected(to: Destination, bytes: Uint8Array, password: string) {
  const r = await callNative<{ name: string; path: string; data: string; error?: string }>("writeProtected", {
    token: to.token,
    data: bytesToB64(bytes),
    password,
  })
  if (r.error) throw new Error(r.error)
  return { name: r.name, path: r.path, bytes: b64ToBytes(r.data) }
}

/** When a file was last dragged out, so the click that ends the press does nothing. Shared: a list may redraw mid-drag. */
let draggedAt = -1e9

/**
 * Lets an element be dragged out of the window as a file: a press that moves a few pixels starts the Mac's own
 * drag, so Mail, Slack and Finder take the file. The click that follows a drag is swallowed. Spread the result
 * onto the element.
 */
export function dragOutProps(path: () => string | null | undefined) {
  let from: { x: number; y: number } | null = null
  return {
    onPointerDown(e: ReactPointerEvent) {
      from = isNative && e.button === 0 && path() ? { x: e.clientX, y: e.clientY } : null
    },
    onPointerMove(e: ReactPointerEvent) {
      if (!from || !(e.buttons & 1)) return
      if (Math.hypot(e.clientX - from.x, e.clientY - from.y) < 4) return
      from = null
      const p = path()
      if (!p) return
      draggedAt = performance.now()
      void dragFileOut(p)
    },
    onPointerUp() {
      from = null
    },
    onClickCapture(e: ReactMouseEvent) {
      if (performance.now() - draggedAt < 1500) {
        e.preventDefault()
        e.stopPropagation()
      }
    },
  }
}
