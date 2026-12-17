import { editorFetch } from './shelf/route.ts';
// Owner login for the site's editors (bookshelf, gallery, memory).
// The password goes to the Cloudflare Worker (workers/shelf-proxy), which
// checks it and returns a signed 30-day session. The GitHub token stays a
// Worker secret; the browser only ever holds the session.

import { PROXY_BASE } from './shelf/config.ts';
import { defaultRef, GitHubStore } from './shelf/github.ts';

export const SESSION_KEY = 'site-editor-session-v1';

export const preview = typeof location !== 'undefined' && location.protocol === 'file:';

interface Saved { session: string; expires: number }
type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>;
interface Options { storage?: Storage; fetchImpl?: typeof fetch }

const store = (storage?: Storage) => storage ?? globalThis.localStorage;

/** The session saved on this device, or null when there is none or it has expired. */
export function savedSession(storage?: Storage, now = Date.now()): string | null {
  const raw = store(storage).getItem(SESSION_KEY);
  if (!raw) return null;
  try {
    const saved = JSON.parse(raw) as Saved;
    if (typeof saved.session === 'string' && saved.expires > now) return saved.session;
  } catch { /* fall through */ }
  store(storage).removeItem(SESSION_KEY);
  return null;
}

export function logOut(storage?: Storage) {
  store(storage).removeItem(SESSION_KEY);
}

/** Exchanges the editing password for a session and saves it on this device. */
export async function logIn(password: string, { storage, fetchImpl = editorFetch }: Options = {}): Promise<string> {
  let response: Response;
  try {
    response = await fetchImpl(`${PROXY_BASE}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password }),
      cache: 'no-store',
    });
  } catch {
    throw new Error('无法连接登录服务，请检查网络后再试。');
  }
  if (response.status === 401) throw new Error('密码不正确，请重试。');
  if (response.status === 429) throw new Error('尝试次数太多，请一分钟后再试。');
  if (response.status === 503) throw new Error('登录服务的密码或令牌还没有设置。');
  if (!response.ok) throw new Error(`登录失败（${response.status}），请稍后再试。`);
  const saved = await response.json() as Saved;
  store(storage).setItem(SESSION_KEY, JSON.stringify(saved));
  return saved.session;
}

/** A store for one data file, made from a session. */
export function storeFor<T>(page: 'gallery' | 'memory', session: string) {
  return new GitHubStore<T>(session, undefined, { ...defaultRef, path: `src/data/${page}.json` });
}

/** A store from this device's saved session, so a logged-in owner skips the password; undefined otherwise. */
export function resume<T>(page: 'gallery' | 'memory') {
  if (preview) return;
  const session = savedSession();
  return session ? storeFor<T>(page, session) : undefined;
}

/** Logs in with the password (or reuses this device's session) and returns a store; undefined in file previews. */
export async function authorize<T>(page: 'gallery' | 'memory', password: string) {
  if (preview) return;
  const session = savedSession() ?? await logIn(password);
  return storeFor<T>(page, session);
}
