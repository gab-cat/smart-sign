// Shared by the tests and the calibration run: a filled-in set.
import type { Img, SigSet } from "../src/lib/types"

/** A tiny transparent picture; only its proportions matter. */
const PIXEL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
const img = (w: number, h: number): Img => ({ src: PIXEL, w, h })

export const testSet = (patch: Partial<SigSet> = {}): SigSet => ({
  id: "s",
  name: "Work",
  signature: img(900, 160),
  initials: img(170, 160),
  dateFormat: "long",
  style: { font: "helvetica", size: 12, bold: false, italic: false, underline: false, color: "#111111" },
  details: [
    ["Name", "Alex R. Santos"],
    ["Email", "alex.santos@example.com"],
    ["Phone", "0917 555 0148"],
    ["Address", "18 Mabini Street, Quezon City 1100"],
    ["Company", "Northwind Studio"],
    ["Employee number", "EMP-2041"],
    ["Job title", "Product Designer"],
    ["Department", "Design"],
  ].map(([key, value]) => ({ key, value })),
  ...patch,
})
