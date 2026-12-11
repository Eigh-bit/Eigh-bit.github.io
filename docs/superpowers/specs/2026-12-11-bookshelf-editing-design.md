# Bookshelf editing — design

Date: 2026-12-11

## Intent

The bookshelf (`/bookshelf/`) is today a read-only display of 428 works
imported once from an old 书影音 app. The owner wants it to become the place
they keep that record from now on: add new works (games included) by
searching Douban or similar, fix missing details and covers, tag works for
their own grouping, move works between 已阅 / 进行中 / 想要 (with re-watches
counted), drag progress, re-rate, and write comments that show in the detail
view. Recording usually happens right after finishing something, often on a
phone, so editing must work on the live site from any device.

Visitors keep seeing a read-only shelf. Only the owner edits.

## Goals

- Edit on the live site, desktop and phone, with changes persisted in the
  repo and published by the existing GitHub Pages deploy.
- Add works by search: Douban (film, series, anime, variety, books, games)
  and Bangumi (games, anime) as sources; pick a result, choose a shelf
  category, it lands on the shelf with title, cover, year, creators, etc.
- Manual entry and correction of any field, including uploading a cover.
- User tags: add/remove on a work, filter the shelf by tag.
- State changes between done / doing / wish; moving a done work back to
  doing or wish starts a new round, shown as 二刷 / 三刷.
- Progress slider for doing works; reaching the end moves the work to done.
- Re-rate (half stars), write, edit and delete comments.
- Visual polish of the shelf, done last.

## Non-goals

- Multi-user accounts, public comments, social features.
- Offline editing or conflict merging beyond "reload and retry".
- Syncing back to the old app.

## Anti-goals

- Anything that exposes an edit surface or a credential to visitors.
- Saves that silently get lost (a failed save must stay visible and
  retryable).
- A commit per slider tick flooding the deploy queue.

## Constraints

- Static Astro site on GitHub Pages, repo `Eigh-bit/Eigh-bit.github.io`,
  deploy on every push to `main` (concurrency group cancels in-progress
  runs, so bursts collapse to the last one).
- Douban endpoints work server-side but not from the browser (no CORS) and
  their images need a Douban `Referer`. Bangumi's API (`api.bgm.tv/v0`)
  allows browser calls (`Access-Control-Allow-Origin: *`).
- The page serif is a Noto Serif SC subset cut to the characters in the
  data; new text must not fall back to SimSun.

## Approaches considered

- A. Edit only locally (dev server + local API), then push. Simplest and no
  credentials online, but no phone recording — rejected, it misses the main
  use.
- **B. Edit on the live site, saving via the GitHub API; a Cloudflare Worker
  proxies Douban search and images. (Chosen by the owner.)**
- C. External database (Supabase etc.) as the source of truth. Instant, but
  the site would depend on a third-party service and need the most rework.

## Design (B)

### Data

- `src/data/shelf.json` becomes the single source of truth, holding every
  entry (the hand-written `shelf-extra.json` is merged into it and removed).
  `scripts/import-shelf.py` is kept for reference but no longer overwrites
  the file.
