# Bookshelf Editing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the read-only bookshelf into the owner's live record: edit on the site from any device (rounds, progress, rating, comments, tags, details, covers), add works by search (Douban via a Cloudflare Worker, Bangumi directly), keep fonts complete, then polish visuals.

**Architecture:** `src/data/shelf.json` stays the single source of truth. The page renders the shelf client-side from that JSON. In edit mode, pure functions in `src/lib/shelf/` change an in-memory copy. A save queue batches the changes into one Git commit through the GitHub API (fine-grained token in `localStorage`). The existing Pages deploy publishes the commit. A Cloudflare Worker proxies Douban search, subject pages and images.

**Tech Stack:** Astro 7 (static), TypeScript run by Node 26's built-in TS stripping, `node:test`, GitHub REST API (Contents + Git Data), Cloudflare Workers (wrangler 4), Python fontTools in CI.

**Spec:** `docs/superpowers/specs/2026-12-11-bookshelf-editing-design.md`

## Global Constraints

- No new npm runtime dependencies. Tests use `node --test` on `.test.ts` files (Node ≥ 26 strips types). Test files sit next to the code they test.
- Never commit `astro.local.config.mjs`. Local dev: `npm run dev -- --config astro.local.config.mjs`.
- Commit as `eigh-bit <eigh-bit@users.noreply.github.com>`. End messages with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Push with `git -c credential.helper= -c credential.helper='!gh auth git-credential' push origin main`.
- Dates are `YYYY-MM-DD` strings in local time.
- Round rules (spec, verbatim intent):
  - done → doing/wish starts a new round with progress 0, no rating and no notes;
  - wish → doing sets `start` on the current round, with no new round;
  - → done sets `end`;
  - progress reaching `all` moves the round to done.
- Rating, progress and notes belong to a round. The detail view lists every round's score.
- The shelf sorts by `updated`, newest first.
- Progress units: 集 / 页 / 小时 / %. Imported "Episode" maps to 集 and "Page" maps to 页.
- Covers are 240 px wide webp files at `public/media/shelf/<id>.webp`.
- Ids are `db<doubanId>`, `bgm<bangumiId>` or `m<base36 timestamp>`.
- Visitors see no edit surface except the login key. The token lives only in that device's `localStorage`.
- Rapid edits (slider drags) must become one commit. A failed save stays visible and can be retried.
- Text is Chinese UI copy in the existing tone. All page fonts come from `--shelf-serif` / `--shelf-display`.

## Review Focus

1. **Two devices edit before either reloads.** The second save hits a stale `sha`. Expected: the queue re-applies its own operations onto the fresh file, so nothing from either device is lost (Task 4 test `rebases queued ops onto newer remote`).
2. **Reload or close the tab while a save is pending or failed.** Expected: queued operations persist in `localStorage` and resume on the next visit (Task 4 test `restores pending ops from storage`).
3. **Progress with unknown total (`all` null or 0).** Expected: the slider is disabled with a "设置总数" input, with no division by zero, NaN width or auto-done (Task 2 test `progress without total never completes`).
4. **A title or note containing `<`, `"` or an emoji.** Expected: it renders as text, never as HTML, and survives the JSON round trip (Task 3 test `renders hostile titles as text`, Task 4 base64 test with emoji).
5. **The token is wrong or expired, or lacks write access.** Expected: a 401/403 shows "令牌无效或无写入权限" and keeps the edits queued, and the token is not silently dropped (Task 4 test `auth failure keeps queue`).

---

## File map

