#!/usr/bin/env python3
"""Inline the vendor scripts into one self-contained Sign.html (works offline)."""
import re
import sys
from pathlib import Path

here = Path(__file__).resolve().parent
html = (here / "app.html").read_text(encoding="utf-8")


def inline(match: re.Match) -> str:
    js = (here / match.group(1)).read_text(encoding="utf-8")
    js = re.sub(r"</(script)", r"<\\/\1", js, flags=re.I)
    return "<script>\n" + js + "\n</script>"


out = re.sub(r'<script src="(vendor/[^"]+)"></script>', inline, html)
target = Path(sys.argv[1]) if len(sys.argv) > 1 else here / "build" / "Sign.html"
target.parent.mkdir(parents=True, exist_ok=True)
target.write_text(out, encoding="utf-8")
print(f"Wrote {target} ({target.stat().st_size / 1e6:.1f} MB)")
