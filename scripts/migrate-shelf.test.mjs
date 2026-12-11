import test from 'node:test';
import assert from 'node:assert/strict';
import { migrateItem } from './migrate-shelf.mjs';

const old = (extra) => ({
  id: 'db1', title: 'T', category: 'anime', format: 'series', year: 2010, aka: [], creators: [], cast: [],
  press: null, length: 12, genres: [], tags: [], source: null, cover: null,
  state: 'done', rating: null, date: '2026-08-09', progress: null, notes: [],
  ...extra,
});

test('done item becomes one done round', () => {
  const item = migrateItem(old({ rating: 4.5, notes: [{ text: 'a', ref: null, date: '2026-08-01' }] }));
  assert.deepEqual(item.rounds, [{
    state: 'done', start: null, end: '2026-08-09', rating: 4.5, progress: null,
    notes: [{ id: 'n1', text: 'a', ref: null, date: '2026-08-01' }],
  }]);
  assert.equal(item.updated, '2026-08-09');
  for (const key of ['state', 'rating', 'date', 'progress', 'notes']) assert.ok(!(key in item), key);
});

test('doing item keeps progress, units mapped', () => {
  const item = migrateItem(old({ state: 'doing', progress: { value: 8, all: 49, unit: 'Episode' } }));
  assert.deepEqual(item.rounds[0].progress, { value: 8, all: 49, unit: '集' });
  assert.equal(item.rounds[0].start, '2026-08-09');
  assert.equal(item.rounds[0].end, null);
  const book = migrateItem(old({ state: 'doing', progress: { value: 1, all: 300, unit: 'Page' } }));
  assert.equal(book.rounds[0].progress.unit, '页');
});

test('wish item', () => {
  const item = migrateItem(old({ state: 'wish' }));
  assert.equal(item.rounds[0].start, '2026-08-09');
  assert.equal(item.rounds[0].end, null);
  assert.equal(item.rounds[0].rating, null);
});

test('note ids unique within item', () => {
  const notes = ['a', 'b', 'c'].map((text) => ({ text, ref: null, date: '2026-01-01' }));
  assert.deepEqual(migrateItem(old({ notes })).rounds[0].notes.map((n) => n.id), ['n1', 'n2', 'n3']);
});