| File | Responsibility |
|---|---|
| `src/lib/shelf/types.ts` | `ShelfItem`, `Round`, `Note`, `Progress`, `State`, `Format`, `Category`, `SourceHit` |
| `src/lib/shelf/model.ts` | Pure edits: `setState`, `setProgress`, `setRating`, `addNote`/`editNote`/`deleteNote`, `setTags`, `updateDetails`, `createItem`, `current`, `roundLabel` |
| `src/lib/shelf/ops.ts` | Serialisable operations (`Op`) plus `applyOp(items, op)` |
| `src/lib/shelf/github.ts` | `GitHubStore`: read file and sha, commit JSON plus images in one commit |
| `src/lib/shelf/queue.ts` | `SaveQueue`: debounce, persist to `localStorage`, rebase on conflict, status events |
| `src/lib/shelf/render.ts` | Build shelf item DOM and detail DOM from data (no `innerHTML` with data) |
| `src/lib/shelf/cover.ts` | `toWebpCover(blob) → {base64, dataUrl}` with canvas |
| `src/lib/shelf/sources.ts` | Search clients: `searchBangumi`, `searchDouban` (via Worker), `fetchDetails` |
| `src/scripts/shelf-app.ts` | Page wiring: view state, tabs, pager, filters, dialog, edit mode UI |
| `src/components/Bookshelf.astro` | Static skeleton plus embedded JSON; imports `shelf-app.ts` |
| `src/components/ShelfEditor.astro` | Markup for the login dialog, the add/edit form dialog and the status chip |
| `src/styles/bookshelf.css` | Existing styles plus editor styles |
| `scripts/migrate-shelf.mjs` | One-off migration of `shelf.json` to the round schema |
| `scripts/subset-fonts.py` | Re-cut `shelf-serif-500/600.woff2` from `shelf.json` |
| `workers/shelf-proxy/` | `src/index.ts`, `wrangler.toml`, `index.test.ts` |
| `.github/workflows/deploy.yml` | Add a font subsetting step |

---

### Task 1: Round schema and migration

**Files:**
- Create: `src/lib/shelf/types.ts`, `scripts/migrate-shelf.mjs`, `scripts/migrate-shelf.test.mjs`
- Modify: `src/data/shelf.json` (rewritten by the script), `src/data/shelf.ts` (re-export the types, drop `shelf-extra.json`), `package.json` (add `"test": "node --test"`)
- Delete: `src/data/shelf-extra.json`

**Interfaces:**
- Produces, in `types.ts`:
  ```ts
  export type State = 'done' | 'doing' | 'wish';
  export type Format = 'series' | 'film' | 'print' | 'game';
  export type Category = 'anime' | 'tv' | 'movie' | 'variety' | 'book' | 'comic' | 'game';
  export type Unit = '集' | '页' | '小时' | '%';
  export interface Progress { value: number; all: number | null; unit: Unit }
  export interface Note { id: string; text: string; ref: string | null; date: string }
  export interface Round { state: State; start: string | null; end: string | null; rating: number | null; progress: Progress | null; notes: Note[] }
  export interface ShelfItem { id: string; title: string; category: Category; format: Format; year: number | null; aka: string[]; creators: string[]; cast: string[]; press: string | null; length: number | null; genres: string[]; tags: string[]; source: string | null; cover: string | null; rounds: Round[]; updated: string }
  ```
  The top-level fields `state`, `rating`, `date`, `progress` and `notes` are removed from items.
- `scripts/migrate-shelf.mjs` exports `migrateItem(old): ShelfItem` and runs on the file when invoked directly.

- [ ] **Step 1: Write failing tests** in `scripts/migrate-shelf.test.mjs`:
  - `done item becomes one done round`: `{state:'done', rating:4.5, date:'2026-08-09', notes:[{text:'a',ref:null,date:'2026-08-01'}], progress:null}` produces `rounds` equal to `[{state:'done', start:null, end:'2026-08-09', rating:4.5, progress:null, notes:[{id:'n1', text:'a', ref:null, date:'2026-08-01'}]}]` and `updated:'2026-08-09'`. The item has no `state` key.
  - `doing item keeps progress, units mapped`: `progress {value:8, all:49, unit:'Episode'}` gives `{value:8, all:49, unit:'集'}`, `start:'<date>'` and `end:null`. `'Page'` gives `'页'`.
  - `wish item`: `start:'<date>'`, `end:null`, rating `null` stays `null`.
  - `note ids unique within item`: three notes give ids `n1`, `n2`, `n3`.
- [ ] **Step 2:** `node --test scripts/` — expect FAIL (module missing).
- [ ] **Step 3:** Implement `migrateItem`. When run as main, read `src/data/shelf.json` and `src/data/shelf-extra.json`, migrate, sort by `updated` descending, and write `shelf.json` with `JSON.stringify(items, null, 1)` and a trailing newline.
- [ ] **Step 4:** `node --test scripts/` — PASS. Then run `node scripts/migrate-shelf.mjs`, then:

  ```
  node -e "const s=require('./src/data/shelf.json');console.log(s.length, s.every(i=>i.rounds.length===1&&!('state' in i)))"
  ```

  Expected output: `428 true`.
- [ ] **Step 5:** Point `shelf.ts` at the new types:
  - `shelf` = the sorted JSON;
  - `sections` and `stateLabel` stay;
  - add `current(item) = item.rounds.at(-1)` as a re-export from `model.ts` (Task 2). Until then, define it inline.

  Update `Bookshelf.astro` and the page to read `current(item).state`, `.rating` and `.progress`. Then run `npx astro check` (0 errors) and build. The page must render identically.
