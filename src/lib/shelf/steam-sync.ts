// Live Steam sync through the shelf-proxy Worker, plus a localStorage cache so
// freshly synced hours and achievements survive reloads until the next deploy.

import { PROXY_BASE } from './config.ts';
import { AuthError } from './github.ts';
import { editorFetch } from './route.ts';
import type { SteamRecord } from './render.ts';
import type { ShelfItem } from './types.ts';

export interface SteamSnapshot {
  items: Record<string, SteamRecord>;
  recent: (SteamRecord & { name: string })[];
  date: string;
}

export const STEAM_CACHE_KEY = 'shelf-steam-v1';

interface CachedSteam {
  snapshot: SteamSnapshot;
  revision: number;
  saved: number;
}

function isSteamSnapshot(value: unknown): value is SteamSnapshot {
  if (!value || typeof value !== 'object') return false;
  const s = value as Partial<SteamSnapshot>;
  return typeof s.date === 'string' && Array.isArray(s.recent) && Boolean(s.items && typeof s.items === 'object');
}

export function readCachedSteam(storage: Pick<Storage, 'getItem' | 'removeItem'>, revision: number): SteamSnapshot | null {
  try {
    const raw = storage.getItem(STEAM_CACHE_KEY);
    if (!raw) return null;
    const cached = JSON.parse(raw) as Partial<CachedSteam>;
    if (
      !cached
      || typeof cached.revision !== 'number'
      || cached.revision < revision
      || !isSteamSnapshot(cached.snapshot)
    ) {
      storage.removeItem(STEAM_CACHE_KEY);
      return null;
    }
    return cached.snapshot;
  } catch {
    return null;
  }
}

export function writeCachedSteam(storage: Pick<Storage, 'setItem'>, snapshot: SteamSnapshot, revision: number): void {
  try {
    const entry: CachedSteam = { snapshot, revision, saved: Date.now() };
    storage.setItem(STEAM_CACHE_KEY, JSON.stringify(entry));
  } catch { /* ignore blocked or full storage */ }
}

export function clearCachedSteam(storage: Pick<Storage, 'removeItem'>): void {
  try {
    storage.removeItem(STEAM_CACHE_KEY);
  } catch { /* ignore blocked storage */ }
}

export function steamAppId(item: Pick<ShelfItem, 'id' | 'source'>): number | undefined {
  const fromId = /^steam(\d+)$/.exec(item.id)?.[1];
  if (fromId) return Number(fromId);
  const fromSource = /^https:\/\/store\.steampowered\.com\/app\/(\d+)/.exec(item.source ?? '')?.[1];
  return fromSource ? Number(fromSource) : undefined;
}

export async function syncSteam(
  session: string,
  items: ShelfItem[],
  previous: Record<string, SteamRecord>,
  fetchImpl: typeof fetch = editorFetch,
  proxy = PROXY_BASE,
): Promise<SteamSnapshot> {
  if (!proxy) throw new Error('未配置同步服务');
  const games = items
    .filter((item) => item.format === 'game')
    .map((item) => {
      const appId = steamAppId(item);
      return {
        id: item.id,
        title: item.title,
        ...(item.aka.length ? { aka: item.aka } : {}),
        ...(appId ? { appId } : {}),
      };
    });

  const response = await fetchImpl(`${proxy}/steam/sync`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${session}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ games, previous }),
    cache: 'no-store',
  });

  if (response.status === 401) throw new AuthError();
  if (!response.ok) {
    const data = await response.json().catch(() => null) as { error?: string } | null;
    if (response.status === 503 || data?.error === 'steam-not-configured') {
      throw new Error('Worker 尚未配置 STEAM_API_KEY');
    }
    if (response.status === 502) {
      throw new Error('暂时无法连接 Steam，请稍后再试');
    }
    throw new Error(`同步失败（${response.status}）`);
  }

  const snapshot = await response.json();
  if (!isSteamSnapshot(snapshot)) throw new Error('Steam 返回数据格式异常');
  return snapshot;
}
