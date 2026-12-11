import test from 'node:test';
import assert from 'node:assert/strict';
import { handle, normaliseSuggest, parseGameSearch, subjectFromRexxar } from './index.ts';
import { bookSuggest, gameSearchHtml, movieSuggest, rexxarBook, rexxarGame, rexxarTv } from './fixtures.ts';

const ORIGIN = 'https://eigh-bit.github.io';
const req = (path: string, origin: string | null = ORIGIN) =>
  new Request(`https://proxy.example${path}`, { headers: origin ? { origin } : {} });

type Route = (url: string, init?: RequestInit) => Response | Promise<Response>;
const fetchWith = (route: Route, calls: string[] = []) =>
  (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push(url);
    return route(url, init);
  }) as typeof fetch;

test('rejects foreign origin', async () => {
  const calls: string[] = [];
  const response = await handle(req('/search?q=x&cat=movie', 'https://evil.example'), fetchWith(() => new Response('[]'), calls));
  assert.equal(response.status, 403);
  assert.equal(response.headers.get('access-control-allow-origin'), null);
  assert.equal(calls.length, 0);
  assert.equal((await handle(req('/search?q=x&cat=movie', null), fetchWith(() => new Response('[]')))).status, 403);
});

test('normalises douban suggest', () => {
  const [first] = normaliseSuggest(movieSuggest, 'movie');
  assert.deepEqual(first, {
    source: 'douban', id: 'db36212391', title: '流浪地球3(上)', subtitle: null, year: 2027,
    cover: movieSuggest[0].img, kind: 'movie', url: 'https://movie.douban.com/subject/36212391/',
  });
  const [book] = normaliseSuggest(bookSuggest, 'book');
  assert.equal(book.kind, 'book');
  assert.equal(book.subtitle, '刘慈欣');
  assert.equal(book.year, 2008);
});

test('search answers with CORS for allowed origins', async () => {
  const calls: string[] = [];
  const response = await handle(req('/search?q=%E6%B5%81%E6%B5%AA&cat=movie'), fetchWith(() => Response.json(movieSuggest), calls));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('access-control-allow-origin'), ORIGIN);
  assert.match(calls[0], /^https:\/\/movie\.douban\.com\/j\/subject_suggest\?q=%E6%B5%81%E6%B5%AA$/);
  assert.equal((await response.json()).length, 2);
});

test('parses game search sids', () => {
  const hits = parseGameSearch(gameSearchHtml);
  assert.equal(hits.length, 2);
  assert.equal(hits[0].id, 'db34261689');
  assert.equal(hits[0].title, '艾尔登法环 Elden Ring');
  assert.equal(hits[0].kind, 'game');
  assert.equal(hits[0].url, 'https://www.douban.com/game/34261689/');
  assert.match(hits[0].cover ?? '', /^https:\/\/img\d\.doubanio\.com\//);
  assert.notEqual(hits[1].id, hits[0].id);
});

test('subject details from rexxar', () => {
  const tv = subjectFromRexxar(rexxarTv, 'movie');
  assert.equal(tv.title, '四叠半神话大系');
  assert.equal(tv.category, 'anime');
  assert.equal(tv.year, 2010);
  assert.equal(tv.length, 11);
  assert.deepEqual(tv.aka, ['四畳半神話大系', '四叠半宿舍，青春迷走', 'The Tatami Galaxy']);
  assert.deepEqual(tv.creators, ['汤浅政明', '夏目真悟']);
  assert.equal(tv.source, 'https://movie.douban.com/subject/4195678/');
  assert.match(tv.coverUrl ?? '', /doubanio\.com/);

  const book = subjectFromRexxar(rexxarBook, 'book');
  assert.deepEqual([book.title, book.category, book.year, book.press, book.length, book.creators], ['三体', 'book', 2008, '重庆出版社', 302, ['刘慈欣']]);

  const game = subjectFromRexxar(rexxarGame, 'game');
  assert.equal(game.title, '艾尔登法环');
  assert.equal(game.category, 'game');
  assert.equal(game.year, 2022);
  assert.ok(game.aka?.includes('老头环'));
  assert.deepEqual(game.creators, ['FromSoftware, Inc.']);
  assert.equal(game.source, 'https://www.douban.com/game/34261689/');
});

test('subject falls back from movie to tv', async () => {
  const calls: string[] = [];
  const response = await handle(req('/subject?id=4195678&cat=movie'), fetchWith((url) => (
    url.includes('/movie/') ? new Response('', { status: 404 }) : Response.json(rexxarTv)
  ), calls));
  assert.equal(response.status, 200);
  assert.deepEqual(calls.map((url) => new URL(url).pathname), ['/rexxar/api/v2/movie/4195678', '/rexxar/api/v2/tv/4195678']);
  assert.equal((await response.json()).category, 'anime');
});

test('image proxy refuses other hosts', async () => {
  const calls: string[] = [];
  const response = await handle(req(`/image?url=${encodeURIComponent('https://evil.example/x.jpg')}`), fetchWith(() => new Response('x'), calls));
  assert.equal(response.status, 400);
  assert.equal(calls.length, 0);
  const sneaky = await handle(req(`/image?url=${encodeURIComponent('https://doubanio.com.evil.example/x.jpg')}`), fetchWith(() => new Response('x'), calls));
  assert.equal(sneaky.status, 400);
});

test('image proxy sends a douban referer and caches', async () => {
  let referer = '';
  const response = await handle(
    req(`/image?url=${encodeURIComponent('https://img3.doubanio.com/view/photo/p1.jpg')}`),
    fetchWith((_url, init) => {
      referer = new Headers(init?.headers).get('referer') ?? '';
      return new Response('img', { headers: { 'content-type': 'image/jpeg' } });
    }),
  );
  assert.equal(response.status, 200);
  assert.equal(referer, 'https://movie.douban.com/');
  assert.equal(response.headers.get('content-type'), 'image/jpeg');
  assert.match(response.headers.get('cache-control') ?? '', /max-age=604800/);
  assert.equal(response.headers.get('access-control-allow-origin'), ORIGIN);
});

test('blocked page gives 502 blocked', async () => {
  const challenge = () => new Response('', { status: 302, headers: { location: 'https://sec.douban.com/c?r=x' } });
  const response = await handle(req('/search?q=x&cat=game'), fetchWith(challenge));
  assert.equal(response.status, 502);
  assert.deepEqual(await response.json(), { error: 'blocked' });
  const inBody = await handle(req('/search?q=x&cat=book'), fetchWith(() => new Response('<a href="https://sec.douban.com/">验证</a>')));
  assert.equal(inBody.status, 502);
});

test('unknown routes 404, bad params 400', async () => {
  assert.equal((await handle(req('/nope'), fetchWith(() => new Response('')))).status, 404);
  assert.equal((await handle(req('/search?q=&cat=movie'), fetchWith(() => new Response('')))).status, 400);
  assert.equal((await handle(req('/subject?id=abc&cat=movie'), fetchWith(() => new Response('')))).status, 400);
});
