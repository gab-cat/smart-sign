// Smart Sign's sky, in layers: a dot star field, the star stream and the signature stroke.
// One source for the app (web/src/components/cosmos.tsx, night-sky.tsx, welcome.tsx) and the website
// (source/brand-sync.sh copies it to site/assets/brand/sky.js). Plain JS so the site can load it without a build.
// The base gradient is the .sky class in tokens.css; the planets are the pictures in web/src/assets/planets.

/** A tiny repeatable random number source, so the stars land in the same places every time. */
export function seeded(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Sparse dot stars for a w by h box, denser near the top and thinning toward where the sky fades out,
 * plus faint dust along the same diagonal as the star stream. Stars are dots, never glyphs.
 * tone 1 is ivory white, 2 pale blue, 3 warm; faint ones only show on the night sky.
 */
export function starField(w, h, { seed = 20261218, count = 95, dust = 70, fade = 0.85 } = {}) {
  const rnd = seeded(seed)
  const stars = []
  const tone = () => {
    const t = rnd()
    return t < 0.7 ? 1 : t < 0.88 ? 2 : 3
  }
  for (let i = 0; i < count; i++) {
    const size = rnd() ** 5
    stars.push({
      x: rnd() * w,
      y: rnd() ** 1.5 * h * fade,
      r: 0.35 + size * 0.85,
      o: 0.35 + size * 0.45 + rnd() * 0.2,
      tone: tone(),
      faint: size < 0.02,
    })
  }
  for (let i = 0; i < dust; i++) {
    const along = rnd()
    const off = (rnd() + rnd() + rnd() - 1.5) * 16
    stars.push({
      x: along * w + off * 0.4,
      y: h * 0.48 - along * h * 0.38 + off,
      r: 0.3 + rnd() * 0.25,
      o: 0.2 + rnd() * 0.3,
      tone: 1,
      faint: true,
    })
  }
  return stars
}

/** The same field as SVG circles, for pages without React. Colours come from --star-1, --star-2 and --star-3. */
export function starFieldSVG(w, h, options) {
  const dots = starField(w, h, options)
    .map(
      (s) =>
        `<circle cx="${s.x.toFixed(1)}" cy="${s.y.toFixed(1)}" r="${s.r.toFixed(2)}" fill="var(--star-${s.tone})" opacity="${s.o.toFixed(2)}"${s.faint ? ' class="star-faint"' : ""}/>`
    )
    .join("")
  return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMin slice" aria-hidden="true">${dots}</svg>`
}

const TINTS = ["255,246,232", "255,222,178", "200,212,255", "255,255,255"]

/**
 * The star stream: hundreds of points along a gentle curve from the lower left to the upper right, like a long
 * exposure of the Milky Way, drawn on one canvas. `pour` sweeps it in from one end first. It drifts while it is
 * on screen and running, and stops drawing when it is scrolled away, the page is hidden or setRunning(false) is
 * called (for example when something covers it). With reduced motion it draws one still frame.
 * Returns { stop, setRunning }.
 */
export function mountStream(canvas, { count = 620, seed = 3, pour = false, still } = {}) {
  const ctx = canvas.getContext("2d")
  if (!ctx) return { stop() {}, setRunning() {} }
  if (still === undefined) still = matchMedia("(prefers-reduced-motion: reduce)").matches
  const rand = seeded(seed)
  const gauss = () => (rand() + rand() + rand() - 1.5) / 1.5
  const motes = Array.from({ length: count }, () => {
    const big = rand() < 0.05
    return {
      t: rand(),
      off: gauss() * (0.5 + rand() * 0.5),
      r: big ? 1.1 + rand() * 1.1 : 0.3 + rand() * 0.8,
      speed: 0.006 + rand() * 0.016,
      phase: rand() * Math.PI * 2,
      rate: 0.5 + rand() * 2,
      tint: TINTS[Math.floor(rand() * TINTS.length)],
    }
  })

  let w = 0
  let h = 0
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  const resize = () => {
    const r = canvas.getBoundingClientRect()
    w = r.width
    h = r.height
    canvas.width = Math.round(w * dpr)
    canvas.height = Math.round(h * dpr)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    if (still || !live()) frame(performance.now(), true)
  }

  // The band follows a gentle curve; its width grows towards the upper right.
  const at = (t, off) => {
    const x0 = -0.08 * w
    const y0 = 1.02 * h
    const cx = 0.42 * w
    const cy = 0.5 * h
    const x1 = 1.08 * w
    const y1 = -0.04 * h
    const u = 1 - t
    const x = u * u * x0 + 2 * u * t * cx + t * t * x1
    const y = u * u * y0 + 2 * u * t * cy + t * t * y1
    const dx = 2 * u * (cx - x0) + 2 * t * (x1 - cx)
    const dy = 2 * u * (cy - y0) + 2 * t * (y1 - cy)
    const len = Math.hypot(dx, dy) || 1
    const spread = Math.min(w, h) * (0.06 + 0.16 * t)
    return [x - (dy / len) * off * spread, y + (dx / len) * off * spread]
  }

  let start = performance.now()
  let last = start
  let raf = 0
  let running = true
  let onScreen = true
  const live = () => !still && running && onScreen && !document.hidden

  function frame(now, once) {
    const dt = Math.min(0.05, (now - last) / 1000)
    last = now
    const reveal = pour && !still ? Math.min(1.15, (now - start) / 1700) : 2
    ctx.clearRect(0, 0, w, h)
    ctx.globalCompositeOperation = "lighter"
    for (const m of motes) {
      if (!still && !once) m.t = (m.t + m.speed * dt) % 1
      if (m.t > reveal) continue
      const [x, y] = at(m.t, m.off)
      const ends = Math.min(1, m.t * 6, (1 - m.t) * 6)
      const core = 1 - Math.min(1, Math.abs(m.off) * 0.7)
      const twinkle = still ? 0.8 : 0.55 + 0.45 * Math.sin(m.phase + (now / 1000) * m.rate)
      const a = ends * twinkle * (0.35 + 0.65 * core)
      if (m.r > 1.05) {
        ctx.fillStyle = `rgba(${m.tint},${(a * 0.16).toFixed(3)})`
        ctx.beginPath()
        ctx.arc(x, y, m.r * 4, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.fillStyle = `rgba(${m.tint},${a.toFixed(3)})`
      ctx.beginPath()
      ctx.arc(x, y, m.r, 0, Math.PI * 2)
      ctx.fill()
    }
  }
  const loop = (now) => {
    raf = 0
    frame(now, false)
    if (live()) raf = requestAnimationFrame(loop)
  }
  const wake = () => {
    if (raf || !live()) return
    last = performance.now()
    raf = requestAnimationFrame(loop)
  }
  const sleep = () => {
    cancelAnimationFrame(raf)
    raf = 0
  }
  const sync = () => (live() ? wake() : sleep())

  resize()
  const ro = new ResizeObserver(resize)
  ro.observe(canvas)
  const io = new IntersectionObserver(([e]) => {
    onScreen = e.isIntersecting
    sync()
  })
  io.observe(canvas)
  document.addEventListener("visibilitychange", sync)
  if (still) frame(performance.now(), true)
  else wake()

  return {
    stop() {
      sleep()
      ro.disconnect()
      io.disconnect()
      document.removeEventListener("visibilitychange", sync)
    },
    setRunning(on) {
      running = on
      sync()
    },
  }
}

// ── The signature stroke ────────────────────────────────────────────────────
// One tapered ink stroke on a 600 by 140 box: a hairline where the pen lands, a loop, then a long sweep that
// lifts to the upper right and thins out, with a point of light where the pen leaves the paper. It reads as a
// signature first and a comet's trail second.

export const SIGNATURE_BOX = { w: 600, h: 140 }

const SIGNATURE = [
  [[18, 116], [66, 112], [112, 100], [150, 74]],
  [[150, 74], [190, 46], [198, 16], [176, 18]],
  [[176, 18], [150, 20], [148, 74], [182, 94]],
  [[182, 94], [222, 116], [306, 104], [384, 80]],
  [[384, 80], [462, 56], [528, 36], [584, 16]],
]

/** Where the pen leaves the paper: the head of the comet. */
export const SIGNATURE_END = { x: 584, y: 16 }

/**
 * Outlines curves as a pen stroke: a hairline where the pen lands, swelling through the first third, then a long
 * taper to a hairline as it lifts. Strokes that turn upward come out thinner, as with a broad nib.
 * Returns the filled outline and the centre line (for a light that travels along it).
 */
export function penStroke(curves = SIGNATURE, widest = 6, finest = 0.4) {
  const at = (c, t, i) => {
    const u = 1 - t
    return u * u * u * c[0][i] + 3 * u * u * t * c[1][i] + 3 * u * t * t * c[2][i] + t * t * t * c[3][i]
  }
  const slope = (c, t, i) => {
    const u = 1 - t
    return 3 * u * u * (c[1][i] - c[0][i]) + 6 * u * t * (c[2][i] - c[1][i]) + 3 * t * t * (c[3][i] - c[2][i])
  }
  const pts = []
  let run = 0
  curves.forEach((c, k) => {
    for (let j = k ? 1 : 0; j <= 60; j++) {
      const t = j / 60
      const x = at(c, t, 0)
      const y = at(c, t, 1)
      const dx = slope(c, t, 0)
      const dy = slope(c, t, 1)
      const len = Math.hypot(dx, dy) || 1
      const prev = pts[pts.length - 1]
      if (prev) run += Math.hypot(x - prev.x, y - prev.y)
      pts.push({ x, y, nx: -dy / len, ny: dx / len, run })
    }
  })
  const edge = (side) =>
    pts.map(({ x, y, nx, ny, run: r }) => {
      const swell = Math.pow(Math.sin(Math.PI * Math.pow(r / run, 0.6)), 1.3)
      const half = ((finest + (widest - finest) * swell) * (0.62 + 0.38 * Math.abs(ny))) / 2
      return `${(x + side * nx * half).toFixed(2)} ${(y + side * ny * half).toFixed(2)}`
    })
  return {
    outline: `M${edge(1).join("L")}L${edge(-1).reverse().join("L")}Z`,
    centre: curves.map((c, k) => `${k ? "" : `M${c[0]} `}C${c[1]} ${c[2]} ${c[3]}`).join(" "),
  }
}

/**
 * The signature stroke as SVG markup, for pages without React. `ink` is its colour, `head` the colour of the
 * point of light at its end. It draws itself once with the .sig-stroke-ink rule in tokens.css.
 */
export function signatureSVG({ ink = "currentColor", head = "#ffffff", id = "sig" } = {}) {
  const { outline } = penStroke()
  const { w, h } = SIGNATURE_BOX
  const e = SIGNATURE_END
  return `<svg viewBox="-10 -10 ${w + 20} ${h + 20}" aria-hidden="true" overflow="visible">
<defs><radialGradient id="${id}-glow"><stop offset="0" stop-color="${head}" stop-opacity="0.8"/><stop offset="0.35" stop-color="${head}" stop-opacity="0.25"/><stop offset="1" stop-color="${head}" stop-opacity="0"/></radialGradient></defs>
<g class="sig-stroke-ink"><path d="${outline}" fill="${ink}"/><circle cx="${e.x}" cy="${e.y}" r="14" fill="url(#${id}-glow)"/><circle cx="${e.x}" cy="${e.y}" r="2.4" fill="${head}"/></g>
</svg>`
}
