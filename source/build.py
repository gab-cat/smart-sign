#!/usr/bin/env python3
"""Turn the built web app (web/dist) into one self-contained Sign.html that works offline.

The app's script and stylesheet (with Inter already inside it) and the vendor scripts
(pdf.js and pdf-lib) are written into the page, because the page's Content-Security-Policy
only allows inline scripts and styles and data: fonts.
"""
import re
import sys
from pathlib import Path

here = Path(__file__).resolve().parent
dist = here.parent / "web" / "dist"
page = dist / "index.html"
if not page.exists():
    sys.exit("build.py: web/dist/index.html is missing. Run `bun run build` in web/ first.")
html = page.read_text(encoding="utf-8")


def safe_js(js: str) -> str:
    return re.sub(r"</(script)", r"<\\/\1", js, flags=re.I)


def vendor_script(match: re.Match) -> str:
    js = (here / "vendor" / match.group(1)).read_text(encoding="utf-8")
    # Named, so the page can find pdf.js's worker code and start it as a real worker.
    return f'<script data-vendor="{match.group(1)}">\n' + safe_js(js) + "\n</script>"


def app_script(match: re.Match) -> str:
    js = (dist / match.group(1).lstrip("/")).read_text(encoding="utf-8")
    return '<script type="module">\n' + safe_js(js) + "\n</script>"


def app_style(match: re.Match) -> str:
    css = (dist / match.group(1).lstrip("/")).read_text(encoding="utf-8")
    if re.search(r"url\((?![\"']?data:)", css):
        sys.exit("build.py: the stylesheet still links to a file; it must be inlined")
    return "<style>\n" + re.sub(r"</(style)", r"<\\/\1", css, flags=re.I) + "\n</style>"


out, vendors = re.subn(r'<script src="/vendor/([^"]+)"></script>', vendor_script, html)
out, scripts = re.subn(r'<script type="module" crossorigin src="([^"]+)"></script>', app_script, out)
out, styles = re.subn(r'<link rel="stylesheet" crossorigin href="([^"]+)">', app_style, out)
if vendors != 3 or scripts != 1 or styles != 1:
    sys.exit(f"build.py: expected 3 vendor scripts, 1 app script and 1 stylesheet; found {vendors}, {scripts}, {styles}")
if "Content-Security-Policy" not in out:
    sys.exit("build.py: the page has no Content-Security-Policy")
if "data:font/woff2" not in out:
    sys.exit("build.py: Inter is not embedded in the stylesheet")

target = Path(sys.argv[1]) if len(sys.argv) > 1 else here / "build" / "Sign.html"
target.parent.mkdir(parents=True, exist_ok=True)
target.write_text(out, encoding="utf-8")
print(f"Wrote {target} ({target.stat().st_size / 1e6:.1f} MB)")