- Entry shape gains `rounds` and `updated`:
  - `rounds`: list of `{ state, start, end, rating, progress, notes }`. The
    current state, rating and progress are the last round's. Rating,
    progress and comments belong to a round (decided by the owner: ratings
    are kept per round, and the detail view lists every round's score).
  - `progress` per round: `{ value, all, unit }`, `unit` one of 集 / 页 /
    小时 / %. Imported "Episode"/"Page" map to 集/页. `all` comes from
    `length` when known, else the owner sets it.
  - Each note gains an `id` so single notes can be edited or deleted.
  - `updated`: date of the last change. The shelf sorts by it, most recently
    touched first.
  - `tags` stays (the owner's tags), and so does `genres` (from the source).
  - `cover`: path under `public/media/shelf/`.
- Round rules (decided with the owner):
  - Moving from done to doing or wish starts a new round, which shows as
    二刷 / 三刷 / …. The new round starts with progress 0, no rating and no
    notes.
  - Moving from wish to doing sets `start` on the current round. It does
    not start a new round.
  - Moving to done sets `end`.
  - Reaching the end of progress moves the round to done.
- Migration: each imported entry becomes one round, carrying its state,
  rating, progress and notes. The imported `date` becomes `end` for done
  entries and `start` otherwise, and also `updated`.
- New ids: `db<doubanId>`, `bgm<bangumiId>`, or `m<timestamp>` for manual.

### Rendering

- The shelf renders client-side from the JSON (the static build embeds it
  for visitors, as now). This lets edits show instantly without a rebuild.
- In edit mode the page first loads the latest `shelf.json` from the GitHub
  API, so it never edits a stale deployed copy.

### Login and saving

- Edit mode: a small key-shaped control in the masthead, visible to
  everyone but only asking for a token. The owner pastes a fine-grained
  GitHub token scoped to this one repo with Contents read/write; it is kept
  in `localStorage` on that device. "Log out" clears it.
- Saves use the Contents API (`GET` for `sha`, `PUT` the new JSON). Edits are
  queued and committed together after ~2 s of quiet, so dragging a slider or
  several quick changes become one commit. On a `409/422` sha conflict: fetch
  the latest, re-apply the queued edits, retry once, else show an error with
  retry.
- Covers are resized in the browser (canvas, 240 px wide webp) and committed
  to `public/media/shelf/<id>.webp` in the same batch (Git Data API: one tree,
  one commit for JSON + images).
- A small status chip shows 已保存 / 保存中 / 待发布 (deploying) / 保存失败.
  After a save, the owner's page keeps showing the edited state; the live
  page catches up in ~1–2 minutes.

### Search and add

Douban may block or challenge requests from Cloudflare's IPs. This has not
been tested yet; check it as soon as the Worker is deployed. If search is
blocked, fall back as follows:
- Games and anime use Bangumi.
- For anything else, the owner pastes a Douban URL and the Worker fetches
  that single page.
- Manual entry always works.

Douban games come from its full-site search (`www.douban.com/search?cat=3114`),
which returns `sid` values to scrape.

- Cloudflare Worker (`workers/shelf-proxy/`), allowed origins limited to the
  site and localhost:
  - `GET /search?q=&cat=movie|book|game` → Douban suggest / search results
    normalised to `{ source, id, title, year, cover, kind, creators }`.
  - `GET /subject?source=douban&id=` → detail (creators, cast, genres,
    episodes/pages, press, aka) scraped from the subject page.
  - `GET /image?url=` → proxies Douban/Bangumi images with the right
    referer, so the browser can draw them to canvas.
- Bangumi is called directly from the browser.
- Add dialog: search box + category; results show cover, title, year,
  source. Picking one prefills an editable form (all fields, cover preview,
  state, rating, tags); 保存 adds it. "Not found" leads to the same form
  empty, for fully manual entries.

### Editing a work

The detail dialog gains, in edit mode:
- state switch (已阅 / 进行中 / 想要), following the round rules. The rounds
  show as a small timeline, each with its dates, its score and its notes
  (e.g. "一刷 2025.03 ★4.5 · 二刷 进行中");
- progress slider with value / total; at total → done (with a short
  confirmation toast that can be undone);
- star rating (click / drag, half stars);
- tags editor (chips + input with suggestions from existing tags);
- comment box; each comment editable / deletable;
- 编辑信息 opens the same form as Add (fields + cover upload);
- 删除作品, with confirmation.

### Shelf UI additions

- Tag filter: a tag row (or dropdown) beside the state filter; selecting a
  tag filters the cabinet.
- 二刷 badge on works with more than one round.
- Game category tab becomes visible once there is a game.

### Fonts

On every build, the deploy workflow re-cuts the Noto Serif SC subset from
the current `shelf.json`: it downloads the variable font from the
`google/fonts` repo and subsets it with Python fontTools. New titles and
comments then render in the page serif.

Until a new edit is deployed, its new characters use the font stack's local
fallbacks: `local("Noto Serif SC")` and Source Han Serif come before any
system serif. On the owner's PC that is the installed Noto Serif SC. On a
phone the new characters may show in the system font for the minute or two
before the deploy lands. This is accepted.

### Visual polish (last)

After the features work, make 2–3 directions from screenshots of the real
page (shelf material, lighting, object detail, typography) for the owner to
choose; implement the chosen one.

## Delivery order

1. Data migration + client-side rendering (no visible change).
2. Edit mode: login, state/rounds, progress, rating, comments, tags, manual
   edit + cover upload, batched saving.
3. Worker + search/add (needs the owner to log in to Cloudflare once via
   `wrangler login` in their own browser).
4. Font subsetting in CI.
5. Visual polish options → chosen direction.

## Left to the builder

Exact component split, how the queue is persisted across a reload
(localStorage), Douban page-scraping selectors, debounce timings, toast
wording.