- [ ] **Step 6:** In `scripts/import-shelf.py`, change the docstring and `main` so that it writes `shelf.imported.json` and never touches `shelf.json`. Commit with the message `Bookshelf: migrate entries to per-round records`.

### Task 2: Pure editing model

**Files:**
- Create: `src/lib/shelf/model.ts`, `src/lib/shelf/model.test.ts`, `src/lib/shelf/ops.ts`, `src/lib/shelf/ops.test.ts`

**Interfaces:**
- Consumes: `types.ts`.
- Produces, in `model.ts`. All functions return a new item; none mutates. `today` is passed in so tests can fix the date.
  ```ts
  current(item): Round
  roundLabel(index: number): string            // 0→'一刷',1→'二刷',…,9→'十刷', ≥10 → `第${n}刷`
  setState(item, to: State, today: string): ShelfItem
  setProgress(item, value: number, today: string): ShelfItem      // clamps 0..all; reaching all → setState done
  setProgressTotal(item, all: number | null, unit: Unit, today): ShelfItem
  setRating(item, rating: number | null, today): ShelfItem        // rounds to 0.5, clamps 0.5..5, 0/null → null
  addNote(item, text: string, ref: string | null, today): ShelfItem   // id = `n${max+1}` across all rounds
  editNote(item, id: string, text: string, today): ShelfItem
  deleteNote(item, id: string, today): ShelfItem
  setTags(item, tags: string[], today): ShelfItem                 // trims, drops empty, dedupes, keeps order
  updateDetails(item, patch: Partial<Pick<ShelfItem,'title'|'category'|'format'|'year'|'aka'|'creators'|'cast'|'press'|'length'|'genres'|'source'|'cover'>>, today): ShelfItem
  createItem(fields: Omit<ShelfItem,'rounds'|'updated'|'tags'> & { tags?: string[] }, state: State, today): ShelfItem
  formatFor(category: Category): Format       // anime/tv/variety→series, movie→film, book/comic→print, game→game
  ```
  Every edit sets `updated = today`.
- Produces, in `ops.ts`:
  ```ts
  export type Op =
    | { kind: 'state'; id: string; to: State; at: string }
    | { kind: 'progress'; id: string; value: number; at: string }
    | { kind: 'total'; id: string; all: number | null; unit: Unit; at: string }
    | { kind: 'rating'; id: string; rating: number | null; at: string }
    | { kind: 'note-add'; id: string; text: string; ref: string | null; at: string }
    | { kind: 'note-edit'; id: string; noteId: string; text: string; at: string }
    | { kind: 'note-delete'; id: string; noteId: string; at: string }
    | { kind: 'tags'; id: string; tags: string[]; at: string }
    | { kind: 'details'; id: string; patch: Record<string, unknown>; at: string }
    | { kind: 'create'; item: ShelfItem }
    | { kind: 'delete'; id: string };
  applyOp(items: ShelfItem[], op: Op): ShelfItem[]   // unknown id → items unchanged
  applyOps(items, ops): ShelfItem[]                  // then sort by updated desc, stable
  coalesce(ops: Op[]): Op[]                           // consecutive progress/rating/tags ops on same id keep only the last
  ```

- [ ] **Step 1: Write failing tests** in `model.test.ts`. Use fixture `base` with one done round (rating 4) and `today = '2026-12-11'`.
  - `done → doing starts round two`: there are 2 rounds; the last is `{state:'doing', start:'2026-12-11', end:null, rating:null, progress:{value:0, all:<length or null>, unit:<by format>}, notes:[]}`; the first round is unchanged; `roundLabel(1) === '二刷'`.
  - `done → wish starts a new round` with state wish and `start` null.
  - `wish → doing keeps one round` and sets `start`.
  - `doing → done sets end and keeps rating`.
  - `progress to total completes`: `all=12`, then `setProgress(…, 12)` gives state done and `end` today, with progress value 12.
  - `progress clamps`: -3 gives 0, and 99 with `all` 12 gives 12 (done).
  - `progress without total never completes`: with `all` null, `setProgress(5)` gives value 5 and state doing.
  - `rating rounds to half`: 3.26 gives 3.5, 0 gives null, 9 gives 5.
  - `notes get unique ids across rounds`; `editNote` and `deleteNote` touch only the matching id.
  - `setTags trims and dedupes`: `[' 童年 ', '童年', '']` gives `['童年']`.
  - `every edit stamps updated`.
  - `inputs are not mutated` (deep-freeze the fixture).
