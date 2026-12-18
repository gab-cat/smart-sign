# Fonts

Self-hosted so the site doesn't depend on a font CDN at runtime. The type system is the app's: Inter for reading, navigation and buttons, the serif for the wordmark and major headings, and the system monospace only for the install command. The stacks are in `../brand/tokens.css`.

| File | Family | Source | License |
| --- | --- | --- | --- |
| `inter.woff2` | Inter (everything but headings) | [rsms.me/inter](https://rsms.me/inter/) | SIL Open Font License 1.1, see `OFL-Inter.txt` |
| `source-serif-4-latin.woff2` | Source Serif 4, Latin, variable weight (headings on systems without Apple's New York) | [Adobe](https://github.com/adobe-fonts/source-serif), packaged by [Fontsource](https://fontsource.org/fonts/source-serif-4) 5.2.9 | SIL Open Font License 1.1, see `OFL-source-serif-4.txt` |

Safari on a Mac sets headings in New York (`ui-serif`) and never downloads the Source Serif file. The app itself stays on `ui-serif` and ships no serif file, so it stays offline and small.
