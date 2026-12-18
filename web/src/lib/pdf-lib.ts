import type { Any } from "./types"

/**
 * How many objects pdf-lib reads or writes before it lets the page draw a frame. pdf-lib's own default is 100
 * (50 when writing), and WebKit makes each of those pauses last several milliseconds: a 756-page PDF has about
 * 102,000 objects, and reading it spent 7.5 of its 8.2 seconds pausing. At 2,000 it reads in about a second and
 * frames still come through.
 */
const OBJECTS_PER_TICK = 2000

/** Reads PDF bytes with pdf-lib, to change them. Throws on a file pdf-lib can't edit, such as an encrypted one. */
export function readPdf(bytes: Uint8Array): Promise<Any> {
  return PDFLib.PDFDocument.load(bytes, { updateMetadata: false, parseSpeed: OBJECTS_PER_TICK })
}

/** Writes a pdf-lib document as PDF bytes, with object streams (pdf-lib's default) unless told otherwise. */
export function writePdf(pdf: Any, options: { useObjectStreams?: boolean } = {}): Promise<Uint8Array> {
  return pdf.save({ objectsPerTick: OBJECTS_PER_TICK, ...options })
}
