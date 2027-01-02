// shelf-proxy: a small Cloudflare Worker for the site's owner editing.
//
// - Douban search: Douban sends no CORS headers and checks the Referer on
//   images, so the bookshelf page asks this Worker instead.
// - Password login: the GitHub token lives here as a secret (GITHUB_TOKEN),
//   never in the browser. POST /auth/login with the editing password
//   (EDITOR_PASSWORD) returns a signed 30-day session; /github/… relays the
//   few GitHub calls the editors make, for this repository only, adding the
//   token. Login attempts are rate-limited (LOGIN_LIMIT per address,
//   LOGIN_LIMIT_ALL overall; see wrangler.toml).
//
// Only the site itself may use it.

import type { Category, SourceDetails, SourceHit } from '../../../src/lib/shelf/types.ts';

const ALLOWED_ORIGINS = new Set(['https://eigh-bit.github.io', 'http://localhost:4321', 'http://127.0.0.1:4321']);
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
const IMAGE_HOSTS = /^([a-z0-9-]+\.)*doubanio\.com$|^lain\.bgm\.tv$/;
const WEEK = 604800;

type Cat = 'movie' | 'book' | 'game';
const CATS = new Set<Cat>(['movie', 'book', 'game']);

class Blocked extends Error {}
class Upstream extends Error {
  status: number;
  constructor(status: number) { super(`upstream ${status}`); this.status = status; }
}

const json = (body: unknown, status: number, origin: string, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...cors(origin), ...extra },
  });

const cors = (origin: string): Record<string, string> => ({
  'access-control-allow-origin': origin,
  'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type, accept, x-github-api-version',
  vary: 'Origin',
});

function decodeEntities(text: string): string {
  return text
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
}

const yearOf = (text: unknown): number | null => {
  const match = /(\d{4})/.exec(String(text ?? ''));
  return match ? Number(match[1]) : null;
};

const names = (list: unknown): string[] =>
  Array.isArray(list) ? list.map((entry) => (typeof entry === 'string' ? entry : (entry as { name?: string })?.name ?? '').trim()).filter(Boolean) : [];

const unique = (list: string[], except: string[] = []) => [...new Set(list.map((entry) => entry.trim()).filter((entry) => entry && !except.includes(entry)))];

// ---------- parsing (exported for tests) ----------

interface SuggestEntry { title?: string; img?: string; pic?: string; sub_title?: string; author_name?: string; year?: string; episode?: string; id?: string; type?: string }

export function normaliseSuggest(entries: SuggestEntry[], cat: 'movie' | 'book'): SourceHit[] {
  if (!Array.isArray(entries)) return [];
  return entries
    .filter((entry) => entry.id && entry.title && (cat === 'book' ? entry.type === 'b' : entry.type === 'movie' || entry.type === 'tv'))
    .map((entry) => {
      const title = entry.title!.trim();
      const subtitle = cat === 'book' ? entry.author_name?.trim() || null : entry.sub_title && entry.sub_title.trim() !== title ? entry.sub_title.trim() : null;
      return {
        source: 'douban' as const,
        id: `db${entry.id}`,
        title,
        subtitle,
        year: yearOf(entry.year),
        cover: entry.img ?? entry.pic ?? null,
        kind: (cat === 'book' ? 'book' : entry.episode ? 'tv' : 'movie') as Category,
        url: `https://${cat}.douban.com/subject/${entry.id}/`,
      };
    });
}