- [ ] **Step 2:** `node --test src/lib/shelf/` — FAIL.
- [ ] **Step 3:** Implement `model.ts`. The default unit by format is series 集, film %, print 页 and game 小时. The default `all` is `length`, or 100 for film and `%`.
- [ ] **Step 4: Write failing tests** in `ops.test.ts`:
  - `applyOp dispatches each kind` (one assertion per kind);
  - `unknown id is a no-op`;
  - `applyOps sorts by updated`;
  - `coalesce keeps last progress per id but keeps state ops in order`;
  - `ops survive JSON round trip` (`JSON.parse(JSON.stringify(op))` applies the same).
- [ ] **Step 5:** Implement `ops.ts`. Run `node --test src/lib/shelf/` — all PASS.
- [ ] **Step 6:** Commit `Bookshelf: pure model for rounds, progress, rating, notes, tags`.

### Task 3: Client-side rendering

**Files:**
- Create: `src/lib/shelf/render.ts`, `src/lib/shelf/render.test.ts`, `src/scripts/shelf-app.ts`
- Modify: `src/components/Bookshelf.astro`: keep the markup skeleton (tabs, cabinet head, planks container, pager, dialog). Remove the server-rendered item buttons, and move the inline `<script>` logic into `shelf-app.ts`.

**Interfaces:**
- Consumes: `types.ts`, `model.ts` (`current`, `roundLabel`), `shelf.ts` (`sections`, `stateLabel`).
- Produces:
  ```ts
  // render.ts — DOM builders taking `doc: Document` so tests can pass a fake
  renderItem(doc, item: ShelfItem, base: string): HTMLButtonElement   // same classes/data-* as today + data-rounds
  renderDetail(doc, root: HTMLElement, item: ShelfItem, ctx: { base: string; editing: boolean }): void
  stars(doc, rating: number | null, size?: 'small' | 'large'): HTMLElement
  ```
  ```ts
  // shelf-app.ts
  export interface ShelfApp {
    items(): ShelfItem[];
    replace(items: ShelfItem[]): void;      // re-render keeping tab/page/filters
    openDetail(id: string): void;
    setEditing(on: boolean): void;
    onEdit(handler: (op: Op) => void): void; // detail UI emits ops; app applies locally first
  }
  export function mountShelf(root: HTMLElement, items: ShelfItem[], opts: { base: string }): ShelfApp
  ```
- The detail shows a round timeline: each round's label (一刷 / 二刷), dates, stars, progress and that round's notes. The newest round comes first.
- Works with more than one round get a small `二刷` badge on the shelf (`.shelf-item__round`).
- Tag filter: a `<select class="shelf-tagfilter">` (全部标签 plus each tag with its count) next to the state filter. It is hidden when there are no tags. The URL gets `?tag=`.
- Category tabs with zero works are hidden (except 全部), so the 游戏 tab appears once a game exists. Tabs are re-rendered from data on `replace()`.

- [ ] **Step 1: Write failing tests** in `render.test.ts`, using a minimal fake `Document`: a tiny DOM shim written in the test file with `createElement`, `append`, `textContent`, `className`, `dataset` and `setAttribute`.
  - `renders hostile titles as text`: title `<img src=x onerror=alert(1)> "q" 😴` ends up in `textContent`, and no child element named `img` comes from it.
  - `item reflects current round`: the class contains `shelf-item--doing`, `data-state="doing"`, and a progress bar element exists.
  - `round badge only from round two`.
  - `detail lists rounds newest first with per-round stars`.
  - `empty categories are hidden from tabs` (tab counts built from data; game tab absent with no game, present after one is added).
- [ ] **Step 2:** FAIL. **Step 3:** Implement `render.ts`.
- [ ] **Step 4:** Move the page logic (tabs, pager, filters, search, resize, keyboard, URL sync, page-turn animations, dialog open and close) into `shelf-app.ts` unchanged in behaviour, rendering items through `renderItem`. `Bookshelf.astro` embeds `shelf.json` as `<script type="application/json" id="shelf-data">` and calls `mountShelf`.
- [ ] **Step 5:** Run `node --test src/lib/shelf/`, `npx astro check` (0 errors) and a build. In the preview at 1440×900, confirm:
  - 27 items on page 1;
  - tabs, pager, `?shelf=book&page=2`, search, the state filter and the detail dialog (四叠半 note visible) all work;
  - the console is clean.

  Commit `Bookshelf: render client-side from data`.

