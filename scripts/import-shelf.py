"""Import a 书影音 backup (*.db export) into the bookshelf.

The export is base64 text whose bytes are XOR-ed with the repeating key "nx";
underneath is JSON with `media` (works), `record` (my log of each work) and
`tag` (my own tags). This script turns it into src/data/shelf.json and caches
every cover as a small webp under public/media/shelf/.

Usage:  python -I scripts/import-shelf.py <export.db> [--refresh-covers]

This was the one-time import. The live data is src/data/shelf.json, edited
from the page; this script now writes src/data/shelf.imported.json instead,
in the old flat shape (scripts/migrate-shelf.mjs converts it to rounds).

The page's Chinese serif (src/assets/fonts/shelf-serif-*.woff2) is Noto
Serif SC cut down to the characters in the data at import time. After
importing new entries, cut it again so new titles and notes do not fall back
to the system font: instantiate NotoSerifSC-VF at wght 500 (full text) and
600 (UI words and titles), save, reopen, and subset with fontTools to woff2.
"""

import base64
import concurrent.futures as futures
import datetime as dt
import io
import json
import pathlib
import re
import sys
import urllib.request

from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parent.parent
# Never overwrite the live shelf: src/data/shelf.json is now edited on the
# page. Re-imports land beside it, to be merged by hand if ever needed.
OUT = ROOT / "src" / "data" / "shelf.imported.json"
COVERS = ROOT / "public" / "media" / "shelf"
COVER_WIDTH = 240

STATE = {1: "wish", 2: "doing", 3: "done"}


def decode(path):
    raw = base64.b64decode(pathlib.Path(path).read_text())
    key = b"nx"
    return json.loads(bytes(b ^ key[i % 2] for i, b in enumerate(raw)))


def category(media):
    """Our own shelves: anime, tv, variety, movie, book, comic (and game,
    which only comes from shelf-extra). Animated films sit with anime."""
    kind, sub = media["type"], media.get("subtypeTags") or []
    tags = media.get("tags") or []
    if kind == "book":
        press = media.get("press") or ""
        title = media["title"]
        comic_hints = ("海贼王", "今際の国", "噬谎者", "LIAR", "伊藤润二", "鏈鋸人", "JOJO")
        if any(h in title for h in comic_hints) or "天下" in press or "小学馆" in press:
            return "comic"
        return "book"
    if "综艺" in sub:
        return "variety"
    anime_hints = ("Death Note", "物语", "幽游白书", "弹丸论破", "辉夜大小姐")
    if "动漫" in sub or "动画" in tags or any(h in media["title"] for h in anime_hints):
        return "anime"
    if kind == "movie":
        return "movie"
    return "tv"


def year(media):
    for d in media.get("pubdate") or []:
        m = re.match(r"(\d{4})", d)
        if m:
            return int(m.group(1))
    return None


def people(items, limit):
    names = []
    for item in items or []:
        name = item["name"] if isinstance(item, dict) else item
        name = name.strip()
        if name and name not in names:
            names.append(name)
    return names[:limit]


def fetch_cover(url, dest):
    if not url:
        return False
    referer = "https://book.douban.com/" if "/subject/" in url else "https://movie.douban.com/"
    # Prefer the larger book cover where Douban gives us the small one.
    url = url.replace("/view/subject/s/", "/view/subject/l/")
    # Some Douban image hosts (img9 especially) refuse us; the same path is
    # served by the others.
    candidates = [url] + [re.sub(r"//img\d", f"//img{n}", url) for n in (1, 2, 3)]
    img = None
    for candidate in dict.fromkeys(candidates):
        req = urllib.request.Request(candidate, headers={"User-Agent": "Mozilla/5.0", "Referer": referer})
        try:
            with urllib.request.urlopen(req, timeout=20) as res:
                img = Image.open(io.BytesIO(res.read())).convert("RGB")
            break
        except Exception:  # noqa: BLE001 - try the next host
            continue
    if img is None:
        print("  cover failed:", url)
        return False
    if img.width > COVER_WIDTH:
        img = img.resize((COVER_WIDTH, round(img.height * COVER_WIDTH / img.width)), Image.LANCZOS)
    img.save(dest, "WEBP", quality=80, method=6)
    return True


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    data = decode(sys.argv[1])
    refresh = "--refresh-covers" in sys.argv
    media = {m["objectId"]: m for m in data["media"]}
    tags = {t["objectId"]: t["name"] for t in data["tag"]}
    COVERS.mkdir(parents=True, exist_ok=True)

    items, jobs = [], {}
    seen = set()
    for rec in data["record"]:
        m = media[rec["media"]]
        ident = f"db{m['key']}"
        if ident in seen:  # the old app has a few double entries
            continue
        seen.add(ident)
        cover = COVERS / f"{ident}.webp"
        if m.get("poster") and (refresh or not cover.exists()):
            jobs[ident] = (m["poster"], cover)
        progress = rec.get("progress")
        items.append({
            "id": ident,
            "title": m["title"],
            "category": category(m),
            "format": "film" if m["type"] == "movie" else ("print" if m["type"] == "book" else "series"),
            "state": STATE[rec["state"]],
            "rating": rec["rating"] or None,
            "date": dt.datetime.fromtimestamp(rec["finishTime"] / 1000).strftime("%Y-%m-%d"),
            "year": year(m),
            "aka": (m.get("aka") or [])[:3],
            "creators": people(m.get("author"), 3) or people(m.get("directors"), 3),
            "cast": people(m.get("actors"), 6),
            "press": m.get("press") or None,
            "length": int(m["pages"]) if str(m.get("pages") or "").isdigit() else None,
            "genres": (m.get("tags") or [])[:4],
            "tags": [tags[t] for t in rec["tags"] if t in tags],
            "progress": {"value": progress["value"], "all": progress["all"], "unit": progress["unit"]} if progress else None,
            "notes": [
                {"text": c["content"].replace("​", "").strip(), "ref": c.get("reference") or None,
                 "date": dt.datetime.fromtimestamp(c["createTime"] / 1000).strftime("%Y-%m-%d")}
                for c in sorted(rec["comments"], key=lambda c: c["createTime"])
            ],
            "source": m.get("url"),
        })

    print(f"{len(items)} entries, fetching {len(jobs)} covers")
    with futures.ThreadPoolExecutor(8) as pool:
        list(pool.map(lambda job: fetch_cover(*job), jobs.values()))
    for item in items:
        item["cover"] = f"media/shelf/{item['id']}.webp" if (COVERS / f"{item['id']}.webp").exists() else None

    items.sort(key=lambda i: i["date"], reverse=True)
    OUT.write_text(json.dumps(items, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print("wrote", OUT.relative_to(ROOT))


if __name__ == "__main__":
    main()