/** Game results from www.douban.com/search?cat=3114 (HTML; one block per result). */
export function parseGameSearch(html: string): SourceHit[] {
  const hits: SourceHit[] = [];
  const seen = new Set<string>();
  for (const block of html.split('<div class="result">').slice(1)) {
    const sid = /sid:\s*(\d+)/.exec(block)?.[1];
    if (!sid || seen.has(sid)) continue;
    seen.add(sid);
    const title = /<a class="nbg"[^>]*title="([^"]*)"/.exec(block)?.[1]
      ?? /<h3>[\s\S]*?<a [^>]*>([^<]*)<\/a>/.exec(block)?.[1] ?? '';
    const cover = /<img src="([^"]+)"/.exec(block)?.[1] ?? null;
    const cast = /<span class="subject-cast">([^<]*)<\/span>/.exec(block)?.[1] ?? null;
    hits.push({
      source: 'douban',
      id: `db${sid}`,
      title: decodeEntities(title).trim(),
      subtitle: cast ? decodeEntities(cast).trim() : null,
      year: null,
      cover,
      kind: 'game',
      url: `https://www.douban.com/game/${sid}/`,
    });
  }
  return hits.filter((hit) => hit.title);
}

type Rexxar = Record<string, unknown> & { id: string; title?: string; pic?: { large?: string; normal?: string } };

/** Details from m.douban.com/rexxar (movie, tv, book or game JSON). */
export function subjectFromRexxar(data: Rexxar, cat: Cat): SourceDetails {
  const cover = data.pic?.large ?? data.pic?.normal ?? null;
  if (cat === 'book') {
    const title = String(data.title ?? '').trim();
    const pages = Number(String((data.pages as string[] | undefined)?.[0] ?? '').replace(/\D/g, ''));
    return {
      title,
      category: 'book',
      year: yearOf((data.pubdate as string[] | undefined)?.[0]),
      aka: unique([String(data.original_title ?? '')], [title]),
      creators: names(data.author),
      cast: [],
      press: names(data.press)[0] ?? null,
      length: pages > 0 ? pages : null,
      genres: [],
      source: `https://book.douban.com/subject/${data.id}/`,
      coverUrl: cover,
    };
  }
  if (cat === 'game') {
    const title = String(data.cn_name || data.title || '').trim();
    return {
      title,
      category: 'game',
      year: yearOf(data.release_date),
      aka: unique([String(data.title ?? ''), ...names(data.aliases)], [title]),
      creators: names(data.developers),
      cast: [],
      press: null,
      length: null,
      genres: names(data.genres),
      source: `https://www.douban.com/game/${data.id}/`,
      coverUrl: cover,
    };
  }
  const title = String(data.title ?? '').trim();
  const genres = names(data.genres);
  const episodes = Number(data.episodes_count) || 0;
  const minutes = Number(String((data.durations as string[] | undefined)?.[0] ?? '').replace(/\D.*$/, '')) || 0;
  const category: Category = genres.includes('动画') ? 'anime'
    : genres.some((genre) => genre === '真人秀' || genre === '脱口秀') ? 'variety'
      : data.is_tv || episodes > 0 ? 'tv' : 'movie';
  return {
    title,
    category,
    year: yearOf(data.year),
    aka: unique([String(data.original_title ?? ''), ...names(data.aka)], [title]),
    creators: names(data.directors).slice(0, 2),
    cast: names(data.actors).slice(0, 6),
    press: null,
    length: episodes > 0 ? episodes : minutes > 0 ? minutes : null,
    genres,
    source: `https://movie.douban.com/subject/${data.id}/`,
    coverUrl: cover,
  };
}

// ---------- upstream ----------

async function getText(fetchImpl: typeof fetch, url: string, referer?: string): Promise<string> {
  const response = await fetchImpl(url, {
    headers: { 'user-agent': UA, accept: 'text/html,application/json;q=0.9,*/*;q=0.8', 'accept-language': 'zh-CN,zh;q=0.9', ...(referer ? { referer } : {}) },
    redirect: 'manual',
  });
  const location = response.headers.get('location') ?? '';
  if (/sec\.douban\.com/.test(location)) throw new Blocked();
  if (response.status !== 200) throw new Upstream(response.status);
  const text = await response.text();
  if (/sec\.douban\.com/.test(text)) throw new Blocked();
  return text;
}

