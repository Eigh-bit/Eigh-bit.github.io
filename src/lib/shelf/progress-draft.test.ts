import { test } from 'node:test';
import assert from 'node:assert/strict';
import { progressBase, progressOps, stepProgress } from './progress-draft.ts';
import { applyOps } from './ops.ts';
import { createItem, current, setState } from './model.ts';

const at = '2027-01-01';
const item = createItem({ id: 'book', title: 'Book', category: 'book', year: null, aka: [],
  creators: [], cast: [], press: null, length: 100, genres: [], source: null, cover: null }, 'doing', at);

test('progress draft is local until its ops are applied; reverting produces no ops', () => {
  const base = progressBase(item, at);
  const draft = { ...base, value: stepProgress(base, 1) };
  assert.equal(current(item).progress!.value, 0);
  assert.equal(progressOps(item, base, at).length, 0);
  assert.equal(current(applyOps([item], progressOps(item, draft, at))[0]).progress!.value, 1);
});

test('step uses the unit and clamps at zero and known total; unknown totals still step', () => {
  assert.equal(stepProgress({ value: 0, all: 10, unit: '集' }, -1), 0);
  assert.equal(stepProgress({ value: 10, all: 10, unit: '集' }, 1), 10);
  assert.equal(stepProgress({ value: 3, all: null, unit: '页' }, 1), 4);
  assert.equal(stepProgress({ value: 1, all: 10, unit: '小时' }, 1), 1.5);
});

test('total and unit are saved before value, completion only occurs on applying ops', () => {
  const draft = { value: 8, all: 8, unit: '集' as const };
  const ops = progressOps(item, draft, at);
  assert.deepEqual(ops.map(op => op.kind), ['total', 'progress']);
  assert.equal(current(item).state, 'doing');
  const saved = current(applyOps([item], ops)[0]);
  assert.equal(saved.state, 'done');
  assert.deepEqual(saved.progress, draft);
});

test('progress targets the new round after reopening an already finished work', () => {
  const done = setState(item, 'done', at);
  const doing = setState(done, 'doing', at);
  const saved = applyOps([doing], progressOps(doing, { ...progressBase(done, at), value: 2 }, at))[0];
  assert.equal(saved.rounds.length, 2);
  assert.equal(saved.rounds[0].progress!.value, 0);
  assert.equal(current(saved).progress!.value, 2);
});
