// Types for sky.js, which stays plain JS so the website can load the same file without a build.

export type Star = { x: number; y: number; r: number; o: number; tone: 1 | 2 | 3; faint: boolean }

export function seeded(seed: number): () => number
export function starField(
  w: number,
  h: number,
  options?: { seed?: number; count?: number; dust?: number; fade?: number }
): Star[]
export function starFieldSVG(w: number, h: number, options?: Parameters<typeof starField>[2]): string
export function mountStream(
  canvas: HTMLCanvasElement,
  options?: { count?: number; seed?: number; pour?: boolean; still?: boolean }
): { stop(): void; setRunning(on: boolean): void }

export const SIGNATURE_BOX: { w: number; h: number }
export const SIGNATURE_END: { x: number; y: number }
type Pt = readonly [number, number]
export function penStroke(
  curves?: readonly (readonly [Pt, Pt, Pt, Pt])[],
  widest?: number,
  finest?: number
): { outline: string; centre: string }
export function signatureSVG(options?: { ink?: string; head?: string; id?: string }): string
