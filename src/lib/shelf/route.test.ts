import test from 'node:test';
import assert from 'node:assert/strict';
import { PROXY_BASE } from './config.ts';
import { editorFetch } from './route.ts';

test('Blocked primary: probe without credentials, use Pages and do not replay an uncertain write', async t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'location');
  Object.defineProperty(globalThis, 'location', { value: { origin: 'https://eigh-bit.github.io' }, configurable: true });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'location', previous);
    else Reflect.deleteProperty(globalThis, 'location');
  });
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    const host = new URL(input).hostname;
    calls.push(init.method + ' ' + host);
    if (init.method === 'OPTIONS') {
      assert.equal(init.body, undefined);
      assert.equal(init.headers, undefined);
      if (host.endsWith('.workers.dev')) throw new TypeError('blocked');
      return new Response(null, { status: 204 });
    }
    if (init.method === 'PATCH') throw new TypeError('disconnect');
    return new Response('ok');
  });
  const r = await editorFetch(PROXY_BASE + '/auth/login', {method:'POST', body:'test'});
  assert.equal(await r.text(), 'ok');
  assert.deepEqual(calls.filter(s => s.startsWith('POST')), ['POST eigh-bit-shelf.pages.dev']);
  await assert.rejects(editorFetch(PROXY_BASE + '/github/example', { method:'PATCH' }), /连接中断/);
  assert.deepEqual(calls.filter(s => s.startsWith('PATCH')), ['PATCH eigh-bit-shelf.pages.dev']);
});
