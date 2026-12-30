import test from 'node:test';
import assert from 'node:assert/strict';
import { AuthError, ConflictError, GitHubStore, encodeUtf8Base64 } from './github.ts';
import { PROXY_BASE } from './config.ts';

type Call = { url: string; method: string; body: unknown };

/** A fetch that answers from a script of [matcher, status, body] in order of first match. */
function fakeFetch(routes: [RegExp, number, unknown][], calls: Call[]): typeof fetch {
  const used = new Set<number>();
  return (async (input: string | URL, init: RequestInit = {}) => {
    const url = String(input);
    const method = init.method ?? 'GET';
    calls.push({ url, method, body: init.body ? JSON.parse(String(init.body)) : undefined });
    const key = `${method} ${url}`;
    const index = routes.findIndex(([match], i) => !used.has(i) && match.test(key));
    if (index < 0) return new Response('not found', { status: 404 });
    used.add(index);
    const [, status, body] = routes[index];
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  }) as typeof fetch;
}

test('encodeUtf8Base64 round-trips CJK and emoji', () => {
  const b = encodeUtf8Base64('四叠半 😴');
  assert.equal(Buffer.from(b, 'base64').toString(), '四叠半 😴');
});

test('requests go through the Worker relay with the session', async () => {
  const calls: Call[] = [];
  let auth = '';
  const base = fakeFetch([[/GET .*\/git\/ref\/heads\/main$/, 200, { object: { sha: 'HEAD1' } }], [/GET .*contents/, 200, '[]']], calls);
  const store = new GitHubStore('v1.9.session', (async (url: string, init: RequestInit = {}) => {
    auth = new Headers(init.headers).get('authorization') ?? '';
    return base(url, init);
  }) as typeof fetch);
  await store.read();
  assert.equal(calls[0].url, `${PROXY_BASE}/github/repos/Eigh-bit/Eigh-bit.github.io/git/ref/heads/main`);
  assert.ok(calls.every((call) => !call.url.includes('api.github.com')));
  assert.equal(auth, 'Bearer v1.9.session');
});

test('an expired session is an AuthError', async () => {
  const store = new GitHubStore('old', fakeFetch([[/GET .*/, 401, { error: 'session' }]], []));
  await assert.rejects(store.read(), AuthError);
});

test('a bad token on the Worker is reported plainly, not as a login problem', async () => {
  const store = new GitHubStore('s', fakeFetch([[/GET .*/, 502, { error: 'github-token' }]], []));
  await assert.rejects(store.read(), (error: Error) => !(error instanceof AuthError) && /Worker.*GitHub 令牌/.test(error.message));
});

test('read returns items and head sha', async () => {
  const items = [{ id: 'a', title: '标题' }];
  const store = new GitHubStore('t', fakeFetch([
    [/GET .*\/git\/ref\/heads\/main$/, 200, { object: { sha: 'HEAD1' } }],
    [/GET .*\/contents\/src\/data\/shelf\.json\?ref=HEAD1$/, 200, JSON.stringify(items)],
  ], []));
  const result = await store.read();
  assert.equal(result.head, 'HEAD1');
  assert.deepEqual(result.items, items);
});

test('commit builds blob, tree, commit, ref in order', async () => {
  const calls: Call[] = [];
  const store = new GitHubStore('t', fakeFetch([
    [/POST .*\/git\/blobs$/, 201, { sha: 'B1' }],
    [/POST .*\/git\/blobs$/, 201, { sha: 'B2' }],
    [/GET .*\/git\/commits\/HEAD1$/, 200, { tree: { sha: 'T0' } }],
    [/POST .*\/git\/trees$/, 201, { sha: 'T1' }],
    [/POST .*\/git\/commits$/, 201, { sha: 'C1' }],
    [/PATCH .*\/git\/refs\/heads\/main$/, 200, { object: { sha: 'C1' } }],
  ], calls));
  const sha = await store.commit([{ id: 'a' }] as never, [{ path: 'public/media/shelf/a.webp', base64: 'AAAA' }], 'msg', 'HEAD1');
  assert.equal(sha, 'C1');
  const kinds = calls.map((call) => `${call.method} ${call.url.replace(/^.*\/repos\/[^/]+\/[^/]+/, '')}`);
  assert.deepEqual(kinds, ['POST /git/blobs', 'POST /git/blobs', 'GET /git/commits/HEAD1', 'POST /git/trees', 'POST /git/commits', 'PATCH /git/refs/heads/main']);
  const tree = calls[3].body as { base_tree: string; tree: { path: string; sha: string; mode: string }[] };
  assert.equal(tree.base_tree, 'T0');
  assert.deepEqual(tree.tree.map((entry) => entry.path).sort(), ['public/media/shelf/a.webp', 'src/data/shelf.json']);
  assert.deepEqual((calls[4].body as { parents: string[] }).parents, ['HEAD1']);
  assert.equal((calls[5].body as { force: boolean }).force, false);
  const jsonBlob = calls[0].body as { content: string; encoding: string };
  assert.equal(jsonBlob.encoding, 'base64');
  assert.deepEqual(JSON.parse(Buffer.from(jsonBlob.content, 'base64').toString()), [{ id: 'a' }]);
});

test('commit maps a non-fast-forward to ConflictError', async () => {
  const store = new GitHubStore('t', fakeFetch([
    [/POST .*\/git\/blobs$/, 201, { sha: 'B1' }],
    [/GET .*\/git\/commits\/HEAD1$/, 200, { tree: { sha: 'T0' } }],
    [/POST .*\/git\/trees$/, 201, { sha: 'T1' }],
    [/POST .*\/git\/commits$/, 201, { sha: 'C1' }],
    [/PATCH .*\/git\/refs\/heads\/main$/, 422, { message: 'Update is not a fast forward' }],
  ], []));
  await assert.rejects(store.commit([], [], 'msg', 'HEAD1'), ConflictError);
});

test('subsequent commit reuses cached tree sha without fetching parent commit again', async () => {
  const calls: Call[] = [];
  const store = new GitHubStore('t', fakeFetch([
    [/POST .*\/git\/blobs$/, 201, { sha: 'B1' }],
    [/GET .*\/git\/commits\/HEAD1$/, 200, { tree: { sha: 'T0' } }],
    [/POST .*\/git\/trees$/, 201, { sha: 'T1' }],
    [/POST .*\/git\/commits$/, 201, { sha: 'C1' }],
    [/PATCH .*\/git\/refs\/heads\/main$/, 200, { object: { sha: 'C1' } }],
    [/POST .*\/git\/blobs$/, 201, { sha: 'B2' }],
    [/POST .*\/git\/trees$/, 201, { sha: 'T2' }],
    [/POST .*\/git\/commits$/, 201, { sha: 'C2' }],
    [/PATCH .*\/git\/refs\/heads\/main$/, 200, { object: { sha: 'C2' } }],
  ], calls));
  const c1 = await store.commit([{ id: 'a' }] as never, [], 'first', 'HEAD1');
  assert.equal(c1, 'C1');
  const c2 = await store.commit([{ id: 'a' }, { id: 'b' }] as never, [], 'second', c1);
  assert.equal(c2, 'C2');
  const commitGets = calls.filter((call) => call.method === 'GET' && call.url.includes('/git/commits/'));
  assert.equal(commitGets.length, 1);
  const secondTree = calls.filter((call) => call.method === 'POST' && call.url.endsWith('/git/trees'))[1];
  assert.equal((secondTree.body as { base_tree: string }).base_tree, 'T1');
});
