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

	const s20 = (p) =>
		`<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`;
	// The app's own icons are Lucide, on a 24 grid.
	const s24 = (p) =>
		`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`;

	const ICONS = {
		fill: s24(
			'<path d="M12 20h-1a2 2 0 0 1-2-2 2 2 0 0 1-2 2H6"/><path d="M13 8h7a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-7"/><path d="M5 16H4a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h1"/><path d="M6 4h1a2 2 0 0 1 2 2 2 2 0 0 1 2-2h1"/><path d="M9 6v12"/>',
		),
		download: s24('<path d="M12 15V3"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/>'),
		pen: s24(
			'<path d="M13 21h8"/><path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/>',
		),
		grid: s24(
			'<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>',
		),
		file: s24(
			'<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
		),
		combine: s24(
			'<path d="M20 7h-3a2 2 0 0 1-2-2V2"/><path d="M9 18a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h7l4 4v10a2 2 0 0 1-2 2Z"/><path d="M3 7.6v12.8A1.6 1.6 0 0 0 4.6 22h9.8"/>',
		),
		convert: s24(
			'<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>',
		),
		scissors: s24(
			'<circle cx="6" cy="6" r="3"/><path d="M8.12 8.12 12 12"/><path d="M20 4 8.12 15.88"/><circle cx="6" cy="18" r="3"/><path d="M14.8 14.8 20 20"/>',
		),
		shrink: s24(
			'<path d="m15 15 6 6m-6-6v4.8m0-4.8h4.8"/><path d="M9 19.8V15m0 0H4.2M9 15l-6 6"/><path d="M15 4.2V9m0 0h4.8M15 9l6-6"/><path d="M9 4.2V9m0 0H4.2M9 9 3 3"/>',
		),
		images: s24(
			'<path d="M18 22H4a2 2 0 0 1-2-2V6"/><path d="m22 13-1.296-1.296a2.41 2.41 0 0 0-3.408 0L11 18"/><circle cx="12" cy="8" r="2"/><rect width="16" height="16" x="6" y="2" rx="2"/>',
		),
		external: s24('<path d="M7 7h10v10"/><path d="M7 17 17 7"/>'),
		copy: s20(
			'<rect x="7" y="7" width="9" height="9" rx="2"/><path d="M13 7V5.5A1.5 1.5 0 0 0 11.5 4h-6A1.5 1.5 0 0 0 4 5.5v6A1.5 1.5 0 0 0 5.5 13H7"/>',
		),
		check: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 10.5l3 3 7-7"/></svg>',
		retry: s20('<path d="M15.5 10a5.5 5.5 0 1 1-1.6-3.9"/><path d="M14.5 3.5v3h-3"/>'),
		chevron: s20('<path d="M6.5 8.5L10 12l3.5-3.5"/>'),
		plus: s20('<path d="M10 5.5v9M5.5 10h9"/>'),
		close: s20('<path d="M6.5 6.5l7 7M13.5 6.5l-7 7"/>'),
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

	// The app icon's nib (source/icon.swift), tip at the bottom, with its slit and
	// breather hole cut out.
	let nibCount = 0;
	function nibSVG() {
		const id = `nib-cut-${++nibCount}`;
		return `<svg viewBox="-200 -10 400 680" aria-hidden="true"><defs><mask id="${id}" maskUnits="userSpaceOnUse" x="-300" y="-100" width="600" height="900"><rect x="-300" y="-100" width="600" height="900" fill="#fff"/><circle cx="0" cy="300" r="44" fill="#000"/><rect x="-9" y="330" width="18" height="340" fill="#000"/><rect x="-240" y="96" width="480" height="22" fill="#000"/></mask></defs><path mask="url(#${id})" fill="currentColor" d="M0,650 C64,538 194,414 192,278 L124,22 Q118,0 100,0 L-100,0 Q-118,0 -124,22 L-192,278 C-194,414 -64,538 0,650 Z"/></svg>`;
	}

	// Colours from the CSS tokens, as [r, g, b].
	function cssColor(name) {
		const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
		return v.split(/\s+/).slice(0, 3).map(Number);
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

	// ── Hero: a field of blank form lines ─────────────────────────────────────
	// Rows of blanks on a desk receding from the viewer, drifting slowly closer.
	// The pointer lifts and inks the blanks near it; Smart Fill sends a wave through.

	const field = { pulse: -1e9, pulseX: 0, pulseY: 0 };

	function buildField() {
		const canvas = $("#hero-field");
		const hero = $("#hero");
		const ctx = canvas.getContext("2d");
		let w = 0;
		let h = 0;
		let dpr = 1;
		let mx = -1e4;
		let my = -1e4;
		let raf = 0;
		let ink = cssColor("--ink");
		let acc = cssColor("--accent-2");
		const ROWS = 34;
		const DEPTH = 34; // world units from the nearest row to the farthest
		// Each row is a line of a form: a few blanks of different lengths.
		const rows = Array.from({ length: ROWS }, (_, r) => {
			let seed = (r + 1) * 9301;
			const rand = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
			const segs = [];
			let x = -26 + rand() * 2;
			while (x < 26) {
				const lab = 0.6 + rand() * 1.6;
				const len = 1.6 + rand() * 4.2;
				segs.push({ x: x + lab + 0.25, lab, len, glow: 0, seed: rand() * 6.28 });
				x += lab + len + 0.9 + rand() * 0.8;
			}
			return { z: (r / ROWS) * DEPTH, segs };
		});
		let lit = null;
		let litT = 0;

		const resize = () => {
			dpr = Math.min(2, devicePixelRatio || 1);
			w = hero.clientWidth;
			h = hero.clientHeight;
			canvas.width = Math.round(w * dpr);
			canvas.height = Math.round(h * dpr);
		};

		hero.addEventListener("pointermove", (e) => {
			const r = canvas.getBoundingClientRect();
			mx = e.clientX - r.left;
			my = e.clientY - r.top;
		});
		hero.addEventListener("pointerleave", () => {
			mx = -1e4;
			my = -1e4;
		});
		addEventListener("ss-theme", () => {
			ink = cssColor("--ink");
			acc = cssColor("--accent-2");
		});

		const draw = (now) => {
			raf = reduced ? 0 : requestAnimationFrame(draw);
			const t = now / 1000;
			ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
			ctx.clearRect(0, 0, w, h);
			const horizon = h * 0.3;
			const f = Math.max(w, 900) * 0.62;
			const camH = 2.4;
			const drift = reduced ? 0 : (t * 0.55) % (DEPTH / ROWS);
			const pulseAge = (now - field.pulse) / 1000;
			const ringR = pulseAge * 1100;
			// Now and then a blank gets written in, as if by hand.
			if (!reduced && now - litT > 900) {
				litT = now;
				const row = rows[(Math.random() * ROWS) | 0];
				lit = row.segs[(Math.random() * row.segs.length) | 0];
				lit.glow = 1;
			}
			for (const row of rows) {
				const z = row.z - drift + 2.2;
				if (z <= 0.6) continue;
				const sy = horizon + (camH * f) / z;
				if (sy > h + 10) continue;
				const k = f / z;
				const depthFade = Math.min(1, (DEPTH + 2.2 - z) / 10) * Math.min(1, (sy - horizon) / 60);
				const thick = Math.max(0.6, Math.min(2.6, 9 / z));
				for (const s of row.segs) {
					const x0 = w / 2 + s.x * k;
					const x1 = x0 + s.len * k;
					if (x1 < -20 || x0 > w + 20) continue;
					const cx = (x0 + x1) / 2;
					const d = Math.hypot(cx - mx, sy - my);
					const near = Math.exp(-(d * d) / (2 * 140 * 140));
					let ring = 0;
					if (pulseAge < 2.2) {
						const dr = Math.hypot(cx - field.pulseX, sy - field.pulseY) - ringR;
						ring = Math.exp(-(dr * dr) / (2 * 60 * 60)) * (1 - pulseAge / 2.2);
					}
					s.glow *= 0.985;
					const mix = Math.min(1, near + ring + s.glow * 0.9);
					const lift = (near * 7 + ring * 10) * Math.min(1.4, 6 / z);
					const wob = near * Math.sin(t * 7 + s.seed) * 1.2;
					const a = (0.16 + 0.6 * mix) * depthFade;
					const c = mix > 0.02 ? acc.map((v, i) => Math.round(ink[i] + (v - ink[i]) * mix)) : ink;
					ctx.fillStyle = `rgba(${c[0]},${c[1]},${c[2]},${a})`;
					const span = x1 - x0;
					ctx.fillRect(x0, sy - lift + wob, span, thick);
					// The label before each blank, like "Name:", as a short soft bar.
					const lx0 = w / 2 + (s.x - s.lab - 0.1) * k;
					ctx.fillStyle = `rgba(${c[0]},${c[1]},${c[2]},${a * 0.45})`;
					ctx.fillRect(lx0, sy - lift + wob - thick * 2.2, (s.lab - 0.35) * k, thick * 2.2);
					if (s.glow > 0.05) {
						ctx.fillStyle = `rgba(${acc[0]},${acc[1]},${acc[2]},${0.75 * s.glow * depthFade})`;
						ctx.fillRect(x0 + span * 0.08, sy - thick * 2.6 - lift, span * 0.6 * Math.min(1, (1 - s.glow) * 6 + 0.2), thick * 1.3);
					}
				}
			}
		};

		resize();
		let rt;
		addEventListener("resize", () => {
			clearTimeout(rt);
			rt = setTimeout(() => {
				resize();
				if (reduced) draw(performance.now());
			}, 100);
		});
		requestAnimationFrame(() => canvas.classList.add("ready"));
		if (reduced) {
			draw(performance.now());
			return;
		}
		new IntersectionObserver(([e]) => {
			cancelAnimationFrame(raf);
			if (e.isIntersecting) raf = requestAnimationFrame(draw);
		}).observe(hero);
	}

	function pulseField(el) {
		const hero = $("#hero").getBoundingClientRect();
		const r = el.getBoundingClientRect();
		field.pulseX = r.left + r.width / 2 - hero.left;
		field.pulseY = r.top + r.height / 2 - hero.top;
		field.pulse = performance.now();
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
		done: "Saving names the copy equipment-loan-form-signed.pdf.",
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
		pulseField($("#sheet"));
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
		$("#nib").innerHTML = nibSVG();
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
		nib.innerHTML = nibSVG();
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
			<div class="ui mt-size"><span class="mono tabular"></span><span class="mt-bar"><i></i></span><span class="mono tabular"></span></div>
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

	// ── Footer: the wordmark, drawn as ruled form lines ───────────────────────

	async function buildLineWord() {
		const host = $("#line-word");
		const canvas = $("canvas", host);
		const ctx = canvas.getContext("2d");
		try {
			await document.fonts.load('600 200px "Clash Display"');
		} catch {}
		let runs = [];
		let w = 0;
		let h = 0;
		let dpr = 1;
		let mx = -1e4;
		let my = -1e4;
		let raf = 0;
		let rowH = 6;

		const build = () => {
			dpr = Math.min(2, devicePixelRatio || 1);
			w = host.clientWidth;
			h = host.clientHeight;
			rowH = Math.max(3, Math.round(h / 22));
			canvas.width = Math.round(w * dpr);
			canvas.height = Math.round(h * dpr);
			const off = document.createElement("canvas");
			off.width = w;
			off.height = h;
			const o = off.getContext("2d", { willReadFrequently: true });
			let size = h * 0.92;
			o.font = `600 ${size}px "Clash Display", sans-serif`;
			const tw = o.measureText("Smart Sign").width;
			if (tw > w) {
				size *= w / tw;
				o.font = `600 ${size}px "Clash Display", sans-serif`;
			}
			o.textBaseline = "middle";
			o.textAlign = "center";
			o.fillText("Smart Sign", w / 2, h / 2);
			const img = o.getImageData(0, 0, w, h).data;
			runs = [];
			for (let y = Math.floor(rowH / 2); y < h; y += rowH) {
				let x0 = -1;
				for (let x = 0; x <= w; x++) {
					const on = x < w && img[(y * w + x) * 4 + 3] > 120;
					if (on && x0 < 0) x0 = x;
					if (!on && x0 >= 0) {
						if (x - x0 > 2) runs.push({ x0, x1: x, y, seed: Math.random() * 6.28 });
						x0 = -1;
					}
				}
			}
		};

		host.addEventListener("pointermove", (e) => {
			const r = host.getBoundingClientRect();
			mx = e.clientX - r.left;
			my = e.clientY - r.top;
		});
		host.addEventListener("pointerleave", () => {
			mx = -1e4;
			my = -1e4;
		});

		const draw = (now) => {
			raf = reduced ? 0 : requestAnimationFrame(draw);
			const t = now / 1000;
			const ink = cssColor("--ink");
			const acc = cssColor("--accent-2");
			ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
			ctx.clearRect(0, 0, w, h);
			const th = Math.max(1.5, rowH * 0.42);
			// A pen passes along the word every few seconds and inks the lines it crosses.
			const pass = reduced ? -1e4 : ((t % 6) / 4.2) * (w + 300) - 150;
			for (const r of runs) {
				const cx = (r.x0 + r.x1) / 2;
				const d = Math.hypot(Math.max(r.x0 - mx, 0, mx - r.x1), r.y - my);
				const near = Math.exp(-(d * d) / (2 * 50 * 50));
				const dp = cx - pass;
				const inked = dp < 0 ? Math.exp(dp / 220) * 0.55 : 0;
				const mix = Math.min(1, near + inked);
				const c = mix > 0.02 ? acc.map((v, i) => Math.round(ink[i] + (v - ink[i]) * mix)) : ink;
				const dy = near * Math.sin(t * 8 + r.seed) * rowH * 0.25;
				ctx.fillStyle = `rgba(${c[0]},${c[1]},${c[2]},0.92)`;
				ctx.beginPath();
				ctx.roundRect(r.x0, r.y - th / 2 + dy, r.x1 - r.x0, th, th / 2);
				ctx.fill();
			}
		};

		build();
		let rt;
		addEventListener("resize", () => {
			clearTimeout(rt);
			rt = setTimeout(() => {
				build();
				if (reduced) draw(performance.now());
			}, 120);
		});
		addEventListener("ss-theme", () => reduced && draw(performance.now()));
		if (reduced) return draw(performance.now());
		new IntersectionObserver(([e]) => {
			cancelAnimationFrame(raf);
			if (e.isIntersecting) raf = requestAnimationFrame(draw);
		}).observe(host);
	}

	// ── Appearance ────────────────────────────────────────────────────────────

	function currentTheme() {
		const t = document.documentElement.getAttribute("data-theme");
		return t === "light" || t === "dark" ? t : "auto";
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
				try {
					if (pref === "auto") localStorage.removeItem("ss-theme");
					else localStorage.setItem("ss-theme", pref);
				} catch {}
				sync(true);
				dispatchEvent(new Event("ss-theme"));
			});
		matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => dispatchEvent(new Event("ss-theme")));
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
			document.documentElement.classList.add("og");
		}
		smoothScroll();
		paintIcons();
		buildField();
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
		buildLineWord();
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