async function rexxar(fetchImpl: typeof fetch, kind: string, id: string): Promise<Rexxar | null> {
  try {
    const data = JSON.parse(await getText(fetchImpl, `https://m.douban.com/rexxar/api/v2/${kind}/${id}`, 'https://m.douban.com/')) as Rexxar;
    return data && data.id ? data : null;
  } catch (error) {
    if (error instanceof Blocked) throw error;
    return null;
  }
}

async function search(fetchImpl: typeof fetch, q: string, cat: Cat): Promise<SourceHit[]> {
  if (cat === 'game') {
    return parseGameSearch(await getText(fetchImpl, `https://www.douban.com/search?cat=3114&q=${encodeURIComponent(q)}`));
  }
  const text = await getText(fetchImpl, `https://${cat}.douban.com/j/subject_suggest?q=${encodeURIComponent(q)}`);
  return normaliseSuggest(JSON.parse(text), cat);
}

async function subject(fetchImpl: typeof fetch, id: string, cat: Cat): Promise<SourceDetails | null> {
  if (cat === 'movie') {
    const data = (await rexxar(fetchImpl, 'movie', id)) ?? (await rexxar(fetchImpl, 'tv', id));
    return data ? subjectFromRexxar(data, 'movie') : null;
  }
  const data = await rexxar(fetchImpl, cat, id);
  return data ? subjectFromRexxar(data, cat) : null;
}

async function image(fetchImpl: typeof fetch, target: URL, origin: string): Promise<Response> {
  const douban = target.hostname.endsWith('doubanio.com');
  const candidates = [target.href];
  // Some imgN hosts refuse; the same path is served by img1-3.
  if (/^img\d+\.doubanio\.com$/.test(target.hostname)) {
    for (const n of [1, 2, 3]) {
      const alt = new URL(target.href);
      alt.hostname = `img${n}.doubanio.com`;
      if (alt.href !== target.href) candidates.push(alt.href);
    }
  }
  for (const url of candidates) {
    const response = await fetchImpl(url, {
      headers: { 'user-agent': UA, referer: douban ? 'https://movie.douban.com/' : 'https://bgm.tv/' },
      // Cloudflare edge cache, when running on Workers.
      cf: { cacheTtl: WEEK, cacheEverything: true },
    } as RequestInit);
    const type = response.headers.get('content-type') ?? '';
    if (response.ok && type.startsWith('image/')) {
      return new Response(response.body, {
        status: 200,
        headers: { 'content-type': type, 'cache-control': `public, max-age=${WEEK}`, ...cors(origin) },
      });
    }
  }
  return json({ error: 'image' }, 502, origin);
}

// ---------- owner login and the GitHub relay ----------

interface RateLimit { limit(options: { key: string }): Promise<{ success: boolean }> }

export interface Env {
  EDITOR_PASSWORD?: string;
  GITHUB_TOKEN?: string;
  STEAM_API_KEY?: string;
  LOGIN_LIMIT?: RateLimit;
  LOGIN_LIMIT_ALL?: RateLimit;
}

const SESSION_DAYS = 30;
const bytes = new TextEncoder();

const base64url = (data: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(data))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromBase64url = (text: string) =>
  Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (char) => char.charCodeAt(0));

/** Equal strings, compared in constant time over their digests. */
async function same(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([a, b].map((text) => crypto.subtle.digest('SHA-256', bytes.encode(text))));
  const left = new Uint8Array(x);
  const right = new Uint8Array(y);
  let diff = 0;
  for (let i = 0; i < left.length; i += 1) diff |= left[i] ^ right[i];
  return diff === 0;
}

// Sessions are signed with a key derived from both secrets, so changing the
// password (or the token) ends every session at once.
const sessionKey = async (env: Required<Pick<Env, 'EDITOR_PASSWORD' | 'GITHUB_TOKEN'>>) => crypto.subtle.importKey(
  'raw',
  await crypto.subtle.digest('SHA-256', bytes.encode(`session\0${env.EDITOR_PASSWORD}\0${env.GITHUB_TOKEN}`)),
  { name: 'HMAC', hash: 'SHA-256' },
  false,
  ['sign', 'verify'],
);

