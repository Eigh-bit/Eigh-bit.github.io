import test from 'node:test';
import assert from 'node:assert/strict';
import { AuthError } from './github.ts';
import { clearCachedSteam, readCachedSteam, steamAppId, syncSteam, writeCachedSteam, type SteamSnapshot } from './steam-sync.ts';
import type { ShelfItem } from './types.ts';

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, value); },
    removeItem: (key: string) => { map.delete(key); },
  };
}

const sampleSnapshot: SteamSnapshot = {
  date: '2027-01-02',
  recent: [{ id: 268910, name: 'Cuphead', hours: 35, earned: 40, total: 42 }],
  items: { steam268910: { id: 268910, hours: 35, earned: 40, total: 42, date: '2027-01-02' } },
};

const gameItem = (extra: Partial<ShelfItem> = {}): ShelfItem => ({
  id: 'steam268910',
  title: '茶杯头',
  category: 'game',
  format: 'game',
  year: 2017,
  aka: ['Cuphead'],
  creators: [],
  cast: [],
  press: null,
  length: null,
  genres: [],
  tags: [],
  source: 'https://store.steampowered.com/app/268910/',
  cover: null,
  updated: '2026-12-27',
  rounds: [{ state: 'done', start: null, end: null, rating: 5, progress: null, notes: [] }],
  ...extra,
});

test('steamAppId extracts app IDs from steam ids and store URLs', () => {
  assert.equal(steamAppId({ id: 'steam813230', source: null }), 813230);
  assert.equal(steamAppId({ id: 'db123', source: 'https://store.steampowered.com/app/686060/' }), 686060);
  assert.equal(steamAppId({ id: 'bgm123', source: 'https://bgm.tv/subject/123' }), undefined);
});

test('steam cache restores for current revision and expires on newer revision', () => {
  const storage = memoryStorage();
  writeCachedSteam(storage, sampleSnapshot, 42);
  assert.deepEqual(readCachedSteam(storage, 42), sampleSnapshot);
  assert.equal(readCachedSteam(storage, 43), null);
  writeCachedSteam(storage, sampleSnapshot, 43);
  clearCachedSteam(storage);
  assert.equal(readCachedSteam(storage, 43), null);
});

test('syncSteam sends only games with session header and maps errors', async () => {
  let seenAuth = '';
  let seenBody: { games: unknown[]; previous: Record<string, unknown> } | null = null;
  const fetchOk = (async (_url: string, init: RequestInit = {}) => {
    seenAuth = new Headers(init.headers).get('authorization') ?? '';
    seenBody = JSON.parse(String(init.body));
    return Response.json(sampleSnapshot);
  }) as typeof fetch;

  const book = gameItem({ id: 'db1', category: 'book', format: 'print', source: null });
  const result = await syncSteam('v1.9.sig', [gameItem(), book], {}, fetchOk, 'https://proxy.example');
  assert.deepEqual(result, sampleSnapshot);
  assert.equal(seenAuth, 'Bearer v1.9.sig');
  assert.equal(seenBody!.games.length, 1);

  await assert.rejects(
    syncSteam('bad', [gameItem()], {}, (async () => new Response('', { status: 401 })) as typeof fetch, 'https://proxy.example'),
    AuthError,
  );
  await assert.rejects(
    syncSteam('ok', [gameItem()], {}, (async () => Response.json({ error: 'steam-not-configured' }, { status: 503 })) as typeof fetch, 'https://proxy.example'),
    /STEAM_API_KEY/,
  );
});
