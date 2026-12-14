import test from 'node:test';
import assert from 'node:assert/strict';
import { logIn, logOut, savedSession, SESSION_KEY } from './editor-access.ts';
import { PROXY_BASE } from './shelf/config.ts';

class MemoryStorage {
  map = new Map<string, string>();
  getItem(key: string) { return this.map.get(key) ?? null; }
  setItem(key: string, value: string) { this.map.set(key, String(value)); }
  removeItem(key: string) { this.map.delete(key); }
}

const answer = (status: number, body: unknown, seen: { url: string; init: RequestInit }[] = []) =>
  (async (url: string, init: RequestInit = {}) => {
    seen.push({ url, init });
    return Response.json(body, { status });
  }) as unknown as typeof fetch;

const NOW = Date.UTC(2026, 11, 14);

test('logIn sends only the password and keeps the session', async () => {
  const storage = new MemoryStorage();
  const seen: { url: string; init: RequestInit }[] = [];
  const session = await logIn('correct horse', { storage, fetchImpl: answer(200, { session: 'v1.9.abc', expires: NOW + 1000 }, seen) });
  assert.equal(session, 'v1.9.abc');
  assert.equal(seen[0].url, `${PROXY_BASE}/auth/login`);
  assert.equal(seen[0].init.method, 'POST');
  assert.deepEqual(JSON.parse(String(seen[0].init.body)), { password: 'correct horse' });
  assert.equal(savedSession(storage, NOW), 'v1.9.abc');
});

test('a saved session is dropped once it expires', () => {
  const storage = new MemoryStorage();
  storage.setItem(SESSION_KEY, JSON.stringify({ session: 'v1.9.abc', expires: NOW + 1000 }));
  assert.equal(savedSession(storage, NOW + 999), 'v1.9.abc');
  assert.equal(savedSession(storage, NOW + 1000), null);
  assert.equal(storage.getItem(SESSION_KEY), null);
  storage.setItem(SESSION_KEY, 'not json');
  assert.equal(savedSession(storage, NOW), null);
});

test('logIn explains a wrong password, too many tries and a missing setup', async () => {
  const storage = new MemoryStorage();
  await assert.rejects(logIn('x', { storage, fetchImpl: answer(401, { error: 'password' }) }), /密码不正确/);
  await assert.rejects(logIn('x', { storage, fetchImpl: answer(429, { error: 'too-many' }) }), /太多/);
  await assert.rejects(logIn('x', { storage, fetchImpl: answer(503, { error: 'not-configured' }) }), /还没有设置/);
  const offline = (async () => { throw new TypeError('Failed to fetch'); }) as unknown as typeof fetch;
  await assert.rejects(logIn('x', { storage, fetchImpl: offline }), /无法连接/);
  assert.equal(storage.getItem(SESSION_KEY), null);
});

test('logOut forgets the session', () => {
  const storage = new MemoryStorage();
  storage.setItem(SESSION_KEY, JSON.stringify({ session: 'v1.9.abc', expires: NOW + 1000 }));
  logOut(storage);
  assert.equal(savedSession(storage, NOW), null);
});
