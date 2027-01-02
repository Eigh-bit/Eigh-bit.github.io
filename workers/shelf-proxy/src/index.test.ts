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

// ---------- owner editing: password login and the GitHub relay ----------

const env = { EDITOR_PASSWORD: 'correct horse battery', GITHUB_TOKEN: 'ghp_server_side' };
const REPO = '/github/repos/Eigh-bit/Eigh-bit.github.io';
const NOW = Date.UTC(2026, 11, 14);
const DAY = 86400000;

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`https://proxy.example${path}`, {
    method: 'POST',
    headers: { origin: ORIGIN, 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });

const limiter = (allow: boolean, keys: string[] = []) => ({
  limit: async ({ key }: { key: string }) => { keys.push(key); return { success: allow }; },
});

async function session(password = env.EDITOR_PASSWORD, now = NOW) {
  const response = await handle(post('/auth/login', { password }), fetchWith(() => new Response('')), env, now);
  return (await response.json()).session as string;
}

const relay = (path: string, token: string | null, init: RequestInit = {}) =>
  new Request(`https://proxy.example${path}`, {
    ...init,
    headers: { origin: ORIGIN, ...(token ? { authorization: `Bearer ${token}` } : {}), ...(init.headers as Record<string, string> ?? {}) },
  });

test('login: the right password gets a 30-day session, a wrong one does not', async () => {
  const good = await handle(post('/auth/login', { password: env.EDITOR_PASSWORD }), fetchWith(() => new Response('')), env, NOW);
  assert.equal(good.status, 200);
  assert.equal(good.headers.get('access-control-allow-origin'), ORIGIN);
  const body = await good.json();
  assert.match(body.session, /^v1\.\d+\.[\w-]+$/);
  assert.equal(body.expires, NOW + 30 * DAY);
  assert.ok(!JSON.stringify(body).includes(env.GITHUB_TOKEN));

  const bad = await handle(post('/auth/login', { password: 'guess' }), fetchWith(() => new Response('')), env, NOW);
  assert.equal(bad.status, 401);
  assert.equal((await bad.json()).session, undefined);
});

test('login: too many tries are refused before the password is checked', async () => {
  const keys: string[] = [];
  const limited = { ...env, LOGIN_LIMIT: limiter(false, keys), LOGIN_LIMIT_ALL: limiter(true) };
  const response = await handle(post('/auth/login', { password: env.EDITOR_PASSWORD }, { 'cf-connecting-ip': '203.0.113.9' }), fetchWith(() => new Response('')), limited, NOW);
  assert.equal(response.status, 429);
  assert.deepEqual(keys, ['203.0.113.9']);
  const everyone = { ...env, LOGIN_LIMIT: limiter(true), LOGIN_LIMIT_ALL: limiter(false) };
  assert.equal((await handle(post('/auth/login', { password: env.EDITOR_PASSWORD }), fetchWith(() => new Response('')), everyone, NOW)).status, 429);
});

test('login: answers 503 until the secrets are set', async () => {
  const response = await handle(post('/auth/login', { password: 'x' }), fetchWith(() => new Response('')), {}, NOW);
  assert.equal(response.status, 503);
});

test('relay: forwards to GitHub with the server-side token', async () => {
  const token = await session();
  const seen: { url: string; auth: string | null; agent: string | null; accept: string | null; method?: string; body?: string }[] = [];
  const upstream = fetchWith((url, init = {}) => {
    const headers = new Headers(init.headers);
    seen.push({ url, auth: headers.get('authorization'), agent: headers.get('user-agent'), accept: headers.get('accept'), method: init.method, body: init.body as string });
    return Response.json({ sha: 'abc' }, { status: 201 });
  });
  const response = await handle(relay(`${REPO}/git/blobs`, token, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/vnd.github+json' },
    body: JSON.stringify({ content: 'eA==', encoding: 'base64' }),
  }), upstream, env, NOW + DAY);
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { sha: 'abc' });
  assert.equal(response.headers.get('access-control-allow-origin'), ORIGIN);
  assert.equal(seen[0].url, 'https://api.github.com/repos/Eigh-bit/Eigh-bit.github.io/git/blobs');
  assert.equal(seen[0].auth, `Bearer ${env.GITHUB_TOKEN}`);
  assert.ok(seen[0].agent);
  assert.equal(seen[0].accept, 'application/vnd.github+json');
  assert.equal(seen[0].method, 'POST');
  assert.equal(seen[0].body, JSON.stringify({ content: 'eA==', encoding: 'base64' }));
});

