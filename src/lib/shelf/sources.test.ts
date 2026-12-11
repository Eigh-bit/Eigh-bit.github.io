import test from 'node:test';
import assert from 'node:assert/strict';
import { bangumiDetails, fromDoubanUrl, searchBangumi, searchDouban } from './sources.ts';
import { bangumiSearch, bangumiSubject } from './bangumi-fixtures.ts';

const fakeFetch = (handler: (url: string, init?: RequestInit) => Response | Promise<Response>) =>
  (async (input: string | URL | Request, init?: RequestInit) => handler(String(input instanceof Request ? input.url : input), init)) as typeof fetch;

test('bangumi maps type and year', async () => {
  let body: { keyword: string; filter: { type: number[] } } | null = null;
  const hits = await searchBangumi('艾尔登法环', 'game', fakeFetch((url, init) => {
    assert.match(url, /^https:\/\/api\.bgm\.tv\/v0\/search\/subjects/);
    body = JSON.parse(String(init?.body));
    return Response.json(bangumiSearch);
  }));
  assert.deepEqual(body!.filter.type, [4]);
  assert.equal(body!.keyword, '艾尔登法环');
  assert.equal(hits.length, 2);
  assert.deepEqual(hits[0], {
    source: 'bangumi', id: 'bgm284100', title: '艾尔登法环', subtitle: 'ELDEN RING', year: 2022,
    cover: bangumiSearch.data[0].images.common, kind: 'game', url: 'https://bgm.tv/subject/284100',
  });
});

test('bangumi details read the infobox', () => {
  const details = bangumiDetails(bangumiSubject);
  assert.equal(details.title, '艾尔登法环');
  assert.equal(details.category, 'game');
  assert.equal(details.year, 2022);
  assert.ok(details.aka!.includes('ELDEN RING'));
  assert.ok(details.aka!.includes('老头环'));
  assert.ok(details.creators!.length > 0);
  assert.equal(details.genres!.length, 4);
  assert.equal(details.source, 'https://bgm.tv/subject/284100');
  assert.match(details.coverUrl ?? '', /^https:\/\/lain\.bgm\.tv\//);
});

test('fromDoubanUrl parses movie/book/game urls', () => {
  assert.deepEqual(fromDoubanUrl('https://movie.douban.com/subject/35267208/?from=x'), { id: '35267208', cat: 'movie' });
  assert.deepEqual(fromDoubanUrl('book.douban.com/subject/2567698'), { id: '2567698', cat: 'book' });
  assert.deepEqual(fromDoubanUrl('https://www.douban.com/game/34261689/'), { id: '34261689', cat: 'game' });
  assert.deepEqual(fromDoubanUrl('https://m.douban.com/movie/subject/4195678/'), { id: '4195678', cat: 'movie' });
  assert.equal(fromDoubanUrl('https://evil.example/subject/1/'), null);
  assert.equal(fromDoubanUrl('不是链接'), null);
});

test('blocked douban degrades without throwing', async () => {
  const blocked = await searchDouban('三体', 'book', fakeFetch(() => Response.json({ error: 'blocked' }, { status: 502 })), 'https://proxy.example');
  assert.equal(blocked, 'blocked');
  const offline = await searchDouban('三体', 'book', fakeFetch(() => { throw new TypeError('Failed to fetch'); }), 'https://proxy.example');
  assert.equal(offline, 'blocked');
  const unset = await searchDouban('三体', 'book', fakeFetch(() => Response.json([])), '');
  assert.equal(unset, 'blocked');
});
