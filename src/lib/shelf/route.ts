import { PROXY_BASE } from './config.ts';

const backup = 'https://eigh-bit-shelf.pages.dev';
const CACHE_KEY = 'shelf-proxy-origin-v1';
const CACHE_TTL = 6 * 60 * 60 * 1000;
const enabled = () => typeof location !== 'undefined' && location.origin === 'https://eigh-bit.github.io';
let selected = PROXY_BASE;
let expires = 0;
let choosing: Promise<string> | undefined;
export const proxyOrigin = () => selected;

function readCachedOrigin(): string | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { origin?: string; until?: number };
    if ((parsed.origin === PROXY_BASE || parsed.origin === backup) && typeof parsed.until === 'number' && parsed.until > Date.now()) {
      selected = parsed.origin;
      expires = parsed.until;
      return parsed.origin;
    }
  } catch { /* ignore blocked storage */ }
  return null;
}

function writeCachedOrigin(origin: string): void {
  selected = origin;
  expires = Date.now() + CACHE_TTL;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(CACHE_KEY, JSON.stringify({ origin, until: expires }));
    }
  } catch { /* ignore blocked storage */ }
}

function clearCachedOrigin(): void {
  expires = 0;
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(CACHE_KEY);
  } catch { /* ignore blocked storage */ }
}

// Race only credential-free preflights, never the login or a Git write.
async function choose(): Promise<string> {
  if (Date.now() < expires) return selected;
  const cached = readCachedOrigin();
  if (cached) return cached;
  choosing ??= Promise.any([PROXY_BASE, backup].map(async origin => {
    const response = await fetch(origin + '/auth/login', {
      method: 'OPTIONS', credentials: 'omit', cache: 'no-store',
      redirect: 'error', signal: AbortSignal.timeout(4500),
    });
    if (response.status !== 204) throw new Error('入口不可用');
    return origin;
  })).then(origin => {
    writeCachedOrigin(origin);
    return origin;
  }).catch(() => {
    // Some networks reject explicit OPTIONS but permit regular CORS calls.
    return backup;
  }).finally(() => { choosing = undefined; });
  return choosing;
}

/** Pre-warm the reachable proxy origin in the background so edits do not wait on a probe. */
export function warmProxy(): void {
  if (enabled()) void choose();
}

export const editorFetch: typeof fetch = async (input, init) => {
  const url = String(input);
  if (!enabled() || !url.startsWith(PROXY_BASE + '/')) return fetch(input, init);
  const path = url.slice(PROXY_BASE.length);
  const origin = await choose();
  const read = (init?.method ?? 'GET') === 'GET';
  const send = (host: string) => fetch(host + path, {
    ...init, redirect: 'error', credentials: 'omit',
    signal: init?.signal ?? AbortSignal.timeout(read ? 12000 : 30000),
  });
  try {
    return await send(origin);
  } catch (error) {
    if (init?.signal?.aborted) throw error;
    clearCachedOrigin();
    const other = origin === PROXY_BASE ? backup : PROXY_BASE;
    if (!read) throw new Error('编辑服务连接中断，请重试。');
    const response = await send(other);
    writeCachedOrigin(other);
    return response;
  }
};