test('relay: keeps the query string for reads', async () => {
  const token = await session();
  const calls: string[] = [];
  await handle(relay(`${REPO}/contents/src/data/shelf.json?ref=abc123`, token), fetchWith(() => new Response('[]'), calls), env, NOW);
  await handle(relay(`${REPO}/actions/runs?head_sha=abc123`, token), fetchWith(() => new Response('{}'), calls), env, NOW);
  assert.deepEqual(calls, [
    'https://api.github.com/repos/Eigh-bit/Eigh-bit.github.io/contents/src/data/shelf.json?ref=abc123',
    'https://api.github.com/repos/Eigh-bit/Eigh-bit.github.io/actions/runs?head_sha=abc123',
  ]);
});

test('relay: no, forged, expired or old-password sessions get 401 and reach nothing', async () => {
  const calls: string[] = [];
  const upstream = fetchWith(() => new Response('{}'), calls);
  const token = await session();
  const [version, expires] = token.split('.');
  const forged = `${version}.${Number(expires) + DAY}.${token.split('.')[2]}`;
  const oldPassword = await handle(post('/auth/login', { password: 'old password' }), fetchWith(() => new Response('')), { ...env, EDITOR_PASSWORD: 'old password' }, NOW);
  for (const [bearer, now] of [[null, NOW], ['nonsense', NOW], [forged, NOW], [token, NOW + 31 * DAY], [(await oldPassword.json()).session, NOW]] as const) {
    const response = await handle(relay(`${REPO}/git/ref/heads/main`, bearer), upstream, env, now);
    assert.equal(response.status, 401, String(bearer));
  }
  assert.equal(calls.length, 0);
});

test('relay: only this repository and the calls the editors make', async () => {
  const token = await session();
  const calls: string[] = [];
  const upstream = fetchWith(() => new Response('{}'), calls);
  const refused: [string, string][] = [
    ['GET', '/github/repos/Eigh-bit/another-repo/git/ref/heads/main'],
    ['GET', '/github/repos/Eigh-bit/Eigh-bit.github.io/collaborators'],
    ['PATCH', '/github/repos/Eigh-bit/Eigh-bit.github.io/git/refs/heads/gh-pages'],
    ['GET', '/github/repos/Eigh-bit/Eigh-bit.github.io/contents/.github/workflows/deploy.yml'],
    ['DELETE', '/github/repos/Eigh-bit/Eigh-bit.github.io/git/refs/heads/main'],
    ['POST', '/github/user/repos'],
    ['GET', '/github/repos/Eigh-bit/Eigh-bit.github.io/../other'],
  ];
  for (const [method, path] of refused) {
    const response = await handle(relay(path, token, { method, ...(method === 'GET' ? {} : { body: '{}' }) }), upstream, env, NOW);
    assert.ok([403, 404, 405].includes(response.status), `${method} ${path} → ${response.status}`);
  }
  assert.equal(calls.length, 0);
});

test('relay: a rejected server-side token is not mistaken for a bad session', async () => {
  const token = await session();
  const response = await handle(relay(`${REPO}/git/ref/heads/main`, token), fetchWith(() => Response.json({ message: 'Bad credentials' }, { status: 401 })), env, NOW);
  assert.equal(response.status, 502);
  assert.equal((await response.json()).error, 'github-token');
});

