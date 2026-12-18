/* Smart Sign site. Plain JS, no build step.
   The live demo is the app's own page (app/Sign.html, built from web/ by the Pages workflow). */
(() => {
	"use strict";

	const $ = (s, el = document) => el.querySelector(s);
	const $$ = (s, el = document) => [...el.querySelectorAll(s)];
	const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
	const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
	const OG = new URLSearchParams(location.search).has("og");
	const REPO = "gab-cat/smart-sign";
	const DMG_URL = `https://github.com/${REPO}/releases/latest/download/SmartSign.dmg`;
	const esc = (s) =>
		String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
	const TODAY = new Date().toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });

	// ── Smooth scroll (Lenis). Native scroll when motion is reduced. ──────────

	let lenis = null;
	const NAV_OFFSET = -88; // matches scroll-padding-top in styles.css

	function smoothScroll() {
		if (reduced || OG || typeof window.Lenis !== "function") return;
		lenis = new window.Lenis({
			autoRaf: true,
			lerp: 0.1,
			smoothWheel: true,
			anchors: { offset: NAV_OFFSET },
			prevent: (node) => node.closest?.(".cmd, .win, [data-lenis-prevent]") != null,
		});
	}

	function scrollToEl(el, offset = NAV_OFFSET) {
		if (!el) return;
		if (lenis) lenis.scrollTo(el, { offset });
		else el.scrollIntoView({ behavior: reduced ? "auto" : "smooth" });
	}

	// ── Icons ─────────────────────────────────────────────────────────────────

	// The app's own icons are Phosphor (regular weight), on a 256 grid.
	const ph = (p) => `<svg viewBox="0 0 256 256" fill="currentColor">${p}</svg>`;

	const ICONS = {
		fill: ph('<path d="M112,40a8,8,0,0,0-8,8V64H24A16,16,0,0,0,8,80v96a16,16,0,0,0,16,16h80v16a8,8,0,0,0,16,0V48A8,8,0,0,0,112,40ZM24,176V80h80v96ZM248,80v96a16,16,0,0,1-16,16H144a8,8,0,0,1,0-16h88V80H144a8,8,0,0,1,0-16h88A16,16,0,0,1,248,80ZM88,112a8,8,0,0,1-8,8H72v24a8,8,0,0,1-16,0V120H48a8,8,0,0,1,0-16H80A8,8,0,0,1,88,112Z"></path>'),
		download: ph('<path d="M224,144v64a8,8,0,0,1-8,8H40a8,8,0,0,1-8-8V144a8,8,0,0,1,16,0v56H208V144a8,8,0,0,1,16,0Zm-101.66,5.66a8,8,0,0,0,11.32,0l40-40a8,8,0,0,0-11.32-11.32L136,124.69V32a8,8,0,0,0-16,0v92.69L93.66,98.34a8,8,0,0,0-11.32,11.32Z"></path>'),
		pen: ph('<path d="M248,92.68a15.86,15.86,0,0,0-4.69-11.31L174.63,12.68a16,16,0,0,0-22.63,0L123.57,41.11l-58,21.77A16.06,16.06,0,0,0,55.35,75.23L32.11,214.68A8,8,0,0,0,40,224a8.4,8.4,0,0,0,1.32-.11l139.44-23.24a16,16,0,0,0,12.35-10.17l21.77-58L243.31,104A15.87,15.87,0,0,0,248,92.68Zm-69.87,92.19L63.32,204l47.37-47.37a28,28,0,1,0-11.32-11.32L52,192.7,71.13,77.86,126,57.29,198.7,130ZM112,132a12,12,0,1,1,12,12A12,12,0,0,1,112,132Zm96-15.32L139.31,48l24-24L232,92.68Z"></path>'),
		grid: ph('<path d="M104,40H56A16,16,0,0,0,40,56v48a16,16,0,0,0,16,16h48a16,16,0,0,0,16-16V56A16,16,0,0,0,104,40Zm0,64H56V56h48v48Zm96-64H152a16,16,0,0,0-16,16v48a16,16,0,0,0,16,16h48a16,16,0,0,0,16-16V56A16,16,0,0,0,200,40Zm0,64H152V56h48v48Zm-96,32H56a16,16,0,0,0-16,16v48a16,16,0,0,0,16,16h48a16,16,0,0,0,16-16V152A16,16,0,0,0,104,136Zm0,64H56V152h48v48Zm96-64H152a16,16,0,0,0-16,16v48a16,16,0,0,0,16,16h48a16,16,0,0,0,16-16V152A16,16,0,0,0,200,136Zm0,64H152V152h48v48Z"></path>'),
		file: ph('<path d="M213.66,82.34l-56-56A8,8,0,0,0,152,24H56A16,16,0,0,0,40,40V216a16,16,0,0,0,16,16H200a16,16,0,0,0,16-16V88A8,8,0,0,0,213.66,82.34ZM160,51.31,188.69,80H160ZM200,216H56V40h88V88a8,8,0,0,0,8,8h48V216Zm-32-80a8,8,0,0,1-8,8H96a8,8,0,0,1,0-16h64A8,8,0,0,1,168,136Zm0,32a8,8,0,0,1-8,8H96a8,8,0,0,1,0-16h64A8,8,0,0,1,168,168Z"></path>'),
		combine: ph('<path d="M192,40v64a8,8,0,0,1-2.34,5.66L136,163.31v49.38l18.34-18.35a8,8,0,0,1,11.32,11.32l-32,32a8,8,0,0,1-11.32,0l-32-32a8,8,0,0,1,11.32-11.32L120,212.69V163.31L66.34,109.66A8,8,0,0,1,64,104V40a8,8,0,0,1,16,0v60.69l48,48,48-48V40a8,8,0,0,1,16,0Z"></path>'),
		convert: ph('<path d="M224,152a8,8,0,0,1-8,8H192v16h16a8,8,0,0,1,0,16H192v16a8,8,0,0,1-16,0V152a8,8,0,0,1,8-8h32A8,8,0,0,1,224,152ZM92,172a28,28,0,0,1-28,28H56v8a8,8,0,0,1-16,0V152a8,8,0,0,1,8-8H64A28,28,0,0,1,92,172Zm-16,0a12,12,0,0,0-12-12H56v24h8A12,12,0,0,0,76,172Zm88,8a36,36,0,0,1-36,36H112a8,8,0,0,1-8-8V152a8,8,0,0,1,8-8h16A36,36,0,0,1,164,180Zm-16,0a20,20,0,0,0-20-20h-8v40h8A20,20,0,0,0,148,180ZM40,112V40A16,16,0,0,1,56,24h96a8,8,0,0,1,5.66,2.34l56,56A8,8,0,0,1,216,88v24a8,8,0,0,1-16,0V96H152a8,8,0,0,1-8-8V40H56v72a8,8,0,0,1-16,0ZM160,80h28.69L160,51.31Z"></path>'),
		scissors: ph('<path d="M157.73,113.13A8,8,0,0,1,159.82,102L227.48,55.7a8,8,0,0,1,9,13.21l-67.67,46.3a7.92,7.92,0,0,1-4.51,1.4A8,8,0,0,1,157.73,113.13Zm80.87,85.09a8,8,0,0,1-11.12,2.08L136,137.7,93.49,166.78a36,36,0,1,1-9-13.19L121.83,128,84.44,102.41a35.86,35.86,0,1,1,9-13.19l143,97.87A8,8,0,0,1,238.6,198.22ZM80,180a20,20,0,1,0-5.86,14.14A19.85,19.85,0,0,0,80,180ZM74.14,90.13a20,20,0,1,0-28.28,0A19.85,19.85,0,0,0,74.14,90.13Z"></path>'),
		shrink: ph('<path d="M144,104V64a8,8,0,0,1,16,0V84.69l42.34-42.35a8,8,0,0,1,11.32,11.32L171.31,96H192a8,8,0,0,1,0,16H152A8,8,0,0,1,144,104Zm-40,40H64a8,8,0,0,0,0,16H84.69L42.34,202.34a8,8,0,0,0,11.32,11.32L96,171.31V192a8,8,0,0,0,16,0V152A8,8,0,0,0,104,144Zm67.31,16H192a8,8,0,0,0,0-16H152a8,8,0,0,0-8,8v40a8,8,0,0,0,16,0V171.31l42.34,42.35a8,8,0,0,0,11.32-11.32ZM104,56a8,8,0,0,0-8,8V84.69L53.66,42.34A8,8,0,0,0,42.34,53.66L84.69,96H64a8,8,0,0,0,0,16h40a8,8,0,0,0,8-8V64A8,8,0,0,0,104,56Z"></path>'),
		images: ph('<path d="M216,40H72A16,16,0,0,0,56,56V72H40A16,16,0,0,0,24,88V200a16,16,0,0,0,16,16H184a16,16,0,0,0,16-16V184h16a16,16,0,0,0,16-16V56A16,16,0,0,0,216,40ZM72,56H216v62.75l-10.07-10.06a16,16,0,0,0-22.63,0l-20,20-44-44a16,16,0,0,0-22.62,0L72,109.37ZM184,200H40V88H56v80a16,16,0,0,0,16,16H184Zm32-32H72V132l36-36,49.66,49.66a8,8,0,0,0,11.31,0L194.63,120,216,141.38V168ZM160,84a12,12,0,1,1,12,12A12,12,0,0,1,160,84Z"></path>'),
		external: ph('<path d="M224,104a8,8,0,0,1-16,0V59.32l-66.33,66.34a8,8,0,0,1-11.32-11.32L196.68,48H152a8,8,0,0,1,0-16h64a8,8,0,0,1,8,8Zm-40,24a8,8,0,0,0-8,8v72H48V80h72a8,8,0,0,0,0-16H48A16,16,0,0,0,32,80V208a16,16,0,0,0,16,16H176a16,16,0,0,0,16-16V136A8,8,0,0,0,184,128Z"></path>'),
		copy: ph('<path d="M216,32H88a8,8,0,0,0-8,8V80H40a8,8,0,0,0-8,8V216a8,8,0,0,0,8,8H168a8,8,0,0,0,8-8V176h40a8,8,0,0,0,8-8V40A8,8,0,0,0,216,32ZM160,208H48V96H160Zm48-48H176V88a8,8,0,0,0-8-8H96V48H208Z"></path>'),
		check: ph('<path d="M232.49,80.49l-128,128a12,12,0,0,1-17,0l-56-56a12,12,0,1,1,17-17L96,183,215.51,63.51a12,12,0,0,1,17,17Z"></path>'),
		retry: ph('<path d="M224,128a96,96,0,0,1-94.71,96H128A95.38,95.38,0,0,1,62.1,197.8a8,8,0,0,1,11-11.63A80,80,0,1,0,71.43,71.39a3.07,3.07,0,0,1-.26.25L44.59,96H72a8,8,0,0,1,0,16H24a8,8,0,0,1-8-8V56a8,8,0,0,1,16,0V85.8L60.25,60A96,96,0,0,1,224,128Z"></path>'),
		chevron: ph('<path d="M213.66,101.66l-80,80a8,8,0,0,1-11.32,0l-80-80A8,8,0,0,1,53.66,90.34L128,164.69l74.34-74.35a8,8,0,0,1,11.32,11.32Z"></path>'),
		plus: ph('<path d="M224,128a8,8,0,0,1-8,8H136v80a8,8,0,0,1-16,0V136H40a8,8,0,0,1,0-16h80V40a8,8,0,0,1,16,0v80h80A8,8,0,0,1,224,128Z"></path>'),
		close: ph('<path d="M205.66,194.34a8,8,0,0,1-11.32,11.32L128,139.31,61.66,205.66a8,8,0,0,1-11.32-11.32L116.69,128,50.34,61.66A8,8,0,0,1,61.66,50.34L128,116.69l66.34-66.35a8,8,0,0,1,11.32,11.32L139.31,128Z"></path>'),
		github:
			'<svg viewBox="0 0 16 16" fill="currentColor"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/></svg>',
		apple:
			'<svg viewBox="0 0 384 512" fill="currentColor"><path d="M318.7 268.7c-.2-36.7 16.4-64.4 50-84.8-18.8-26.9-47.2-41.7-84.7-44.6-35.5-2.8-74.3 20.7-88.5 20.7-15 0-49.4-19.7-76.4-19.7C63.3 141.2 4 184.8 4 273.5q0 39.3 14.4 81.2c12.8 36.7 59 126.7 107.2 125.2 25.2-.6 43-17.9 75.8-17.9 31.8 0 48.3 17.9 76.4 17.9 48.6-.7 90.4-82.5 102.6-119.3-65.2-30.7-61.7-90-61.7-91.9zm-56.6-164.2c27.3-32.4 24.8-61.9 24-72.5-24.1 1.4-52 16.4-67.9 34.9-17.5 19.8-27.8 44.3-25.6 71.9 26.1 2 49.9-11.4 69.5-34.3z"/></svg>',
	};

	function paintIcons(root = document) {
		for (const el of $$("[data-icon]", root)) {
			if (el.firstChild) continue;
			el.innerHTML = ICONS[el.dataset.icon] || "";
		}
	}

	const icon = (name) => `<span data-icon="${name}">${ICONS[name]}</span>`;

	// The app icon's nib: assets/brand/nib.svg, exported from source/icon.swift, drawn as a mask (.brand-nib).
	const NIB = '<span class="brand-nib"></span>';

	// Colours from the CSS tokens (assets/brand/tokens.css), as [r, g, b].
	const probe = document.createElement("i");
	function cssColor(name) {
		if (!probe.isConnected) {
			probe.hidden = true;
			document.body.append(probe);
		}
		probe.style.color = `var(${name})`;
		const v = getComputedStyle(probe).color;
		return (v.match(/[\d.]+/g) || [0, 0, 0]).slice(0, 3).map(Number);
	}

	async function copyText(text) {
		try {
			await navigator.clipboard.writeText(text);
			return true;
		} catch {
			return false;
		}
	}

	// ── The made-up signer's signature ────────────────────────────────────────
	// Pen strokes on a 600 × 150 card, in the order they're written: "Alex",
	// the x's cross, "Rivera" with its tail, the i's dot, the A's bar, then a flourish.

	const SIG = [
		[
			[24, 114], [36, 94], [50, 64], [62, 38], [71, 20], [78, 30], [83, 58], [88, 88], [94, 103], [104, 98],
			[114, 80], [122, 54], [129, 30], [133, 16], [127, 14], [120, 28], [116, 58], [116, 88], [123, 101],
			[134, 98], [146, 86], [152, 76], [146, 70], [137, 76], [136, 92], [144, 102], [157, 99], [167, 86],
			[174, 80], [180, 90], [184, 101], [194, 104],
		],
		[[172, 104], [182, 90], [194, 74]],
		[
			[228, 106], [230, 76], [233, 44], [236, 22], [252, 14], [270, 18], [277, 32], [268, 46], [252, 54],
			[238, 57], [250, 64], [262, 80], [272, 96], [283, 102], [293, 94], [298, 80], [301, 92], [306, 101],
			[315, 97], [321, 84], [325, 78], [329, 92], [333, 100], [341, 88], [347, 80], [356, 81], [353, 90],
			[361, 100], [371, 97], [377, 86], [377, 80], [386, 82], [392, 80], [395, 91], [399, 100], [408, 97],
			[416, 86], [425, 80], [416, 77], [407, 85], [408, 98], [418, 98], [427, 86], [431, 80], [431, 94],
			[440, 102], [466, 97], [506, 87], [552, 70],
		],
		[[299, 62], [301, 60]],
		[[50, 70], [78, 66], [108, 62]],
		[[218, 126], [292, 120], [382, 115], [472, 112], [544, 104]],
	];

	// The same hand, for initials.
	const INITIALS = [
		[[20, 112], [34, 84], [48, 52], [58, 26], [64, 18], [70, 30], [74, 60], [80, 92], [86, 106]],
		[[38, 72], [62, 68], [88, 64]],
		[[118, 108], [120, 76], [123, 44], [126, 22], [142, 14], [160, 18], [167, 32], [158, 46], [142, 54], [128, 57], [140, 64], [152, 80], [162, 96], [176, 104]],
	];

	const r1 = (n) => Math.round(n * 10) / 10;

	// Catmull-Rom through the points, as cubic Béziers.
	function smoothPath(pts) {
		let d = `M${pts[0][0]},${pts[0][1]}`;
		for (let i = 0; i < pts.length - 1; i++) {
			const p0 = pts[i - 1] || pts[i];
			const p1 = pts[i];
			const p2 = pts[i + 1];
			const p3 = pts[i + 2] || p2;
			const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
			const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
			d += ` C${r1(c1[0])},${r1(c1[1])} ${r1(c2[0])},${r1(c2[1])} ${p2[0]},${p2[1]}`;
		}
		return d;
	}

	const SIG_D = SIG.map(smoothPath);

	// Draws strokes into a PNG trimmed to the ink, the way the app stores a signature.
	function strokesPNG(strokes, ink = "#16245c") {
		const xs = strokes.flat().map((p) => p[0]);
		const ys = strokes.flat().map((p) => p[1]);
		const pad = 10;
		const scale = 2;
		const x0 = Math.min(...xs) - pad;
		const y0 = Math.min(...ys) - pad;
		const w = Math.ceil((Math.max(...xs) + pad - x0) * scale);
		const h = Math.ceil((Math.max(...ys) + pad - y0) * scale);
		const c = document.createElement("canvas");
		c.width = w;
		c.height = h;
		const ctx = c.getContext("2d");
		ctx.scale(scale, scale);
		ctx.translate(-x0, -y0);
		ctx.strokeStyle = ink;
		ctx.lineWidth = 3.6;
		ctx.lineCap = "round";
		ctx.lineJoin = "round";
		for (const s of strokes) ctx.stroke(new Path2D(smoothPath(s)));
		return { src: c.toDataURL("image/png"), w, h };
	}

	// Writes paths in, one stroke after another. `onPoint` gets each pen position.
	async function writePaths(paths, { speed = 0.75, onPoint, alive = () => true } = {}) {
		const lens = paths.map((p) => p.getTotalLength());
		paths.forEach((p, i) => {
			p.style.strokeDasharray = `${lens[i]} ${lens[i]}`;
			p.style.strokeDashoffset = String(lens[i]);
		});
		if (reduced) {
			for (const p of paths) p.style.strokeDashoffset = "0";
			return;
		}
		for (let i = 0; i < paths.length; i++) {
			const p = paths[i];
			const len = lens[i];
			const dur = Math.max(90, len / speed);
			await new Promise((done) => {
				const t0 = performance.now();
				const step = (now) => {
					if (!alive()) return done();
					const t = Math.min(1, (now - t0) / dur);
					// A pen speeds up through a stroke and slows into its end.
					const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
					p.style.strokeDashoffset = String(len * (1 - e));
					onPoint?.(p, p.getPointAtLength(len * e));
					if (t < 1) requestAnimationFrame(step);
					else done();
				};
				requestAnimationFrame(step);
			});
			if (!alive()) return;
			await sleep(60);
		}
	}

	// ── Segmented controls ────────────────────────────────────────────────────

	function layoutSeg(seg, animate = true) {
		const thumb = $(".seg-thumb", seg);
		const on = $('button[aria-checked="true"]', seg);
		if (!thumb || !on) return;
		if (!animate) thumb.style.transition = "none";
		thumb.style.width = `${on.offsetWidth}px`;
		thumb.style.transform = `translateX(${on.offsetLeft - 3}px)`;
		if (!animate) requestAnimationFrame(() => (thumb.style.transition = ""));
	}

	// ── The sky: the same layers as the app's welcome (assets/brand/sky.js) ──
	// The hero gets the full composition; the download section a crop. Stars and the signature stroke are drawn
	// once; the star stream drifts only while it is on screen and the tab is showing.

	async function buildSky() {
		let sky;
		try {
			sky = await import("./assets/brand/sky.js");
		} catch {
			return;
		}
		for (const el of $$("[data-stars]")) {
			const [w, h] = el.dataset.stars.split(" ").map(Number);
			el.innerHTML = sky.starFieldSVG(w, h, { count: Number(el.dataset.count || 95), seed: Number(el.dataset.seed || 20261218) });
		}
		const sig = $("#hero-sig");
		if (sig) sig.innerHTML = sky.signatureSVG({ ink: "var(--sky-ink)", head: "var(--sky-head)", id: "hero-sig" });
		const stream = $("#hero-stream");
		if (stream) sky.mountStream(stream, { count: innerWidth < 700 ? 320 : 560, seed: 3, pour: !OG, still: reduced || OG });
	}

	// ── Hero: the small app window, with Smart Fill and a line to sign ────────

	const FILLS = [
		{ key: "name", text: "Alex Rivera" },
		{ key: "emp", text: "E-10422" },
		{ key: "dept", text: "Design" },
		{ key: "email", text: "alex@harborpine.example" },
		{ key: "sig" },
		{ key: "date", text: TODAY },
	];

	const touch = matchMedia("(pointer: coarse)").matches;
	const STATUS = {
		idle: `Press Smart Fill, or sign the line with your ${touch ? "finger" : "mouse"}.`,
		signed: "Signed. Press Smart Fill for the rest.",
		filling: "Finding the blanks that ask for you",
		done: "Export names the copy equipment-loan-form-signed.pdf.",
	};

	const hero = { state: "idle", drew: false, token: 0 };
	let toastTimer = 0;
	let pad = null;

	function setStatus(text) {
		const el = $("#hero-status");
		if (el.textContent === text) return;
		el.textContent = text;
		el.classList.remove("swap-text");
		void el.offsetWidth;
		el.classList.add("swap-text");
	}

	function setNavStatus(state) {
		const btn = $("#nav-status");
		const ic = $("#ns-icon");
		const label = $("#ns-text");
		btn.classList.toggle("done", state === "done");
		if (state === "filling") {
			ic.innerHTML = '<span class="spin"></span>';
			label.textContent = "Smart Filling";
		} else if (state === "done") {
			ic.innerHTML = icon("check");
			label.textContent = "6 blanks filled";
		} else {
			ic.innerHTML = icon("fill");
			label.textContent = "Smart Fill";
		}
	}

	function setHeroState(state) {
		hero.state = state;
		const fill = $("#mini-fill");
		const label = $(".mini-fill-label", fill);
		fill.classList.toggle("busy", state === "filling");
		fill.setAttribute("aria-busy", String(state === "filling"));
		label.textContent = state === "filling" ? "Smart Filling" : state === "done" ? "Start over" : "Smart Fill";
		$(".mini-btn-ic [data-icon]", fill).outerHTML = icon(state === "done" ? "retry" : "fill");
		$("#mini-save").disabled = state !== "done";
		setNavStatus(state);
		if (state === "filling") setStatus(STATUS.filling);
		else if (state === "done") setStatus(STATUS.done);
		else setStatus(hero.drew ? STATUS.signed : STATUS.idle);
	}

	function showToast(html, ms = 5200) {
		const t = $("#mini-toast");
		t.innerHTML = html;
		paintIcons(t);
		t.classList.add("on");
		clearTimeout(toastTimer);
		toastTimer = setTimeout(() => t.classList.remove("on"), ms);
	}

	async function typeInto(blank, text, token) {
		blank.classList.add("lit");
		const val = document.createElement("span");
		val.className = "val typing";
		blank.append(val);
		if (reduced || OG) {
			val.textContent = text;
		} else {
			await sleep(160);
			for (const ch of text) {
				if (token !== hero.token) return;
				val.textContent += ch;
				await sleep(18 + Math.random() * 26);
			}
			await sleep(120);
		}
		val.classList.remove("typing");
		blank.classList.remove("lit");
	}

	async function writeSignature(token) {
		const svg = $("#sig-svg");
		const blank = $("#sig-blank");
		const nib = $("#nib");
		const sheet = $("#sheet");
		svg.innerHTML = SIG_D.map((d) => `<path d="${d}"/>`).join("");
		blank.classList.add("lit");
		$("#sig-hint").classList.add("gone");
		if (OG) {
			for (const p of $$("path", svg)) p.style.strokeDashoffset = "0";
			blank.classList.remove("lit");
			return;
		}
		await sleep(180);
		nib.classList.add("on");
		await writePaths($$("path", svg), {
			speed: 0.8,
			alive: () => token === hero.token,
			onPoint: (p, pt) => {
				const m = svg.getScreenCTM();
				const s = sheet.getBoundingClientRect();
				if (!m) return;
				const q = new DOMPoint(pt.x, pt.y).matrixTransform(m);
				nib.style.transform = `translate(${q.x - s.left}px, ${q.y - s.top}px)`;
			},
		});
		nib.classList.remove("on");
		blank.classList.remove("lit");
	}

	async function runFill() {
		if (hero.state === "filling") return;
		if (hero.state === "done") {
			resetHero();
			return;
		}
		const token = ++hero.token;
		setHeroState("filling");
		$("#mini-toast").classList.remove("on");
		await sleep(reduced || OG ? 0 : 520);
		for (const f of FILLS) {
			if (token !== hero.token) return;
			if (f.key === "sig") {
				// A signature drawn by the visitor stays; Smart Fill only fills empty blanks.
				if (!hero.drew) await writeSignature(token);
				continue;
			}
			const blank = $(`[data-fill="${f.key}"]`);
			if (blank.querySelector(".val")) continue;
			await typeInto(blank, f.text, token);
		}
		if (token !== hero.token) return;
		setHeroState("done");
		if (!OG)
			showToast(
				`${icon("check")}<span class="toast-text">Filled 6 blanks</span><a href="#demo" data-demo-link>Try the real app</a>`,
			);
	}

	function resetHero() {
		hero.token++;
		for (const v of $$("#sheet .val")) v.remove();
		for (const b of $$("#sheet .blank")) b.classList.remove("lit");
		$("#sig-svg").innerHTML = "";
		$("#nib").classList.remove("on");
		pad?.clear();
		$("#mini-toast").classList.remove("on");
		setHeroState("idle");
	}

	function wirePad() {
		const blank = $("#sig-blank");
		const canvas = $("#sig-pad");
		const ctx = canvas.getContext("2d");
		const clearBtn = $("#sig-clear");
		let strokes = [];
		let cur = null;
		let dpr = 1;
		let inkRGB = cssColor("--sig-ink");

		const size = () => {
			dpr = Math.min(2, devicePixelRatio || 1);
			canvas.width = Math.round(canvas.clientWidth * dpr);
			canvas.height = Math.round(canvas.clientHeight * dpr);
			redraw();
		};

		const seg = (a, b, wdt) => {
			ctx.lineWidth = wdt;
			ctx.beginPath();
			ctx.moveTo(a.x, a.y);
			ctx.lineTo(b.x, b.y);
			ctx.stroke();
		};

		const style = () => {
			ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
			ctx.strokeStyle = `rgb(${inkRGB.join(",")})`;
			ctx.lineCap = "round";
			ctx.lineJoin = "round";
		};

		function redraw() {
			ctx.setTransform(1, 0, 0, 1, 0, 0);
			ctx.clearRect(0, 0, canvas.width, canvas.height);
			style();
			for (const s of strokes) for (let i = 1; i < s.length; i++) seg(s[i - 1], s[i], s[i].w);
		}

		const at = (e) => {
			const r = canvas.getBoundingClientRect();
			return { x: e.clientX - r.left, y: e.clientY - r.top, t: performance.now(), w: 2.6 };
		};

		canvas.addEventListener("pointerdown", (e) => {
			if (hero.state === "filling") return;
			e.preventDefault();
			canvas.setPointerCapture(e.pointerId);
			// Signing by hand replaces the signature Smart Fill wrote.
			if (!hero.drew && $("#sig-svg").firstChild) $("#sig-svg").innerHTML = "";
			cur = [at(e)];
			strokes.push(cur);
			$("#sig-hint").classList.add("gone");
		});
		canvas.addEventListener("pointermove", (e) => {
			if (!cur) return;
			const p = at(e);
			const q = cur[cur.length - 1];
			const dist = Math.hypot(p.x - q.x, p.y - q.y);
			if (dist < 1.2) return;
			const v = dist / Math.max(1, p.t - q.t);
			// Faster strokes come out thinner, like ink.
			p.w = Math.max(1.3, Math.min(3.4, 3.6 - v * 1.1));
			p.w = q.w * 0.6 + p.w * 0.4;
			cur.push(p);
			style();
			seg(q, p, p.w);
		});
		const end = () => {
			if (!cur) return;
			cur = null;
			hero.drew = true;
			clearBtn.classList.add("on");
			clearBtn.tabIndex = 0;
			if (hero.state === "idle") setStatus(STATUS.signed);
		};
		canvas.addEventListener("pointerup", end);
		canvas.addEventListener("pointercancel", end);

		clearBtn.addEventListener("click", () => {
			api.clear();
			if (hero.state === "done") $("#sig-svg").innerHTML = "";
			if (hero.state === "idle") setStatus(STATUS.idle);
		});

		const api = {
			clear() {
				strokes = [];
				cur = null;
				hero.drew = false;
				redraw();
				clearBtn.classList.remove("on");
				clearBtn.tabIndex = -1;
				$("#sig-hint").classList.remove("gone");
			},
		};
		addEventListener("ss-theme", () => {
			inkRGB = cssColor("--sig-ink");
			redraw();
		});
		new ResizeObserver(size).observe(blank);
		return api;
	}

	function buildHero() {
		$("#nib").innerHTML = NIB;
		pad = wirePad();
		$("#mini-fill").addEventListener("click", runFill);
		$("#mini-save").addEventListener("click", () => {
			showToast(
				`${icon("download")}<span class="toast-text">The live demo exports a real signed PDF</span><a href="#demo" data-demo-link>Open it</a>`,
			);
		});
		$("#mini-toast").addEventListener("click", (e) => {
			const a = e.target.closest("[data-demo-link]");
			if (!a) return;
			e.preventDefault();
			$("#mini-toast").classList.remove("on");
			scrollToEl($("#demo"));
		});
		$("#nav-status").addEventListener("click", async () => {
			const top = $("#hero").getBoundingClientRect();
			const away = top.bottom < innerHeight * 0.6;
			if (away) {
				scrollToEl($("#top"), 0);
				await sleep(reduced ? 0 : 700);
			}
			if (hero.state !== "done") runFill();
		});
		setHeroState("idle");
	}

	// ── Live demo: the app's own page, in a window ────────────────────────────

	const SAMPLE_DEFAULT = "equipment-loan-form.pdf";
	const demo = { frame: null, app: null, loading: false, pending: null };

	function demoSets() {
		const style = { font: "helvetica", size: 12, bold: false, italic: false, underline: false, color: "#111111" };
		const signature = strokesPNG(SIG);
		const initials = strokesPNG(INITIALS);
		return [
			{
				id: "s-demo-work",
				name: "Work",
				signature,
				initials,
				details: [
					{ key: "Name", value: "Alex Rivera" },
					{ key: "Email", value: "alex@harborpine.example" },
					{ key: "Phone", value: "+1 555 0100" },
					{ key: "Company", value: "Harbor & Pine Design Co." },
					{ key: "Department", value: "Design" },
					{ key: "Employee No.", value: "E-10422" },
				],
				dateFormat: "long",
				style,
			},
			{
				id: "s-demo-personal",
				name: "Personal",
				signature,
				initials,
				details: [
					{ key: "Name", value: "Alex Rivera" },
					{ key: "Email", value: "alex.rivera@example.com" },
					{ key: "Phone", value: "+1 555 0100" },
					{ key: "Address", value: "12 Example Street, Springfield" },
				],
				dateFormat: "long",
				style: { ...style, font: "times" },
			},
		];
	}

	const appTheme = () => {
		const t = currentTheme();
		return t === "auto" ? "system" : t;
	};

	// The demo keeps its settings under the app's own "sign." keys; nothing else is touched.
	function seedDemo(force) {
		try {
			if (force) for (const k of Object.keys(localStorage)) if (k.startsWith("sign.")) localStorage.removeItem(k);
			if (!localStorage.getItem("sign.sigSets")) {
				const sets = demoSets();
				localStorage.setItem("sign.sigSets", JSON.stringify(sets));
				localStorage.setItem("sign.activeSet", JSON.stringify(sets[0].id));
			}
			localStorage.setItem("sign.theme", JSON.stringify(appTheme()));
		} catch {}
	}

	async function waitFor(get, ms) {
		const t0 = performance.now();
		while (performance.now() - t0 < ms) {
			try {
				const v = get();
				if (v) return v;
			} catch {}
			await sleep(80);
		}
		return null;
	}

	function b64(buf) {
		const bytes = new Uint8Array(buf);
		let s = "";
		for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
		return btoa(s);
	}

	function demoFailed() {
		const box = $("#win-loading");
		box.classList.add("failed");
		box.innerHTML = 'The demo didn’t load.&nbsp;<a class="inline" href="app/Sign.html" target="_blank" rel="noopener">Open it in a new tab</a>';
	}

	function loadDemo() {
		if (demo.loading) return;
		demo.loading = true;
		seedDemo(false);
		const fit = $("#win-fit");
		const frame = document.createElement("iframe");
		frame.title = "Smart Sign, running in this page";
		frame.src = "app/Sign.html";
		demo.frame = frame;
		fit.append(frame);
		const timer = setTimeout(() => !demo.app && demoFailed(), 20000);
		frame.addEventListener("load", async () => {
			demo.app = await waitFor(() => frame.contentWindow.signApp, 10000);
			clearTimeout(timer);
			if (!demo.app) return demoFailed();
			await sleep(150);
			frame.classList.add("ready");
			$("#win-loading").classList.add("gone");
			const first = demo.pending || SAMPLE_DEFAULT;
			demo.pending = null;
			openSample(first);
		});
	}

	async function openSample(file) {
		const btn = $(`[data-sample="${file}"]`);
		if (!demo.app) {
			demo.pending = file;
			for (const b of $$(".sample")) b.classList.toggle("busy", b === btn);
			loadDemo();
			return;
		}
		btn?.classList.add("busy");
		try {
			const res = await fetch(`samples/${file}`);
			if (!res.ok) throw new Error(String(res.status));
			const data = b64(await res.arrayBuffer());
			demo.app.openPayload([{ data, name: file, path: `/samples/${file}` }]);
			for (const b of $$(".sample")) b.classList.toggle("on", b === btn);
		} catch {
			btn?.classList.remove("on");
		} finally {
			for (const b of $$(".sample")) b.classList.remove("busy");
		}
	}

	function buildDemo() {
		const fit = $("#win-fit");
		const win = $("#win");
		new ResizeObserver(() => win.style.setProperty("--s", String(fit.clientWidth / 1200))).observe(fit);
		const io = new IntersectionObserver(
			([e]) => {
				if (!e.isIntersecting) return;
				io.disconnect();
				loadDemo();
			},
			{ rootMargin: "900px 0px" },
		);
		io.observe(fit);
		for (const b of $$(".sample")) b.addEventListener("click", () => openSample(b.dataset.sample));
		$("#demo-reset").addEventListener("click", async () => {
			const btn = $("#demo-reset");
			btn.disabled = true;
			seedDemo(true);
			demo.app = null;
			demo.pending = SAMPLE_DEFAULT;
			for (const b of $$(".sample")) b.classList.remove("on");
			if (demo.frame) {
				demo.frame.classList.remove("ready");
				$("#win-loading").classList.remove("gone");
				await sleep(200);
				demo.frame.src = "app/Sign.html";
			} else loadDemo();
			await waitFor(() => demo.app, 15000);
			btn.disabled = false;
		});
		addEventListener("ss-theme", () => {
			try {
				demo.app?.setTheme(appTheme());
			} catch {}
		});
	}

	// ── How it works: the steps light up in turn ──────────────────────────────

	function buildPipe() {
		const steps = $$(".pipe-step");
		const fill = $("#pipe-fill");
		const nib = $("#pipe-nib");
		nib.innerHTML = NIB;
		const n = steps.length;
		let i = -1;
		let timer = 0;
		const show = (k) => {
			i = k;
			steps.forEach((s, j) => s.classList.toggle("lit", j <= k));
			const pct = (k / (n - 1)) * 100;
			fill.style.width = `${pct}%`;
			nib.style.left = `${pct}%`;
		};
		if (reduced) return show(n - 1);
		const tick = () => {
			show(i >= n - 1 ? 0 : i + 1);
			timer = setTimeout(tick, i === n - 1 ? 3200 : 1700);
		};
		new IntersectionObserver(
			([e]) => {
				clearTimeout(timer);
				if (e.isIntersecting) timer = setTimeout(tick, i < 0 ? 400 : 900);
			},
			{ threshold: 0.4 },
		).observe($("#pipe"));
	}

	// ── Feature tiles: small live views of the app ────────────────────────────

	// Runs `step` on a loop while `el` is on screen.
	function whileVisible(el, step, gap) {
		let timer = 0;
		let on = false;
		const run = async () => {
			if (!on) return;
			const wait = await step();
			if (on) timer = setTimeout(run, wait ?? gap);
		};
		new IntersectionObserver(
			([e]) => {
				const was = on;
				on = e.isIntersecting;
				clearTimeout(timer);
				if (on && !was) timer = setTimeout(run, 600);
			},
			{ threshold: 0.35 },
		).observe(el);
	}

	function buildSets() {
		const box = $("#mini-set");
		const SETS = [
			{
				name: "Work",
				font: "Helvetica 12",
				color: "#1f3fbf",
				rows: [
					["Name", "Alex Rivera"],
					["Email", "alex@harborpine.example"],
					["Employee No.", "E-10422"],
				],
			},
			{
				name: "Personal",
				font: "Times 12",
				color: "#111111",
				rows: [
					["Name", "Alex Rivera"],
					["Email", "alex.rivera@example.com"],
					["Phone", "+1 555 0100"],
				],
			},
		];
		box.innerHTML = `
			<div class="ms-top"><span class="ms-pick"><span class="ms-name"></span>${icon("chevron")}</span><span class="ms-style"><i></i><span></span></span></div>
			<div class="ms-sig"><svg viewBox="0 0 600 150">${SIG_D.map((d) => `<path d="${d}"/>`).join("")}</svg></div>
			<div class="ms-rows">${SETS[0].rows.map(() => '<div class="ms-row"><b></b><span></span></div>').join("")}</div>`;
		let k = 0;
		const show = (set, animate) => {
			$(".ms-name", box).textContent = set.name;
			$(".ms-style span", box).textContent = set.font;
			$(".ms-style i", box).style.setProperty("--c", set.color);
			$$(".ms-row", box).forEach((row, j) => {
				const [key, value] = set.rows[j];
				const v = $("span", row);
				$("b", row).textContent = key;
				if (v.textContent === value) return;
				v.textContent = value;
				if (animate) {
					v.classList.remove("in");
					void v.offsetWidth;
					v.style.animationDelay = `${j * 70}ms`;
					v.classList.add("in");
				}
			});
		};
		show(SETS[0], false);
		if (reduced) return;
		const paths = $$(".ms-sig path", box);
		whileVisible(
			box,
			async () => {
				const pick = $(".ms-pick", box);
				pick.classList.add("pressed");
				await sleep(160);
				pick.classList.remove("pressed");
				k = (k + 1) % SETS.length;
				show(SETS[k], true);
				await writePaths(paths, { speed: 1.4 });
				return 2600;
			},
			2600,
		);
		writePaths(paths, { speed: 99 });
	}

	function buildDetails() {
		const box = $("#mini-details");
		const DETAILS = [
			["Name", "Alex Rivera"],
			["Department", "Design"],
			["Employee No.", "E-10422"],
		];
		box.innerHTML = `
			<div class="ui md-list">${DETAILS.map(([k, v]) => `<div class="md-row"><b>${esc(k)}</b><span>${esc(v)}</span></div>`).join("")}</div>
			<div class="md-line"><span class="lab">Employee No.:</span><span class="blank"></span></div>`;
		const rows = $$(".md-row", box);
		const lab = $(".md-line .lab", box);
		const blank = $(".md-line .blank", box);
		if (reduced) {
			blank.innerHTML = '<span class="val">E-10422</span>';
			return;
		}
		let k = -1;
		whileVisible(
			box,
			async () => {
				k = (k + 1) % DETAILS.length;
				const [key, value] = DETAILS[k];
				blank.innerHTML = "";
				lab.textContent = `${key}:`;
				rows[k].classList.add("pressed");
				await sleep(220);
				rows[k].classList.remove("pressed");
				blank.classList.add("lit");
				const val = document.createElement("span");
				val.className = "val typing";
				blank.append(val);
				for (const ch of value) {
					val.textContent += ch;
					await sleep(30 + Math.random() * 30);
				}
				val.classList.remove("typing");
				blank.classList.remove("lit");
				return 1900;
			},
			1900,
		);
	}

	function buildTabs() {
		const box = $("#mini-tabs");
		box.classList.add("ui");
		const DOCS = {
			"equipment-loan-form": [1, 0, 0, 1, 0, 2],
			nda: [1, 0, 0, 0, 0, 0, 1],
			"consent-form": [1, 0, 1, 0, 2],
		};
		box.innerHTML = `<div class="mt-strip"><button class="mt-add" tabindex="-1">${icon("plus")}</button></div><div class="mt-page"></div>`;
		const strip = $(".mt-strip", box);
		const page = $(".mt-page", box);
		const add = $(".mt-add", box);
		const tab = (name) => {
			const t = document.createElement("span");
			t.className = "mt-tab";
			t.dataset.name = name;
			t.innerHTML = `${icon("file")}<span>${esc(name)}</span>`;
			$("[data-icon]", t).style.cssText = "width:12px;height:12px";
			return t;
		};
		const doc = (name) => {
			const lines = DOCS[name]
				.map((v) => (v === 1 ? '<i class="h"></i>' : v === 2 ? '<i class="sig"></i>' : `<i${Math.random() > 0.5 ? ' class="s"' : ""}></i>`))
				.join("");
			page.innerHTML = `<div class="mt-doc in">${lines}<i></i><i class="s"></i></div>`;
		};
		const activate = (name) => {
			for (const t of $$(".mt-tab", strip)) t.classList.toggle("on", t.dataset.name === name);
			doc(name);
		};
		strip.insertBefore(tab("equipment-loan-form"), add);
		strip.insertBefore(tab("nda"), add);
		activate("equipment-loan-form");
		if (reduced) return;
		let step = 0;
		whileVisible(
			box,
			async () => {
				step = (step + 1) % 3;
				if (step === 1) {
					add.classList.add("pressed");
					await sleep(160);
					add.classList.remove("pressed");
					const t = tab("consent-form");
					t.classList.add("enter");
					strip.insertBefore(t, add);
					activate("consent-form");
				} else if (step === 2) {
					activate("nda");
				} else {
					const t = $('[data-name="consent-form"]', strip);
					t.classList.add("leave");
					activate("equipment-loan-form");
					await sleep(320);
					t.remove();
				}
				return 1900;
			},
			1900,
		);
	}

	function buildTools() {
		const box = $("#mini-tools");
		const TOOLS = [
			["combine", "Combine", "3 PDFs", "1 PDF, 9 pages"],
			["convert", "Convert", "photo.jpg", "photo.pdf"],
			["scissors", "Split", "nda.pdf", "2 files"],
			["shrink", "Compress", "5.6 MB", "201 KB"],
			["images", "Pages as images", "nda.pdf", "2 PNGs"],
			["file", "Text", "nda.pdf", "nda.txt"],
		];
		box.innerHTML = `
			<div class="ui mt-size"><span class="tabular"></span><span class="mt-bar"><i></i></span><span class="tabular"></span></div>
			<div class="mt-chips">${TOOLS.map(([ic, name]) => `<span class="chip">${icon(ic)}${esc(name)}</span>`).join("")}</div>`;
		const chips = $$(".chip", box);
		const [from, , to] = $(".mt-size", box).children;
		const bar = $(".mt-bar i", box);
		let k = 2;
		const show = async (j, animate) => {
			chips.forEach((c, i) => c.classList.toggle("on", i === j));
			const [, , a, b] = TOOLS[j];
			from.textContent = a;
			to.textContent = "";
			bar.style.transition = "none";
			bar.style.width = "0%";
			void bar.offsetWidth;
			bar.style.transition = "";
			if (!animate) {
				bar.style.width = "100%";
				to.textContent = b;
				return;
			}
			bar.style.width = "100%";
			await sleep(1300);
			to.textContent = b;
		};
		show(3, false);
		if (reduced) return;
		whileVisible(
			box,
			async () => {
				k = (k + 1) % TOOLS.length;
				await show(k, true);
				return 1500;
			},
			1500,
		);
	}

	function buildPages() {
		const box = $("#mini-pages");
		const lines = (n) =>
			'<i class="h"></i>' + Array.from({ length: n }, (_, i) => `<i${i % 3 === 2 ? ' class="s"' : ""}></i>`).join("");
		box.innerHTML = [5, 7, 4, 6, 5]
			.map((n, i) => `<div class="mp-page" data-id="${i}"><div class="mp-in">${lines(n)}</div><b>${i + 1}</b></div>`)
			.join("");
		const number = () => $$(".mp-page", box).forEach((p, i) => ($("b", p).textContent = String(i + 1)));
		// Moves a page to a new place, animating every page from where it was.
		const move = (from, to) => {
			const pages = $$(".mp-page", box);
			const before = new Map(pages.map((p) => [p, p.getBoundingClientRect().left]));
			const el = pages[from];
			el.classList.add("lift");
			const ref = $$(".mp-page", box).filter((p) => p !== el)[to];
			box.insertBefore(el, ref || null);
			for (const p of pages) {
				const dx = before.get(p) - p.getBoundingClientRect().left;
				if (!dx) continue;
				p.style.transition = "none";
				p.style.transform = `translateX(${dx}px)${p === el ? " translateY(-8px)" : ""}`;
				void p.offsetWidth;
				p.style.transition = "transform 620ms var(--spring-soft)";
				p.style.transform = "";
			}
			number();
			setTimeout(() => el.classList.remove("lift"), 650);
		};
		if (reduced) return;
		let step = 0;
		whileVisible(
			box,
			async () => {
				step = (step + 1) % 4;
				if (step === 1) move(3, 1);
				else if (step === 2) $$(".mp-page", box)[3].classList.add("turned");
				else if (step === 3) $$(".mp-page", box)[3].classList.remove("turned");
				else move(1, 3);
				return 1500;
			},
			1500,
		);
	}

	function buildKeys() {
		const box = $("#mini-keys");
		box.classList.add("ui");
		const KEYS = [
			["Smart Fill", ["⇧", "⌘", "F"]],
			["Export signed PDF", ["⌘", "E"]],
			["Signature", ["S"]],
			["Date", ["D"]],
		];
		box.innerHTML = KEYS.map(
			([label, keys]) =>
				`<div class="mk-row"><span>${esc(label)}</span><span class="mk-keys">${keys.map((k) => `<span class="key">${k}</span>`).join("")}</span></div>`,
		).join("");
		if (reduced) return;
		const rows = $$(".mk-row", box);
		let k = -1;
		whileVisible(
			box,
			async () => {
				k = (k + 1) % rows.length;
				const keys = $$(".key", rows[k]);
				for (const key of keys) {
					key.classList.add("down");
					await sleep(70);
				}
				await sleep(260);
				for (const key of keys) key.classList.remove("down");
				return 900;
			},
			900,
		);
	}

	// ── Copy buttons ──────────────────────────────────────────────────────────

	function buildSnippets() {
		for (const b of $$("[data-copy]")) {
			let t = 0;
			b.addEventListener("click", async () => {
				const ok = await copyText(b.dataset.copy);
				const slot = $("[data-icon]", b);
				if (!ok) {
					const code = b.parentElement.querySelector("code");
					const range = document.createRange();
					range.selectNodeContents(code);
					getSelection().removeAllRanges();
					getSelection().addRange(range);
					return;
				}
				b.classList.add("done");
				slot.innerHTML = ICONS.check;
				b.setAttribute("aria-label", "Copied");
				clearTimeout(t);
				t = setTimeout(() => {
					b.classList.remove("done");
					slot.innerHTML = ICONS.copy;
					b.setAttribute("aria-label", "Copy the install command");
				}, 1800);
			});
		}
	}

	// ── Appearance ────────────────────────────────────────────────────────────

	function currentTheme() {
		const t = document.documentElement.getAttribute("data-theme");
		return t === "light" || t === "dark" ? t : "auto";
	}

	// Dark mode is the .dark class on <html>, as in the app, so both read the same tokens.css.
	function applyDark() {
		const t = currentTheme();
		const dark = t === "dark" || (t === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
		document.documentElement.classList.toggle("dark", dark);
	}

	function wireTheme() {
		const seg = $("#theme-seg");
		const sync = (animate) => {
			for (const b of $$("[data-theme-opt]", seg)) b.setAttribute("aria-checked", String(b.dataset.themeOpt === currentTheme()));
			layoutSeg(seg, animate);
		};
		for (const b of $$("[data-theme-opt]", seg))
			b.addEventListener("click", () => {
				const pref = b.dataset.themeOpt;
				if (pref === "auto") document.documentElement.removeAttribute("data-theme");
				else document.documentElement.setAttribute("data-theme", pref);
				applyDark();
				try {
					if (pref === "auto") localStorage.removeItem("ss-theme");
					else localStorage.setItem("ss-theme", pref);
				} catch {}
				sync(true);
				dispatchEvent(new Event("ss-theme"));
			});
		matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
			applyDark();
			dispatchEvent(new Event("ss-theme"));
		});
		document.fonts?.ready.then(() => sync(false));
		requestAnimationFrame(() => sync(false));
	}

	// ── Nav: a thumb that follows the section you're in ───────────────────────

	function buildNav() {
		const links = $$("#nav-links a");
		const thumb = $(".nav-thumb");
		const move = (a) => {
			if (!a) {
				thumb.style.opacity = "0";
				return;
			}
			thumb.style.opacity = "1";
			thumb.style.width = `${a.offsetWidth}px`;
			thumb.style.transform = `translateX(${a.offsetLeft}px)`;
		};
		let currentLink = null;
		for (const a of links) a.addEventListener("mouseenter", () => move(a));
		$("#nav-links").addEventListener("mouseleave", () => move(currentLink));
		const sections = links.map((a) => $(a.getAttribute("href"))).filter(Boolean);
		const io = new IntersectionObserver(
			(entries) => {
				for (const e of entries) {
					if (!e.isIntersecting) continue;
					const a = links.find((l) => l.getAttribute("href") === `#${e.target.id}`) || null;
					links.forEach((l) => l.classList.toggle("current", l === a));
					currentLink = a;
					move(currentLink);
				}
			},
			{ rootMargin: "-45% 0px -50% 0px" },
		);
		for (const s of sections) io.observe(s);
		new IntersectionObserver(
			([e]) => {
				if (!e.isIntersecting) return;
				links.forEach((l) => l.classList.remove("current"));
				currentLink = null;
				move(null);
			},
			{ rootMargin: "-45% 0px -50% 0px" },
		).observe($("#hero"));
	}

	function stickyNav() {
		const nav = $("#nav");
		const sentinel = document.createElement("div");
		sentinel.style.cssText = "position:absolute;top:0;height:1px;width:1px;pointer-events:none";
		document.body.prepend(sentinel);
		new IntersectionObserver(([e]) => nav.classList.toggle("is-stuck", !e.isIntersecting)).observe(sentinel);
	}

	function reveals() {
		const io = new IntersectionObserver(
			(entries) => {
				for (const e of entries) {
					if (!e.isIntersecting) continue;
					e.target.classList.add("in");
					io.unobserve(e.target);
				}
			},
			{ threshold: 0.12, rootMargin: "0px 0px -6% 0px" },
		);
		for (const el of $$(".reveal")) io.observe(el);
	}

	// ── Release info ──────────────────────────────────────────────────────────

	async function releaseInfo() {
		let data = null;
		try {
			data = JSON.parse(sessionStorage.getItem("ss-release") || "null");
		} catch {}
		if (!data) {
			try {
				const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
					headers: { Accept: "application/vnd.github+json" },
				});
				if (!r.ok) return;
				const j = await r.json();
				const dmg = (j.assets || []).find((a) => a.name.endsWith(".dmg"));
				data = { tag: j.tag_name, size: dmg?.size ?? null };
				try {
					sessionStorage.setItem("ss-release", JSON.stringify(data));
				} catch {}
			} catch {
				return;
			}
		}
		if (data.tag) for (const el of $$("[data-version]")) el.textContent = data.tag;
		if (data.size) {
			const mb = Math.max(1, Math.round(data.size / 1_000_000));
			for (const el of $$("[data-size]")) el.textContent = ` (about ${mb} MB)`;
		}
	}

	function init() {
		if (OG) {
			document.documentElement.setAttribute("data-theme", "dark");
			document.documentElement.classList.add("og", "dark");
		}
		smoothScroll();
		paintIcons();
		buildSky();
		buildHero();
		buildDemo();
		buildPipe();
		buildSets();
		buildDetails();
		buildTabs();
		buildTools();
		buildPages();
		buildKeys();
		buildSnippets();
		wireTheme();
		buildNav();
		stickyNav();
		reveals();
		for (const a of $$("[data-download]")) a.href = DMG_URL;
		releaseInfo();
		// ?og renders the social card (source/build-og.sh): dark, no nav, already filled in.
		if (OG) runFill();
	}

	if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
	else init();
})();
