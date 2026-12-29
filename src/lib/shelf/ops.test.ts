import test from 'node:test';
import assert from 'node:assert/strict';
import type { ShelfItem } from './types.ts';
import { applyOp, applyOps, coalesce, type Op } from './ops.ts';
import { current } from './model.ts';

const at = '2026-12-11';
const item = (id: string, updated: string, state: 'done' | 'doing' | 'wish' = 'doing'): ShelfItem => ({
  id, title: id, category: 'anime', format: 'series', year: null, aka: [], creators: [], cast: [], press: null,
  length: 12, genres: [], tags: [], source: null, cover: null, updated,
  rounds: [{ state, start: null, end: null, rating: null, progress: { value: 0, all: 12, unit: '集' }, notes: [] }],
});

test('applyOp dispatches each kind', () => {
  const items = [item('a', '2026-01-01')];
  const get = (ops: Op[]) => applyOps(items, ops).find((x) => x.id === 'a')!;
  assert.equal(current(get([{ kind: 'state', id: 'a', to: 'done', at }])).state, 'done');
  assert.equal(current(get([{ kind: 'progress', id: 'a', value: 4, at }])).progress?.value, 4);
  assert.equal(current(get([{ kind: 'total', id: 'a', all: 24, unit: '集', at }])).progress?.all, 24);
  assert.equal(current(get([{ kind: 'rating', id: 'a', rating: 4.5, at }])).rating, 4.5);
  const noted = get([{ kind: 'note-add', id: 'a', text: 'hi', ref: null, at }]);
  assert.equal(current(noted).notes[0].text, 'hi');
  assert.equal(current(get([
    { kind: 'note-add', id: 'a', text: 'hi', ref: null, at },
    { kind: 'note-edit', id: 'a', noteId: 'n1', text: 'yo', at },
  ])).notes[0].text, 'yo');
  assert.equal(current(get([
    { kind: 'note-add', id: 'a', text: 'hi', ref: null, at },
    { kind: 'note-delete', id: 'a', noteId: 'n1', at },
  ])).notes.length, 0);
  assert.deepEqual(get([{ kind: 'tags', id: 'a', add: ['x'], remove: [], at }]).tags, ['x']);
  assert.equal(get([{ kind: 'details', id: 'a', patch: { title: 'B' }, at }]).title, 'B');
  const created = applyOps(items, [{ kind: 'create', item: item('b', at) }]);
  assert.deepEqual(created.map((x) => x.id), ['b', 'a']);
  assert.equal(applyOps(items, [{ kind: 'delete', id: 'a' }]).length, 0);
});

test('unknown id is a no-op', () => {
  const items = [item('a', '2026-01-01')];
  assert.deepEqual(applyOp(items, { kind: 'rating', id: 'zzz', rating: 3, at }), items);
});

test('create with an existing id does not duplicate', () => {
  const items = [item('a', '2026-01-01')];
  assert.equal(applyOp(items, { kind: 'create', item: item('a', at) }).length, 1);
});

test('details patch ignores unknown and protected keys', () => {
  const items = [item('a', '2026-01-01')];
  const next = applyOp(items, { kind: 'details', id: 'a', patch: { id: 'evil', rounds: [], title: 'ok', junk: 1 }, at })[0];
  assert.equal(next.id, 'a');
  assert.equal(next.rounds.length, 1);
  assert.equal(next.title, 'ok');
  assert.ok(!('junk' in next));
});

test('applyOps only bumps order on rewatch or re-rating, not tags or notes', () => {
  const items = [item('a', '2026-03-01', 'done'), item('b', '2026-02-01', 'done')];

  // Tags and notes keep shelf order and updated unchanged.
  const tagged = applyOps(items, [{ kind: 'tags', id: 'b', add: ['悬疑'], remove: [], at }]);
  assert.deepEqual(tagged.map((x) => x.id), ['a', 'b']);
  assert.equal(tagged[1].updated, '2026-02-01');

  const noted = applyOps(items, [
    { kind: 'note-add', id: 'b', noteId: 'n1', text: '不错', ref: null, at },
    { kind: 'note-edit', id: 'b', noteId: 'n1', text: '很好', at },
  ]);
  assert.deepEqual(noted.map((x) => x.id), ['a', 'b']);
  assert.equal(noted[1].updated, '2026-02-01');

  // Re-rating bumps b ahead of a.
  const rated = applyOps(items, [{ kind: 'rating', id: 'b', rating: 4.5, at }]);
  assert.deepEqual(rated.map((x) => x.id), ['b', 'a']);
  assert.equal(rated[0].updated, at);

  // Starting a rewatch (二刷) bumps b ahead of a.
  const rewatched = applyOps(items, [{ kind: 'state', id: 'b', to: 'doing', from: 'done', rounds: 1, at }]);
  assert.deepEqual(rewatched.map((x) => x.id), ['b', 'a']);
  assert.equal(rewatched[0].updated, at);

  // Even on the same day, re-rating bumps ahead while tags/notes do not, and replaying the same rating is idempotent.
  const sameDay = [item('a', at, 'done'), item('b', at, 'done')];
  assert.deepEqual(applyOps(sameDay, [{ kind: 'tags', id: 'b', add: ['x'], remove: [], at }]).map((x) => x.id), ['a', 'b']);
  const bumped = applyOps(sameDay, [{ kind: 'rating', id: 'b', rating: 5, at }]);
  assert.deepEqual(bumped.map((x) => x.id), ['b', 'a']);
  assert.deepEqual(applyOps(bumped, [{ kind: 'rating', id: 'b', rating: 5, at }]), bumped);
});

