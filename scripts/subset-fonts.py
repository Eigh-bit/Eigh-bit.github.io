"""Cut the bookshelf's Chinese serif down to the characters the page uses.

    python scripts/subset-fonts.py path/to/NotoSerifSC[wght].ttf

Collects every character in src/data/shelf.json (titles, names, notes,
tags...), every CJK character in the bookshelf's UI source files, and
printable ASCII, then writes two woff2 files from the variable Noto Serif SC:

    src/assets/fonts/shelf-serif-500.woff2   (wght 500)
    src/assets/fonts/shelf-serif-600.woff2   (wght 600)

The deploy workflow runs this before each build, so works added on the live
page get their glyphs on the next deploy.

Needs: pip install fonttools brotli
"""

from __future__ import annotations

import json
import os
import re
import sys
import tempfile
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "src" / "assets" / "fonts"

UI_FILES = [
    "src/pages/gallery/index.astro", "src/scripts/gallery.ts",
    "src/scripts/gallery-tile.ts", "src/lib/gallery.ts",
    "src/pages/memory/index.astro", "src/scripts/memory.ts", "src/data/memory.json",
    "src/components/Bookshelf.astro",
    "src/components/ShelfEditor.astro",
    "src/pages/bookshelf/index.astro",
]
UI_GLOBS = ["src/lib/shelf/*.ts", "src/scripts/shelf-*.ts"]

CJK = re.compile(r"[ -⁯　-〿぀-ヿ㐀-䶿一-鿿豈-﫿＀-￯]")
# Punctuation and symbols the UI draws that may not appear in the data.
EXTRA = "·—…「」《》、，。！？：；（）【】★½×＋％"


def strings(value):
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for item in value.values():
            yield from strings(item)
    elif isinstance(value, list):
        for item in value:
            yield from strings(item)


def collect() -> set[str]:
    chars: set[str] = set(chr(code) for code in range(0x20, 0x7F))
    chars.update(EXTRA)
    shelf = json.loads((ROOT / "src" / "data" / "shelf.json").read_text(encoding="utf-8"))
    for text in strings(shelf):
        chars.update(text)
    files = [ROOT / name for name in UI_FILES]
    for pattern in UI_GLOBS:
        files.extend(path for path in ROOT.glob(pattern) if not path.name.endswith((".test.ts",)) and "fixtures" not in path.name)
    for path in files:
        chars.update(CJK.findall(path.read_text(encoding="utf-8")))
    return {char for char in chars if char.isprintable() or char == " "}


def cut(source: Path, weight: int, chars: set[str], target: Path) -> None:
    font = TTFont(source)
    instantiateVariableFont(font, {"wght": weight}, inplace=True)
    # Reopen from disk: subsetting a just-instanced font in memory hits a
    # lazy-glyph KeyError.
    handle, temp = tempfile.mkstemp(suffix=".ttf")
    os.close(handle)
    try:
        font.save(temp)
        font = TTFont(temp)
        options = subset.Options()
        options.flavor = "woff2"
        options.layout_features = ["*"]
        options.name_IDs = ["*"]
        options.notdef_outline = True
        subsetter = subset.Subsetter(options)
        subsetter.populate(unicodes=[ord(char) for char in chars])
        subsetter.subset(font)
        font.flavor = "woff2"
        font.save(target)
    finally:
        os.remove(temp)


def main() -> None:
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    source = Path(sys.argv[1])
    chars = collect()
    OUT.mkdir(parents=True, exist_ok=True)
    for weight in (500, 600):
        target = OUT / f"shelf-serif-{weight}.woff2"
        cut(source, weight, chars, target)
        covered = len(TTFont(target).getBestCmap())
        print(f"{target.relative_to(ROOT)}: {len(chars)} chars asked, {covered} covered, {target.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()