### Task 4: GitHub store and save queue

**Files:**
- Create: `src/lib/shelf/github.ts`, `src/lib/shelf/github.test.ts`, `src/lib/shelf/queue.ts`, `src/lib/shelf/queue.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // github.ts — fetchImpl injected for tests
  export interface RepoRef { owner: 'Eigh-bit'; repo: 'Eigh-bit.github.io'; branch: 'main'; path: 'src/data/shelf.json' }
  export class AuthError extends Error {}
  export class ConflictError extends Error {}
  export class GitHubStore {
    constructor(token: string, fetchImpl?: typeof fetch, ref?: RepoRef)
    verify(): Promise<{ login: string }>                       // GET /repos/..: needs permissions.push, else AuthError
    read(): Promise<{ items: ShelfItem[]; head: string }>       // head = branch commit sha; content via Contents API (raw)
    commit(items: ShelfItem[], files: { path: string; base64: string }[], message: string, parent: string): Promise<string>
      // Git Data API: blobs → tree(base_tree = parent's tree) → commit(parents=[parent]) → PATCH ref (force:false)
      // 422 "not a fast forward" / 409 → ConflictError; 401/403 → AuthError
  }
  export function encodeUtf8Base64(text: string): string        // handles CJK/emoji
  ```
  ```ts
  // queue.ts
  export type SaveStatus = 'idle' | 'pending' | 'saving' | 'deploying' | 'error' | 'auth';
  export class SaveQueue {
    constructor(opts: { store: GitHubStore; storage: Storage; delayMs?: number /* 2000 */; now?: () => string;
                        onStatus: (s: SaveStatus, detail?: string) => void; onRemote: (items: ShelfItem[]) => void })
    push(op: Op, files?: { path: string; base64: string }[]): void   // persists to storage key 'shelf-queue-v1'
    flush(): Promise<void>
    retry(): Promise<void>
    restore(): Op[]                                                    // pending ops from storage
  }
  ```
- Save algorithm:
  1. `read()` the remote head and items.
  2. `applyOps(remote, coalesce(queue))`.
  3. `commit(…, parent = head)`.
  4. On `ConflictError`, run steps 1–3 once more. If it fails again, the status is `error`.
  5. On success, clear the storage, set the status to `deploying`, then poll `GET /repos/…/actions/runs?head_sha=<sha>` every 15 s until it completes (status `idle`, or `error` with "发布失败"). Call `onRemote(merged)` so the page shows the merged data.