test('coalesce keeps last progress per id but keeps state ops in order', () => {
  const ops: Op[] = [
    { kind: 'progress', id: 'a', value: 1, at },
    { kind: 'progress', id: 'a', value: 2, at },
    { kind: 'progress', id: 'b', value: 5, at },
    { kind: 'progress', id: 'a', value: 3, at },
    { kind: 'state', id: 'a', to: 'done', at },
    { kind: 'state', id: 'a', to: 'doing', at },
    { kind: 'rating', id: 'a', rating: 2, at },
    { kind: 'rating', id: 'a', rating: 4, at },
  ];
  assert.deepEqual(coalesce(ops), [
    { kind: 'progress', id: 'a', value: 2, at },
    { kind: 'progress', id: 'b', value: 5, at },
    { kind: 'progress', id: 'a', value: 3, at },
    { kind: 'state', id: 'a', to: 'done', at },
    { kind: 'state', id: 'a', to: 'doing', at },
    { kind: 'rating', id: 'a', rating: 4, at },
  ]);
});

test('coalesce gives the same result as applying every op', () => {
  const items = [item('a', '2026-01-01'), item('b', '2026-01-01')];
  const ops: Op[] = [
    { kind: 'progress', id: 'a', value: 1, at },
    { kind: 'progress', id: 'a', value: 2, at },
    { kind: 'tags', id: 'b', add: ['x'], remove: [], at },
    { kind: 'tags', id: 'b', add: ['y'], remove: [], at },
  ];
  assert.deepEqual(applyOps(items, coalesce(ops)), applyOps(items, ops));
});

test('ops survive JSON round trip', () => {
  const items = [item('a', '2026-01-01')];
  const op: Op = { kind: 'note-add', id: 'a', text: '神作，刀死我了 😴 <b>"x"</b>', ref: '第43集', at };
  assert.deepEqual(applyOp(items, JSON.parse(JSON.stringify(op))), applyOp(items, op));
});

test('reopen op applies', async () => {
  const { applyOp } = await import('./ops.ts');
  const it = {
    id: 'r', title: 'r', category: 'book', format: 'print', year: null, aka: [], creators: [], cast: [], press: null,
    length: null, genres: [], tags: [], source: null, cover: null, updated: '2026-01-01',
    rounds: [{ state: 'done', start: null, end: '2026-01-01', rating: null, progress: null, notes: [] }],
  } as import('./types.ts').ShelfItem;
  const [out] = applyOp([it], { kind: 'reopen', id: 'r', at: '2026-02-02' });
  assert.equal(out.rounds.length, 1);
  assert.equal(out.rounds[0].state, 'doing');
});

// ---- replay safety: ops carry what they assumed, so replaying them is harmless ----

const at3of12 = (): ShelfItem => {
  const it = item('p', '2026-01-01');
  it.rounds[0].progress = { value: 3, all: 12, unit: '集' };
  return it;
};

test('replaying a progress op onto a finished round does nothing', () => {
  const op: Op = { kind: 'progress', id: 'p', value: 12, rounds: 1, at };
  const once = applyOps([at3of12()], [op]);
  const twice = applyOps(once, [op]);
  assert.deepEqual(twice[0].rounds.map((round) => round.state), ['done']);
});

test('state op is skipped when the work moved on elsewhere', () => {
  const done = applyOps([at3of12()], [{ kind: 'state', id: 'p', to: 'done', at }]);
  // A stale tab still saw "doing" and asked for "wish".
  const stale = applyOps(done, [{ kind: 'state', id: 'p', to: 'wish', from: 'doing', rounds: 1, at }]);
  assert.equal(current(stale[0]).state, 'done');
  // Starting a rewatch twice gives one new round, not two.
  const rewatch: Op = { kind: 'state', id: 'p', to: 'doing', from: 'done', rounds: 1, at };
  assert.equal(applyOps(done, [rewatch, rewatch])[0].rounds.length, 2);
});

test('rating and total ops stay on the round they were made for', () => {
  const two = applyOps([at3of12()], [{ kind: 'state', id: 'p', to: 'done', at }, { kind: 'state', id: 'p', to: 'doing', at }]);
  const rated = applyOps(two, [{ kind: 'rating', id: 'p', rating: 4, rounds: 1, at }]);
  assert.deepEqual(rated[0].rounds.map((round) => round.rating), [null, null]);
  const totalled = applyOps(two, [{ kind: 'total', id: 'p', all: 24, unit: '集', rounds: 1, at }]);
  assert.equal(current(totalled[0]).progress?.all, 12);
});

test('note-add carries its id: replay does not duplicate', () => {
  const op: Op = { kind: 'note-add', id: 'a', noteId: 'nkx1', text: 'hi', ref: null, at };
  const out = applyOps([item('a', '2026-01-01')], [op, op]);
  assert.deepEqual(current(out[0]).notes.map((note) => note.id), ['nkx1']);
});

test('deleting a note made on this device cannot hit another device\'s note', () => {
  const remote = applyOps([item('a', '2026-01-01')], [{ kind: 'note-add', id: 'a', noteId: 'nA', text: 'A note', ref: null, at }]);
  const out = applyOps(remote, [
    { kind: 'note-add', id: 'a', noteId: 'nB', text: 'B note', ref: null, at },
    { kind: 'note-delete', id: 'a', noteId: 'nB', at },
  ]);
  assert.deepEqual(current(out[0]).notes.map((note) => note.text), ['A note']);
});

test('tags ops are deltas, so a tag added elsewhere survives', () => {
  const remote = applyOps([item('a', '2026-01-01')], [{ kind: 'tags', id: 'a', add: ['z', 'old'], remove: [], at }]);
  const out = applyOps(remote, [{ kind: 'tags', id: 'a', add: ['x'], remove: ['old'], at }]);
  assert.deepEqual(out[0].tags, ['z', 'x']);
});
