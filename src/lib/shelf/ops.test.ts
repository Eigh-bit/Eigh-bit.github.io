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
  assert.deepEqual(get([{ kind: 'tags', id: 'a', tags: ['x'], at }]).tags, ['x']);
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

test('applyOps sorts by updated', () => {
  const items = [item('a', '2026-03-01'), item('b', '2026-02-01')];
  assert.deepEqual(applyOps(items, [{ kind: 'rating', id: 'b', rating: 3, at }]).map((x) => x.id), ['b', 'a']);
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
    { kind: 'tags', id: 'b', tags: ['x'], at },
    { kind: 'tags', id: 'b', tags: ['x', 'y'], at },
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