const configured = (env: Env): env is Env & Required<Pick<Env, 'EDITOR_PASSWORD' | 'GITHUB_TOKEN'>> =>
  Boolean(env.EDITOR_PASSWORD && env.GITHUB_TOKEN);

async function login(request: Request, env: Env, origin: string, now: number): Promise<Response> {
  if (request.method !== 'POST') return json({ error: 'method' }, 405, origin);
  const address = request.headers.get('cf-connecting-ip') ?? 'unknown';
  if (env.LOGIN_LIMIT && !(await env.LOGIN_LIMIT.limit({ key: address })).success) return json({ error: 'too-many' }, 429, origin);
  if (env.LOGIN_LIMIT_ALL && !(await env.LOGIN_LIMIT_ALL.limit({ key: 'all' })).success) return json({ error: 'too-many' }, 429, origin);
  if (!configured(env)) return json({ error: 'not-configured' }, 503, origin);
  const body = await request.json().catch(() => null) as { password?: unknown } | null;
  const password = typeof body?.password === 'string' ? body.password.slice(0, 256) : '';
  if (!password || !(await same(password, env.EDITOR_PASSWORD))) return json({ error: 'password' }, 401, origin);
  const expires = now + SESSION_DAYS * 86400000;
  const payload = `v1.${expires}`;
  const signature = await crypto.subtle.sign('HMAC', await sessionKey(env), bytes.encode(payload));
  return json({ session: `${payload}.${base64url(signature)}`, expires }, 200, origin, { 'cache-control': 'no-store' });
}

async function validSession(request: Request, env: Env, now: number): Promise<boolean> {
  if (!configured(env)) return false;
  const match = /^Bearer (v1\.(\d{1,15}))\.([\w-]{20,})$/.exec(request.headers.get('authorization') ?? '');
  if (!match || Number(match[2]) <= now) return false;
  try {
    return await crypto.subtle.verify('HMAC', await sessionKey(env), fromBase64url(match[3]), bytes.encode(match[1]));
  } catch {
    return false;
  }
}

// The only GitHub calls the editors make (src/lib/shelf/github.ts), on this
// repository's main branch and its three data files.
const REPO = 'repos/Eigh-bit/Eigh-bit\\.github\\.io';
const GITHUB_CALLS: [string, RegExp][] = [
  ['GET', new RegExp(`^${REPO}/git/ref/heads/main$`)],
  ['PATCH', new RegExp(`^${REPO}/git/refs/heads/main$`)],
  ['POST', new RegExp(`^${REPO}/git/(blobs|trees|commits)$`)],
  ['GET', new RegExp(`^${REPO}/git/commits/[0-9a-f]{40}$`)],
  ['GET', new RegExp(`^${REPO}/contents/src/data/(shelf|gallery|memory)\\.json$`)],
  ['GET', new RegExp(`^${REPO}/actions/runs$`)],
];

async function relay(request: Request, url: URL, env: Env, origin: string, fetchImpl: typeof fetch, now: number): Promise<Response> {
  if (!(await validSession(request, env, now))) return json({ error: 'session' }, 401, origin);
  const path = url.pathname.slice('/github/'.length);
  if (!GITHUB_CALLS.some(([method, pattern]) => method === request.method && pattern.test(path))) {
    return json({ error: 'not-allowed' }, 403, origin);
  }
  const headers: Record<string, string> = {
    authorization: `Bearer ${env.GITHUB_TOKEN}`,
    'user-agent': 'shelf-proxy (eigh-bit.github.io)',
    accept: request.headers.get('accept') ?? 'application/vnd.github+json',
    'x-github-api-version': '2022-11-28',
  };
  const type = request.headers.get('content-type');
  if (type) headers['content-type'] = type;
  const upstream = await fetchImpl(`https://api.github.com/${path}${url.search}`, {
    method: request.method,
    headers,
    body: request.method === 'GET' ? undefined : await request.text(),
  });
  // The server-side token itself was refused: say so, rather than ask the
  // owner for a password that is in fact right.
  if (upstream.status === 401) return json({ error: 'github-token' }, 502, origin);
  return new Response(upstream.body, {
    status: upstream.status,
    headers: {
      'content-type': upstream.headers.get('content-type') ?? 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...cors(origin),
    },
  });
}

