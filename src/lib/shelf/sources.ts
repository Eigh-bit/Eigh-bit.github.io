import { editorFetch } from './route.ts';
// Search sources for adding works: Bangumi directly (it allows CORS) and
// Douban through the shelf-proxy Worker. Douban may block the Worker; then
// search degrades to Bangumi, pasting a Douban link, or manual entry.

import type { Category, SourceDetails, SourceHit } from './types.ts';
import { PROXY_BASE } from './config.ts';

type DoubanCat = 'movie' | 'book' | 'game';
const BGM = 'https://api.bgm.tv/v0';

export function doubanCat(category: Category): DoubanCat {
  if (category === 'book' || category === 'comic') return 'book';
  if (category === 'game') return 'game';
  return 'movie';
}

const BANGUMI_TYPES: Record<Category, number[]> = {
  anime: [2], game: [4], book: [1], comic: [1], movie: [6], tv: [6], variety: [6],
};

interface BangumiSubject {
  id: number;
  type: number;
  name: string;
  name_cn?: string;
  date?: string | null;
  platform?: string;
  images?: { large?: string; common?: string; medium?: string } | null;
  infobox?: { key: string; value: string | { k?: string; v: string }[] }[];
  eps?: number;
  total_episodes?: number;
  tags?: { name: string; count?: number }[];
}

function bangumiKind(subject: Pick<BangumiSubject, 'type' | 'platform'>): Category {
  switch (subject.type) {
    case 1: return subject.platform === '漫画' ? 'comic' : 'book';
    case 2: return 'anime';
    case 4: return 'game';
    case 6: return subject.platform === '电影' ? 'movie' : subject.platform === '综艺' ? 'variety' : 'tv';
    default: return 'book';
  }
}

const yearOf = (date: string | null | undefined) => {
  const match = /^(\d{4})/.exec(date ?? '');
  return match ? Number(match[1]) : null;
};

function bangumiHit(subject: BangumiSubject): SourceHit {
  const title = subject.name_cn?.trim() || subject.name;
  return {
    source: 'bangumi',
    id: `bgm${subject.id}`,
    title,
    subtitle: subject.name && subject.name !== title ? subject.name : null,
    year: yearOf(subject.date),
    cover: subject.images?.common ?? subject.images?.medium ?? subject.images?.large ?? null,
    kind: bangumiKind(subject),
    url: `https://bgm.tv/subject/${subject.id}`,
  };
}

export async function searchBangumi(q: string, category: Category, fetchImpl: typeof fetch = fetch): Promise<SourceHit[]> {
  const response = await fetchImpl(`${BGM}/search/subjects?limit=12`, {
    method: 'POST', signal: AbortSignal.timeout(10000),
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ keyword: q, filter: { type: BANGUMI_TYPES[category] } }),
  });
  if (!response.ok) throw new Error(`Bangumi ${response.status}`);
  const data = (await response.json()) as { data?: BangumiSubject[] };
  return (data.data ?? []).map(bangumiHit);
}

function infobox(subject: BangumiSubject, ...keys: string[]): string[] {
  for (const key of keys) {
    const entry = subject.infobox?.find((item) => item.key === key);
    if (!entry) continue;
    const values = typeof entry.value === 'string' ? [entry.value] : entry.value.map((item) => item.v);
    const split = values.flatMap((value) => value.split(/[、，,／/]/)).map((value) => value.trim()).filter(Boolean);
    if (split.length) return [...new Set(split)];
  }
  return [];
}

export function bangumiDetails(subject: BangumiSubject): SourceDetails {
  const hit = bangumiHit(subject);
  const creatorKeys = hit.kind === 'game' ? ['开发', '游戏制作', '导演', '制作'] : hit.kind === 'book' || hit.kind === 'comic' ? ['作者', '原作'] : ['导演', '监督', '原作'];
  const pages = Number(infobox(subject, '页数')[0]) || 0;
  const episodes = subject.eps || subject.total_episodes || 0;
  return {
    title: hit.title,
    category: hit.kind,
    year: hit.year,
    aka: [...new Set([subject.name, ...infobox(subject, '别名')].filter((name) => name && name !== hit.title))],
    creators: infobox(subject, ...creatorKeys).slice(0, 4),
    cast: [],
    press: infobox(subject, '出版社')[0] ?? null,
    length: pages || episodes || null,
    genres: infobox(subject, '游戏类型', '类型').slice(0, 4).length
      ? infobox(subject, '游戏类型', '类型').slice(0, 4)
      : (subject.tags ?? []).slice(0, 4).map((tag) => tag.name),
    source: hit.url,
    coverUrl: subject.images?.large ?? hit.cover,
  };
}

/** Douban search through the Worker; 'blocked' when Douban (or the Worker) is unavailable. */
export async function searchDouban(q: string, cat: DoubanCat, fetchImpl: typeof fetch = editorFetch, proxy = PROXY_BASE): Promise<SourceHit[] | 'blocked'> {
  if (!proxy) return 'blocked';
  try {
    const response = await fetchImpl(`${proxy}/search?cat=${cat}&q=${encodeURIComponent(q)}`);
    if (!response.ok) return 'blocked';
    const data = await response.json();
    return Array.isArray(data) ? (data as SourceHit[]) : 'blocked';
  } catch {
    return 'blocked';
  }
}

/** Fuller details for a picked hit; falls back to what the hit itself carries. */
export async function fetchDetails(hit: SourceHit, fetchImpl: typeof fetch = editorFetch, proxy = PROXY_BASE): Promise<SourceDetails> {
  const fallback: SourceDetails = {
    title: hit.title, category: hit.kind, year: hit.year, source: hit.url, coverUrl: hit.cover,
  };
  try {
    if (hit.source === 'bangumi') {
      const response = await fetchImpl(`${BGM}/subjects/${hit.id.replace(/^bgm/, '')}`, { signal: AbortSignal.timeout(8000) });
      return response.ok ? bangumiDetails((await response.json()) as BangumiSubject) : fallback;
    }
    if (!proxy) return fallback;
    const response = await fetchImpl(`${proxy}/subject?cat=${doubanCat(hit.kind)}&id=${hit.id.replace(/^db/, '')}`);
    if (!response.ok) return fallback;
    const details = (await response.json()) as SourceDetails;
    // Douban cannot tell a book from a comic; keep what the owner searched in.
    if (hit.kind === 'comic' && details.category === 'book') details.category = 'comic';
    return { ...details, coverUrl: details.coverUrl ?? hit.cover };
  } catch {
    return fallback;
  }
}

/** Recognise a pasted Douban subject link. */
export function fromDoubanUrl(text: string): { id: string; cat: DoubanCat } | null {
  const value = text.trim();
  const url = /^https?:\/\//.test(value) ? value : `https://${value}`;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (!/(^|\.)douban\.com$/.test(parsed.hostname)) return null;
  const host = parsed.hostname;
  const path = parsed.pathname;
  let match = /^\/subject\/(\d+)/.exec(path);
  if (match && host === 'movie.douban.com') return { id: match[1], cat: 'movie' };
  if (match && host === 'book.douban.com') return { id: match[1], cat: 'book' };
  match = /^\/game\/(\d+)/.exec(path);
  if (match) return { id: match[1], cat: 'game' };
  match = /^\/(movie|book|game)\/subject\/(\d+)/.exec(path);
  if (match && host === 'm.douban.com') return { id: match[2], cat: match[1] as DoubanCat };
  return null;
}