test('preflight allows the editor calls', async () => {
  const response = await handle(new Request(`https://proxy.example${REPO}/git/blobs`, {
    method: 'OPTIONS',
    headers: { origin: ORIGIN, 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization, content-type' },
  }), fetchWith(() => new Response('')), env, NOW);
  assert.equal(response.status, 204);
  assert.match(response.headers.get('access-control-allow-methods') ?? '', /POST/);
  assert.match(response.headers.get('access-control-allow-methods') ?? '', /PATCH/);
  assert.match(response.headers.get('access-control-allow-headers') ?? '', /authorization/i);
});

// ---------- live Steam sync ----------

const steamEnv = { ...env, STEAM_API_KEY: 'steam_secret_key' };

test('steam sync requires valid owner session and STEAM_API_KEY secret', async () => {
  const token = await session();
  const unauth = await handle(post('/steam/sync', { games: [] }), fetchWith(() => new Response('')), steamEnv, NOW);
  assert.equal(unauth.status, 401);

  const missingKey = await handle(
    post('/steam/sync', { games: [] }, { authorization: `Bearer ${token}` }),
    fetchWith(() => new Response('')),
    env,
    NOW,
  );
  assert.equal(missingKey.status, 503);
  assert.deepEqual(await missingKey.json(), { error: 'steam-not-configured' });
});

test('steam sync refreshes changed and recent achievements while preserving unchanged games', async () => {
  const token = await session();
  const seen: { url: string; key: string | null }[] = [];
  const upstream = fetchWith((url, init) => {
    seen.push({ url, key: new Headers(init?.headers).get('x-webapi-key') });
    if (url.includes('GetOwnedGames')) {
      return Response.json({
        response: {
          games: [
            { appid: 268910, name: 'Cuphead', playtime_forever: 2040, rtime_last_played: 1700000500 },
            { appid: 250900, name: 'The Binding of Isaac: Rebirth', playtime_forever: 28380, rtime_last_played: 1690000000 },
            { appid: 413150, name: 'Stardew Valley', playtime_forever: 9000, rtime_last_played: 1700000900 },
          ],
        },
      });
    }
    if (url.includes('GetRecentlyPlayedGames')) {
      return Response.json({
        response: {
          games: [{ appid: 268910, name: 'Cuphead', playtime_forever: 2040, rtime_last_played: 1700000500 }],
        },
      });
    }
    if (url.includes('GetPlayerAchievements')) {
      const appid = new URL(url).searchParams.get('appid');
      if (appid === '268910') {
        return Response.json({
          playerstats: {
            success: true,
            steamID: '76561198261346191',
            achievements: [{ achieved: 1 }, { achieved: 1 }, { achieved: 0 }],
          },
        });
      }
      if (appid === '413150') {
        return Response.json({
          playerstats: {
            success: true,
            steamID: '76561198261346191',
            achievements: [{ achieved: 1 }, { achieved: 1 }],
          },
        });
      }
    }
    return new Response('not found', { status: 404 });
  });

  const response = await handle(
    post('/steam/sync', {
      games: [
        { id: 'steam268910', appId: 268910, title: '茶杯头', aka: ['Cuphead'] },
        { id: 'steam250900', appId: 250900, title: '以撒的结合' },
        { id: 'g-stardew', title: '星露谷物语', aka: ['Stardew Valley'] },
      ],
      previous: {
        steam268910: { id: 268910, hours: 33, earned: 1, total: 3, last: 1700000100 },
        steam250900: { id: 250900, hours: 473, earned: 641, total: 641, last: 1690000000 },
      },
    }, { authorization: `Bearer ${token}` }),
    upstream,
    steamEnv,
    NOW,
  );

  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.date, '2026-12-14');
  assert.deepEqual(data.recent, [{ id: 268910, name: 'Cuphead', hours: 34, earned: 2, total: 3 }]);
  assert.deepEqual(data.items.steam268910, { id: 268910, hours: 34, earned: 2, total: 3, last: 1700000500, date: '2026-12-14' });
  // Unchanged Isaac keeps previous achievements without making an achievement subrequest.
  assert.deepEqual(data.items.steam250900, { id: 250900, hours: 473, earned: 641, total: 641, last: 1690000000, date: '2026-12-14' });
  // Missing Stardew matched by aka gets achievements fetched.
  assert.deepEqual(data.items['g-stardew'], { id: 413150, hours: 150, earned: 2, total: 2, last: 1700000900, date: '2026-12-14' });

  // API key only travels in header, never in URLs, and unchanged Isaac was skipped.
  assert.ok(seen.every((call) => call.key === 'steam_secret_key' && !call.url.includes('steam_secret_key')));
  const achCalls = seen.filter((call) => call.url.includes('GetPlayerAchievements')).map((call) => new URL(call.url).searchParams.get('appid'));
  assert.deepEqual(achCalls.sort(), ['268910', '413150']);
});
