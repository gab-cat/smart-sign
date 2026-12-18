import type { Any } from "./types"

declare global {
  var pdfjsLib: Any
}

let ready: Promise<boolean> | null = null

/**
 * pdf.js reads PDFs and prepares their pages in a background worker, so opening or scrolling a large PDF doesn't
 * hold up the page. The worker is made from the copy of pdf.js's worker code the build inlined in the page. If it
 * can't start, pdf.js keeps running that code on the page itself. Resolves true once the worker is in use.
 */
export function pdfWorkerReady(): Promise<boolean> {
  ready ||= new Promise<boolean>((resolve) => {
    const code = document.querySelector(
      'script[data-vendor="pdf.worker.min.js"]'
    )?.textContent
    if (!code || typeof Worker === "undefined") return resolve(false)
    const url = URL.createObjectURL(
      new Blob([code], { type: "text/javascript" })
    )
    let worker: Worker
    try {
      worker = new Worker(url)
    } catch {
      URL.revokeObjectURL(url)
      return resolve(false)
    }
    const finish = (ok: boolean) => {
      clearTimeout(timer)
      worker.removeEventListener("message", onMessage)
      worker.removeEventListener("error", onError)
      URL.revokeObjectURL(url)
      if (ok) pdfjsLib.GlobalWorkerOptions.workerPort = worker
      else worker.terminate()
      resolve(ok)
    }
    // pdf.js's worker says "ready" once its code has run.
    const onMessage = (e: MessageEvent) =>
      e.data?.action === "ready" && finish(true)
    const onError = () => finish(false)
    const timer = setTimeout(() => finish(false), 5000)
    worker.addEventListener("message", onMessage)
    worker.addEventListener("error", onError)
  })
  return ready
}

let shared: Any = null

/**
 * The worker to hand pdf.js when opening a PDF, or undefined when pdf.js runs on the page. Without
 * it, each PDF's teardown also tears down pdf.js's handle on the shared worker, and a PDF opened in
 * that moment fails ("the worker is being destroyed"). Passing one handle makes teardown leave it alone.
 */
export async function pdfWorker(): Promise<Any> {
  if (!(await pdfWorkerReady())) return undefined
  const port = pdfjsLib.GlobalWorkerOptions.workerPort
  if (!port) return undefined
  if (!shared || shared.destroyed) shared = pdfjsLib.PDFWorker.fromPort({ port })
  return shared
}