// ---------- live Steam sync ----------

const STEAM_ID = '76561198261346191';
const STEAM_APPS: Record<string, number> = {
  bgm368119: 1875580,
  bgm415363: 813230,
  db35151783: 2651280,
  bgm584744: 3751230,
  bgm437526: 4115450,
};
// Stay comfortably under Cloudflare Workers' 50-subrequest free-tier limit (2 library calls + up to 35 achievement calls).
const MAX_ACHIEVEMENT_CALLS = 35;

interface SteamSyncGameInput {
  id: string;
  appId?: number;
  title: string;
  aka?: string[];
}

interface SteamRecordPayload {
  id: number;
  hours?: number;
  earned?: number;
  total?: number;
  last?: number;
  date?: string;
}

interface SteamOwnedEntry {
  id: number;
  name: string;
  hours?: number;
  last?: number;
}

function matchSteamGame(work: SteamSyncGameInput, games: SteamOwnedEntry[]): number | undefined {
  const names = [work.title, ...(work.aka ?? [])].filter(Boolean).map((s) => s.trim().toLowerCase());
  const matches = games.filter((g) => names.includes(g.name.trim().toLowerCase()));
  return matches.length === 1 ? matches[0].id : undefined;
}

async function steamApiCall<T>(fetchImpl: typeof fetch, key: string, method: string, params: Record<string, string>): Promise<T | null> {
  const url = new URL(`https://api.steampowered.com/${method}/`);
  url.search = new URLSearchParams({ steamid: STEAM_ID, ...params }).toString();
  try {
    const res = await fetchImpl(url.href, {
      headers: { 'x-webapi-key': key },
      redirect: 'error',
    });
    if (res.ok) return (await res.json()) as T;
  } catch { /* Never echo API credentials or raw upstream errors. */ }
  return null;
}

