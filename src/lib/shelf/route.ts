import { PROXY_BASE } from './config.ts';

const backup = 'https://eigh-bit-shelf.pages.dev';
const enabled = () => typeof location !== 'undefined' && location.origin === 'https://eigh-bit.github.io';
let selected = PROXY_BASE;
let expires = 0;
let choosing: Promise<string> | undefined;
export const proxyOrigin = () => selected;

// Race only credential-free preflights, never the login or a Git write.
async function choose() {
  if (Date.now() < expires) return selected;
  choosing ??= Promise.any([PROXY_BASE, backup].map(async origin => {
    const response = await fetch(origin + '/auth/login', {
      method: 'OPTIONS', credentials: 'omit', cache: 'no-store',
      redirect: 'error', signal: AbortSignal.timeout(4500),
    });
    if (response.status !== 204) throw new Error('入口不可用');
    return origin;
  })).then(origin => {
    selected = origin;
    expires = Date.now() + 180000;
    return origin;
  }).catch(() => {
    // Some networks reject explicit OPTIONS but permit regular CORS calls.
    return backup;
  }).finally(() => { choosing = undefined; });
  return choosing;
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
    expires = 0;
    const other = origin === PROXY_BASE ? backup : PROXY_BASE;
    if (!read) throw new Error('编辑服务连接中断，请重试。');
    const response = await send(other);
    selected = other;
    expires = Date.now() + 180000;
    return response;
  }
};
