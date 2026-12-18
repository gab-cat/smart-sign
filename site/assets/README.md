# Brand assets

The app and this site share one set of brand sources. Edit the source, then regenerate the copies. Never edit a copy.

| What | Source | Copies and exports |
| --- | --- | --- |
| The mark (the nib) and the app icon | `source/icon.swift`, variation A | `assets/icon-256.png`, `assets/icon-512.png`, `assets/apple-touch-icon.png`, `assets/favicon.svg`, `assets/favicon-32.png`, `assets/favicon-64.png`, `assets/brand/nib.svg`, `web/src/assets/brand/nib.svg`, and the Mac app's `AppIcon.icns` (made by `source/build.sh`) |
| Colours, type stacks, radii, motion timings, the sky's base gradient | `web/src/assets/brand/tokens.css` | `assets/brand/tokens.css` |
| The sky's stars, star stream and signature stroke | `web/src/assets/brand/sky.js` | `assets/brand/sky.js` |
| The painted planets | `web/src/assets/planets/*.webp` | `assets/brand/planets/*.webp` |
| The social card | the site's hero, rendered with `?og` | `assets/og.jpg` (1200 x 630) |

## Commands

Run from the repository root.

```sh
source/brand.sh icons   # redraw the icons and both nib.svg files from source/icon.swift
source/brand.sh sync    # copy tokens.css, sky.js and the planets into site/assets/brand
source/brand.sh check   # fail if a copy differs from its source
source/brand.sh og      # serve the site and render assets/og.jpg from the hero (needs Google Chrome)
source/brand.sh all     # all four, in that order
```

`xcrun swift source/icon.swift --sheet sheet.png` still draws every icon variation side by side.

## The rules the files encode

- Wordmark: "Smart Sign", two words, in the serif (New York, or Source Serif 4 off Apple systems) at weight 500 with -0.015em tracking. On the site it sits right of the app icon; inside the app (About) right of the plain nib in the accent colour.
- Inter for reading, navigation and buttons. The serif only for the wordmark and major headings. Monospace only for the install command.
- Accent `#1e3a8a` in light mode, `#8ea8ff` in dark. Paper `#faf8f5`, ink `#0f1b4d`, night `#050a1c`, starlight `#f4efe6`.
- Cards and fields 8 px, controls 6 px, the one main call to action on a brand screen is a pill.
- The sky is decoration: it never sits under form fields, signatures or anything that ends up in an exported PDF, and the editor stays clean paper. It stops animating when it is off screen or covered, and is finished and still with reduced motion.