async function syncSteam(request: Request, env: Env, origin: string, fetchImpl: typeof fetch, now: number): Promise<Response> {
  if (request.method !== 'POST') return json({ error: 'method' }, 405, origin);
  if (!(await validSession(request, env, now))) return json({ error: 'session' }, 401, origin);
  const key = env.STEAM_API_KEY?.trim();
  if (!key) return json({ error: 'steam-not-configured' }, 503, origin);

  const body = await request.json().catch(() => null) as {
    games?: unknown;
    previous?: Record<string, SteamRecordPayload>;
  } | null;
  if (!body || !Array.isArray(body.games)) return json({ error: 'params' }, 400, origin);

  const games: SteamSyncGameInput[] = body.games
    .slice(0, 500)
    .filter((g): g is SteamSyncGameInput => Boolean(g && typeof g === 'object' && typeof (g as SteamSyncGameInput).id === 'string' && typeof (g as SteamSyncGameInput).title === 'string'));
  const previous = body.previous && typeof body.previous === 'object' ? body.previous : {};

  type RawGame = { appid?: number; name?: string; playtime_forever?: number; rtime_last_played?: number };
  const [ownedPayload, recentPayload] = await Promise.all([
    steamApiCall<{ response?: { games?: RawGame[] } }>(fetchImpl, key, 'IPlayerService/GetOwnedGames/v1', {
      skip_unvetted_apps: '0',
      include_appinfo: '1',
      include_played_free_games: '1',
      format: 'json',
    }),
    steamApiCall<{ response?: { games?: RawGame[] } }>(fetchImpl, key, 'IPlayerService/GetRecentlyPlayedGames/v1', {
      count: '0',
    }),
  ]);

  const ownedGames = ownedPayload?.response?.games;
  if (!Array.isArray(ownedGames) || !ownedGames.length) {
    return json({ error: 'steam-unavailable' }, 502, origin);
  }
  const recentGames = Array.isArray(recentPayload?.response?.games) ? recentPayload.response.games : [];

  const owned = new Map<number, SteamOwnedEntry>();
  for (const game of [...ownedGames, ...recentGames]) {
    const appid = game.appid;
    const name = game.name;
    const minutes = game.playtime_forever;
    if (!Number.isSafeInteger(appid) || !appid || appid <= 0 || typeof name !== 'string') continue;
    const hours = typeof minutes === 'number' && Number.isFinite(minutes) && minutes >= 0
      ? Math.round(minutes / 6) / 10
      : undefined;
    const existing = owned.get(appid);
    owned.set(appid, {
      id: appid,
      name,
      hours: hours ?? existing?.hours,
      last: game.rtime_last_played || existing?.last,
    });
  }

  const ownedList = [...owned.values()];
  const matched = new Map<string, number>();
  for (const work of games) {
    const appId = STEAM_APPS[work.id]
      || (Number.isSafeInteger(work.appId) && (work.appId ?? 0) > 0 ? work.appId : undefined)
      || matchSteamGame(work, ownedList)
      || previous[work.id]?.id;
    if (Number.isSafeInteger(appId) && (appId ?? 0) > 0) matched.set(work.id, appId!);
  }

  const recentRows = recentGames
    .filter((g): g is RawGame & { appid: number; name: string } => Number.isSafeInteger(g.appid) && (g.appid ?? 0) > 0 && typeof g.name === 'string')
    .slice(0, 3)
    .map((g) => {
      const info = owned.get(g.appid);
      return { id: g.appid, name: g.name.slice(0, 120), ...(info?.hours != null ? { hours: info.hours } : {}) };
    });

  // Prioritize achievement lookups: recent games, then games whose playtime/last-played changed, then missing totals.
  const toFetch: number[] = [];
  const queued = new Set<number>();
  const enqueue = (appId: number) => {
    if (queued.has(appId) || !owned.has(appId) || toFetch.length >= MAX_ACHIEVEMENT_CALLS) return;
    queued.add(appId);
    toFetch.push(appId);
  };

  for (const row of recentRows) enqueue(row.id);

  const changedIds: number[] = [];
  const missingIds: { appId: number; last: number }[] = [];
  for (const [workId, appId] of matched) {
    const fresh = owned.get(appId);
    if (!fresh) continue;
    const old = previous[workId];
    const hoursChanged = fresh.hours != null && fresh.hours !== old?.hours;
    const lastChanged = fresh.last != null && fresh.last !== old?.last;
    if (hoursChanged || lastChanged) changedIds.push(appId);
    else if (!old || old.id !== appId || old.total == null) missingIds.push({ appId, last: fresh.last ?? 0 });
  }
  for (const appId of changedIds) enqueue(appId);
  missingIds.sort((a, b) => b.last - a.last);
  for (const entry of missingIds) enqueue(entry.appId);

  const achievementMap = new Map<number, { earned: number; total: number }>();
  await Promise.all(toFetch.map(async (appId) => {
    const result = await steamApiCall<{
      playerstats?: { success?: boolean; steamID?: string; achievements?: { achieved?: number }[] };
    }>(fetchImpl, key, 'ISteamUserStats/GetPlayerAchievements/v1', { appid: String(appId) });
    const stats = result?.playerstats;
    const list = stats?.achievements;
    if (!stats?.success || String(stats.steamID) !== STEAM_ID || !Array.isArray(list) || !list.length) return;
    if (!list.every((a) => a?.achieved === 0 || a?.achieved === 1)) return;
    achievementMap.set(appId, { total: list.length, earned: list.filter((a) => a.achieved === 1).length });
  }));

  const day = new Date(now).toISOString().slice(0, 10);
  const recent = recentRows.map((row) => ({
    ...row,
    ...(achievementMap.get(row.id) ?? {}),
  }));

  const items: Record<string, SteamRecordPayload> = {};
  for (const [workId, appId] of matched) {
    const old = previous[workId];
    const fresh = owned.get(appId);
    const ach = achievementMap.get(appId);
    const base = old?.id === appId ? old : undefined;
    const hours = fresh?.hours ?? base?.hours;
    const total = ach?.total ?? base?.total;
    const earned = ach?.earned ?? base?.earned;
    const last = fresh?.last ?? base?.last;
    if (hours == null && total == null) continue;
    items[workId] = {
      ...(base ?? {}),
      id: appId,
      ...(hours != null ? { hours } : {}),
      ...(earned != null && total != null ? { earned, total } : {}),
      ...(last ? { last } : {}),
      date: day,
    };
  }

  return json({ date: day, recent, items }, 200, origin, { 'cache-control': 'no-store' });
}

