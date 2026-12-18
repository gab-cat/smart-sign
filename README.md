# Smart Sign

Website: [gab-cat.github.io/smart-sign](https://gab-cat.github.io/smart-sign/). Download the [latest release](https://github.com/gab-cat/smart-sign/releases/latest/download/SmartSign.dmg).

A small Mac app for signing PDFs. Place your signature and initials, fill in saved details like your name and the date, add text and check marks, then export a signed copy. Smart Fill finds the blanks that ask for your details and fills them, using Apple Intelligence on the Mac when it's available.

- **Welcome and tour.** The first time you open Smart Sign, a short welcome sets up your signature from your name and lets you pick Light or Dark. A tour on a practice form then shows where everything is. Run both again from Settings.
- **Saves as you go, then Export.** Each document saves a moment after you change it, and Saving… then Saved shows beside its name. ⌘S saves at once. Everything you placed can still be moved, changed or removed later. Export (⌘E) writes the signed PDF for sending. Opening the same PDF again, or the PDF you exported from it, brings back your items, still editable. To start over from the file itself, choose Open the file as is in the message that appears.
- **Files.** The Files tab, first beside your documents (or ⇧⌘O), lists the documents you've opened and how many items each holds. Remove from Files, in a document's menu, deletes Smart Sign's copy, not your PDF. In Settings, Remove old documents can clear the ones you haven't opened in 7, 14, 30 or 90 days. It's off until you choose a number.
- **Search.** Press ⌘K, or click Search at the top of the sidebar, to find an open or recent document, a PDF tool, or a detail to place. Return runs the top result.
- **Signature sets.** A set holds everything one signer uses: signature, initials, details such as name, email or employee number, the date format, and the text style (font, size, colour, bold, italic, underline). Keep one for Personal and one for Work, and pick it from the list under Signatures. Choose New set… to add one, or the pencil to change or delete it.
- **Drag and drop.** Drag your signature, initials, a detail, Text or a stamp from the sidebar onto the page, and it lands where you let go. Clicking an item and then the page works too. Press Esc to cancel a drag.
- **Tabs.** Open several PDFs at once, each in its own tab. ⌘T opens another, ⌘W closes one, and ⌃Tab moves between them. Closing a tab or quitting saves first, and asks only if saving failed. A red dot on a tab means it couldn't be saved.
- **PDF tools.** In Search (⌘K), in the + menu beside the tabs, and under the arrow beside Export: combine PDFs, convert images and Word, RTF or text files to PDF, compress, split into several files, and save pages as images or text. Pages view lets you reorder, turn, duplicate, delete and add pages by dragging thumbnails.
- **Smart Fill.** Fills the blanks that ask for your details, including ones you added yourself, like an employee number. It reads lines, boxes and table cells, so values land on the blank and not on its caption, and signatures are sized to the line.
- **Typed signatures.** In the signature or initials dialog, choose Type to write your name in one of the handwriting fonts that come with macOS.
- **Pictures and shapes.** Add a picture with Picture or by pasting or dropping it on a page. The menu beside Picture holds checkmarks, crosses, rectangles, ellipses, lines and arrows; hold Shift while drawing for a square, a circle or a straight line.
- **Stamps.** N/A, Approved, Received and Paid stamps, in the set's colour. The last three carry today's date in the set's date format. In the saved PDF a stamp's words are real text, so they can be searched and copied.
- **In this document.** The sidebar lists everything you've placed, page by page. Click an item to go to it and select it, or remove it from there. Under Still blank are the labelled lines and boxes nobody has filled yet; click one to jump to it. Click a section's heading to fold it away.
- **Text and pictures in the PDF.** Select a PDF's own text and copy it. Click a picture in the PDF to copy it or save it as a PNG. To move or resize one of the PDF's pictures, drag it, double-click it, or click it and choose Move; it becomes an item like any you placed, and undo puts it back. Pictures inside a form field or a drawing stay where they are.
- **Moving around.** Hover the rail on the right to see a page before you go to it, click the page number to type another, and use Space, Home and End. Drag the Sign and Pages switch to the right if you'd rather have it next to Smart Fill.
- **Default PDF app.** Smart Sign offers to open your PDFs, once, on its start page. You can also choose Open PDFs with Smart Sign in the Smart Sign menu.
- **Renaming.** Click the document's name to rename it. The new name shows in its tab, in Files and in Search, and the export uses it. The original PDF keeps its name. Without a new name, the export is called `name-signed.pdf`.
- **Settings.** Settings at the bottom of the sidebar, or ⌘,, holds the theme (Match Mac, Light or Dark), removing old documents, the version and a button to check for updates, automatic updates, and the default PDF app. About Smart Sign has the credits and links. The theme is also in View → Appearance.
- **Shortcuts.** Press `?` or choose Help → Keyboard Shortcuts to see them all. Each button's tooltip shows its shortcut.

Documents, your signature and your details stay on your Mac. Saved work lives in `~/Library/Application Support/Smart Sign/Documents`. The only network request Smart Sign makes is its update check against this repo's releases.

## Install

```sh
curl -fsSL https://github.com/gab-cat/smart-sign/releases/latest/download/install.sh | sh
```

Paste it in Terminal. It puts Smart Sign in Applications and opens it, and macOS doesn't ask you to approve the app first, because files `curl` downloads aren't quarantined. You can also download `SmartSign.dmg` from the [latest release](https://github.com/gab-cat/smart-sign/releases/latest) and drag the app to Applications. Smart Sign isn't notarized by Apple, so the first time you open a copy from the DMG, macOS blocks it. Open System Settings, go to Privacy & Security, and click Open Anyway.

Smart Sign runs on Apple silicon and Intel Macs with macOS 12.3 or later and Safari 16.4 or later. Any Mac with its updates installed has that. On an older Safari, Smart Sign shows a message with a button to Software Update instead of the app.

## Updates

Smart Sign checks for a new release when it opens and every 6 hours. It downloads the new version in the background and checks its signature against the key built into the app. The update installs when you quit, or right away when you click Restart to update, in the sidebar or in Settings. Changes not saved yet are saved first. Turn this off in Settings or with Smart Sign → Update Automatically.

## Release a version

```sh
git tag v1.1.0
git push origin v1.1.0
```

The Release workflow builds a universal app (Apple silicon and Intel) and signs the update with the `SIGN_UPDATE_PRIVATE_KEY` secret. It then publishes `SmartSign.zip`, `SmartSign.dmg`, `install.sh` and `latest.json` as a GitHub release. A tag with a hyphen, such as `v1.1.0-beta.1`, becomes a pre-release, and the updater skips it.

The public half of the signing key is in `source/update-public-key.txt`. If the private key changes, installed copies reject new updates, and you have to reinstall them once with the command above.

## Build locally

```sh
./source/build.sh
```

This needs the Xcode command line tools and [Bun](https://bun.sh) (Node.js works too), and builds `Smart Sign.app` in the repo folder. Local builds don't check for updates unless you set `UPDATE_REPO`.

The interface is a React app in `web/`. To work on it in a browser, run `bun install` and `bun run dev` there; in the browser, saving downloads files and settings stay in the browser's storage. `source/build.py` turns the built app into one self-contained `Sign.html` that the Mac app loads. `source/pdftools.swift` holds the parts that need macOS: compressing, and converting images and documents.

## Website

The site lives in `site/` (plain HTML, CSS and JS) and deploys to GitHub Pages from `.github/workflows/pages.yml` on every push to `main` that touches it or the app's interface. Its live demo is the app's own page: `./source/build-site.sh` builds it into `site/app/Sign.html` (ignored by git), and the workflow does the same before publishing. Preview the site with `python3 -m http.server 5176 -d site`. `./source/build-og.sh` re-renders the social card from the hero.

## Credits

The page uses [pdf.js](https://github.com/mozilla/pdf.js) 3.11 (Apache 2.0) to show PDFs and [pdf-lib](https://github.com/Hopding/pdf-lib) 1.17 (MIT) to write them. Both are bundled in `source/vendor`. The interface is built with [React](https://react.dev) (MIT), [Base UI](https://base-ui.com) (MIT) through [shadcn/ui](https://ui.shadcn.com) (MIT), [Tailwind CSS](https://tailwindcss.com) (MIT), [Lucide](https://lucide.dev) icons (ISC) and [Sonner](https://sonner.emilkowal.ski) (MIT).

The interface is set in [Inter](https://rsms.me/inter/) (SIL Open Font License 1.1). The font and its licence are in `source/fonts`, and the build copies the licence into the app. Headings in the welcome, the tour and About use New York, Apple's serif that comes with macOS, so nothing extra is bundled.

`source/icon.swift` draws the app icon, a fountain-pen nib on dark blue. Run it with `--sheet out.png` to compare the four variations, and change `shipped` to switch the one the app uses.
