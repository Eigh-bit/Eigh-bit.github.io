import test from 'node:test';
import assert from 'node:assert/strict';
import { AuthError, ConflictError } from './github.ts';
import { SaveQueue, type SaveStatus, type ShelfStore } from './queue.ts';
import type { Op } from './ops.ts';
import type { ShelfItem } from './types.ts';

function item(id: string, title = id): ShelfItem {
  return {
    id, title, category: 'book', format: 'print', year: null, aka: [], creators: [], cast: [], press: null,
    length: null, genres: [], tags: [], source: null, cover: null,
    rounds: [{ state: 'wish', start: null, end: null, rating: null, progress: null, notes: [] }],
    updated: '2026-01-01',
  };
}

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() { return map.size; },
    clear: () => map.clear(),
    getItem: (key) => map.get(key) ?? null,
    key: (index) => [...map.keys()][index] ?? null,
    removeItem: (key) => { map.delete(key); },
    setItem: (key, value) => { map.set(key, String(value)); },
  };
}

class FakeStore implements ShelfStore {
  remote: ShelfItem[];
  head = 'H0';
  commits: { items: ShelfItem[]; files: { path: string }[]; message: string; parent: string }[] = [];
  failures: Error[] = [];
  beforeRead: (() => void) | null = null;
  constructor(items: ShelfItem[]) { this.remote = items; }
  async read() {
    this.beforeRead?.();
    return { items: structuredClone(this.remote), head: this.head };
  }
  async commit(items: ShelfItem[], files: { path: string; base64: string }[], message: string, parent: string) {
    const failure = this.failures.shift();
    if (failure) throw failure;
    if (parent !== this.head) throw new ConflictError();
    this.commits.push({ items, files, message, parent });
    this.remote = items;
    this.head = `H${this.commits.length}`;
    return this.head;
  }
  async runState() { return 'success' as const; }
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const rate = (id: string, rating: number): Op => ({ kind: 'rating', id, rating, at: '2026-12-11' });

function makeQueue(store: ShelfStore, storage = memoryStorage()) {
  const statuses: SaveStatus[] = [];
  const remotes: ShelfItem[][] = [];
  const queue = new SaveQueue({
    store, storage, delayMs: 20, pollMs: 5,
    onStatus: (status) => statuses.push(status),
    onRemote: (items) => remotes.push(items),
  });
  return { queue, statuses, remotes, storage };
}

test('locking during a read pauses the save until the next unlock', async () => {
  const store = new FakeStore([item('a')]);
  const { queue, storage } = makeQueue(store);
  queue.push(rate('a', 4));
  store.beforeRead = () => queue.stop();
  await queue.flush();
  assert.equal(store.commits.length, 0);
  store.beforeRead = null;
  const next = makeQueue(store, storage).queue;
  assert.equal(next.restore().length, 1);
  await next.flush();
  assert.equal(store.commits.length, 1);
  assert.equal(next.size, 0);
});

test('debounces: three pushes within delay → one commit', async () => {
  const store = new FakeStore([item('a'), item('b')]);
  const { queue, statuses } = makeQueue(store);
  queue.push(rate('a', 3));
  queue.push(rate('a', 4));
  queue.push({ kind: 'tags', id: 'b', add: ['x'], remove: [], at: '2026-12-11' });
  for (let poll = 0; poll < 50 && statuses.at(-1) !== 'idle'; poll++) await wait(10);
  assert.equal(store.commits.length, 1);
  const committed = store.commits[0].items;
  assert.equal(committed.find((it) => it.id === 'a')!.rounds[0].rating, 4);
  assert.deepEqual(committed.find((it) => it.id === 'b')!.tags, ['x']);
  assert.match(store.commits[0].message, /^Shelf: 2 项更新/);
  assert.doesNotMatch(store.commits[0].message, /Co-Authored/);
  assert.ok(statuses.includes('saving'));
  assert.equal(statuses.at(-1), 'idle');
});

test('rebases queued ops onto newer remote', async () => {
  const store = new FakeStore([item('a')]);
  const { queue, remotes } = makeQueue(store);
  // Another device commits between our read and our commit.
  let first = true;
  store.beforeRead = () => {
    if (!first) return;
    first = false;
    queueMicrotask(() => { store.remote = [...store.remote, item('remote')]; store.head = 'H-other'; });
  };
  queue.push(rate('a', 5));
  await queue.flush();
  assert.equal(store.commits.length, 1);
  const ids = store.commits[0].items.map((it) => it.id).sort();
  assert.deepEqual(ids, ['a', 'remote']);
  assert.equal(store.commits[0].items.find((it) => it.id === 'a')!.rounds[0].rating, 5);
  assert.equal(store.commits[0].parent, 'H-other');
  assert.deepEqual(remotes.at(-1)!.map((it) => it.id).sort(), ['a', 'remote']);
});

test('auth failure keeps queue', async () => {
  const store = new FakeStore([item('a')]);
  store.failures.push(new AuthError());
  const { queue, statuses, storage } = makeQueue(store);
  queue.push(rate('a', 2));
  await queue.flush();
  assert.equal(statuses.at(-1), 'auth');
  assert.equal(store.commits.length, 0);
  assert.equal(JSON.parse(storage.getItem('shelf-queue-v1')!).ops.length, 1);
  await queue.retry();
  assert.equal(store.commits.length, 1);
  assert.equal(storage.getItem('shelf-queue-v1'), null);
});

test('a second conflict ends in error and keeps the ops', async () => {
  const store = new FakeStore([item('a')]);
  store.failures.push(new ConflictError(), new ConflictError());
  const { queue, statuses, storage } = makeQueue(store);
  queue.push(rate('a', 2));
  await queue.flush();
  assert.equal(statuses.at(-1), 'error');
  assert.equal(JSON.parse(storage.getItem('shelf-queue-v1')!).ops.length, 1);
});

test('restores pending ops from storage', () => {
  const storage = memoryStorage();
  const store = new FakeStore([item('a')]);
  const first = makeQueue(store, storage).queue;
  first.push(rate('a', 1));
  first.push(rate('a', 2), [{ path: 'public/media/shelf/a.webp', base64: 'AAAA' }]);
  const second = makeQueue(store, storage).queue;
  assert.equal(second.restore().length, 2);
});

test('ops pushed while saving are kept for the next commit', async () => {
  const store = new FakeStore([item('a'), item('b')]);
  const { queue } = makeQueue(store);
  queue.push(rate('a', 3));
  const saving = queue.flush();
  queue.push(rate('b', 4));
  await saving;
  await queue.flush();
  assert.equal(store.commits.length, 2);
  assert.equal(store.commits[1].items.find((it) => it.id === 'b')!.rounds[0].rating, 4);
  assert.equal(queue.restore().length, 0);
});

test('files travel with the commit', async () => {
  const store = new FakeStore([item('a')]);
  const { queue } = makeQueue(store);
  queue.push({ kind: 'details', id: 'a', patch: { cover: 'media/shelf/a.webp' }, at: '2026-12-11' }, [{ path: 'public/media/shelf/a.webp', base64: 'AAAA' }]);
  await queue.flush();
  assert.deepEqual(store.commits[0].files.map((file) => file.path), ['public/media/shelf/a.webp']);
});

test('a commit that lands but whose reply is lost is not applied twice', async () => {
  const start = item('a');
  start.rounds[0] = { state: 'doing', start: null, end: null, rating: null, progress: { value: 3, all: 12, unit: '页' }, notes: [] };
  const store = new FakeStore([start]);
  const realCommit = store.commit.bind(store);
  let lose = true;
  store.commit = async (...args) => {
    const sha = await realCommit(...args);
    if (lose) { lose = false; throw new Error('network'); }
    return sha;
  };
  const { queue, statuses } = makeQueue(store);
  queue.push({ kind: 'note-add', id: 'a', noteId: 'nk1', text: 'hi', ref: null, at: '2026-12-11' });
  queue.push({ kind: 'progress', id: 'a', value: 12, rounds: 1, at: '2026-12-11' });
  await queue.flush();
  assert.equal(statuses.at(-1), 'error');
  await queue.retry();
  const a = store.remote[0];
  assert.deepEqual(a.rounds.map((round) => round.state), ['done']);
  assert.equal(a.rounds[0].notes.length, 1);
  assert.equal(store.commits.length, 1, 'nothing changed, so no second commit');
  assert.equal(queue.size, 0);
});

test('two tabs sharing storage neither lose nor double-apply ops', async () => {
  const storage = memoryStorage();
  const store = new FakeStore([item('a'), item('b')]);
  const make = () => new SaveQueue({ store, storage, delayMs: 60_000, pollMs: 5, onStatus: () => {}, onRemote: () => {} });
  const tabA = make();
  tabA.push(rate('a', 3));
  const tabB = make();
  tabA.push(rate('b', 4)); // pushed after B loaded
  await tabB.flush();
  assert.equal(store.commits.length, 1);
  assert.equal(store.remote.find((it) => it.id === 'b')!.rounds[0].rating, 4, 'B saw A\'s later op');
  await tabA.flush();
  assert.equal(store.commits.length, 1, 'A has nothing new to commit');
  assert.equal(storage.getItem('shelf-queue-v1'), null);
});

test('only acknowledged changes reach the browser snapshot while the next edit is pending', async () => {
  const store = new FakeStore([item('a')]);
  const snapshots: ShelfItem[][] = [];
  const queue = new SaveQueue({
    store, storage: memoryStorage(), delayMs: 60000, pollMs: 1, onStatus() {},
    onRemote: (_, confirmed) => snapshots.push(confirmed),
  });
  queue.push({kind:'create',item:item('b','漫威蜘蛛侠')});
  const first = queue.flush();
  queue.push({kind:'create',item:item('c')});
  await first;
  assert.equal(snapshots[0].length, 2);
  assert.equal(snapshots[0].some(i=>i.id==='c'),false);
  assert.equal(queue.size,1);
  await queue.flush();
  assert.equal(snapshots[1].length, 3);
  queue.stop();
});

test('prime skips redundant read on save and falls back to read on conflict', async () => {
  const store = new FakeStore([item('a')]);
  let reads = 0;
  const origRead = store.read.bind(store);
  store.read = async () => { reads += 1; return origRead(); };

  const { queue } = makeQueue(store);
  queue.prime([item('a')], 'H0');
  queue.push(rate('a', 4));
  await queue.flush();
  assert.equal(reads, 0, 'primed queue commits without an extra read');
  assert.equal(store.commits.length, 1);

  // Another device advances remote head -> conflict clears cache and falls back to read.
  store.remote = [...store.remote, item('other')];
  store.head = 'H-other';
  queue.push(rate('a', 5));
  await queue.flush();
  assert.equal(reads, 1, 'conflict triggers a single fallback read');
  assert.equal(store.commits.length, 2);
  assert.deepEqual(store.remote.map((it) => it.id).sort(), ['a', 'other']);
  assert.equal(store.remote.find((it) => it.id === 'a')!.rounds[0].rating, 5);
  queue.stop();
});

test('hold waits for background enrichment so create, details and cover land in one commit', async () => {
  const store = new FakeStore([item('a')]);
  const { queue } = makeQueue(store);
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => { finish = resolve; });

  queue.hold(pending);
  queue.push({ kind: 'create', item: item('b', '复仇者联盟') });
  await wait(50);
  assert.equal(store.commits.length, 0, 'commit waits while hold is active');

  queue.push(
    { kind: 'details', id: 'b', patch: { year: 2012, cover: 'media/shelf/b.webp' }, at: '2026-12-30' },
    [{ path: 'public/media/shelf/b.webp', base64: 'AAAA' }],
  );
  finish();
  await queue.flush();
  assert.equal(store.commits.length, 1, 'create + details + cover land in one commit');
  assert.equal(store.commits[0].items.find((it) => it.id === 'b')!.year, 2012);
  assert.deepEqual(store.commits[0].files.map((f) => f.path), ['public/media/shelf/b.webp']);
  assert.match(store.commits[0].message, /添加 复仇者联盟/);
  queue.stop();
});

test('one confirmed detail draft persists and commits together', async () => {
  const store = new FakeStore([item('a')]);
  const { queue, statuses } = makeQueue(store);
  const id = 'a', at = '2026-12-30';
  queue.pushMany([
    { kind: 'state', id, to: 'doing', at },
    rate(id, 4),
    { kind: 'tags', id, add: ['小说'], remove: [], at },
    { kind: 'note-add', id, noteId: 'n1', text: '开篇', ref: null, at },
  ]);
  assert.equal(statuses.filter(s => s === 'pending').length, 1);
  await queue.flush();
  assert.equal(store.commits.length, 1);
  const [saved] = store.remote;
  assert.deepEqual(saved.tags, ['小说']);
  assert.equal(saved.rounds[0].state, 'doing');
  assert.equal(saved.rounds[0].rating, 4);
  assert.equal(saved.rounds[0].notes[0].text, '开篇');
});