- Commit message: `Shelf: <n> 项更新 (<first op kind> <title>…)`, ending with no co-author line (these are the owner's own edits).

- [ ] **Step 1: Write failing tests** with a fake `fetch` that records calls and returns scripted responses.
  - `encodeUtf8Base64 round-trips CJK and emoji`: decoding `Buffer.from(b,'base64').toString()` gives `'四叠半 😴'`.
  - `commit builds blob, tree, commit, ref in order` and sends `parents:[head]` and `force:false`.
  - `verify rejects token without push` with an `AuthError`.
  - `debounces: three pushes within delay → one commit`.
  - `rebases queued ops onto newer remote`: the first commit gives a 422. The second read returns an item added remotely. The final committed JSON contains both the remote item and the local op's effect.
  - `auth failure keeps queue`: a 401 gives status `auth` and the storage still holds the ops.
  - `restores pending ops from storage`: a new queue with the same storage gives `restore()`, and its length equals what was pushed.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS.
- [ ] **Step 5:** Commit `Bookshelf: GitHub-backed save queue`.

### Task 5: Edit mode in the detail dialog

**Files:**
- Create: `src/components/ShelfEditor.astro` (login dialog and status chip markup)
- Modify: `src/lib/shelf/render.ts` (edit controls when `ctx.editing`), `src/scripts/shelf-app.ts`, `src/pages/bookshelf/index.astro` (key button in masthead), `src/styles/bookshelf.css`

**Interfaces:**
- Consumes: `model.ts` functions, `Op`, `SaveQueue`, `GitHubStore`, `mountShelf`.
- Login:
  - The key button (`.shelf-masthead__key`) opens a dialog. It has a token field, a link to create a fine-grained token (`https://github.com/settings/personal-access-tokens/new`) and the help text "仅授权 Eigh-bit.github.io 仓库，Contents 读写".
  - `verify()` must pass before the token is saved to `localStorage['shelf-token-v1']`.
  - When logged in, the key becomes a status chip: 已同步 / 保存中… / 发布中 / 保存失败·重试 / 令牌失效. A 登出 item is in its menu.
- On entering edit mode:
  - `store.read()`, then `app.replace(remote)`;
  - `queue.restore()`: re-apply and flush.
- Each control emits an `Op`. The app applies it locally (`applyOp`), re-renders the item and the open detail, and calls `queue.push(op)`.
- Detail controls when editing:
  - **State segmented control:** 已阅 / 进行中 / 想要. When the current state is done, the hint under it reads "改为进行中/想要将开始二刷".
  - **Progress:**
    - `<input type="range">` from 0 to `all` plus a number field, with the unit select;
    - when `all` is null, the range is disabled and a "设置总数" number input shows;
    - on release at `all`, the item moves to done, and a toast "已归入已阅" offers an 撤销 button that pushes a `state` op back to doing with the same progress.
  - **Stars:** five buttons, each with left and right halves, giving half stars. Clicking the current value clears it.
  - **Tags:** chips with ×, plus an input with a `<datalist>` of all existing tags. Enter or comma adds a tag.
  - **Notes:**
    - a textarea, an optional "位置" input (e.g. 第43集), and a 添加 button;
    - each existing note in the current round has 编辑 / 删除 (delete asks for confirmation);
    - notes in past rounds can also be edited.
  - **编辑信息** opens the form dialog (Task 6) prefilled. **删除作品** asks for confirmation and pushes a `delete` op.

- [ ] **Step 1: Write failing tests** in `render.test.ts`:
  - `editing detail shows controls only when editing`;
  - `state control hint mentions 二刷 when done`;
  - `progress range disabled without total`.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS. Then run `npx astro check`.
- [ ] **Step 5: Manual verify in preview** with an in-memory fake store. In dev only (`import.meta.env.DEV`), `?shelf-fake-store` swaps `GitHubStore` for a fake that keeps the file in memory and can be told to fail. Never test against the real repo without the owner's go-ahead. Check:
  - a state change creates 二刷 in the timeline;
  - a progress drag to the end shows the toast and moves the item to 已阅;
  - stars, tags, notes add/edit/delete and the tag filter all work;
  - the status chip passes through 保存中 → 已同步 (fake);
  - a reload with a failed fake save restores the queue.
- [ ] **Step 6:** Commit `Bookshelf: edit mode (rounds, progress, stars, tags, notes)`.

### Task 6: Add/edit form, covers and manual entry

**Files:**
- Create: `src/lib/shelf/cover.ts`. Add the form markup to `ShelfEditor.astro`.
- Modify: `shelf-app.ts`, `render.ts`, `bookshelf.css`.

**Interfaces:**
- Produces:
  ```ts
  toWebpCover(source: Blob | string /* url */, width = 240, quality = .82): Promise<{ base64: string; dataUrl: string }>
  ```
  `toWebpCover` draws to a canvas; a URL is fetched through the Worker `/image` (Task 7) when it is a Douban or Bangumi host.
- The form dialog has:
  - title*; category (tabs list); year; aka (comma list); creators; cast; press; length;
  - genres; tags; source URL;
  - a cover drop zone (file input, paste or URL);
  - and, for new items only, state and rating.
- Save behaviour:
  - When adding, it pushes `create` with id `m<Date.now().toString(36)>`. Search-picked items use their source id (`db…`/`bgm…`) and are rejected with "书架上已有这部作品" when the id already exists.
  - When editing, it pushes `details`.
  - A cover goes into the same queue push as `files: [{ path: 'public/media/shelf/<id>.webp', base64 }]`, and `cover` is set to `media/shelf/<id>.webp`. Until the deploy lands, the owner's page shows the `dataUrl`, kept in memory, as that item's cover.
- The masthead gets an 添加 button (edit mode only) that opens the search dialog (Task 7). Its "手动添加" link opens this form empty.

- [ ] **Step 1:** Test in `model.test.ts`: `createItem derives format and defaults` — a game item has format `game`, a single round with the given state, progress unit 小时, and `updated` today.
- [ ] **Step 2–4:** Implement, then make the tests and `astro check` pass. Preview with the fake store:
  - a manual add appears on the first page of its tab;
  - a cover upload shows immediately;
  - editing the title updates the shelf and the detail;
  - a duplicate source id is refused.
- [ ] **Step 5:** Commit `Bookshelf: add and edit works, upload covers`.

### Task 7: Cloudflare Worker and search

**Files:**
- Create: `workers/shelf-proxy/src/index.ts`, `workers/shelf-proxy/src/index.test.ts`, `workers/shelf-proxy/wrangler.toml`, `src/lib/shelf/sources.ts`, `src/lib/shelf/sources.test.ts`
- Modify: `shelf-app.ts` and `ShelfEditor.astro` (search dialog), `bookshelf.css`

**Interfaces:**
- Worker. Allowed origins: `https://eigh-bit.github.io`, `http://localhost:4321` and `http://127.0.0.1:4321`. Anything else gets a 403 and no CORS headers.
  - `GET /search?q=&cat=movie|book|game`: movie and book use `https://{movie|book}.douban.com/j/subject_suggest?q=`; game uses `https://www.douban.com/search?cat=3114&q=` and parses `sid: (\d+)`, title and cover from the HTML. Response: `SourceHit[]`.
  - `GET /subject?id=&cat=`: fetches `https://{movie|book}.douban.com/subject/<id>/` (game: `https://www.douban.com/game/<id>/`) and parses into `Partial<ShelfItem>` (`title`, `year`, `aka`, `creators`, `cast`, `press`, `length`, `genres`, `source`) plus `coverUrl`.
  - `GET /image?url=` serves only from hosts matching `*.doubanio.com` or `lain.bgm.tv`, with `Referer: https://movie.douban.com/` for Douban hosts. It is cached by Cloudflare for 7 days.
  - Every upstream call sends a desktop UA. On a non-200, or a body containing `sec.douban.com` (blocked), it returns `{ error: 'blocked' }` with a 502.
- `SourceHit` (in `types.ts`):

  ```ts
  { source: 'douban' | 'bangumi'; id: string; title: string; subtitle: string | null; year: number | null; cover: string | null; kind: Category; url: string }
  ```

- `sources.ts`:
  ```ts
  export const PROXY = 'https://shelf-proxy.<account>.workers.dev'  // filled after deploy
  searchBangumi(q: string, cat: Category, fetchImpl?): Promise<SourceHit[]>   // POST https://api.bgm.tv/v0/search/subjects, type 4 game / 2 anime / 1 book
  searchDouban(q: string, cat: 'movie'|'book'|'game', fetchImpl?): Promise<SourceHit[] | 'blocked'>
  fetchDetails(hit: SourceHit, fetchImpl?): Promise<Partial<ShelfItem> & { coverUrl: string | null }>
  fromDoubanUrl(url: string): { id: string; cat: 'movie'|'book'|'game' } | null
  ```
  Bangumi details come from `GET https://api.bgm.tv/v0/subjects/<id>`: `name_cn||name`, `date` year, `infobox` 开发/导演/作者, `eps`, `tags[].name` (top 4), and `images.large`.
- The search dialog has:
  - a query field and a category select;
  - results from both sources, merged and labelled 豆瓣 / Bangumi, each with cover, title, year and subtitle;
  - picking a result opens the Task 6 form, prefilled with `fetchDetails`, with the cover loaded through `toWebpCover(coverUrl)`;
  - a paste box that accepts a Douban subject URL;
  - when Douban returns `'blocked'`, the note "豆瓣暂时无法搜索，可粘贴豆瓣链接或手动添加" instead of the Douban results;
  - a "手动添加" button.

- [ ] **Step 1: Write failing tests:**
  - Worker:
    - `rejects foreign origin`;
    - `normalises douban suggest`, using fixture JSON copied from a real response (see the spec's recon: `[{title:'流浪地球3(上)', img:…, year:'2027', id:'36212391', type:'movie', …}]`), which yields one hit with `kind:'movie'` and `year:2027`;
    - `parses game search sids` (fixture HTML snippet with two `sid: 123`);
    - `image proxy refuses other hosts`;
    - `blocked page gives 502 blocked`.
  - Client:
    - `bangumi maps type and year`;
    - `fromDoubanUrl parses movie/book/game urls`;
    - `blocked douban degrades without throwing`.
- [ ] **Step 2:** FAIL. **Step 3:** Implement the Worker using standard `fetch` and `Response`, and `HTMLRewriter` for subject pages. Tests call the exported `handle(request, fetchImpl)` directly.
- [ ] **Step 4:** PASS (`node --test workers/ src/lib/shelf/`).
- [ ] **Step 5: Deploy.** The owner runs the login once in their own browser:

  ```
  npx wrangler login
  ```

  They log in with pagee666@gmail.com and click Allow. Then run `npx wrangler deploy` from `workers/shelf-proxy` and put the printed URL into `PROXY`. Live check:

  ```
  curl -H "Origin: https://eigh-bit.github.io" "<url>/search?q=三体&cat=book"
  ```

  It should return a hit, or `{error:'blocked'}`. Record which one in the commit message. Then check that `<url>/image?url=<a doubanio cover>` returns an image.
- [ ] **Step 6:** Preview: search 艾尔登法环 (game). Bangumi hits appear, picking one prefills the form with the cover, and saving (fake store) adds it to 游戏. The 游戏 tab shows the count.
- [ ] **Step 7:** Commit `Bookshelf: search Douban and Bangumi to add works`.

### Task 8: Fonts cut in CI

**Files:**
- Create: `scripts/subset-fonts.py`
- Modify: `.github/workflows/deploy.yml` (step before "Build static site"), `src/styles/bookshelf.css` (`@font-face` gets `local()` first), `scripts/import-shelf.py` (drop the font note, which this replaces)

**Interfaces:**
- `python scripts/subset-fonts.py <NotoSerifSC-VF.ttf>` collects the characters as follows:
  - from `shelf.json`: every string field, including round notes and tags;
  - plus the UI strings found in `src/components/Bookshelf.astro`, `ShelfEditor.astro`, `src/lib/shelf/render.ts`, `src/scripts/shelf-app.ts` and `src/pages/bookshelf/index.astro` (any CJK character in those files);
  - plus printable ASCII.

  It writes `src/assets/fonts/shelf-serif-500.woff2` (all characters, wght 500) and `shelf-serif-600.woff2` (same set, wght 600). It instantiates, saves to a temp file, reopens and subsets; this avoids the lazy-glyph KeyError seen locally.
- CI steps:
  1. `actions/setup-python@v5` (3.12).
  2. `pip install fonttools brotli`.
  3. `curl -L -o /tmp/NotoSerifSC.ttf "https://github.com/google/fonts/raw/main/ofl/notoserifsc/NotoSerifSC%5Bwght%5D.ttf"`.
  4. `python scripts/subset-fonts.py /tmp/NotoSerifSC.ttf`.
- `@font-face` src: `local("Noto Serif SC"), local("NotoSerifSC-Regular"), url(...)` for 500, and the same with the SemiBold names for 600.

- [ ] **Step 1:** Run the script locally against `C:/Windows/Fonts/NotoSerifSC-VF.ttf`. Expect both files to be written, each under 600 KB. Then check:

  ```
  python -I -c "from fontTools.ttLib import TTFont; f=TTFont('src/assets/fonts/shelf-serif-500.woff2'); print(len(f.getBestCmap()))"
  ```

  It must print at least 1900.
- [ ] **Step 2:** Add the workflow steps. Push. Confirm that the run succeeds and that the deployed `/bookshelf/` loads a font file (curl the page, then `grep -o '_astro/shelf-serif-500[^"]*'`, then fetch it for a 200).
- [ ] **Step 3:** Commit `Bookshelf: cut the page serif from current data on deploy`.

### Task 9: Visual polish (owner chooses)

**Files:** `src/styles/bookshelf.css`, possibly `public/media/shelf-textures/*.webp`

- [ ] **Step 1:** Take screenshots of the current shelf (desktop and mobile, with the detail open).
- [ ] **Step 2:** Build three directions as small CSS variants behind `?look=a|b|c`, available in dev only, and screenshot each. Each direction covers:
  - plank material and lighting: lit glass edge, caustic light, depth fog;
  - object detail: book thickness and shading, case gloss, poster frame and cartridge;
  - cabinet framing: back wall, side shadows;
  - typography rhythm.
- [ ] **Step 3:** Send the three screenshots to the owner and stop until they choose.
- [ ] **Step 4:** Implement the chosen direction for real. Remove the variant switch. Check desktop and mobile, then commit and push. Confirm the deploy.

---

## Execution notes

- Tasks 1–6 ship together as one push after Task 6 (the site works end to end with manual entry). Task 7 needs the owner's Cloudflare login. Task 8 is independent and can run any time after Task 1. Task 9 is last.
- Before each push run `npm test`, `npx astro check` and a local build:

  ```
  npx astro build --config astro.local.config.mjs --outDir ../_tmp-dist
  ```