// ---------- entry ----------

export async function handle(request: Request, fetchImpl: typeof fetch = fetch, env: Env = {}, now = Date.now()): Promise<Response> {
  const origin = request.headers.get('origin') ?? '';
  if (!ALLOWED_ORIGINS.has(origin)) return new Response('forbidden', { status: 403 });
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...cors(origin), 'access-control-max-age': '86400' } });

  const owner = new URL(request.url);
  if (owner.pathname === '/auth/login') return login(request, env, origin, now);
  if (owner.pathname === '/steam/sync') return syncSteam(request, env, origin, fetchImpl, now);
  if (owner.pathname.startsWith('/github/')) {
    try {
      return await relay(request, owner, env, origin, fetchImpl, now);
    } catch {
      return json({ error: 'github-unreachable' }, 502, origin);
    }
  }
  if (request.method !== 'GET') return json({ error: 'method' }, 405, origin);

  const url = new URL(request.url);
  const cat = url.searchParams.get('cat') as Cat;
  try {
    switch (url.pathname) {
      case '/search': {
        const q = (url.searchParams.get('q') ?? '').trim().slice(0, 80);
        if (!q || !CATS.has(cat)) return json({ error: 'params' }, 400, origin);
        return json(await search(fetchImpl, q, cat), 200, origin, { 'cache-control': 'public, max-age=3600' });
      }
      case '/subject': {
        const id = url.searchParams.get('id') ?? '';
        if (!/^\d{1,12}$/.test(id) || !CATS.has(cat)) return json({ error: 'params' }, 400, origin);
        const details = await subject(fetchImpl, id, cat);
        return details ? json(details, 200, origin, { 'cache-control': 'public, max-age=86400' }) : json({ error: 'not-found' }, 404, origin);
      }
      case '/image': {
        let target: URL;
        try {
          target = new URL(url.searchParams.get('url') ?? '');
        } catch {
          return json({ error: 'params' }, 400, origin);
        }
        if (target.protocol !== 'https:' || !IMAGE_HOSTS.test(target.hostname)) return json({ error: 'host' }, 400, origin);
        return await image(fetchImpl, target, origin);
      }
      default:
        return json({ error: 'not-found' }, 404, origin);
    }
  } catch (error) {
    if (error instanceof Blocked) return json({ error: 'blocked' }, 502, origin);
    if (error instanceof Upstream) return json({ error: 'upstream', status: error.status }, 502, origin);
    return json({ error: 'failed' }, 502, origin);
  }
}

export default {
  fetch: (request: Request, env: Env) => handle(request, fetch, env),
};
